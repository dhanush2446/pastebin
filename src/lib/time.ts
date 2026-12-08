/**
 * Returns the current epoch time in milliseconds.
 * When TEST_MODE=1, honors the `x-test-now-ms` request header for deterministic expiry checks.
 */
export function getNowMs(headers: Headers): number {
  if (process.env.TEST_MODE === "1") {
    const rawHeader = headers.get("x-test-now-ms");
    if (rawHeader !== null && rawHeader.trim() !== "") {
      const parsed = Number(rawHeader);
      if (Number.isFinite(parsed)) {
        return Math.trunc(parsed);
      }
    }
  }
  return Date.now();
}
