import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { normalizeTranscriptProtocol, resolveTranscriptAvailability } from "../lib/transcripts/data";
import {
  hashTranscriptAccessCode,
  normalizeTranscriptAccessCode,
  verifyTranscriptAccessCode,
} from "../lib/transcripts/access";

test("normaliza protocolo de transcript", () => {
  assert.equal(
    normalizeTranscriptProtocol("tk-20261227-0329-710d"),
    "TK-20261227-0329-710D",
  );
  assert.equal(normalizeTranscriptProtocol("invalid"), null);
});

test("hash do codigo ignora hifen e caixa", () => {
  process.env.TRANSCRIPT_ACCESS_SECRET = "transcript-test-secret";
  const left = hashTranscriptAccessCode("TK-20261227-0329-710D", "J8JL-SV7D");
  const right = hashTranscriptAccessCode("tk-20261227-0329-710d", "j8jlsv7d");
  assert.equal(normalizeTranscriptAccessCode("J8JL-SV7D"), "J8JLSV7D");
  assert.equal(left, right);
});

test("verifica codigo scrypt sem depender do segredo compartilhado", async () => {
  const protocol = "TK-20261227-0329-710D";
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(`${protocol}:ABCD2345`, salt, 32, { N: 16384, r: 8, p: 1 });
  const stored = `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
  assert.equal(await verifyTranscriptAccessCode(protocol, "abcd-2345", stored), true);
  assert.equal(await verifyTranscriptAccessCode(protocol, "ABCD-2346", stored), false);
  assert.equal(await verifyTranscriptAccessCode(protocol, "ABCD-2345", "scrypt$x$y"), false);
});

test("continua aceitando hashes antigos", async () => {
  process.env.TRANSCRIPT_ACCESS_SECRET = "transcript-test-secret";
  const protocol = "TK-20261227-0329-710D";
  const stored = hashTranscriptAccessCode(protocol, "J8JL-SV7D");
  assert.equal(await verifyTranscriptAccessCode(protocol, "J8JLSV7D", stored), true);
  assert.equal(await verifyTranscriptAccessCode(protocol, "J8JLSV7E", stored), false);
});

test("encontra transcript salvo no banco do bot quando o site usa outro banco", async () => {
  process.env.SUPABASE_URL = "https://site-db.invalid";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "site-key";
  process.env.TRANSCRIPT_SUPABASE_URL = "https://bot-db.invalid";
  process.env.TRANSCRIPT_SUPABASE_SERVICE_ROLE_KEY = "bot-key";
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const protocol = (url.searchParams.get("protocol") || "").replace("eq.", "");
    const rows =
      url.host === "bot-db.invalid" &&
      url.pathname.endsWith("/ticket_transcripts") &&
      protocol === "TK-BOT-1"
        ? [{ id: 7, protocol, user_id: "1", created_at: "", updated_at: "" }]
        : [];
    return new Response(JSON.stringify(rows), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const found = await resolveTranscriptAvailability("TK-BOT-1");
    assert.equal(found.reason, "available");
    assert.equal(found.transcript?.id, 7);
    const missing = await resolveTranscriptAvailability("TK-NONE-1");
    assert.equal(missing.reason, "ticket_not_found");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
