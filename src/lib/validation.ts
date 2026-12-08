export interface ValidatedPasteInput {
  content: string;
  ttlSeconds: number | null;
  maxViews: number | null;
  startTimerOnOpen: boolean;
}

export type ValidationResult =
  | { ok: true; data: ValidatedPasteInput }
  | { ok: false; error: string };

function parsePositiveIntField(
  record: Record<string, unknown>,
  field: string
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (!(field in record) || record[field] === undefined) {
    return { ok: true, value: null };
  }
  const value = record[field];
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1
  ) {
    return {
      ok: false,
      error: `Field '${field}' must be an integer greater than or equal to 1.`,
    };
  }
  return { ok: true, value };
}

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

  const ttl = parsePositiveIntField(record, "ttl_seconds");
  if (!ttl.ok) return ttl;

  const maxViews = parsePositiveIntField(record, "max_views");
  if (!maxViews.ok) return maxViews;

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
      ttlSeconds: ttl.value,
      maxViews: maxViews.value,
      startTimerOnOpen,
    },
  };
}
