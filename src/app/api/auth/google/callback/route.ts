import { NextResponse, type NextRequest } from "next/server";
import {
  AUTH_COOKIE_NAME,
  constantTimeEqual,
  createGoogleSessionToken,
  isAllowedGoogleEmail,
  isGoogleAuthEnabled,
  OAUTH_STATE_COOKIE_NAME,
  verifyOAuthStateCookie,
} from "@/lib/auth";
import {
  exchangeGoogleCodeForIdToken,
  getRequestOrigin,
  sanitizeNextPath,
  verifyGoogleIdToken,
} from "@/lib/googleOAuth";

export const dynamic = "force-dynamic";

function redirectWithClearedState(target: URL): NextResponse {
  const res = NextResponse.redirect(target);
  res.cookies.set(OAUTH_STATE_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: 0,
  });
  return res;
}

export async function GET(request: NextRequest) {
  const origin = getRequestOrigin(request);

  if (!isGoogleAuthEnabled()) {
    return redirectWithClearedState(new URL("/login?error=google_not_configured", origin));
  }

  const url = new URL(request.url);
  const oauthError = url.searchParams.get("error");
  if (oauthError) {
    return redirectWithClearedState(new URL("/login?error=oauth_cancelled", origin));
  }

  const code = url.searchParams.get("code");
  const returnedState = url.searchParams.get("state");
  const rawStateCookie = request.cookies.get(OAUTH_STATE_COOKIE_NAME)?.value;

  const storedState = await verifyOAuthStateCookie(rawStateCookie);
  if (
    !code ||
    !returnedState ||
    !storedState ||
    !constantTimeEqual(returnedState, storedState.state)
  ) {
    return redirectWithClearedState(new URL("/login?error=invalid_state", origin));
  }

  try {
    const clientId = process.env.GOOGLE_CLIENT_ID!.trim();
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET!.trim();

    const { idToken } = await exchangeGoogleCodeForIdToken({
      code,
      clientId,
      clientSecret,
      redirectUri: storedState.redirectUri,
      codeVerifier: storedState.codeVerifier,
    });

    const identity = await verifyGoogleIdToken(idToken, {
      expectedClientId: clientId,
      expectedNonce: storedState.nonce,
    });

    if (!isAllowedGoogleEmail(identity.email)) {
      return redirectWithClearedState(new URL("/login?error=unauthorized_email", origin));
    }

    const sessionToken = await createGoogleSessionToken(identity.email);
    const nextPath = sanitizeNextPath(storedState.next);
    const res = redirectWithClearedState(new URL(nextPath, origin));
    res.cookies.set(AUTH_COOKIE_NAME, sessionToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });
    return res;
  } catch (err) {
    console.error("Google OAuth callback error:", err);
    return redirectWithClearedState(new URL("/login?error=oauth_failed", origin));
  }
}
