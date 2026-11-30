"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  CreditCard,
  KeyRound,
  Landmark,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Wallet,
} from "lucide-react";
import type {
  AccountRecord,
  NetWorthSummary,
  PlaidItemRecord,
  PlaidStatusInfo,
} from "@/types/finance";
import PlaidLinkButton from "@/components/PlaidLinkButton";
import { formatCurrency, formatRelativeTime } from "@/lib/format";

interface AccountsViewProps {
  plaidStatus: PlaidStatusInfo;
  items: PlaidItemRecord[];
  accounts: AccountRecord[];
  netWorth: NetWorthSummary;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export default function AccountsView({
  plaidStatus,
  items,
  accounts,
  netWorth,
  onRefresh,
  onNotify,
}: AccountsViewProps) {
  const [syncingItemId, setSyncingItemId] = useState<string | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);

  const handleSyncItem = async (itemId: string) => {
    setSyncingItemId(itemId);
    try {
      const res = await fetch("/api/plaid/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Sync failed");
      const first = data.results?.[0];
      await onRefresh();
      onNotify(
        first
          ? `Synced ${first.institutionName}: +${first.added} new, ${first.modified} updated`
          : "Sync complete",
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Sync failed", "error");
    } finally {
      setSyncingItemId(null);
    }
  };

  const handleDisconnect = async (item: PlaidItemRecord) => {
    if (!window.confirm(`Disconnect "${item.institutionName}" and remove its synced accounts & transactions?`)) {
      return;
    }
    setDeletingItemId(item.id);
    try {
      const res = await fetch(`/api/plaid/items/${item.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to disconnect");
      await onRefresh();
      onNotify(`Disconnected ${item.institutionName}`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to disconnect", "error");
    } finally {
      setDeletingItemId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Net Worth Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Net Worth</div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              netWorth.netWorth >= 0 ? "text-emerald-400" : "text-rose-400"
            }`}
          >
            {formatCurrency(netWorth.netWorth)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Assets minus credit &amp; loans</div>
        </div>

        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Liquid Cash</div>
          <div className="text-2xl font-bold font-mono text-white mt-1">
            {formatCurrency(netWorth.liquidCash)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Checking &amp; savings accounts</div>
        </div>

        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Credit Card Debt</div>
          <div className="text-2xl font-bold font-mono text-rose-400 mt-1">
            {formatCurrency(netWorth.creditDebt)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Current statement balances</div>
        </div>

        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Plaid Environment</div>
          <div className="flex items-center gap-2 mt-1.5">
            {plaidStatus.configured ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 uppercase">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {plaidStatus.env} Ready
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                <KeyRound className="w-3.5 h-3.5" />
                Keys Needed
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 mt-1.5">
            Tokens AES-256-GCM encrypted in SQLite
          </div>
        </div>
      </div>

      {/* Connected Institutions & Accounts */}
      <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-emerald-400" />
            <h3 className="text-sm font-semibold text-white">Connected Banks &amp; Accounts</h3>
          </div>
          <PlaidLinkButton
            configured={plaidStatus.configured}
            label="Connect Bank via Plaid"
            onSuccess={(s) => {
              void onRefresh();
              onNotify(`Connected ${s.institutionName} (+${s.added} transactions)`, "success");
            }}
            onError={(msg) => onNotify(msg, "error")}
          />
        </div>

        {items.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No banks connected yet. Configure your free Plaid keys below or load Demo Data from the top bar.
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((item) => {
              const itemAccounts = accounts.filter((a) => a.itemId === item.id);
              return (
                <div
                  key={item.id}
                  className="rounded-xl bg-[#0c121d] border border-slate-800/80 overflow-hidden"
                >
                  <div className="px-4 py-3 bg-[#0f1623] border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="font-semibold text-sm text-white">{item.institutionName}</span>
                      {item.isDemo ? (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 text-indigo-300 border border-indigo-500/30">
                          DEMO
                        </span>
                      ) : item.status === "active" ? (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300">
                          Connected
                        </span>
                      ) : (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 inline-flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" />
                          {item.status === "needs_reauth" ? "Reconnect Needed" : "Sync Error"}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500">
                        Synced {formatRelativeTime(item.lastSyncedAt)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {!item.isDemo && item.itemId !== "manual_item" && item.itemId !== "csv_imports_item" ? (
                        item.status === "needs_reauth" ? (
                          <PlaidLinkButton
                            configured={plaidStatus.configured}
                            updateItemId={item.id}
                            label="Re-authenticate"
                            variant="warning"
                            onSuccess={(s) => {
                              void onRefresh();
                              onNotify(`Reconnected ${s.institutionName}`, "success");
                            }}
                            onError={(msg) => onNotify(msg, "error")}
                          />
                        ) : (
                          <button
                            type="button"
                            disabled={syncingItemId === item.id}
                            onClick={() => void handleSyncItem(item.id)}
                            className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${syncingItemId === item.id ? "animate-spin" : ""}`}
                            />
                            <span>Sync</span>
                          </button>
                        )
                      ) : null}

                      <button
                        type="button"
                        disabled={deletingItemId === item.id}
                        onClick={() => void handleDisconnect(item)}
                        className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
                        title="Disconnect & delete local data"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {item.errorMessage ? (
                    <div className="px-4 py-2 bg-rose-950/30 border-b border-rose-500/20 text-xs text-rose-300">
                      {item.errorMessage}
                    </div>
                  ) : null}

                  <div className="divide-y divide-slate-800/60">
                    {itemAccounts.map((acc) => {
                      const isCredit = acc.type === "credit";
                      const utilPct =
                        isCredit && acc.limitAmount && acc.limitAmount > 0
                          ? Math.min(100, (Math.abs(acc.currentBalance) / acc.limitAmount) * 100)
                          : null;
                      return (
                        <div
                          key={acc.id}
                          className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-3">
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                                isCredit
                                  ? "bg-rose-500/15 text-rose-400"
                                  : "bg-emerald-500/15 text-emerald-400"
                              }`}
                            >
                              {isCredit ? (
                                <CreditCard className="w-4 h-4" />
                              ) : (
                                <Wallet className="w-4 h-4" />
                              )}
                            </div>
                            <div>
                              <div className="font-medium text-slate-100">
                                {acc.name}
                                {acc.mask ? (
                                  <span className="text-slate-500 font-mono ml-1.5">••{acc.mask}</span>
                                ) : null}
                              </div>
                              <div className="text-[11px] text-slate-500 capitalize">
                                {acc.subtype || acc.type}
                                {utilPct !== null ? (
                                  <span className="ml-2 font-mono text-slate-400">
                                    • {Math.round(utilPct)}% of {formatCurrency(acc.limitAmount!, { decimals: 0 })} limit
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          </div>

                          <div className="text-right font-mono">
                            <div
                              className={`text-sm font-bold ${
                                isCredit ? "text-rose-300" : "text-white"
                              }`}
                            >
                              {formatCurrency(acc.currentBalance)}
                            </div>
                            {acc.availableBalance !== null && !isCredit ? (
                              <div className="text-[10px] text-slate-500">
                                {formatCurrency(acc.availableBalance)} available
                              </div>
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Step-by-Step Free Plaid Setup Guide */}
      <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-4 text-xs">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-sky-400" />
          <h3 className="text-sm font-semibold text-white">
            Free Personal Plaid Setup (2 Minutes)
          </h3>
        </div>

        <ol className="space-y-2.5 text-slate-300 list-decimal list-inside leading-relaxed">
          <li>
            Create a free developer account at{" "}
            <a
              href="https://dashboard.plaid.com/signup"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sky-400 hover:underline font-medium"
            >
              dashboard.plaid.com
            </a>{" "}
            and open <strong>Developers → Keys</strong>.
          </li>
          <li>
            Paste your <code className="px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300">client_id</code> and{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300">secret</code> into{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300">.env.local</code> inside{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">/Users/YasinKhan/coding/finpulse</code>:
            <pre className="mt-2 p-3 rounded-xl bg-[#090d14] border border-slate-800 font-mono text-[11px] text-slate-200 overflow-x-auto">
{`PLAID_CLIENT_ID=your_client_id_here
PLAID_SECRET=your_sandbox_or_production_secret_here
PLAID_ENV=sandbox   # change to "production" for your real banks`}
            </pre>
          </li>
          <li>
            <strong>Sandbox test:</strong> Restart <code className="px-1.5 py-0.5 rounded bg-slate-800">npm run dev</code>, click{" "}
            <strong>Connect Bank via Plaid</strong>, pick any bank, and sign in with{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300">user_good</code> /{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-800 text-amber-300">pass_good</code>.
          </li>
          <li>
            <strong>Connect your real banks for free:</strong> In Plaid Dashboard, request <strong>Production</strong> access (Plaid&apos;s free Trial plan includes up to 10 live personal bank connections with zero monthly fees). For OAuth banks like Chase or Bank of America, add{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-800 text-sky-300">http://localhost:3001/oauth-return</code> under{" "}
            <strong>Developers → API → Allowed redirect URIs</strong> and set{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-800">PLAID_REDIRECT_URI=http://localhost:3001/oauth-return</code>.
          </li>
        </ol>
      </div>
    </div>
  );
}
