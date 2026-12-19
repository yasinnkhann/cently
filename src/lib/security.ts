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

  const fetchSite = input.secFetchSiteHeader?.trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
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

function isBlockedHostnameOrIp(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, "").trim().toLowerCase();
  if (!host) return true;

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host === "metadata.google.internal"
  ) {
    return true;
  }

  // Reject decimal/hex single-number IPv4 representations (e.g. 2130706433, 0x7f000001)
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) {
    return true;
  }

  // IPv4 literal check
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4Match) {
    const octets = ipv4Match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) return true;
    const [a, b] = octets;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true; // Link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // Multicast / reserved
    return false;
  }

  // IPv6 literal check (including mapped IPv4)
  if (host.includes(":")) {
    if (host === "::" || host === "::1") return true;
    if (host.startsWith("fc") || host.startsWith("fd")) return true; // Unique local
    if (host.startsWith("fe8") || host.startsWith("fe9") || host.startsWith("fea") || host.startsWith("feb")) {
      return true; // Link-local fe80::/10
    }
    if (host.startsWith("::ffff:")) {
      const mapped = host.slice("::ffff:".length);
      if (isBlockedHostnameOrIp(mapped)) return true;
      // Hex-encoded mapped IPv4 (e.g. ::ffff:7f00:1)
      if (mapped.includes(":")) return true;
    }
    return false;
  }

  return false;
}

/**
 * Validates outbound alert webhook URLs (HTTPS only, blocks loopback/private/metadata targets).
 */
export function validateWebhookUrl(raw: string): { ok: true; url: string } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Webhook URL is not a valid URL." };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, reason: "Webhook URL must use https://" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: "Webhook URL must not include embedded credentials." };
  }
  if (isBlockedHostnameOrIp(parsed.hostname)) {
    return { ok: false, reason: "Webhook URL cannot point to localhost or a private network address." };
  }

  return { ok: true, url: parsed.toString() };
}

export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const rateBuckets = new Map<string, number[]>();

/**
 * Lightweight sliding-window rate limiter with automatic stale-entry cleanup.
 */
export function checkRateLimit(input: {
  key: string;
  max: number;
  windowMs: number;
  nowMs?: number;
}): { ok: boolean; retryAfterSec: number } {
  const now = input.nowMs ?? Date.now();
  const cutoff = now - input.windowMs;
  const existing = (rateBuckets.get(input.key) ?? []).filter((ts) => ts > cutoff);

  if (existing.length >= input.max) {
    const oldest = existing[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + input.windowMs - now) / 1000));
    rateBuckets.set(input.key, existing);
    return { ok: false, retryAfterSec };
  }

  existing.push(now);
  rateBuckets.set(input.key, existing);

  // Opportunistic cleanup to keep memory bounded
  if (rateBuckets.size > 200) {
    for (const [k, list] of rateBuckets.entries()) {
      const fresh = list.filter((ts) => ts > cutoff);
      if (fresh.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, fresh);
    }
  }

  return { ok: true, retryAfterSec: 0 };
}

export function resetRateLimitsForTests(): void {
  rateBuckets.clear();
}
