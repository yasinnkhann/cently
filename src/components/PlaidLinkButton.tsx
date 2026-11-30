"use client";

import { useCallback, useEffect, useState } from "react";
import { usePlaidLink, type PlaidLinkOnSuccessMetadata } from "react-plaid-link";
import { Landmark, Loader2, RefreshCw } from "lucide-react";

interface PlaidLinkButtonProps {
  configured: boolean;
  updateItemId?: string;
  label?: string;
  variant?: "primary" | "secondary" | "warning";
  onSuccess: (summary: { institutionName: string; added: number }) => void;
  onError: (message: string) => void;
  onNeedsSetup?: () => void;
}

export default function PlaidLinkButton({
  configured,
  updateItemId,
  label = "Connect Bank",
  variant = "primary",
  onSuccess,
  onError,
  onNeedsSetup,
}: PlaidLinkButtonProps) {
  const [linkToken, setLinkToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handlePlaidSuccess = useCallback(
    async (publicToken: string, metadata: PlaidLinkOnSuccessMetadata) => {
      setLoading(true);
      try {
        if (updateItemId) {
          // Re-authentication mode: simply re-sync the item
          const syncRes = await fetch("/api/plaid/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ itemId: updateItemId }),
          });
          const syncData = await syncRes.json();
          if (!syncRes.ok) throw new Error(syncData.error || "Sync failed after reconnect");
          const first = syncData.results?.[0];
          onSuccess({
            institutionName: first?.institutionName || metadata.institution?.name || "Bank",
            added: first?.added ?? 0,
          });
        } else {
          const res = await fetch("/api/plaid/exchange-token", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              publicToken,
              institutionId: metadata.institution?.institution_id ?? null,
              institutionName: metadata.institution?.name ?? "Connected Bank",
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Failed to connect bank");
          onSuccess({
            institutionName: data.sync?.institutionName || metadata.institution?.name || "Bank",
            added: data.sync?.added ?? 0,
          });
        }
      } catch (err) {
        onError(err instanceof Error ? err.message : "Bank connection failed");
      } finally {
        setLoading(false);
        setLinkToken(null);
      }
    },
    [updateItemId, onSuccess, onError]
  );

  const { open, ready } = usePlaidLink({
    token: linkToken,
    onSuccess: handlePlaidSuccess,
    onExit: (err) => {
      setLinkToken(null);
      setLoading(false);
      if (err) {
        onError(err.display_message || err.error_message || "Plaid Link closed with an error");
      }
    },
  });

  useEffect(() => {
    if (linkToken && ready) {
      open();
    }
  }, [linkToken, ready, open]);

  const handleClick = async () => {
    if (!configured) {
      if (onNeedsSetup) {
        onNeedsSetup();
      } else {
        onError("Add PLAID_CLIENT_ID and PLAID_SECRET to .env.local first.");
      }
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/plaid/create-link-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updateItemId ? { itemId: updateItemId } : {}),
      });
      const data = await res.json();
      if (!res.ok || !data.linkToken) {
        throw new Error(data.error || "Could not create Plaid Link token");
      }
      // Save for OAuth banks (Chase, BoA, Capital One) returning to /oauth-return
      try {
        sessionStorage.setItem("pocketwatch_plaid_link_token", data.linkToken);
      } catch {
        // Ignore storage errors
      }
      setLinkToken(data.linkToken);
    } catch (err) {
      setLoading(false);
      onError(err instanceof Error ? err.message : "Failed to initialize Plaid Link");
    }
  };

  const styles =
    variant === "primary"
      ? "bg-emerald-500 hover:bg-emerald-400 text-[#07110d] font-semibold shadow-lg shadow-emerald-500/20"
      : variant === "warning"
        ? "bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/40 font-medium"
        : "bg-[#192231] hover:bg-[#222e42] text-slate-100 border border-slate-700/70 font-medium";

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={loading}
      className={`px-3.5 py-2 rounded-lg text-xs inline-flex items-center gap-2 transition-all cursor-pointer disabled:opacity-60 ${styles}`}
    >
      {loading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
      ) : updateItemId ? (
        <RefreshCw className="w-3.5 h-3.5" />
      ) : (
        <Landmark className="w-3.5 h-3.5" />
      )}
      <span>{loading ? "Connecting..." : label}</span>
    </button>
  );
}
