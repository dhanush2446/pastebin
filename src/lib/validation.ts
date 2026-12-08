export interface ValidatedPasteInput {
  content: string;
  ttlSeconds: number | null;
  maxViews: number | null;
  startTimerOnOpen: boolean;
}

export type ValidationResult =
  | { ok: true; data: ValidatedPasteInput }
  | { ok: false; error: string };

/**
 * Validates the JSON payload for POST /api/pastes.
 */
export function validateCreatePasteBody(body: unknown): ValidationResult {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: "Request body must be a JSON object." };
  }

  const record = body as Record<string, unknown>;

  if (typeof record.content !== "string" || record.content.trim().length === 0) {
    return {
      ok: false,
      error: "Field 'content' is required and must be a non-empty string.",
    };
  }

  let ttlSeconds: number | null = null;
  if ("ttl_seconds" in record && record.ttl_seconds !== undefined) {
    if (
      typeof record.ttl_seconds !== "number" ||
      !Number.isSafeInteger(record.ttl_seconds) ||
      record.ttl_seconds < 1
    ) {
      return {
        ok: false,
        error: "Field 'ttl_seconds' must be an integer greater than or equal to 1.",
      };
    }
    ttlSeconds = record.ttl_seconds;
  }

  let maxViews: number | null = null;
  if ("max_views" in record && record.max_views !== undefined) {
    if (
      typeof record.max_views !== "number" ||
      !Number.isSafeInteger(record.max_views) ||
      record.max_views < 1
    ) {
      return {
        ok: false,
        error: "Field 'max_views' must be an integer greater than or equal to 1.",
      };
    }
    maxViews = record.max_views;
  }

  let startTimerOnOpen = false;
  if (
    "start_timer_on_open" in record &&
    record.start_timer_on_open !== undefined
  ) {
    if (typeof record.start_timer_on_open !== "boolean") {
      return {
        ok: false,
        error: "Field 'start_timer_on_open' must be a boolean.",
      };
    }
    startTimerOnOpen = record.start_timer_on_open;
  }

  return {
    ok: true,
    data: {
      content: record.content,
      ttlSeconds,
      maxViews,
      startTimerOnOpen,
    },
  };
}
