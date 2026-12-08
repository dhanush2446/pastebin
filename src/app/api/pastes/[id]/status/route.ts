import { NextRequest, NextResponse } from "next/server";
import { storage } from "@/lib/storage";
import { getNowMs } from "@/lib/time";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Non-consuming availability check so open viewer/composer tabs can detect
 * external expiration, first-open timer start, or view-limit exhaustion without incrementing views.
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const nowMs = getNowMs(req.headers);

  try {
    const status = await storage.checkStatus(id, nowMs);
    if (!status.available) {
      return NextResponse.json(
        { available: false },
        { status: 200, headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        available: true,
        remaining_views: status.remainingViews,
        expires_at:
          status.expiresAtMs !== null
            ? new Date(status.expiresAtMs).toISOString()
            : null,
        timer_started: status.timerStarted,
        ttl_seconds: status.ttlSeconds,
        server_now_ms: nowMs,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { available: false },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
