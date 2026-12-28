import { NextRequest, NextResponse } from "next/server";
import {
  clearTranscriptSessionCookie,
  getTranscriptSessionTtlSeconds,
  normalizeTranscriptAccessCode,
  setTranscriptSessionCookie,
  verifyTranscriptAccessCode,
} from "@/lib/transcripts/access";
import {
  getTicketTranscriptByProtocol,
  normalizeTranscriptProtocol,
} from "@/lib/transcripts/data";
import {
  applyNoStoreHeaders,
  ensureSameOriginJsonMutationRequest,
} from "@/lib/security/http";
import { sanitizeErrorMessage } from "@/lib/security/errors";

type TranscriptRouteParams = {
  params: Promise<{
    protocol: string;
  }>;
};

export async function POST(request: NextRequest, { params }: TranscriptRouteParams) {
  const originGuard = ensureSameOriginJsonMutationRequest(request);
  if (originGuard) {
    return applyNoStoreHeaders(originGuard);
  }

  try {
    const routeParams = await params;
    const protocol = normalizeTranscriptProtocol(routeParams.protocol);

    if (!protocol) {
      return applyNoStoreHeaders(
        NextResponse.json(
          { ok: false, message: "Transcript invalido." },
          { status: 400 },
        ),
      );
    }

    const body = (await request.json().catch(() => null)) as
      | { code?: string }
      | null;
    const code = normalizeTranscriptAccessCode(body?.code);

    if (code.length < 4) {
      return applyNoStoreHeaders(
        NextResponse.json(
          { ok: false, message: "Informe o codigo de acesso do transcript." },
          { status: 400 },
        ),
      );
    }

    const transcript = await getTicketTranscriptByProtocol(protocol);
    if (!transcript) {
      return applyNoStoreHeaders(
        NextResponse.json(
          { ok: false, message: "Transcript nao encontrado." },
          { status: 404 },
        ),
      );
    }

    const isValid = await verifyTranscriptAccessCode(
      transcript.protocol || protocol,
      code,
      transcript.access_code_hash,
    );
    if (!isValid) {
      const response = applyNoStoreHeaders(
        NextResponse.json(
          { ok: false, message: "Codigo invalido." },
          { status: 401 },
        ),
      );
      clearTranscriptSessionCookie(response, request, protocol);
      return response;
    }

    const expiresAtMs = Date.now() + getTranscriptSessionTtlSeconds() * 1000;
    const response = applyNoStoreHeaders(
      NextResponse.json({
        ok: true,
        expiresAt: new Date(expiresAtMs).toISOString(),
      }),
    );

    setTranscriptSessionCookie(response, request, protocol, expiresAtMs);
    return response;
  } catch (error) {
    return applyNoStoreHeaders(
      NextResponse.json(
        {
          ok: false,
          message: sanitizeErrorMessage(
            error,
            "Erro ao validar o codigo do transcript.",
          ),
        },
        { status: 500 },
      ),
    );
  }
}
