"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { usePlaidLink, type PlaidLinkOnSuccessMetadata } from "react-plaid-link";
import { Loader2 } from "lucide-react";

/**
 * Handles Plaid OAuth redirect returns (required for Chase, Bank of America, Capital One in Production).
 */
export default function OAuthReturnPage() {
  const router = useRouter();
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [redirectUri, setRedirectUri] = useState<string | undefined>(undefined);
  const [status, setStatus] = useState("Completing secure bank login...");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRedirectUri(window.location.href);
    const saved = sessionStorage.getItem("cently_plaid_link_token");
    if (!saved) {
      setError("Missing Plaid session token. Return to Cently and try connecting again.");
      return;
    }
    setLinkToken(saved);
  }, []);

  const onSuccess = useCallback(
    async (publicToken: string, metadata: PlaidLinkOnSuccessMetadata) => {
      const updateItemId = sessionStorage.getItem("cently_plaid_update_item_id");
      setStatus(
        updateItemId
          ? "Reconnecting bank and syncing transactions..."
          : "Encrypting token and syncing transactions..."
      );
      try {
        const res = updateItemId
          ? await fetch("/api/plaid/sync", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ itemId: updateItemId }),
            })
          : await fetch("/api/plaid/exchange-token", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                publicToken,
                institutionId: metadata.institution?.institution_id ?? null,
                institutionName: metadata.institution?.name ?? "Connected Bank",
                accounts: (metadata.accounts ?? []).map((a) => ({
                  mask: a.mask ?? null,
                  type: a.type ?? null,
                  subtype: a.subtype ?? null,
                })),
              }),
            });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 409) {
            sessionStorage.removeItem("cently_plaid_link_token");
            sessionStorage.removeItem("cently_plaid_update_item_id");
          }
          throw new Error(data.error || (updateItemId ? "Reconnect sync failed" : "Exchange failed"));
        }
        sessionStorage.removeItem("cently_plaid_link_token");
        sessionStorage.removeItem("cently_plaid_update_item_id");
        router.replace("/");
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to complete bank connection");
      }
    },
    [router]
  );

  const { open, ready } = usePlaidLink({
    token: linkToken,
    receivedRedirectUri: redirectUri,
    onSuccess,
    onExit: () => {
      sessionStorage.removeItem("cently_plaid_link_token");
      sessionStorage.removeItem("cently_plaid_update_item_id");
      router.replace("/");
    },
  });

  useEffect(() => {
    if (linkToken && ready) {
      open();
    }
  }, [linkToken, ready, open]);

  return (
    <div className="min-h-screen bg-[#f6f8fc] text-slate-900 flex items-center justify-center p-6">
      <div className="max-w-sm w-full p-6 rounded-2xl bg-white border border-slate-200 shadow-lg text-center space-y-3">
        {error ? (
          <>
            <p className="text-sm text-rose-600">{error}</p>
            <button
              type="button"
              onClick={() => router.replace("/")}
              className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs text-slate-800 font-medium cursor-pointer"
            >
              Return to Dashboard
            </button>
          </>
        ) : (
          <>
            <Loader2 className="w-6 h-6 animate-spin text-emerald-600 mx-auto" />
            <p className="text-sm text-slate-600">{status}</p>
          </>
        )}
      </div>
    </div>
  );
}
