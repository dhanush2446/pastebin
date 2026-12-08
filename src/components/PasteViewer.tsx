"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  broadcastPasteEvent,
  formatBytes,
  formatIntegerSeconds,
  getTtlBarClass,
  resolveClientDeadlineMs,
  startBackgroundSafeTimer,
  subscribePasteEvents,
} from "@/lib/clientTimer";
import { CopyButton } from "./CopyButton";

interface PasteViewerProps {
  id: string;
  content: string;
  remainingViews: number | null;
  expiresAtMs: number | null;
  ttlSeconds: number | null;
  serverNowMs: number;
}

export function PasteViewer({
  id,
  content,
  remainingViews,
  expiresAtMs,
  ttlSeconds,
  serverNowMs,
}: PasteViewerProps) {
  const [activeContent, setActiveContent] = useState<string | null>(content);
  const [liveRemainingViews, setLiveRemainingViews] = useState<number | null>(
    remainingViews
  );
  const [deletedReason, setDeletedReason] = useState<"ttl" | "views" | null>(
    null
  );
  const [wrapLines, setWrapLines] = useState(false);
  const [fontSize, setFontSize] = useState<"sm" | "md" | "lg">("md");
  const [relativeCountdown, setRelativeCountdown] = useState<string | null>(
    null
  );
  const [ttlPercent, setTtlPercent] = useState<number | null>(null);

  const lineCount = useMemo(() => {
    if (!activeContent) return 1;
    return activeContent.length === 0 ? 1 : activeContent.split("\n").length;
  }, [activeContent]);

  const byteSize = useMemo(() => {
    if (!activeContent) return 0;
    return new TextEncoder().encode(activeContent).length;
  }, [activeContent]);

  const expiresIso = useMemo(
    () => (expiresAtMs !== null ? new Date(expiresAtMs).toISOString() : null),
    [expiresAtMs]
  );

  // Broadcast exact server state to any open composer/viewer tabs immediately on mount.
  useEffect(() => {
    broadcastPasteEvent({
      id,
      expiresAtMs,
      serverNowMs,
      remainingViews,
    });
  }, [id, expiresAtMs, serverNowMs, remainingViews]);

  // Live TTL auto-deletion without page refresh (synced to full ttlSeconds duration).
  useEffect(() => {
    if (expiresAtMs === null || activeContent === null) return;

    const initialRemainingMs = expiresAtMs - serverNowMs;
    if (initialRemainingMs <= 0) {
      setTtlPercent(0);
      setActiveContent(null);
      setDeletedReason("ttl");
      broadcastPasteEvent({ id, deletedReason: "ttl" });
      return;
    }

    const totalTtlMs =
      ttlSeconds !== null && ttlSeconds > 0
        ? ttlSeconds * 1000
        : initialRemainingMs;
    const clientDeadlineMs = resolveClientDeadlineMs(expiresAtMs, serverNowMs);
    let cancelled = false;

    const triggerExpiry = () => {
      if (cancelled) return;
      setTtlPercent(0);
      setActiveContent(null);
      setDeletedReason("ttl");
      broadcastPasteEvent({ id, deletedReason: "ttl" });
    };

    const stopTimer = startBackgroundSafeTimer(() => {
      const left = clientDeadlineMs - Date.now();
      if (left <= 0) {
        triggerExpiry();
        return;
      }
      setRelativeCountdown(formatIntegerSeconds(left));
      if (totalTtlMs > 0) {
        setTtlPercent(Math.max(0, Math.min(100, (left / totalTtlMs) * 100)));
      }
    }, 250);

    return () => {
      cancelled = true;
      stopTimer();
    };
  }, [id, expiresAtMs, ttlSeconds, serverNowMs, activeContent]);

  // Live non-consuming status sync (BroadcastChannel + background poll) when views remain.
  useEffect(() => {
    if (
      activeContent === null ||
      remainingViews === null ||
      remainingViews <= 0
    ) {
      return;
    }

    let cancelled = false;

    const unsubscribe = subscribePasteEvents(id, (ev) => {
      if (cancelled) return;
      if (ev.deletedReason === "views") {
        setActiveContent(null);
        setDeletedReason("views");
        return;
      }
      if (typeof ev.remainingViews === "number") {
        setLiveRemainingViews(ev.remainingViews);
      }
    });

    const checkRemoteStatus = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`/api/pastes/${encodeURIComponent(id)}/status`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          available?: boolean;
          remaining_views?: number | null;
        };
        if (cancelled) return;
        if (!data.available) {
          setActiveContent(null);
          setDeletedReason("views");
          return;
        }
        if (typeof data.remaining_views === "number") {
          setLiveRemainingViews(data.remaining_views);
        }
      } catch {
        // Ignore transient network errors during background polling.
      }
    };

    const stopPoll = startBackgroundSafeTimer(() => {
      void checkRemoteStatus();
    }, 2000);

    return () => {
      cancelled = true;
      unsubscribe();
      stopPoll();
    };
  }, [id, remainingViews, activeContent]);

  function handleDownload() {
    if (!activeContent) return;
    const blob = new Blob([activeContent], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `paste-${id}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  if (activeContent === null) {
    return (
      <section className="empty-state glass-reactive" role="status" aria-live="polite">
        <div className="empty-icon-wrap" aria-hidden="true">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="3 6 5 6 21 6" />
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
            <path d="M10 11v6" />
            <path d="M14 11v6" />
            <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
          </svg>
        </div>
        <span className="empty-code">
          {deletedReason === "ttl"
            ? "TTL Expired · Auto-Deleted"
            : "View Limit Reached · Auto-Deleted"}
        </span>
        <h1 className="empty-title">This paste has been deleted</h1>
        <p className="empty-desc">
          {deletedReason === "ttl"
            ? "Its time-to-live (TTL) elapsed, so the content was automatically cleared from view and removed from storage."
            : "Its maximum view count was reached by another viewer, so the content was automatically cleared from view and removed from storage."}
        </p>
        <Link href="/" className="btn btn-primary">
          Create a New Paste
        </Link>
      </section>
    );
  }

  return (
    <div>
      <div className="viewer-header">
        <div className="viewer-id-group">
          <h1 className="viewer-title">Shared Paste</h1>
          <span className="id-pill">ID: {id}</span>
        </div>
      </div>

      <div className="meta-strip">
        <span
          className={`status-badge ${
            liveRemainingViews === 0
              ? "status-badge-warn"
              : liveRemainingViews !== null
                ? "status-badge-ok"
                : ""
          }`}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
          {liveRemainingViews === null
            ? "Unlimited views"
            : liveRemainingViews === 0
              ? "0 views remaining (Final view — purged from storage)"
              : `${liveRemainingViews} ${liveRemainingViews === 1 ? "view" : "views"} remaining`}
          {liveRemainingViews !== null && liveRemainingViews > 0 && (
            <span className="view-pips" aria-hidden="true">
              {Array.from(
                { length: Math.min(liveRemainingViews, 8) },
                (_, idx) => (
                  <span key={idx} className="view-pip" />
                )
              )}
            </span>
          )}
        </span>

        {relativeCountdown && (
          <span className="status-badge timer-badge">
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            Deletes in {relativeCountdown}
          </span>
        )}

        <span className="status-badge">
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" />
          </svg>
          {expiresIso ? `Expires ${expiresIso}` : "Never expires"}
        </span>

        <span className="status-badge">
          {lineCount} {lineCount === 1 ? "line" : "lines"} ·{" "}
          {activeContent.length} chars · {formatBytes(byteSize)}
        </span>
      </div>

      {ttlPercent !== null && (
        <div className="ttl-progress-track" aria-hidden="true">
          <div
            className={`ttl-progress-fill ${getTtlBarClass(ttlPercent)}`}
            style={{ width: `${ttlPercent}%` }}
          />
        </div>
      )}

      <section className="panel glass-reactive">
        <div className="viewer-toolbar">
          <div className="editor-title-group">
            <span className="window-dots" aria-hidden="true">
              <span className="window-dot window-dot-red" />
              <span className="window-dot window-dot-amber" />
              <span className="window-dot window-dot-green" />
            </span>
            <span className="editor-filename">paste-{id}.txt</span>
          </div>

          <div className="viewer-actions">
            <div
              className="segmented-control"
              role="group"
              aria-label="Code font size"
            >
              {(["sm", "md", "lg"] as const).map((sz) => (
                <button
                  key={sz}
                  type="button"
                  className={`segment-btn ${
                    fontSize === sz ? "segment-btn-active" : ""
                  }`}
                  onClick={() => setFontSize(sz)}
                >
                  {sz === "sm" ? "A-" : sz === "md" ? "A" : "A+"}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`btn btn-sm ${wrapLines ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setWrapLines((prev) => !prev)}
            >
              {wrapLines ? "Wrap: On" : "Wrap: Off"}
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleDownload}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                <polyline points="7 10 12 15 17 10" />
                <line x1="12" y1="15" x2="12" y2="3" />
              </svg>
              <span>Download</span>
            </button>

            <CopyButton
              text={activeContent}
              label="Copy Content"
              copiedLabel="Copied"
              size="sm"
            />
          </div>
        </div>

        <div className="viewer-code-wrap">
          {!wrapLines && (
            <div
              className={`viewer-gutter viewer-size-${fontSize}`}
              aria-hidden="true"
            >
              {Array.from({ length: lineCount }, (_, idx) => (
                <span key={idx + 1} className="editor-gutter-line">
                  {idx + 1}
                </span>
              ))}
            </div>
          )}
          <pre
            className={`paste-pre viewer-size-${fontSize} ${wrapLines ? "paste-pre-wrap" : ""}`}
          >
            {activeContent}
          </pre>
        </div>
      </section>
    </div>
  );
}
