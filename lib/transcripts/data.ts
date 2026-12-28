import type { SupabaseClient } from "@supabase/supabase-js";

const TICKET_TRANSCRIPTS_TABLE = "ticket_transcripts";
const TICKETS_TABLE = "tickets";
const LOOKUP_RETRY_DELAYS_MS = [180, 420];
const PREVIEW_COLUMNS = "id, protocol, user_id, created_at, updated_at";

export type TicketTranscriptRecord = {
  id: number;
  ticket_id: number;
  protocol: string;
  guild_id: string;
  channel_id: string;
  user_id: string;
  closed_by: string;
  transcript_html: string;
  access_code_hash: string;
  created_at: string;
  updated_at: string;
};

export type TicketTranscriptPreview = Pick<
  TicketTranscriptRecord,
  "id" | "protocol" | "user_id" | "created_at" | "updated_at"
>;

export type TicketTranscriptTicket = {
  id: number;
  protocol: string;
  status: string | null;
  transcript_file: string | null;
  closed_at: string | null;
};

export type TranscriptAvailabilityReason =
  | "available"
  | "invalid_protocol"
  | "ticket_not_found"
  | "ticket_still_open"
  | "transcript_missing"
  | "lookup_failed";

export type TranscriptAvailability = {
  reason: TranscriptAvailabilityReason;
  transcript: TicketTranscriptPreview | null;
  ticket: TicketTranscriptTicket | null;
};

function wait(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function normalizeTranscriptProtocol(value: string | null | undefined) {
  let decoded = String(value || "").trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    return null;
  }
  const trimmed = decoded.trim().toUpperCase();
  if (!trimmed || trimmed.length > 80) return null;
  if (!/^TK-[A-Z0-9-]+$/.test(trimmed)) return null;
  return trimmed;
}

async function getLookupClients() {
  const { getSupabaseAdminClientOrThrow, getTranscriptSupabaseClient } = await import(
    "@/lib/supabaseAdmin"
  );
  const clients: SupabaseClient[] = [];
  const transcriptClient = getTranscriptSupabaseClient();
  if (transcriptClient) clients.push(transcriptClient);
  clients.push(getSupabaseAdminClientOrThrow());
  return clients;
}

async function withLookupRetry<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= LOOKUP_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const delay = LOOKUP_RETRY_DELAYS_MS[attempt];
      if (delay) {
        await wait(delay);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Erro ao consultar transcript.");
}

async function findAcrossClients<T extends { id: number }>(
  lookup: (client: SupabaseClient) => Promise<T | null>,
): Promise<T | null> {
  let lastError: unknown = null;

  for (const client of await getLookupClients()) {
    try {
      const found = await withLookupRetry(() => lookup(client));
      if (found?.id) return found;
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError) throw lastError;
  return null;
}

async function getTicketByProtocol(client: SupabaseClient, protocol: string) {
  const result = await client
    .from(TICKETS_TABLE)
    .select("id, protocol, status, transcript_file, closed_at")
    .eq("protocol", protocol)
    .maybeSingle<TicketTranscriptTicket>();

  if (result.error) {
    throw new Error(`Erro ao carregar ticket do transcript: ${result.error.message}`);
  }

  return result.data?.id ? result.data : null;
}

async function findTranscript<T extends { id: number }>(
  client: SupabaseClient,
  protocol: string,
  columns: string,
): Promise<T | null> {
  const result = await client
    .from(TICKET_TRANSCRIPTS_TABLE)
    .select(columns)
    .eq("protocol", protocol)
    .maybeSingle<T>();

  if (result.error) {
    throw new Error(`Erro ao carregar transcript do ticket: ${result.error.message}`);
  }

  if (result.data?.id) return result.data;

  const ticket = await getTicketByProtocol(client, protocol);
  if (!ticket?.id) return null;

  const byTicket = await client
    .from(TICKET_TRANSCRIPTS_TABLE)
    .select(columns)
    .eq("ticket_id", ticket.id)
    .maybeSingle<T>();

  if (byTicket.error) {
    throw new Error(`Erro ao carregar transcript do ticket: ${byTicket.error.message}`);
  }

  return byTicket.data?.id ? byTicket.data : null;
}

export async function getTicketTranscriptByProtocol(
  protocol: string,
): Promise<TicketTranscriptRecord | null> {
  return findAcrossClients((client) =>
    findTranscript<TicketTranscriptRecord>(client, protocol, "*"),
  );
}

export async function getTicketTranscriptPreviewByProtocol(protocol: string) {
  return findAcrossClients((client) =>
    findTranscript<TicketTranscriptPreview>(client, protocol, PREVIEW_COLUMNS),
  );
}

export async function resolveTranscriptAvailability(
  protocol: string | null,
): Promise<TranscriptAvailability> {
  if (!protocol) {
    return {
      reason: "invalid_protocol",
      transcript: null,
      ticket: null,
    };
  }

  try {
    const transcript = await getTicketTranscriptPreviewByProtocol(protocol);
    if (transcript?.id) {
      return {
        reason: "available",
        transcript,
        ticket: null,
      };
    }

    const ticket = await findAcrossClients((client) => getTicketByProtocol(client, protocol));
    if (!ticket?.id) {
      return {
        reason: "ticket_not_found",
        transcript: null,
        ticket: null,
      };
    }

    if (String(ticket.status || "").toLowerCase() !== "closed") {
      return {
        reason: "ticket_still_open",
        transcript: null,
        ticket,
      };
    }

    return {
      reason: "transcript_missing",
      transcript: null,
      ticket,
    };
  } catch (error) {
    console.error("[transcripts] falha ao consultar transcript:", {
      protocol,
      message: error instanceof Error ? error.message : String(error),
    });
    return {
      reason: "lookup_failed",
      transcript: null,
      ticket: null,
    };
  }
}
