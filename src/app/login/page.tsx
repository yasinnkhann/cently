"use client";

import { Suspense, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Lock, Loader2, ShieldCheck, TrendingUp } from "lucide-react";

function LoginForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Incorrect passcode");
        return;
      }
      const next = searchParams.get("next");
      const safeNext = next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
      router.replace(safeNext);
      router.refresh();
    } catch {
      setError("Could not reach server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#080c14] text-slate-100 flex items-center justify-center p-6">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm p-6 rounded-3xl bg-[#111722] border border-slate-800 shadow-2xl space-y-5"
      >
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
            <TrendingUp className="w-5 h-5 text-[#07110d] stroke-[2.5]" />
          </div>
          <h1 className="text-lg font-bold text-white tracking-tight">Unlock Cently</h1>
          <p className="text-xs text-slate-400">
            Enter your personal passcode to access your finances.
          </p>
        </div>

        <div className="space-y-1.5">
          <label className="block text-[11px] uppercase tracking-wider text-slate-400">
            Passcode
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="password"
              required
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter CENTLY_PASSWORD"
              className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-[#0a0f18] border border-slate-700 focus:border-emerald-500 text-sm text-white outline-none"
            />
          </div>
        </div>

        {error ? (
          <div className="px-3 py-2 rounded-lg bg-rose-950/40 border border-rose-500/35 text-xs text-rose-300">
            {error}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting || !password}
          className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#07110d] font-semibold text-sm inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
        >
          {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
          <span>{submitting ? "Unlocking..." : "Unlock Dashboard"}</span>
        </button>
      </form>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#080c14] flex items-center justify-center text-slate-400 text-xs">
          Loading...
        </div>
      }
    >
      <LoginForm />
    </Suspense>
  );
}
