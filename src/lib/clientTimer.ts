export interface PasteSyncEvent {
  id: string;
  expiresAtMs?: number | null;
  serverNowMs?: number;
  remainingViews?: number | null;
  deletedReason?: "ttl" | "views";
}

const SYNC_CHANNEL_NAME = "pastebin-lite-sync";

/**
 * Shared countdown formatter so the main page and paste viewer render
 * identical remaining-time labels down to the second.
 */
export function formatCountdown(ms: number): string {
  if (ms <= 0) return "0s";
  const totalSec = Math.ceil(ms / 1000);
  if (totalSec < 60) return `${totalSec}s`;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hrs < 24) return `${hrs}h ${remMins}m`;
  const days = Math.floor(hrs / 24);
  return `${days}d ${hrs % 24}h`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getTtlBarClass(percent: number): string {
  if (percent <= 15) return "ttl-critical";
  if (percent <= 35) return "ttl-warn";
  return "ttl-safe";
}

/**
 * Broadcasts paste state transitions across same-browser tabs immediately.
 */
export function broadcastPasteEvent(event: PasteSyncEvent): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.postMessage(event);
    channel.close();
  } catch {
    // Ignore environments where BroadcastChannel is restricted.
  }
}

/**
 * Subscribes to instant cross-tab updates for a specific paste ID.
 */
export function subscribePasteEvents(
  id: string,
  onEvent: (event: PasteSyncEvent) => void
): () => void {
  if (typeof BroadcastChannel === "undefined") {
    return () => undefined;
  }
  try {
    const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.onmessage = (msg: MessageEvent<PasteSyncEvent>) => {
      if (msg.data && msg.data.id === id) {
        onEvent(msg.data);
      }
    };
    return () => {
      channel.close();
    };
  } catch {
    return () => undefined;
  }
}

/**
 * Runs a background-resilient tick callback using a dedicated Web Worker
 * (which is not aggressively throttled in hidden browser tabs) alongside
 * visibilitychange, focus, and pageshow event listeners.
 */
export function startBackgroundSafeTimer(
  onTick: () => void,
  intervalMs = 250
): () => void {
  let disposed = false;
  let worker: Worker | null = null;
  let workerUrl: string | null = null;
  let fallbackInterval: ReturnType<typeof setInterval> | null = null;

  const safeTick = () => {
    if (!disposed) {
      onTick();
    }
  };

  if (typeof Worker !== "undefined" && typeof Blob !== "undefined") {
    try {
      const code = `const id = setInterval(() => postMessage(0), ${Math.max(100, intervalMs)}); self.addEventListener('close', () => clearInterval(id));`;
      const blob = new Blob([code], { type: "application/javascript" });
      workerUrl = URL.createObjectURL(blob);
      worker = new Worker(workerUrl);
      worker.onmessage = safeTick;
    } catch {
      fallbackInterval = setInterval(safeTick, intervalMs);
    }
  } else {
    fallbackInterval = setInterval(safeTick, intervalMs);
  }

  const handleWake = () => {
    safeTick();
  };

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleWake);
  }
  if (typeof window !== "undefined") {
    window.addEventListener("focus", handleWake);
    window.addEventListener("pageshow", handleWake);
  }

  safeTick();

  return () => {
    disposed = true;
    if (worker) {
      worker.terminate();
      worker = null;
    }
    if (workerUrl) {
      URL.revokeObjectURL(workerUrl);
      workerUrl = null;
    }
    if (fallbackInterval !== null) {
      clearInterval(fallbackInterval);
      fallbackInterval = null;
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleWake);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", handleWake);
      window.removeEventListener("pageshow", handleWake);
    }
  };
}
