import { LandingFrameLines } from "@/components/landing/LandingFrameLines";
import { TranscriptAccessPageClient } from "@/components/transcripts/TranscriptAccessPageClient";
import { getTranscriptSessionFromCookie } from "@/lib/transcripts/access";
import {
  normalizeTranscriptProtocol,
  resolveTranscriptAvailability,
} from "@/lib/transcripts/data";

export const dynamic = "force-dynamic";
export const revalidate = 0;

type TranscriptPageProps = {
  params: Promise<{
    protocol: string;
    accessCode: string;
  }>;
};

export default async function TranscriptPageWithCode({ params }: TranscriptPageProps) {
  const routeParams = await params;
  const normalizedProtocol = normalizeTranscriptProtocol(routeParams.protocol);
  const displayProtocol =
    normalizedProtocol || String(routeParams.protocol || "").trim().toUpperCase() || "TRANSCRIPT";

  const availability = await resolveTranscriptAvailability(normalizedProtocol);
  const session = normalizedProtocol
    ? await getTranscriptSessionFromCookie(normalizedProtocol)
    : null;

  return (
    <main className="relative min-h-screen overflow-x-clip bg-[#040404] text-white">
      <LandingFrameLines />

      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_top,rgba(255,255,255,0.04)_0%,rgba(255,255,255,0.01)_24%,transparent_62%)]"
      />

      <div className="relative mx-auto flex min-h-screen w-full max-w-[1582px] items-center justify-center px-[20px] pt-[88px] pb-[30px] md:px-6 lg:px-8 xl:px-10 2xl:px-[20px]">
        <TranscriptAccessPageClient
          protocol={displayProtocol}
          initialSessionExpiresAt={
            session && availability.transcript?.id
              ? new Date(session.exp).toISOString()
              : null
          }
          initialAccessCode={routeParams.accessCode}
          isUnavailable={!availability.transcript?.id}
          unavailableReason={
            availability.transcript?.id ? "available" : availability.reason
          }
        />
      </div>
    </main>
  );
}
