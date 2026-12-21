"use client";

import { useCallback, useEffect, useState } from "react";
import { usePlaidLink, type PlaidLinkOnSuccessMetadata } from "react-plaid-link";
import { Landmark, Loader2, RefreshCw } from "lucide-react";
import { fetchJson } from "@/lib/http";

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
          const syncData = await fetchJson<{
            results?: Array<{ institutionName?: string; added?: number }>;
          }>("/api/plaid/sync", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ itemId: updateItemId }),
            fallbackError: "Sync failed after reconnect",
          });
          const first = syncData.results?.[0];
          onSuccess({
            institutionName: first?.institutionName || metadata.institution?.name || "Bank",
            added: first?.added ?? 0,
          });
        } else {
          const data = await fetchJson<{
            sync?: { institutionName?: string; added?: number };
          }>("/api/plaid/exchange-token", {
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
            fallbackError: "Failed to connect bank",
          });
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
      const data = await fetchJson<{ linkToken?: string }>("/api/plaid/create-link-token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(updateItemId ? { itemId: updateItemId } : {}),
        fallbackError: "Could not create Plaid Link token",
      });
      if (!data.linkToken) {
        throw new Error("Could not create Plaid Link token");
      }
      // Save for OAuth banks (Chase, BoA, Capital One) returning to /oauth-return
      try {
        sessionStorage.setItem("cently_plaid_link_token", data.linkToken);
        if (updateItemId) {
          sessionStorage.setItem("cently_plaid_update_item_id", updateItemId);
        } else {
          sessionStorage.removeItem("cently_plaid_update_item_id");
        }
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
      ? "bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow-sm shadow-emerald-600/20"
      : variant === "warning"
        ? "bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-300 font-medium"
        : "bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 font-medium shadow-2xs";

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
