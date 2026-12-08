import { NextRequest, NextResponse } from "next/server";
import { storage } from "@/lib/storage";
import { getNowMs } from "@/lib/time";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const nowMs = getNowMs(req.headers);

  try {
    const paste = await storage.consumeView(id, nowMs);
    if (!paste) {
      return NextResponse.json(
        { error: "Paste not found or no longer available." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      );
    }

    return NextResponse.json(
      {
        content: paste.content,
        remaining_views: paste.remainingViews,
        expires_at:
          paste.expiresAtMs !== null
            ? new Date(paste.expiresAtMs).toISOString()
            : null,
      },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to retrieve paste." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
