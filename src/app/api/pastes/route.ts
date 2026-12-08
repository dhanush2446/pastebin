import { NextRequest, NextResponse } from "next/server";
import { storage } from "@/lib/storage";
import { getNowMs } from "@/lib/time";
import { getRequestOrigin } from "@/lib/url";
import { validateCreatePasteBody } from "@/lib/validation";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  const validation = validateCreatePasteBody(body);
  if (!validation.ok) {
    return NextResponse.json(
      { error: validation.error },
      { status: 400, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const nowMs = getNowMs(req.headers);
    const created = await storage.create({
      ...validation.data,
      nowMs,
    });
    const origin = getRequestOrigin(req.headers, req.url);
    const url = `${origin}/p/${created.id}`;

    return NextResponse.json(
      { id: created.id, url },
      { status: 201, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json(
      { error: "Failed to persist paste." },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
