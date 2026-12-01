import { NextResponse } from "next/server";
import {
  isGoogleAuthEnabled,
  OAUTH_STATE_COOKIE_NAME,
  signOAuthStateCookie,
} from "@/lib/auth";
import {
  buildGoogleAuthorizeUrl,
  generatePkcePair,
  getRequestOrigin,
  randomBase64Url,
  sanitizeNextPath,
} from "@/lib/googleOAuth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = getRequestOrigin(request);

  if (!isGoogleAuthEnabled()) {
    return NextResponse.redirect(new URL("/login?error=google_not_configured", origin));
  }

  const clientId = process.env.GOOGLE_CLIENT_ID!.trim();
  const url = new URL(request.url);
  const next = sanitizeNextPath(url.searchParams.get("next"));
  const redirectUri = `${origin}/api/auth/google/callback`;

  const state = randomBase64Url(32);
  const nonce = randomBase64Url(32);
  const { codeVerifier, codeChallenge } = generatePkcePair();

  const signedState = await signOAuthStateCookie({
    state,
    nonce,
    codeVerifier,
    next,
    redirectUri,
    issuedAt: Date.now(),
  });

  const authorizeUrl = buildGoogleAuthorizeUrl({
    clientId,
    redirectUri,
    state,
    nonce,
    codeChallenge,
  });

  const res = NextResponse.redirect(authorizeUrl);
  res.cookies.set(OAUTH_STATE_COOKIE_NAME, signedState, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: 10 * 60,
  });
  return res;
}
