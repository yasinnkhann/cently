import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE_NAME, isAuthEnabled, verifySessionToken } from "@/lib/auth";
import { isSameOriginMutationRequest } from "@/lib/security";

const PUBLIC_PATHS = [
  "/login",
  "/manifest.webmanifest",
  "/favicon.ico",
  "/icon.svg",
  "/icon-maskable.svg",
];

function isPublicPath(pathname: string): boolean {
  if (PUBLIC_PATHS.includes(pathname)) return true;
  if (pathname.startsWith("/_next/")) return true;
  if (pathname.startsWith("/api/auth/")) return true;
  // Plaid webhooks verify Plaid's ES256 JWT signature directly
  if (pathname === "/api/plaid/webhook") return true;
  // Vercel Schedules invoke private schedule routes internally
  if (pathname.startsWith("/api/schedules/")) return true;
  return false;
}

function isExternalCallbackPath(pathname: string): boolean {
  // Plaid webhooks verify Plaid's ES256 JWT signature directly
  if (pathname === "/api/plaid/webhook") return true;
  // Vercel Schedules invoke private schedule routes internally
  if (pathname.startsWith("/api/schedules/")) return true;
  return false;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  // Enforce same-origin checks on browser-initiated mutating API requests even when
  // auth is disabled (local dev) and on /api/auth/login + /api/auth/logout.
  if (pathname.startsWith("/api/") && !isExternalCallbackPath(pathname)) {
    const hostHeader = process.env.VERCEL
      ? request.headers.get("x-forwarded-host") || request.headers.get("host")
      : request.headers.get("host") || request.nextUrl.host;
    const originCheck = isSameOriginMutationRequest({
      method: request.method,
      originHeader: request.headers.get("origin"),
      refererHeader: request.headers.get("referer"),
      hostHeader,
      secFetchSiteHeader: request.headers.get("sec-fetch-site"),
    });
    if (!originCheck.ok) {
      return NextResponse.json({ error: originCheck.reason || "Invalid origin" }, { status: 403 });
    }
  }

  if (!isAuthEnabled()) {
    return NextResponse.next();
  }

  if (isPublicPath(pathname)) {
    return NextResponse.next();
  }

  const token = request.cookies.get(AUTH_COOKIE_NAME)?.value;
  const valid = await verifySessionToken(token);
  if (valid) {
    return NextResponse.next();
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const loginUrl = new URL("/login", request.url);
  if (pathname !== "/") {
    loginUrl.searchParams.set("next", pathname);
  }
  return NextResponse.redirect(loginUrl);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
