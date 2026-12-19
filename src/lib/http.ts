/**
 * Safe JSON fetch wrapper: guards against non-JSON 500/502 HTML bodies,
 * extracts server `error` messages consistently, and forwards AbortSignal.
 */
export async function fetchJson<T = unknown>(
  input: RequestInfo | URL,
  init?: RequestInit & { fallbackError?: string }
): Promise<T> {
  const { fallbackError = "Request failed", ...fetchInit } = init ?? {};
  const res = await fetch(input, fetchInit);
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(
      typeof body === "object" && body && "error" in body && typeof body.error === "string"
        ? body.error
        : `${fallbackError} (HTTP ${res.status})`
    );
  }
  return body;
}
