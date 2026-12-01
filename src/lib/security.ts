const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Verifies same-origin guarantees for browser-initiated mutating API requests (CSRF defense-in-depth).
 */
export function isSameOriginMutationRequest(input: {
  method: string;
  originHeader?: string | null;
  refererHeader?: string | null;
  hostHeader?: string | null;
  secFetchSiteHeader?: string | null;
}): { ok: boolean; reason?: string } {
  const method = input.method.toUpperCase();
  if (!MUTATING_METHODS.has(method)) {
    return { ok: true };
  }

  if (input.secFetchSiteHeader && input.secFetchSiteHeader.toLowerCase() === "cross-site") {
    return { ok: false, reason: "Cross-site mutation rejected" };
  }

  const expectedHost = input.hostHeader?.split(",")[0]?.trim().toLowerCase();
  if (!expectedHost) {
    return { ok: true };
  }

  const origin = input.originHeader?.trim();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (originHost !== expectedHost) {
        return { ok: false, reason: "Origin host mismatch" };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "Malformed Origin header" };
    }
  }

  const referer = input.refererHeader?.trim();
  if (referer) {
    try {
      const refHost = new URL(referer).host.toLowerCase();
      if (refHost !== expectedHost) {
        return { ok: false, reason: "Referer host mismatch" };
      }
      return { ok: true };
    } catch {
      return { ok: false, reason: "Malformed Referer header" };
    }
  }

  return { ok: true };
}
