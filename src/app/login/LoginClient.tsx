"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock, Loader2, ShieldCheck, TrendingUp } from "lucide-react";

interface LoginClientProps {
  googleEnabled: boolean;
  passwordEnabled: boolean;
}

const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  unauthorized_email:
    "This Google account isn't authorized for this Cently instance. Sign in with your allowed Google email.",
  oauth_cancelled: "Google sign-in was cancelled. Try again when ready.",
  invalid_state: "Your sign-in session expired. Please try again.",
  oauth_failed: "Google sign-in failed. Please try again in a moment.",
  google_not_configured: "Google sign-in is not configured on this server yet.",
};

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27h-11.3v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12.255 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96h-3.98v3.09C3.515 21.3 7.565 24 12.255 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.525 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62h-3.98a11.86 11.86 0 0 0 0 10.76l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12.255 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C18.205 1.19 15.495 0 12.255 0c-4.69 0-8.74 2.7-10.71 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

export default function LoginClient({
  googleEnabled,
  passwordEnabled,
}: LoginClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [password, setPassword] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [redirectingGoogle, setRedirectingGoogle] = useState(false);

  const next = searchParams.get("next");
  const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const oauthErrorCode = searchParams.get("error");
  const oauthErrorMessage = oauthErrorCode
    ? OAUTH_ERROR_MESSAGES[oauthErrorCode] ?? "Authentication failed. Please try again."
    : null;

  const displayError = formError ?? oauthErrorMessage;

  const googleHref =
    safeNext !== "/"
      ? `/api/auth/google?next=${encodeURIComponent(safeNext)}`
      : "/api/auth/google";

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFormError(data.error || "Incorrect passcode");
        return;
      }
      router.replace(safeNext);
      router.refresh();
    } catch {
      setFormError("Could not reach server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f6f8fc] text-slate-900 flex items-center justify-center p-6">
      <div className="w-full max-w-sm p-6 rounded-3xl bg-white border border-slate-200 shadow-xl shadow-slate-200/70 space-y-5">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/25">
            <TrendingUp className="w-5 h-5 text-white stroke-[2.5]" />
          </div>
          <h1 className="text-lg font-bold text-slate-900 tracking-tight">
            {googleEnabled && !passwordEnabled ? "Sign in to Cently" : "Unlock Cently"}
          </h1>
          <p className="text-xs text-slate-500">
            {googleEnabled && !passwordEnabled
              ? "Sign in with your authorized Google account to access your finances."
              : googleEnabled
                ? "Continue with Google or enter your personal passcode."
                : "Enter your personal passcode to access your finances."}
          </p>
        </div>

        {displayError ? (
          <div role="alert" className="px-3 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 leading-relaxed">
            {displayError}
          </div>
        ) : null}

        {googleEnabled ? (
          <a
            href={googleHref}
            onClick={() => setRedirectingGoogle(true)}
            className="w-full py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 active:bg-slate-100 border border-slate-300 text-slate-800 font-semibold text-sm inline-flex items-center justify-center gap-2.5 shadow-2xs transition-colors"
          >
            {redirectingGoogle ? (
              <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
            ) : (
              <GoogleMark />
            )}
            <span>{redirectingGoogle ? "Redirecting to Google..." : "Continue with Google"}</span>
          </a>
        ) : null}

        {googleEnabled && passwordEnabled ? (
          <div className="relative flex items-center py-0.5">
            <div className="flex-grow border-t border-slate-200" />
            <span className="shrink-0 mx-3 text-[11px] uppercase tracking-wider text-slate-400 font-medium">
              or passcode
            </span>
            <div className="flex-grow border-t border-slate-200" />
          </div>
        ) : null}

        {passwordEnabled ? (
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="cently-passcode" className="block text-[11px] uppercase tracking-wider text-slate-500 font-medium">
                Passcode
              </label>
              <div className="relative">
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  id="cently-passcode"
                  type="password"
                  required
                  autoFocus={!googleEnabled}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter passcode"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:border-emerald-500 focus:bg-white text-sm text-slate-900 placeholder-slate-400 outline-none"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !password}
              className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 shadow-sm shadow-emerald-600/20"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <ShieldCheck className="w-4 h-4" />
              )}
              <span>{submitting ? "Unlocking..." : "Unlock Dashboard"}</span>
            </button>
          </form>
        ) : null}
      </div>
    </div>
  );
}
