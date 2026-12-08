"use client";

import {
  FormEvent,
  KeyboardEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  formatCountdown,
  startBackgroundSafeTimer,
  subscribePasteEvents,
} from "@/lib/clientTimer";
import { CopyButton } from "./CopyButton";

interface CreatedResult {
  id: string;
  url: string;
  apiUrl: string;
  clientDeadlineMs: number | null;
  totalTtlMs: number | null;
  startTimerOnOpen: boolean;
  maxViews: number | null;
}

const TTL_PRESETS = [
  { label: "Never", value: "" },
  { label: "1m", value: "60" },
  { label: "5m", value: "300" },
  { label: "1h", value: "3600" },
  { label: "24h", value: "86400" },
];

const VIEW_PRESETS = [
  { label: "Unlimited", value: "" },
  { label: "1 (Burn)", value: "1" },
  { label: "3", value: "3" },
  { label: "5", value: "5" },
  { label: "10", value: "10" },
];

const SAMPLE_SNIPPET = `// Ephemeral webhook secret rotation checklist
export async function rotateWebhookSecret(endpointId: string) {
  const nextSecret = crypto.randomUUID();
  await vault.storeTemporary(endpointId, nextSecret, {
    ttlSeconds: 300,
    maxReads: 1,
  });
  return { endpointId, status: "pending_verification" };
}`;

function parseOptionalPositiveInt(
  raw: string,
  fieldLabel: string
): { ok: true; value: number | undefined } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (trimmed === "") {
    return { ok: true, value: undefined };
  }
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) {
    return { ok: false, error: `${fieldLabel} must be an integer >= 1.` };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 1) {
    return { ok: false, error: `${fieldLabel} must be an integer >= 1.` };
  }
  return { ok: true, value: num };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDurationShort(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600 && seconds % 60 === 0) return `${seconds / 60}m`;
  if (seconds < 86400 && seconds % 3600 === 0) return `${seconds / 3600}h`;
  if (seconds % 86400 === 0) return `${seconds / 86400}d`;
  return `${seconds}s`;
}

export function CreatePasteForm() {
  const [content, setContent] = useState("");
  const [ttlInput, setTtlInput] = useState("");
  const [maxViewsInput, setMaxViewsInput] = useState("");
  const [startTimerOnOpen, setStartTimerOnOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CreatedResult | null>(null);
  const [resultExpiredReason, setResultExpiredReason] = useState<
    "ttl" | "views" | null
  >(null);
  const [resultCountdown, setResultCountdown] = useState<string | null>(null);
  const [resultProgressPct, setResultProgressPct] = useState<number | null>(
    null
  );
  const [resultRemainingViews, setResultRemainingViews] = useState<
    number | null
  >(null);

  const gutterRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Auto-expire and synchronize the created paste banner with server & viewer tabs.
  useEffect(() => {
    if (!result || resultExpiredReason !== null) return;

    const cleanups: Array<() => void> = [];

    if (result.clientDeadlineMs !== null) {
      const deadline = result.clientDeadlineMs;
      const totalMs = result.totalTtlMs;
      let cancelled = false;

      const trigger = () => {
        if (cancelled) return;
        setResultExpiredReason("ttl");
        setResultCountdown(null);
        setResultProgressPct(0);
      };

      const stopTimer = startBackgroundSafeTimer(() => {
        const left = deadline - Date.now();
        if (left <= 0) {
          trigger();
          return;
        }
        setResultCountdown(formatCountdown(left));
        if (totalMs && totalMs > 0) {
          setResultProgressPct(
            Math.max(0, Math.min(100, (left / totalMs) * 100))
          );
        }
      }, 250);

      cleanups.push(() => {
        cancelled = true;
        stopTimer();
      });
    }

    let cancelled = false;

    const unsubscribe = subscribePasteEvents(result.id, (ev) => {
      if (cancelled) return;
      if (ev.deletedReason) {
        setResultExpiredReason(ev.deletedReason);
        setResultCountdown(null);
        setResultProgressPct(0);
        return;
      }
      if (typeof ev.remainingViews === "number") {
        setResultRemainingViews(ev.remainingViews);
        if (ev.remainingViews <= 0) {
          setResultExpiredReason("views");
          return;
        }
      }
      if (
        typeof ev.expiresAtMs === "number" &&
        typeof ev.serverNowMs === "number"
      ) {
        const syncedDeadline = Date.now() + (ev.expiresAtMs - ev.serverNowMs);
        setResult((prev) => {
          if (!prev || prev.id !== result.id) return prev;
          if (
            prev.clientDeadlineMs !== null &&
            Math.abs(prev.clientDeadlineMs - syncedDeadline) < 400
          ) {
            return prev;
          }
          return { ...prev, clientDeadlineMs: syncedDeadline };
        });
      }
    });

    cleanups.push(() => {
      cancelled = true;
      unsubscribe();
    });

    const shouldPollStatus =
      result.maxViews !== null ||
      (result.startTimerOnOpen && result.clientDeadlineMs === null);

    if (shouldPollStatus) {
      const poll = async () => {
        if (cancelled) return;
        try {
          const res = await fetch(
            `/api/pastes/${encodeURIComponent(result.id)}/status`,
            { cache: "no-store" }
          );
          if (!res.ok) return;
          const data = (await res.json()) as {
            available?: boolean;
            remaining_views?: number | null;
            expires_at?: string | null;
            timer_started?: boolean;
            server_now_ms?: number;
          };
          if (cancelled) return;
          if (!data.available) {
            setResultExpiredReason(
              result.clientDeadlineMs !== null &&
                Date.now() >= result.clientDeadlineMs
                ? "ttl"
                : "views"
            );
            return;
          }
          if (typeof data.remaining_views === "number") {
            setResultRemainingViews(data.remaining_views);
          }
          if (data.timer_started && data.expires_at) {
            const parsedExpiry = Date.parse(data.expires_at);
            const srvNow =
              typeof data.server_now_ms === "number"
                ? data.server_now_ms
                : Date.now();
            if (Number.isFinite(parsedExpiry)) {
              const syncedDeadline = Date.now() + (parsedExpiry - srvNow);
              setResult((prev) => {
                if (!prev || prev.id !== result.id) return prev;
                if (
                  prev.clientDeadlineMs !== null &&
                  Math.abs(prev.clientDeadlineMs - syncedDeadline) < 400
                ) {
                  return prev;
                }
                return { ...prev, clientDeadlineMs: syncedDeadline };
              });
            }
          }
        } catch {
          // Ignore transient polling failures.
        }
      };

      const stopPoll = startBackgroundSafeTimer(() => {
        void poll();
      }, 2000);

      cleanups.push(() => {
        stopPoll();
      });
    }

    return () => {
      for (const fn of cleanups) fn();
    };
  }, [result, resultExpiredReason]);

  const stats = useMemo(() => {
    const lines = content.length === 0 ? 1 : content.split("\n").length;
    const chars = content.length;
    const bytes = new TextEncoder().encode(content).length;
    return { lines, chars, bytes };
  }, [content]);

  const policyInfo = useMemo(() => {
    const ttl = parseOptionalPositiveInt(ttlInput, "TTL");
    const views = parseOptionalPositiveInt(maxViewsInput, "Max views");
    const ttlVal = ttl.ok ? ttl.value : undefined;
    const viewsVal = views.ok ? views.value : undefined;

    const ttlTimingText = startTimerOnOpen
      ? `starts ${formatDurationShort(ttlVal ?? 0)} countdown when first opened`
      : `expires ${formatDurationShort(ttlVal ?? 0)} after creation`;

    if (!ttlVal && !viewsVal) {
      return {
        tag: "Permanent",
        isBurn: false,
        text: "Persists indefinitely with unlimited views.",
      };
    }
    if (ttlVal && viewsVal) {
      return {
        tag: viewsVal === 1 ? "Burn" : "Dual-Lock",
        isBurn: viewsVal === 1,
        text: `${ttlTimingText} or after ${viewsVal} ${viewsVal === 1 ? "view" : "views"} — whichever triggers first.`,
      };
    }
    if (ttlVal) {
      return {
        tag: startTimerOnOpen ? "Armed TTL" : "Ephemeral",
        isBurn: false,
        text: startTimerOnOpen
          ? `Timer waits until the link is opened, then runs ${formatDurationShort(ttlVal)} continuously on the server.`
          : `Time-locked: automatically expires ${formatDurationShort(ttlVal)} after creation.`,
      };
    }
    if (viewsVal === 1) {
      return {
        tag: "Burn",
        isBurn: true,
        text: "Burn after reading: permanently unavailable after 1 view.",
      };
    }
    return {
      tag: "View-Cap",
      isBurn: false,
      text: `View-capped: unavailable after ${viewsVal} views.`,
    };
  }, [ttlInput, maxViewsInput, startTimerOnOpen]);

  async function submitPaste() {
    setError(null);
    setResult(null);

    if (content.trim().length === 0) {
      setError("Paste content is required and cannot be empty.");
      return;
    }

    const ttlParsed = parseOptionalPositiveInt(ttlInput, "TTL (seconds)");
    if (!ttlParsed.ok) {
      setError(ttlParsed.error);
      return;
    }

    const maxViewsParsed = parseOptionalPositiveInt(
      maxViewsInput,
      "Max views"
    );
    if (!maxViewsParsed.ok) {
      setError(maxViewsParsed.error);
      return;
    }

    const payload: {
      content: string;
      ttl_seconds?: number;
      max_views?: number;
      start_timer_on_open?: boolean;
    } = { content };

    if (ttlParsed.value !== undefined) {
      payload.ttl_seconds = ttlParsed.value;
      if (startTimerOnOpen) {
        payload.start_timer_on_open = true;
      }
    }
    if (maxViewsParsed.value !== undefined) {
      payload.max_views = maxViewsParsed.value;
    }

    setSubmitting(true);
    try {
      const response = await fetch("/api/pastes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await response.json().catch(() => null)) as {
        id?: string;
        url?: string;
        error?: string;
      } | null;

      if (!response.ok || !data?.id || !data?.url) {
        setError(
          data?.error || `Request failed with status ${response.status}.`
        );
        return;
      }

      const parsedUrl = new URL(data.url);
      const apiUrl = `${parsedUrl.origin}/api/pastes/${data.id}`;
      const totalTtlMs =
        ttlParsed.value !== undefined ? ttlParsed.value * 1000 : null;
      const startOnOpenUsed =
        ttlParsed.value !== undefined && startTimerOnOpen;

      let clientDeadlineMs =
        totalTtlMs !== null && !startOnOpenUsed
          ? Date.now() + totalTtlMs
          : null;

      // Sync exact server deadline immediately via non-consuming status endpoint.
      if (totalTtlMs !== null && !startOnOpenUsed) {
        try {
          const statusRes = await fetch(
            `/api/pastes/${encodeURIComponent(data.id)}/status`,
            { cache: "no-store" }
          );
          if (statusRes.ok) {
            const statusData = (await statusRes.json()) as {
              expires_at?: string | null;
              server_now_ms?: number;
            };
            if (statusData.expires_at) {
              const parsedExp = Date.parse(statusData.expires_at);
              const srvNow =
                typeof statusData.server_now_ms === "number"
                  ? statusData.server_now_ms
                  : Date.now();
              if (Number.isFinite(parsedExp)) {
                clientDeadlineMs = Date.now() + (parsedExp - srvNow);
              }
            }
          }
        } catch {
          // Keep fallback deadline if initial sync request fails.
        }
      }

      const maxViews =
        maxViewsParsed.value !== undefined ? maxViewsParsed.value : null;

      setResultExpiredReason(null);
      setResultCountdown(
        clientDeadlineMs !== null
          ? formatCountdown(Math.max(0, clientDeadlineMs - Date.now()))
          : null
      );
      setResultProgressPct(
        clientDeadlineMs !== null && totalTtlMs
          ? Math.max(
              0,
              Math.min(100, ((clientDeadlineMs - Date.now()) / totalTtlMs) * 100)
            )
          : null
      );
      setResultRemainingViews(maxViews);
      setResult({
        id: data.id,
        url: data.url,
        apiUrl,
        clientDeadlineMs,
        totalTtlMs,
        startTimerOnOpen: startOnOpenUsed,
        maxViews,
      });
      setContent("");
      setTtlInput("");
      setMaxViewsInput("");
    } catch {
      setError("Network error while creating paste. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void submitPaste();
  }

  function handleTextareaKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      if (!submitting) {
        void submitPaste();
      }
      return;
    }

    if (e.key === "Tab") {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const nextValue = `${content.slice(0, start)}  ${content.slice(end)}`;
      setContent(nextValue);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  }

  return (
    <div>
      <section className="panel glass-reactive">
        <div className="editor-toolbar">
          <div className="editor-title-group">
            <span className="window-dots" aria-hidden="true">
              <span className="window-dot window-dot-red" />
              <span className="window-dot window-dot-amber" />
              <span className="window-dot window-dot-green" />
            </span>
            <span className="editor-filename">snippet.txt</span>
          </div>

          <div className="editor-meta">
            <span className="editor-stats">
              {stats.lines} {stats.lines === 1 ? "line" : "lines"} ·{" "}
              {stats.chars} chars · {formatBytes(stats.bytes)}
            </span>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setContent(SAMPLE_SNIPPET);
                setError(null);
              }}
            >
              Load Sample
            </button>
            {content.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setContent("");
                  setError(null);
                }}
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {error && (
          <div className="alert alert-error alert-banner" role="alert">
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ flexShrink: 0, marginTop: "2px" }}
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="12" y1="8" x2="12" y2="12" />
              <line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate>
          <div className="editor-body">
            <div ref={gutterRef} className="editor-gutter" aria-hidden="true">
              {Array.from({ length: stats.lines }, (_, idx) => (
                <span key={idx + 1} className="editor-gutter-line">
                  {idx + 1}
                </span>
              ))}
            </div>
            <label htmlFor="paste-content" className="sr-only" hidden>
              Paste Content
            </label>
            <textarea
              ref={textareaRef}
              id="paste-content"
              name="content"
              className="editor-textarea"
              placeholder="Paste arbitrary text, code, logs, or secrets here..."
              value={content}
              onChange={(e) => setContent(e.target.value)}
              onKeyDown={handleTextareaKeyDown}
              onScroll={(e) => {
                if (gutterRef.current) {
                  gutterRef.current.scrollTop = e.currentTarget.scrollTop;
                }
              }}
              spellCheck={false}
              required
            />
          </div>

          <div className="constraints-section">
            <div className="constraint-block glass-reactive">
              <div className="constraint-header">
                <label htmlFor="ttl-seconds" className="constraint-label">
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
                    <circle cx="12" cy="12" r="10" />
                    <polyline points="12 6 12 12 16 14" />
                  </svg>
                  <span>Expiration (TTL seconds)</span>
                </label>
                <span className="constraint-hint">Integer ≥ 1</span>
              </div>

              <div className="preset-row">
                {TTL_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={`preset-pill ${
                      ttlInput.trim() === preset.value
                        ? "preset-pill-active"
                        : ""
                    }`}
                    onClick={() => setTtlInput(preset.value)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <input
                id="ttl-seconds"
                name="ttl_seconds"
                type="number"
                min={1}
                step={1}
                className="input"
                placeholder="Custom seconds (leave blank for never)"
                value={ttlInput}
                onChange={(e) => setTtlInput(e.target.value)}
              />

              <label className="toggle-row">
                <span className="toggle-text">
                  <span className="toggle-title">
                    Start timer when link is first opened
                  </span>
                  <span className="toggle-sub">
                    Armed until first visit, then counts down even if tabs close.
                  </span>
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={startTimerOnOpen}
                  aria-label="Start timer when link is first opened"
                  className={`toggle-switch ${
                    startTimerOnOpen ? "toggle-switch-on" : ""
                  }`}
                  onClick={() => setStartTimerOnOpen((prev) => !prev)}
                >
                  <span className="toggle-knob" />
                </button>
              </label>
            </div>

            <div className="constraint-block glass-reactive">
              <div className="constraint-header">
                <label htmlFor="max-views" className="constraint-label">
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
                    <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                    <circle cx="12" cy="12" r="3" />
                  </svg>
                  <span>Maximum Views</span>
                </label>
                <span className="constraint-hint">Integer ≥ 1</span>
              </div>

              <div className="preset-row">
                {VIEW_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={`preset-pill ${
                      maxViewsInput.trim() === preset.value
                        ? "preset-pill-active"
                        : ""
                    }`}
                    onClick={() => setMaxViewsInput(preset.value)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <input
                id="max-views"
                name="max_views"
                type="number"
                min={1}
                step={1}
                className="input"
                placeholder="Custom view cap (leave blank for unlimited)"
                value={maxViewsInput}
                onChange={(e) => setMaxViewsInput(e.target.value)}
              />
            </div>
          </div>

          <div className="composer-footer">
            <span className="policy-summary">
              <span
                className={`policy-mode-tag ${
                  policyInfo.isBurn ? "policy-mode-burn" : ""
                }`}
              >
                {policyInfo.tag}
              </span>
              <span>{policyInfo.text}</span>
            </span>

            <div className="composer-submit-group">
              <span className="kbd-hint">Ctrl/⌘ + Enter</span>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={submitting}
              >
                {submitting ? "Creating Paste..." : "Create Shareable Paste"}
              </button>
            </div>
          </div>
        </form>
      </section>

      {result && (
        <section
          className={`result-card glass-reactive ${resultExpiredReason ? "result-card-expired" : ""}`}
          role="status"
          aria-live="polite"
        >
          <div className="result-header">
            <div className="result-meta-pills">
              {resultExpiredReason ? (
                <span className="result-badge result-badge-expired">
                  {resultExpiredReason === "ttl"
                    ? `Expired & Auto-Deleted · ID ${result.id}`
                    : `View Limit Reached & Deleted · ID ${result.id}`}
                </span>
              ) : (
                <>
                  <span className="result-badge">
                    <svg
                      width="13"
                      height="13"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.6"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <polyline points="20 6 9 17 4 12" />
                    </svg>
                    Paste Ready · ID {result.id}
                  </span>
                  {result.startTimerOnOpen &&
                    result.clientDeadlineMs === null &&
                    result.totalTtlMs !== null && (
                      <span className="status-badge status-badge-armed">
                        Timer armed · Starts on first open (
                        {formatDurationShort(
                          Math.round(result.totalTtlMs / 1000)
                        )}
                        )
                      </span>
                    )}
                  {resultCountdown && (
                    <span className="status-badge">
                      Deletes in {resultCountdown}
                    </span>
                  )}
                  {resultRemainingViews !== null && (
                    <span className="status-badge">
                      {resultRemainingViews}{" "}
                      {resultRemainingViews === 1 ? "view" : "views"} left
                    </span>
                  )}
                </>
              )}
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setResult(null);
                setResultExpiredReason(null);
              }}
            >
              Dismiss
            </button>
          </div>

          {resultExpiredReason ? (
            <p className="bento-desc">
              {resultExpiredReason === "ttl"
                ? "This paste's TTL elapsed and its content was automatically purged from storage."
                : "This paste reached its maximum view limit and was automatically purged from storage."}
            </p>
          ) : (
            <>
              <div className="result-url-bar">
                <code className="result-url-code">{result.url}</code>
                <CopyButton
                  text={result.url}
                  label="Copy Link"
                  copiedLabel="Link Copied"
                />
                <a href={result.url} className="btn btn-primary btn-sm">
                  Open Paste
                </a>
              </div>

              <div className="curl-snippet">
                <code className="curl-code">curl -s {result.apiUrl}</code>
                <CopyButton
                  text={`curl -s ${result.apiUrl}`}
                  label="Copy curl"
                  copiedLabel="Copied"
                  variant="ghost"
                  size="sm"
                />
              </div>

              {resultProgressPct !== null && (
                <div
                  className="ttl-progress-track ttl-progress-track-compact"
                  aria-hidden="true"
                >
                  <div
                    className={`ttl-progress-fill ${
                      resultProgressPct <= 15
                        ? "ttl-critical"
                        : resultProgressPct <= 35
                          ? "ttl-warn"
                          : "ttl-safe"
                    }`}
                    style={{ width: `${resultProgressPct}%` }}
                  />
                </div>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
