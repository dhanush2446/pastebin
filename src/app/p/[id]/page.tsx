import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { Navbar } from "@/components/Navbar";
import { PasteViewer } from "@/components/PasteViewer";
import { storage } from "@/lib/storage";
import { getNowMs } from "@/lib/time";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export default async function ViewPastePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const reqHeaders = await headers();
  const nowMs = getNowMs(reqHeaders);

  const paste = await storage.consumeView(id, nowMs);
  if (!paste) {
    notFound();
  }

  return (
    <>
      <Navbar showNewPasteAction />
      <main className="main-content">
        <PasteViewer
          id={id}
          content={paste.content}
          remainingViews={paste.remainingViews}
          expiresAtMs={paste.expiresAtMs}
          ttlSeconds={paste.ttlSeconds}
          serverNowMs={nowMs}
        />
      </main>
    </>
  );
}
