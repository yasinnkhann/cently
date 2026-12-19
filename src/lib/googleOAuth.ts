import crypto from "node:crypto";

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS_ENDPOINT = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

interface GoogleJwk extends crypto.JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

interface JwksCache {
  keys: GoogleJwk[];
  fetchedAt: number;
}

let jwksCache: JwksCache | null = null;
const JWKS_TTL_MS = 60 * 60 * 1000; // 1 hour

export function sanitizeNextPath(next: string | null | undefined): string {
  if (!next || typeof next !== "string") return "/";
  const trimmed = next.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return "/";
  }
  return trimmed;
}

export function getRequestOrigin(request: Request): string {
  const explicit = process.env.NEXT_PUBLIC_APP_URL?.trim() || process.env.APP_URL?.trim();
  if (explicit) return explicit.replace(/\/+$/, "");

  const url = new URL(request.url);
  if (process.env.VERCEL) {
    const forwardedHost = request.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    if (forwardedHost) {
      const isLocal =
        forwardedHost.startsWith("localhost") ||
        forwardedHost.startsWith("127.0.0.1") ||
        forwardedHost.startsWith("[::1]");
      const proto = forwardedProto || (isLocal ? "http" : "https");
      return `${proto}://${forwardedHost}`;
    }
  }
  return url.origin;
}

export function randomBase64Url(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBase64Url(32);
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier, "utf8")
    .digest("base64url");
  return { codeVerifier, codeChallenge };
}

export function buildGoogleAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", params.state);
  url.searchParams.set("nonce", params.nonce);
  url.searchParams.set("code_challenge", params.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

export async function exchangeGoogleCodeForIdToken(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier: string;
}): Promise<{ idToken: string }> {
  const body = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: "authorization_code",
    code_verifier: params.codeVerifier,
  });

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
    cache: "no-store",
  });

  const json = (await res.json()) as {
    id_token?: string;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !json.id_token) {
    throw new Error(json.error_description || json.error || "Google token exchange failed");
  }

  return { idToken: json.id_token };
}

async function fetchGoogleJwks(forceRefresh = false): Promise<GoogleJwk[]> {
  if (!forceRefresh && jwksCache && Date.now() - jwksCache.fetchedAt < JWKS_TTL_MS) {
    return jwksCache.keys;
  }
  const res = await fetch(GOOGLE_JWKS_ENDPOINT, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(`Failed to fetch Google JWKS (${res.status})`);
  }
  const data = (await res.json()) as { keys?: GoogleJwk[] };
  if (!Array.isArray(data.keys) || data.keys.length === 0) {
    throw new Error("Google JWKS response contained no keys");
  }
  jwksCache = { keys: data.keys, fetchedAt: Date.now() };
  return data.keys;
}

function base64UrlToBuffer(input: string): Buffer {
  const padded =
    input.replace(/-/g, "+").replace(/_/g, "/") +
    "=".repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name?: string;
  picture?: string;
}

export async function verifyGoogleIdToken(
  idToken: string,
  options: {
    expectedClientId: string;
    expectedNonce: string;
    nowSec?: number;
    resolveJwk?: (kid: string) => Promise<GoogleJwk | undefined>;
  }
): Promise<VerifiedGoogleIdentity> {
  const parts = idToken.split(".");
  if (parts.length !== 3) {
    throw new Error("Malformed Google ID token");
  }

  const [encodedHeader, encodedPayload, encodedSig] = parts;
  const header = JSON.parse(base64UrlToBuffer(encodedHeader).toString("utf8")) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(base64UrlToBuffer(encodedPayload).toString("utf8")) as {
    iss?: string;
    aud?: string;
    sub?: string;
    email?: string;
    email_verified?: boolean;
    nonce?: string;
    exp?: number;
    iat?: number;
    name?: string;
    picture?: string;
  };

  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("Unsupported Google ID token algorithm");
  }

  let jwk: GoogleJwk | undefined;
  if (options.resolveJwk) {
    jwk = await options.resolveJwk(header.kid);
  } else {
    const keys = await fetchGoogleJwks(false);
    jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      // Refresh once in case Google rotated keys
      const refreshed = await fetchGoogleJwks(true);
      jwk = refreshed.find((k) => k.kid === header.kid);
    }
  }

  if (!jwk) {
    throw new Error("Matching Google signing key not found");
  }

  const publicKey = crypto.createPublicKey({ key: jwk, format: "jwk" });
  const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8");
  const signature = base64UrlToBuffer(encodedSig);
  const sigValid = crypto.verify("sha256", signingInput, publicKey, signature);
  if (!sigValid) {
    throw new Error("Invalid Google ID token signature");
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  if (!payload.iss || !GOOGLE_ISSUERS.has(payload.iss)) {
    throw new Error("Invalid Google ID token issuer");
  }
  if (!payload.aud || !timingSafeEqualStr(payload.aud, options.expectedClientId)) {
    throw new Error("Invalid Google ID token audience");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSec) {
    throw new Error("Google ID token expired");
  }
  if (typeof payload.iat === "number" && payload.iat > nowSec + 300) {
    throw new Error("Google ID token issued in the future");
  }
  if (!payload.nonce || !timingSafeEqualStr(payload.nonce, options.expectedNonce)) {
    throw new Error("Google ID token nonce mismatch");
  }
  if (payload.email_verified !== true) {
    throw new Error("Google account email is not verified");
  }
  if (!payload.email || typeof payload.email !== "string" || !payload.sub) {
    throw new Error("Google ID token missing required identity claims");
  }

  return {
    sub: payload.sub,
    email: payload.email.trim().toLowerCase(),
    emailVerified: true,
    name: payload.name,
    picture: payload.picture,
  };
}
