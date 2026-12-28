import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import { isSecureRequest } from "@/lib/auth/config";
import { resolveSupabaseAdminEnv } from "@/lib/supabaseAdmin";

const TRANSCRIPT_SESSION_TTL_SECONDS = 10 * 60;

type TranscriptSessionPayload = {
  protocol: string;
  exp: number;
};

function getLegacyTranscriptSecrets() {
  const secrets = [
    process.env.TRANSCRIPT_ACCESS_SECRET?.trim() || "",
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || "",
    resolveSupabaseAdminEnv().serviceRoleKey || "",
  ].filter(Boolean);
  return [...new Set(secrets)];
}

function getTranscriptAccessSecret() {
  const [secret] = getLegacyTranscriptSecrets();
  if (!secret) {
    throw new Error("Segredo de transcript indisponivel.");
  }
  return secret;
}

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function signTranscriptValue(value: string) {
  return crypto
    .createHmac("sha256", getTranscriptAccessSecret())
    .update(`transcript-session:${value}`)
    .digest("base64url");
}

export function buildTranscriptCookieName(protocol: string) {
  const suffix = crypto
    .createHash("sha1")
    .update(protocol)
    .digest("hex")
    .slice(0, 16);

  return `flowdesk_transcript_${suffix}`;
}

function buildAccessCodeInput(protocol: string, code: string) {
  return `${String(protocol || "").trim().toUpperCase()}:${normalizeTranscriptAccessCode(code)}`;
}

export function hashTranscriptAccessCode(protocol: string, code: string) {
  return crypto
    .createHmac("sha256", getTranscriptAccessSecret())
    .update(buildAccessCodeInput(protocol, code))
    .digest("hex");
}

function deriveScrypt(input: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    crypto.scrypt(input, salt, 32, { N: 16384, r: 8, p: 1 }, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function verifyTranscriptAccessCode(
  protocol: string,
  code: string,
  storedHash: string | null | undefined,
) {
  const stored = String(storedHash || "").trim();
  if (!stored) return false;
  const input = buildAccessCodeInput(protocol, code);

  if (stored.startsWith("scrypt$")) {
    const [, saltHex, keyHex] = stored.split("$");
    if (!/^[0-9a-f]{32}$/.test(saltHex || "") || !/^[0-9a-f]{64}$/.test(keyHex || "")) {
      return false;
    }
    const derived = await deriveScrypt(input, Buffer.from(saltHex, "hex"));
    return crypto.timingSafeEqual(derived, Buffer.from(keyHex, "hex"));
  }

  return getLegacyTranscriptSecrets().some((secret) =>
    safeEqual(crypto.createHmac("sha256", secret).update(input).digest("hex"), stored),
  );
}

export function normalizeTranscriptAccessCode(code: string | null | undefined) {
  return String(code || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 32);
}

export function formatTranscriptAccessCode(code: string | null | undefined) {
  const normalized = normalizeTranscriptAccessCode(code);
  if (!normalized) return "";
  return normalized.match(/.{1,4}/g)?.join("-") || normalized;
}

export function createTranscriptSessionToken(protocol: string, expiresAtMs: number) {
  const payload = Buffer.from(
    JSON.stringify({
      protocol,
      exp: expiresAtMs,
    } satisfies TranscriptSessionPayload),
  ).toString("base64url");

  const signature = signTranscriptValue(payload);
  return `${payload}.${signature}`;
}

export function parseTranscriptSessionToken(
  token: string | null | undefined,
  protocol: string,
): TranscriptSessionPayload | null {
  if (!token || !token.includes(".")) return null;

  const [payloadSegment, signature] = token.split(".", 2);
  const expectedSignature = signTranscriptValue(payloadSegment);

  if (!signature || !safeEqual(signature, expectedSignature)) {
    return null;
  }

  try {
    const payload = JSON.parse(
      Buffer.from(payloadSegment, "base64url").toString("utf8"),
    ) as Partial<TranscriptSessionPayload>;

    if (payload.protocol !== protocol) return null;
    if (!Number.isFinite(payload.exp)) return null;
    if ((payload.exp || 0) <= Date.now()) return null;

    return {
      protocol: payload.protocol,
      exp: Number(payload.exp),
    };
  } catch {
    return null;
  }
}

export async function getTranscriptSessionFromCookie(protocol: string) {
  const cookieStore = await cookies();
  const token = cookieStore.get(buildTranscriptCookieName(protocol))?.value;
  return parseTranscriptSessionToken(token, protocol);
}

export function setTranscriptSessionCookie(
  response: NextResponse,
  request: NextRequest,
  protocol: string,
  expiresAtMs: number,
) {
  response.cookies.set(
    buildTranscriptCookieName(protocol),
    createTranscriptSessionToken(protocol, expiresAtMs),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: isSecureRequest(request),
      maxAge: TRANSCRIPT_SESSION_TTL_SECONDS,
      path: "/",
      priority: "high",
    },
  );
}

export function clearTranscriptSessionCookie(
  response: NextResponse,
  request: NextRequest,
  protocol: string,
) {
  response.cookies.set(buildTranscriptCookieName(protocol), "", {
    httpOnly: true,
    sameSite: "lax",
    secure: isSecureRequest(request),
    maxAge: 0,
    path: "/",
    expires: new Date(0),
  });
}

export function getTranscriptSessionTtlSeconds() {
  return TRANSCRIPT_SESSION_TTL_SECONDS;
}
