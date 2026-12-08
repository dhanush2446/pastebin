/**
 * Derives the public request origin (scheme + host) without hardcoded URLs.
 */
export function getRequestOrigin(headers: Headers, requestUrl: string): string {
  const parsedUrl = new URL(requestUrl);
  const forwardedProto = headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  const proto = forwardedProto || parsedUrl.protocol.replace(":", "") || "https";

  const forwardedHost = headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || headers.get("host") || parsedUrl.host;

  return `${proto}://${host}`;
}
