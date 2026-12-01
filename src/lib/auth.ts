export const AUTH_COOKIE_NAME = "cently_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function getConfiguredPassword(): string | null {
  const pw = process.env.CENTLY_PASSWORD?.trim();
  return pw && pw.length > 0 ? pw : null;
}

function getSigningSecret(): string {
  const pw = getConfiguredPassword() ?? "cently-dev";
  const key = process.env.TOKEN_ENCRYPTION_KEY?.trim() ?? "";
  return `cently-session-v1:${pw}:${key}`;
}

export function isAuthEnabled(): boolean {
  return getConfiguredPassword() !== null;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return toHex(new Uint8Array(sig));
}

export async function verifyPassword(candidate: string): Promise<boolean> {
  const expected = getConfiguredPassword();
  if (!expected) return true;
  // Hash both sides under a fixed key so length leaks are avoided
  const secret = getSigningSecret();
  const [h1, h2] = await Promise.all([
    hmacSha256Hex(secret, candidate),
    hmacSha256Hex(secret, expected),
  ]);
  return constantTimeEqual(h1, h2);
}

export async function createSessionToken(nowMs = Date.now()): Promise<string> {
  const payload = String(nowMs);
  const sig = await hmacSha256Hex(getSigningSecret(), payload);
  return `${payload}.${sig}`;
}

export async function verifySessionToken(
  token: string | undefined | null,
  nowMs = Date.now()
): Promise<boolean> {
  if (!isAuthEnabled()) return true;
  if (!token || typeof token !== "string") return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [issuedRaw, providedSig] = parts;
  const issuedMs = Number(issuedRaw);
  if (!Number.isFinite(issuedMs) || issuedMs <= 0) return false;
  if (nowMs - issuedMs > SESSION_TTL_MS || issuedMs - nowMs > 60_000) return false;

  const expectedSig = await hmacSha256Hex(getSigningSecret(), issuedRaw);
  return constantTimeEqual(providedSig, expectedSig);
}
