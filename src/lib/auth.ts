export const AUTH_COOKIE_NAME = "cently_session";
export const OAUTH_STATE_COOKIE_NAME = "cently_oauth_state";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export type AuthMode = "google" | "password" | "both" | "none";

export interface SessionInfo {
  valid: boolean;
  provider?: "google" | "password";
  email?: string;
}

function getConfiguredPassword(): string | null {
  const pw = process.env.CENTLY_PASSWORD?.trim();
  return pw && pw.length > 0 ? pw : null;
}

export function getAllowedGoogleEmails(): string[] {
  const raw = process.env.ALLOWED_GOOGLE_EMAILS?.trim();
  if (!raw) return [];
  return raw
    .split(/[,\n;\s]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.length > 3 && e.includes("@"));
}

export function isPasswordAuthEnabled(): boolean {
  return getConfiguredPassword() !== null;
}

/**
 * Google OAuth is enabled ONLY when Client ID, Client Secret, AND at least one
 * explicit allowlisted email in ALLOWED_GOOGLE_EMAILS are configured.
 * This prevents accidentally opening a private finance tracker to any Google account.
 */
export function isGoogleAuthEnabled(): boolean {
  const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
  return Boolean(clientId && clientSecret && getAllowedGoogleEmails().length > 0);
}

export function isAuthEnabled(): boolean {
  return isGoogleAuthEnabled() || isPasswordAuthEnabled();
}

export function getAuthMode(): AuthMode {
  const google = isGoogleAuthEnabled();
  const password = isPasswordAuthEnabled();
  if (google && password) return "both";
  if (google) return "google";
  if (password) return "password";
  return "none";
}

export function isAllowedGoogleEmail(email: string | undefined | null): boolean {
  if (!email || typeof email !== "string") return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  const allowed = getAllowedGoogleEmails();
  return allowed.includes(normalized);
}

function getSigningSecret(): string {
  const explicit = process.env.AUTH_SECRET?.trim();
  if (explicit) return `cently-session-v2:${explicit}`;
  const key = process.env.TOKEN_ENCRYPTION_KEY?.trim() ?? "";
  const googleSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() ?? "";
  const pw = getConfiguredPassword() ?? "cently-dev";
  // Preserve v1 signing derivation when only password auth is configured
  // so existing passcode sessions stay valid seamlessly.
  if (!googleSecret) {
    return `cently-session-v1:${pw}:${key}`;
  }
  return `cently-session-v2:${key}:${googleSecret}:${pw}`;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function utf8ToBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToUtf8(input: string): string | null {
  try {
    const padded =
      input.replace(/-/g, "+").replace(/_/g, "/") +
      "=".repeat((4 - (input.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function constantTimeEqual(a: string, b: string): boolean {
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
  if (!expected) return !isAuthEnabled();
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

export async function createGoogleSessionToken(
  email: string,
  nowMs = Date.now()
): Promise<string> {
  const normalizedEmail = email.trim().toLowerCase();
  const encodedEmail = utf8ToBase64Url(normalizedEmail);
  const payload = `g.${nowMs}.${encodedEmail}`;
  const sig = await hmacSha256Hex(getSigningSecret(), payload);
  return `${payload}.${sig}`;
}

export async function getSessionInfo(
  token: string | undefined | null,
  nowMs = Date.now()
): Promise<SessionInfo> {
  if (!isAuthEnabled()) {
    return { valid: true };
  }
  if (!token || typeof token !== "string") {
    return { valid: false };
  }

  const parts = token.split(".");

  // Google OAuth session token: g.<issuedMs>.<b64url(email)>.<hmac>
  if (parts.length === 4 && parts[0] === "g") {
    if (!isGoogleAuthEnabled()) return { valid: false };
    const [, issuedRaw, encodedEmail, providedSig] = parts;
    const issuedMs = Number(issuedRaw);
    if (!Number.isFinite(issuedMs) || issuedMs <= 0) return { valid: false };
    if (nowMs - issuedMs > SESSION_TTL_MS || issuedMs - nowMs > 60_000) {
      return { valid: false };
    }

    const payload = `g.${issuedRaw}.${encodedEmail}`;
    const expectedSig = await hmacSha256Hex(getSigningSecret(), payload);
    if (!constantTimeEqual(providedSig, expectedSig)) return { valid: false };

    const email = base64UrlToUtf8(encodedEmail);
    if (!email || !isAllowedGoogleEmail(email)) return { valid: false };

    return { valid: true, provider: "google", email };
  }

  // Passcode session token: <issuedMs>.<hmac>
  if (parts.length === 2) {
    if (!isPasswordAuthEnabled()) return { valid: false };
    const [issuedRaw, providedSig] = parts;
    const issuedMs = Number(issuedRaw);
    if (!Number.isFinite(issuedMs) || issuedMs <= 0) return { valid: false };
    if (nowMs - issuedMs > SESSION_TTL_MS || issuedMs - nowMs > 60_000) {
      return { valid: false };
    }

    const expectedSig = await hmacSha256Hex(getSigningSecret(), issuedRaw);
    if (!constantTimeEqual(providedSig, expectedSig)) return { valid: false };

    return { valid: true, provider: "password" };
  }

  return { valid: false };
}

export async function verifySessionToken(
  token: string | undefined | null,
  nowMs = Date.now()
): Promise<boolean> {
  const info = await getSessionInfo(token, nowMs);
  return info.valid;
}

export interface OAuthStateData {
  state: string;
  nonce: string;
  codeVerifier: string;
  next: string;
  redirectUri: string;
  issuedAt: number;
}

export async function signOAuthStateCookie(data: OAuthStateData): Promise<string> {
  const encoded = utf8ToBase64Url(JSON.stringify(data));
  const sig = await hmacSha256Hex(getSigningSecret(), `oauth-state.${encoded}`);
  return `${encoded}.${sig}`;
}

export async function verifyOAuthStateCookie(
  rawCookie: string | undefined | null,
  nowMs = Date.now()
): Promise<OAuthStateData | null> {
  if (!rawCookie || typeof rawCookie !== "string") return null;
  const parts = rawCookie.split(".");
  if (parts.length !== 2) return null;
  const [encoded, providedSig] = parts;
  const expectedSig = await hmacSha256Hex(getSigningSecret(), `oauth-state.${encoded}`);
  if (!constantTimeEqual(providedSig, expectedSig)) return null;

  const decoded = base64UrlToUtf8(encoded);
  if (!decoded) return null;

  try {
    const parsed = JSON.parse(decoded) as Partial<OAuthStateData>;
    if (
      typeof parsed.state !== "string" ||
      typeof parsed.nonce !== "string" ||
      typeof parsed.codeVerifier !== "string" ||
      typeof parsed.next !== "string" ||
      typeof parsed.redirectUri !== "string" ||
      typeof parsed.issuedAt !== "number"
    ) {
      return null;
    }
    if (nowMs - parsed.issuedAt > OAUTH_STATE_TTL_MS || parsed.issuedAt - nowMs > 60_000) {
      return null;
    }
    return parsed as OAuthStateData;
  } catch {
    return null;
  }
}
