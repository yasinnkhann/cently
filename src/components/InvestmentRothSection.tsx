"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowDownUp,
  ChevronDown,
  ChevronUp,
  Coins,
  Landmark,
  Layers,
  Pencil,
  PieChart,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react";
import { classifyTaxBucket, projectCompoundGrowth } from "@/lib/analyticsCore";
import { formatSecurityTypeLabel, formatShortDate, getLocalIsoDate } from "@/lib/format";
import { fetchJson } from "@/lib/http";
import { useMoney } from "@/components/PrivacyProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import type {
  AccountRecord,
  FinancialGoalRecord,
  InvestmentHoldingRecord,
  InvestmentInsightsSummary,
  InvestmentTransactionRecord,
  RothSettingsRecord,
  TaxBucketKind,
} from "@/types/finance";

interface InvestmentRothSectionProps {
  accounts: AccountRecord[];
  holdings: InvestmentHoldingRecord[];
  investmentTransactions: InvestmentTransactionRecord[];
  rothSettings?: RothSettingsRecord;
  investmentInsights?: InvestmentInsightsSummary;
  goals?: FinancialGoalRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

const TAX_BUCKET_COLORS: Record<TaxBucketKind, string> = {
  tax_free: "bg-emerald-500",
  tax_deferred: "bg-sky-500",
  taxable: "bg-indigo-500",
};

const TAX_BUCKET_BADGES: Record<TaxBucketKind, string> = {
  tax_free: "bg-emerald-50 text-emerald-700 border-emerald-200",
  tax_deferred: "bg-sky-50 text-sky-700 border-sky-200",
  taxable: "bg-indigo-50 text-indigo-700 border-indigo-200",
};

const ASSET_MIX_COLORS: Record<string, string> = {
  ETFs: "bg-indigo-500",
  Stocks: "bg-sky-500",
  "Mutual Funds": "bg-violet-500",
  "Bonds & Fixed Income": "bg-teal-500",
  "Cash & Money Market": "bg-amber-400",
  Crypto: "bg-orange-500",
  Other: "bg-slate-400",
};

export function formatInvestmentTxLabel(tx: Pick<InvestmentTransactionRecord, "name" | "ticker" | "subtype">): string {
  let raw = tx.name.trim();
  let actionPrefix: string | null = null;

  // Handle core money-market sweep noise cleanly
  const isCorePurchase = /^purchase\s+into\s+core\s+account\b/i.test(raw);
  const isCoreRedeem = /^redemption\s+from\s+core\s+account\b/i.test(raw);
  if (isCorePurchase || isCoreRedeem) {
    const labelTicker = tx.ticker || (/\bspaxx\b/i.test(raw) ? "SPAXX" : "");
    return `Core Cash Sweep${labelTicker ? ` (${labelTicker})` : ""} · ${isCorePurchase ? "In" : "Out"}`;
  }

  // Handle ACH verification micro-deposits
  if (/\bschwacctverify\b|\bacctverify\b/i.test(raw)) {
    return "Bank Verification Micro-Deposit";
  }

  // Strip noisy brokerage suffixes and prospectus boilerplate
  raw = raw
    .replace(/\s*\(Cash\)\s*$/i, "")
    .replace(/\s+MORNING\s+TRADE\s*$/i, "")
    .replace(/\s+PROSPECTUS\s+UNDER\s+SEPARATE\s+COVER\b/gi, "")
    .replace(/\s*\([A-Z]{1,6}\)\s*$/g, "")
    .trim();

  // Strip leading ticker if it will already render in the ticker badge
  if (tx.ticker) {
    const escapedTicker = tx.ticker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    raw = raw.replace(new RegExp(`^${escapedTicker}\\s+`, "i"), "").trim();
  }

  // Deduplicate repeated fund names like "FIDELITY 500 INDEX FUND - YOU BOUGHT FIDELITY 500 INDEX FUND"
  const dashIdx = raw.indexOf(" - ");
  if (dashIdx > 0) {
    const prefix = raw.slice(0, dashIdx).trim();
    const suffix = raw.slice(dashIdx + 3).trim();

    if (/^DIVIDEND RECEIVED\b/i.test(suffix)) actionPrefix = "Dividend";
    else if (/^REINVESTMENT\b/i.test(suffix)) actionPrefix = "Reinvest";
    else if (/^YOU BOUGHT\b/i.test(suffix)) actionPrefix = "Bought";
    else if (/^YOU SOLD\b/i.test(suffix)) actionPrefix = "Sold";

    const cleanedSuffix = suffix
      .replace(/^YOU BOUGHT\s*/i, "")
      .replace(/^YOU SOLD\s*/i, "")
      .replace(/^DIVIDEND RECEIVED\s*/i, "")
      .replace(/^REINVESTMENT\s*/i, "")
      .replace(/\s*\([A-Z]{1,6}\)\s*$/g, "")
      .trim();

    if (
      cleanedSuffix.toLowerCase() === prefix.toLowerCase() ||
      cleanedSuffix.toLowerCase().startsWith(prefix.toLowerCase()) ||
      prefix.toLowerCase().startsWith(cleanedSuffix.toLowerCase())
    ) {
      raw = prefix;
    } else if (actionPrefix) {
      raw = prefix;
    }
  }

  raw = raw.replace(/\s+/g, " ").trim();

  if (raw === raw.toUpperCase() && raw.length > 5) {
    raw = raw
      .toLowerCase()
      .replace(/(^|[\s\-/(&])[a-z]/g, (ch) => ch.toUpperCase())
      .replace(/\bIrs\b/g, "IRS")
      .replace(/\bIra\b/g, "IRA")
      .replace(/\bEtf\b/g, "ETF")
      .replace(/\bAch\b/g, "ACH")
      .replace(/\bAtm\b/g, "ATM")
      .replace(/\bSpaxx\b/g, "SPAXX")
      .replace(/\bFxaix\b/g, "FXAIX");
  }

  const label = raw || tx.name;
  return actionPrefix && !label.toLowerCase().startsWith(actionPrefix.toLowerCase())
    ? `${actionPrefix} · ${label}`
    : label;
}

export default function InvestmentRothSection({
  accounts,
  holdings,
  investmentTransactions,
  rothSettings,
  investmentInsights,
  goals = [],
  onRefresh,
  onNotify,
}: InvestmentRothSectionProps) {
  const { formatMoney } = useMoney();
  const confirm = useConfirm();
  const [reservingRothGoal, setReservingRothGoal] = useState(false);

  const visibleInvAccounts = useMemo(
    () => accounts.filter((a) => !a.hidden && a.type === "investment"),
    [accounts]
  );

  const [selectedTaxYear, setSelectedTaxYear] = useState<number>(
    investmentInsights?.activeRothTaxYear ?? new Date().getFullYear()
  );
  const [savingSettings, setSavingSettings] = useState(false);

  // Editable prior contribution basis
  const [editingBasis, setEditingBasis] = useState(false);
  const [basisInput, setBasisInput] = useState(
    String(rothSettings?.priorContributionsBasis ?? 0)
  );

  // Interactive Compound Growth Simulator controls
  const activeTaxSummary = useMemo(() => {
    const years = investmentInsights?.rothTaxYears ?? [];
    return (
      years.find((y) => y.taxYear === selectedTaxYear) ??
      years[0] ??
      null
    );
  }, [investmentInsights, selectedTaxYear]);

  const defaultSimMonthly = useMemo(() => {
    if (activeTaxSummary && activeTaxSummary.suggestedMonthlyPace > 0) {
      return Math.round(activeTaxSummary.suggestedMonthlyPace);
    }
    if (activeTaxSummary) {
      return Math.round(activeTaxSummary.annualLimit / 12);
    }
    return 625;
  }, [activeTaxSummary]);

  const [simMonthly, setSimMonthly] = useState<string>(String(defaultSimMonthly));
  const [simMonthlyTouched, setSimMonthlyTouched] = useState(false);
  const [simReturnPct, setSimReturnPct] = useState<string>(
    String(rothSettings?.expectedReturnPct ?? 8)
  );
  const [simYears, setSimYears] = useState<string>(
    String(rothSettings?.yearsToRetirement ?? 25)
  );

  useEffect(() => {
    setSimReturnPct(String(rothSettings?.expectedReturnPct ?? 8));
    setSimYears(String(rothSettings?.yearsToRetirement ?? 25));
    setBasisInput(String(rothSettings?.priorContributionsBasis ?? 0));
  }, [rothSettings]);

  useEffect(() => {
    if (!simMonthlyTouched) {
      setSimMonthly(String(defaultSimMonthly));
    }
  }, [defaultSimMonthly, simMonthlyTouched]);

  // Manual investment entry form
  const [showAddForm, setShowAddForm] = useState(false);
  const [addAccountId, setAddAccountId] = useState(
    () =>
      visibleInvAccounts.find((a) => classifyTaxBucket(a) === "tax_free")?.id ??
      visibleInvAccounts[0]?.id ??
      ""
  );
  const [addSubtype, setAddSubtype] = useState<"contribution" | "dividend" | "withdrawal">(
    "contribution"
  );
  const [addDate, setAddDate] = useState(() => getLocalIsoDate());
  const [addAmount, setAddAmount] = useState("");
  const [addName, setAddName] = useState("");
  const [addTicker, setAddTicker] = useState("");
  const [addTaxYear, setAddTaxYear] = useState(String(selectedTaxYear));
  const [submittingEntry, setSubmittingEntry] = useState(false);

  // Activity panel & filter (collapsed by default to keep Accounts page compact)
  const [activityExpanded, setActivityExpanded] = useState(false);
  const [activityFilter, setActivityFilter] = useState<
    "all" | "contribution" | "dividend" | "trade"
  >("all");
  const [activitySearch, setActivitySearch] = useState("");
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [updatingTxId, setUpdatingTxId] = useState<string | null>(null);

  const liveGrowthPoints = useMemo(
    () =>
      projectCompoundGrowth({
        currentBalance: investmentInsights?.rothBalance ?? 0,
        monthlyContribution: Math.max(0, Number(simMonthly) || 0),
        annualReturnPct: Math.max(0, Math.min(20, Number(simReturnPct) || 0)),
        years: Math.max(1, Math.min(60, Math.round(Number(simYears) || 25))),
        startYear: investmentInsights?.activeRothTaxYear,
      }),
    [investmentInsights, simMonthly, simReturnPct, simYears]
  );

  const allFilteredInvTxs = useMemo(() => {
    const q = activitySearch.trim().toLowerCase();
    return investmentTransactions.filter((tx) => {
      const t = tx.type.toLowerCase();
      const sub = (tx.subtype ?? "").toLowerCase();
      if (activityFilter === "contribution") {
        const isContrib =
          sub === "contribution" ||
          sub === "deposit" ||
          sub === "withdrawal" ||
          sub === "distribution" ||
          ((t === "cash" || t === "transfer") && !sub.includes("dividend") && !sub.includes("interest"));
        if (!isContrib) return false;
      } else if (activityFilter === "dividend") {
        if (!sub.includes("dividend") && !sub.includes("interest")) return false;
      } else if (activityFilter === "trade") {
        if (t !== "buy" && t !== "sell") return false;
      }

      if (!q) return true;
      return (
        tx.name.toLowerCase().includes(q) ||
        (tx.ticker ?? "").toLowerCase().includes(q) ||
        tx.accountName.toLowerCase().includes(q) ||
        (tx.subtype ?? "").toLowerCase().includes(q)
      );
    });
  }, [investmentTransactions, activityFilter, activitySearch]);

  const filteredInvTxs = useMemo(
    () => (showAllActivity ? allFilteredInvTxs : allFilteredInvTxs.slice(0, 40)),
    [allFilteredInvTxs, showAllActivity]
  );

  if (
    !investmentInsights ||
    (visibleInvAccounts.length === 0 && holdings.length === 0 && investmentTransactions.length === 0)
  ) {
    return null;
  }

  const handleToggleCatchUp50 = async () => {
    setSavingSettings(true);
    try {
      const nextVal = !(rothSettings?.isCatchUp50 ?? false);
      const res = await fetch("/api/roth", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isCatchUp50: nextVal }),
      });
      if (!res.ok) throw new Error("Failed to update age 50+ catch-up setting");
      await onRefresh();
      onNotify(
        nextVal ? "Applied age 50+ Roth catch-up limit" : "Switched to standard IRS Roth limit",
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save setting", "error");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveBasis = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const parsed = Math.max(0, Number(basisInput) || 0);
      const res = await fetch("/api/roth", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ priorContributionsBasis: parsed }),
      });
      if (!res.ok) throw new Error("Failed to save contribution basis");
      setEditingBasis(false);
      await onRefresh();
      onNotify("Updated prior Roth contribution basis", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save basis", "error");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveSimDefaults = async () => {
    setSavingSettings(true);
    try {
      const parsedReturn = simReturnPct.trim() === "" ? 8 : Number(simReturnPct);
      const parsedYears = simYears.trim() === "" ? 25 : Number(simYears);
      if (!Number.isFinite(parsedReturn) || parsedReturn < 0 || parsedReturn > 20) {
        onNotify("Expected return must be between 0% and 20%.", "error");
        setSavingSettings(false);
        return;
      }
      if (!Number.isFinite(parsedYears) || parsedYears < 1 || parsedYears > 60) {
        onNotify("Years to retirement must be between 1 and 60.", "error");
        setSavingSettings(false);
        return;
      }
      const res = await fetch("/api/roth", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          expectedReturnPct: parsedReturn,
          yearsToRetirement: Math.round(parsedYears),
        }),
      });
      if (!res.ok) throw new Error("Failed to save simulator defaults");
      await onRefresh();
      onNotify("Saved compounding projection defaults", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save defaults", "error");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleAddEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAcc = addAccountId || visibleInvAccounts[0]?.id;
    if (!targetAcc) {
      onNotify("Connect an investment account first", "error");
      return;
    }
    setSubmittingEntry(true);
    try {
      await fetchJson("/api/roth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: targetAcc,
          subtype: addSubtype,
          date: addDate,
          amount: Number(addAmount),
          name: addName.trim() || undefined,
          ticker: addTicker.trim() || undefined,
          taxYear: addSubtype === "contribution" ? Number(addTaxYear) : null,
        }),
        fallbackError: "Failed to log investment transaction",
      });
      setShowAddForm(false);
      setAddAmount("");
      setAddName("");
      setAddTicker("");
      await onRefresh();
      onNotify("Logged investment activity", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to log activity", "error");
    } finally {
      setSubmittingEntry(false);
    }
  };

  const handleReassignTaxYear = async (txId: string, nextYear: number) => {
    setUpdatingTxId(txId);
    try {
      const res = await fetch("/api/roth", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: txId, taxYear: nextYear }),
      });
      if (!res.ok) throw new Error("Failed to update tax year");
      await onRefresh();
      onNotify(`Assigned contribution to ${nextYear} tax year`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to update tax year", "error");
    } finally {
      setUpdatingTxId(null);
    }
  };

  const handleDeleteManualTx = async (txId: string, label?: string) => {
    const ok = await confirm({
      title: "Delete investment entry",
      message: `Delete this manual investment entry${label ? ` ("${label}")` : ""}?`,
      confirmLabel: "Delete",
    });
    if (!ok) {
      return;
    }
    setUpdatingTxId(txId);
    try {
      const res = await fetch(`/api/roth?id=${encodeURIComponent(txId)}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete entry");
      await onRefresh();
      onNotify("Deleted manual investment entry", "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Delete failed", "error");
    } finally {
      setUpdatingTxId(null);
    }
  };

  const finalPoint = liveGrowthPoints[liveGrowthPoints.length - 1];
  const milestone10 = liveGrowthPoints.find((p) => p.yearOffset === 10) ?? null;

  return (
    <div className="space-y-6">
      {/* 1. Tax-Free (Roth) vs Taxable Brokerage + Portfolio Asset Mix */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-6 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <Layers className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Tax-Free vs. Taxable Allocation
                </h3>
                <p className="text-[11px] text-slate-500">
                  Separates Roth tax-free growth from taxable brokerage holdings
                </p>
              </div>
            </div>
            <div className="text-right font-mono">
              <div className="text-sm font-bold text-slate-900">
                {formatMoney(investmentInsights.totalInvestments)}
              </div>
              {investmentInsights.totalGainLoss !== null ? (
                <div
                  className={`text-[10px] ${
                    investmentInsights.totalGainLoss >= 0 ? "text-emerald-600" : "text-rose-600"
                  }`}
                >
                  {formatMoney(investmentInsights.totalGainLoss, { signed: true, decimals: 0 })} unrealized vs basis
                </div>
              ) : null}
            </div>
          </div>

          {investmentInsights.taxBuckets.length > 0 ? (
            <>
              <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex">
                {investmentInsights.taxBuckets.map((b) => (
                  <div
                    key={b.bucket}
                    className={`h-full transition-all duration-300 ${TAX_BUCKET_COLORS[b.bucket]}`}
                    style={{ flexGrow: Math.max(0.02, b.pctOfInvestments / 100), flexBasis: 0 }}
                    title={`${b.label}: ${b.pctOfInvestments}%`}
                  />
                ))}
              </div>

              <div className="space-y-2.5">
                {investmentInsights.taxBuckets.map((bucket) => (
                  <div
                    key={bucket.bucket}
                    className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${TAX_BUCKET_COLORS[bucket.bucket]}`}
                        />
                        <span className="text-xs font-semibold text-slate-900">{bucket.label}</span>
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded border ${TAX_BUCKET_BADGES[bucket.bucket]}`}
                        >
                          {bucket.pctOfInvestments}%
                        </span>
                      </div>
                      <span className="font-mono text-xs font-bold text-slate-900">
                        {formatMoney(bucket.balance)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pl-4">
                      <span>
                        {bucket.accounts
                          .map((a) => `${a.name}${a.mask ? ` ••${a.mask}` : ""}`)
                          .join(", ")}
                      </span>
                      {bucket.gainLoss !== null ? (
                        <span
                          className={`font-mono ${
                            bucket.gainLoss >= 0 ? "text-emerald-600" : "text-rose-600"
                          }`}
                        >
                          {formatMoney(bucket.gainLoss, { signed: true, decimals: 0 })} gain/loss
                        </span>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-xs text-slate-500">
              No investment accounts detected yet.
            </p>
          )}
        </div>

        {/* Portfolio Asset Mix */}
        <div className="xl:col-span-6 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                <PieChart className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Portfolio Asset Mix</h3>
                <p className="text-[11px] text-slate-500">
                  Across synced equities, ETFs, funds, and cash sweeps
                </p>
              </div>
            </div>

            <div className="text-right font-mono">
              <div className="text-[10px] font-sans uppercase text-slate-500">Dividends YTD</div>
              <div className="text-sm font-bold text-emerald-700">
                +{formatMoney(investmentInsights.dividendsYtd)}
              </div>
            </div>
          </div>

          {investmentInsights.assetMix.length > 0 ? (
            <>
              <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex">
                {investmentInsights.assetMix.map((slice) => (
                  <div
                    key={slice.assetClass}
                    className={`h-full transition-all duration-300 ${
                      ASSET_MIX_COLORS[slice.assetClass] ?? "bg-slate-400"
                    }`}
                    style={{ flexGrow: Math.max(0.02, slice.pct / 100), flexBasis: 0 }}
                    title={`${slice.assetClass}: ${slice.pct}%`}
                  />
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {investmentInsights.assetMix.map((slice) => (
                  <div
                    key={slice.assetClass}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                          ASSET_MIX_COLORS[slice.assetClass] ?? "bg-slate-400"
                        }`}
                      />
                      <div className="truncate">
                        <div className="font-semibold text-slate-800 truncate">
                          {slice.assetClass}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          {slice.holdingCount} position{slice.holdingCount === 1 ? "" : "s"} • {slice.pct}%
                        </div>
                      </div>
                    </div>
                    <span className="font-mono font-bold text-slate-900 shrink-0">
                      {formatMoney(slice.value, { decimals: 0 })}
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-500">
              Sync your brokerage or add positions to inspect ETF, stock, fund, and money-market cash mix.
            </div>
          )}
        </div>
      </div>

      {/* 2. Roth IRA Command Center (Contribution Limit, Uninvested Cash, Principal vs Earnings, Growth Simulator) */}
      {investmentInsights.hasRothAccount ? (
        <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Roth IRA Contribution Tracker &amp; Growth Planner
                </h3>
                <p className="text-[11px] text-slate-500">
                  IRS contribution room, uninvested core cash alerts, contribution basis &amp; compounding projection
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-600">
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 font-mono">
                    2027 Caps: $7,500 IRA (+$1,100 50+) • $25,500 401(k)
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                {investmentInsights.rothTaxYears.map((yr) => (
                  <button
                    key={yr.taxYear}
                    type="button"
                    onClick={() => {
                      setSelectedTaxYear(yr.taxYear);
                      setAddTaxYear(String(yr.taxYear));
                    }}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                      (activeTaxSummary?.taxYear ?? selectedTaxYear) === yr.taxYear
                        ? "bg-white text-slate-900 font-semibold shadow-2xs"
                        : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    {yr.taxYear}
                    {yr.isPriorYearWindowOpen ? " (Prior Open)" : ""}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={savingSettings}
                onClick={() => void handleToggleCatchUp50()}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border cursor-pointer transition-colors disabled:opacity-50 ${
                  rothSettings?.isCatchUp50
                    ? "bg-emerald-50 text-emerald-700 border-emerald-300"
                    : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                }`}
              >
                {rothSettings?.isCatchUp50 ? "✓ Age 50+ Catch-Up" : "Age 50+ Catch-Up"}
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowAddForm(true);
                  requestAnimationFrame(() =>
                    document
                      .getElementById("inv-add-form")
                      ?.scrollIntoView({ behavior: "smooth", block: "nearest" })
                  );
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Log Entry
              </button>
            </div>
          </div>

          {/* Uninvested Cash Alert */}
          {investmentInsights.rothUninvestedCash >= 100 ? (
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-start gap-2.5 text-amber-950">
                <Sparkles className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold">
                    {formatMoney(investmentInsights.rothUninvestedCash)} uninvested cash in your Roth IRA
                  </div>
                  <div className="text-[11px] text-amber-800 mt-0.5">
                    Currently in settlement/money-market sweep (
                    {investmentInsights.rothUninvestedItems
                      .map((i) => `${i.ticker || i.name}: ${formatMoney(i.value, { decimals: 0 })}`)
                      .join(", ")}
                    ) — ready to invest so it isn&apos;t sitting unallocated.
                  </div>
                </div>
              </div>
            </div>
          ) : investmentInsights.rothUninvestedCash > 0 ? (
            <div className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between text-[11px] text-slate-600">
              <span>
                Core sweep cash in Roth:{" "}
                <strong className="font-mono text-slate-900">
                  {formatMoney(investmentInsights.rothUninvestedCash)}
                </strong>
              </span>
              <span className="text-emerald-700 font-medium">✓ Nearly 100% invested</span>
            </div>
          ) : null}

          {/* 2026 Prior-Year vs Current-Year Dual Contribution Window (Jan 1 – Apr 15) */}
          {(() => {
            const priorOpen = investmentInsights.rothTaxYears.find(
              (y) => y.isPriorYearWindowOpen && y.remainingRoom > 0
            );
            if (!priorOpen) return null;
            return (
              <div className="p-3 rounded-xl bg-indigo-50/80 border border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="text-indigo-950">
                  <strong>{priorOpen.taxYear} Prior-Year Window Open (until {formatShortDate(priorOpen.taxDayDeadline)}):</strong>{" "}
                  <span className="font-mono font-semibold">
                    {formatMoney(priorOpen.remainingRoom, { decimals: 0 })}
                  </span>{" "}
                  remaining before touching your {investmentInsights.activeRothTaxYear}{" "}
                  {formatMoney(
                    investmentInsights.rothTaxYears.find(
                      (y) => y.taxYear === investmentInsights.activeRothTaxYear
                    )?.annualLimit ?? 7500,
                    { decimals: 0 }
                  )}{" "}
                  cap.
                </div>
                {activeTaxSummary?.taxYear !== priorOpen.taxYear ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTaxYear(priorOpen.taxYear);
                      setAddTaxYear(String(priorOpen.taxYear));
                    }}
                    className="px-2.5 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-[11px] font-medium cursor-pointer shrink-0"
                  >
                    Switch to {priorOpen.taxYear}
                  </button>
                ) : null}
              </div>
            );
          })()}

          {/* Annual Contribution Limit Bar + Metrics */}
          {activeTaxSummary ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/90 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    {activeTaxSummary.taxYear} IRS Roth IRA Limit Progress
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Deadline {formatShortDate(activeTaxSummary.taxDayDeadline)} • Standard limit{" "}
                    {formatMoney(activeTaxSummary.standardLimit, { decimals: 0 })}
                    {activeTaxSummary.catchUpAllowance > 0
                      ? ` + ${formatMoney(activeTaxSummary.catchUpAllowance, { decimals: 0 })} catch-up`
                      : ""}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                  {(() => {
                    const existingRothGoal = goals.find(
                      (g) =>
                        g.type === "savings" &&
                        (/\broth\b/i.test(g.name) ||
                          g.name.includes(String(activeTaxSummary.taxYear)))
                    );
                    const monthlyTarget = Math.max(
                      1,
                      Math.round(
                        activeTaxSummary.suggestedMonthlyPace || activeTaxSummary.annualLimit / 12
                      )
                    );
                    if (existingRothGoal) {
                      return (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-sans text-[10px] font-medium">
                          ✓ {formatMoney(existingRothGoal.monthlyContribution, { decimals: 0 })}/mo reserved in Safe to Spend
                        </span>
                      );
                    }
                    if (activeTaxSummary.remainingRoom <= 0) return null;
                    return (
                      <button
                        type="button"
                        disabled={reservingRothGoal}
                        onClick={async () => {
                          setReservingRothGoal(true);
                          try {
                            await fetchJson("/api/goals", {
                              method: "POST",
                              headers: { "Content-Type": "application/json" },
                              body: JSON.stringify({
                                name: `${activeTaxSummary.taxYear} Roth IRA`,
                                type: "savings",
                                targetAmount: activeTaxSummary.annualLimit,
                                currentAmount: activeTaxSummary.contributedYtd,
                                monthlyContribution: monthlyTarget,
                                targetDate: `${activeTaxSummary.taxYear}-12-31`,
                                color: "#10b981",
                              }),
                              fallbackError: "Failed to reserve Roth goal",
                            });
                            await onRefresh();
                            onNotify(
                              `Added ${activeTaxSummary.taxYear} Roth IRA (${formatMoney(monthlyTarget, { decimals: 0 })}/mo) to Goals & Safe to Spend`,
                              "success"
                            );
                          } catch (err) {
                            onNotify(
                              err instanceof Error ? err.message : "Failed to create Roth goal",
                              "error"
                            );
                          } finally {
                            setReservingRothGoal(false);
                          }
                        }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-sans text-[10px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {reservingRothGoal
                          ? "Reserving…"
                          : `Reserve ${formatMoney(monthlyTarget, { decimals: 0 })}/mo in Safe to Spend`}
                      </button>
                    );
                  })()}
                  <span className="font-bold text-slate-900">
                    {formatMoney(activeTaxSummary.contributedYtd, { decimals: 0 })}
                  </span>
                  <span className="text-slate-500">
                    / {formatMoney(activeTaxSummary.annualLimit, { decimals: 0 })}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-sans font-semibold ${
                      activeTaxSummary.overContributionAmount > 0
                        ? "bg-rose-100 text-rose-700"
                        : activeTaxSummary.remainingRoom === 0
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-indigo-50 text-indigo-700"
                    }`}
                  >
                    {activeTaxSummary.overContributionAmount > 0
                      ? `Over by ${formatMoney(activeTaxSummary.overContributionAmount, { decimals: 0 })}`
                      : activeTaxSummary.remainingRoom === 0
                        ? "Maxed Out (100%)"
                        : `${activeTaxSummary.pctOfLimit}% funded`}
                  </span>
                </div>
              </div>

              <div className="h-3 w-full rounded-full bg-slate-200/70 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    activeTaxSummary.overContributionAmount > 0
                      ? "bg-rose-500"
                      : activeTaxSummary.remainingRoom === 0
                        ? "bg-emerald-500"
                        : "bg-indigo-500"
                  }`}
                  style={{ width: `${Math.min(100, activeTaxSummary.pctOfLimit)}%` }}
                />
              </div>

              {activeTaxSummary.overContributionAmount > 0 ? (
                <div className="flex items-center gap-2 text-xs text-rose-700 font-medium">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    Exceeds the {activeTaxSummary.taxYear} IRS cap by{" "}
                    {formatMoney(activeTaxSummary.overContributionAmount)}. Pause recurring contributions or reclassify a Jan–Apr deposit to another tax year below.
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs pt-1">
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                    <div className="text-[10px] uppercase text-slate-500">Remaining Room</div>
                    <div className="font-mono font-bold text-slate-900 text-sm mt-0.5">
                      {formatMoney(activeTaxSummary.remainingRoom, { decimals: 0 })}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                    <div className="text-[10px] uppercase text-slate-500">
                      Pace to Max ({activeTaxSummary.monthsLeftInYear} mo left)
                    </div>
                    <div className="font-mono font-bold text-indigo-700 text-sm mt-0.5">
                      {activeTaxSummary.remainingRoom === 0
                        ? "Done!"
                        : `${formatMoney(activeTaxSummary.suggestedMonthlyPace, { decimals: 0 })}/mo`}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200">
                    <div className="text-[10px] uppercase text-slate-500">Biweekly Paycheck Target</div>
                    <div className="font-mono font-bold text-emerald-700 text-sm mt-0.5">
                      {activeTaxSummary.remainingRoom === 0
                        ? "Done!"
                        : `${formatMoney(activeTaxSummary.suggestedBiweeklyPace, { decimals: 0 })}/pay`}
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {/* Principal Basis vs. Tax-Free Growth + Interactive Growth Simulator */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Left: Principal vs Earnings & Settings */}
            <div className="lg:col-span-5 space-y-3">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90">
                  <div className="text-[10px] uppercase text-slate-500">Current Roth Balance</div>
                  <div className="font-mono text-base font-bold text-slate-900 mt-1">
                    {formatMoney(investmentInsights.rothBalance)}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <div className="text-[10px] uppercase text-emerald-700 font-medium">
                    Est. Tax-Free Growth
                  </div>
                  <div
                    className={`font-mono text-base font-bold mt-1 ${
                      investmentInsights.rothEstimatedEarnings >= 0
                        ? "text-emerald-700"
                        : "text-rose-600"
                    }`}
                  >
                    {formatMoney(investmentInsights.rothEstimatedEarnings, { signed: true })}
                  </div>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-slate-800">
                      Contributions Basis (Penalty-Free Principal)
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Tracked ({formatMoney(investmentInsights.rothTrackedContributions, { decimals: 0 })}) + prior years ({formatMoney(investmentInsights.rothPriorContributionsBasis, { decimals: 0 })})
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingBasis((v) => !v)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 bg-white text-[11px] text-slate-600 hover:text-slate-900 cursor-pointer"
                  >
                    <Pencil className="w-3 h-3" />
                    Prior Basis
                  </button>
                </div>

                {editingBasis ? (
                  <form onSubmit={(e) => void handleSaveBasis(e)} className="flex items-center gap-2 pt-1">
                    <input
                      type="number"
                      min="0"
                      step="100"
                      value={basisInput}
                      onChange={(e) => setBasisInput(e.target.value)}
                      placeholder="Pre-Cently Roth contributions ($)"
                      className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-xs text-slate-900 outline-none"
                    />
                    <button
                      type="submit"
                      disabled={savingSettings}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium cursor-pointer"
                    >
                      Save
                    </button>
                  </form>
                ) : (
                  <div className="font-mono text-sm font-bold text-slate-900">
                    {formatMoney(investmentInsights.rothPrincipalBasis)}
                  </div>
                )}
              </div>

              {/* Controls for Compound Growth Simulator */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-800 flex items-center gap-1.5">
                    <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                    Compounding Assumptions
                  </span>
                  <div className="flex items-center gap-2">
                    {simMonthlyTouched && Number(simMonthly) !== defaultSimMonthly ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSimMonthlyTouched(false);
                          setSimMonthly(String(defaultSimMonthly));
                        }}
                        className="text-[11px] text-slate-500 hover:text-slate-800 cursor-pointer"
                      >
                        Use {formatMoney(defaultSimMonthly, { decimals: 0 })}/mo
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={savingSettings}
                      onClick={() => void handleSaveSimDefaults()}
                      className="inline-flex items-center gap-1 text-[11px] text-indigo-600 hover:text-indigo-800 font-medium cursor-pointer"
                    >
                      <Save className="w-3 h-3" />
                      Save Plan
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Monthly ($)</label>
                    <input
                      type="number"
                      min="0"
                      step="50"
                      value={simMonthly}
                      onChange={(e) => {
                        setSimMonthlyTouched(true);
                        setSimMonthly(e.target.value);
                      }}
                      className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Return %/yr</label>
                    <input
                      type="number"
                      min="0"
                      max="20"
                      step="0.5"
                      value={simReturnPct}
                      onChange={(e) => setSimReturnPct(e.target.value)}
                      className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900 outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-slate-500 mb-1">Years</label>
                    <input
                      type="number"
                      min="1"
                      max="60"
                      value={simYears}
                      onChange={(e) => setSimYears(e.target.value)}
                      className="w-full px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900 outline-none"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Right: SVG Compounding Growth Projection Chart */}
            <div className="lg:col-span-7 p-4 rounded-xl bg-slate-50 border border-slate-200/90 flex flex-col justify-between space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-slate-900">
                    Projected Tax-Free Growth ({simYears} Years @ {simReturnPct}%/yr)
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Contributions ({formatMoney(Number(simMonthly) || 0, { decimals: 0 })}/mo) vs. compounding tax-free earnings
                  </div>
                </div>
                {finalPoint ? (
                  <div className="text-right font-mono">
                    <div className="text-base font-bold text-emerald-700">
                      {formatMoney(finalPoint.balance, { decimals: 0 })}
                    </div>
                    <div className="text-[10px] text-slate-500 font-sans">
                      in {finalPoint.year} ({formatMoney(finalPoint.earnings, { decimals: 0 })} tax-free gain)
                    </div>
                  </div>
                ) : null}
              </div>

              {(() => {
                const maxVal = Math.max(1, finalPoint?.balance ?? 1);
                const sampleStep = Math.max(1, Math.floor(liveGrowthPoints.length / 18));
                const sampled = liveGrowthPoints.filter(
                  (p, idx) => idx === 0 || idx === liveGrowthPoints.length - 1 || idx % sampleStep === 0
                );
                return (
                  <div className="space-y-2">
                    <div className="h-36 flex items-end gap-1 pt-2 px-1">
                      {sampled.map((pt) => {
                        const totalH = Math.max(4, Math.round((pt.balance / maxVal) * 100));
                        const principalPctOfBar =
                          pt.balance > 0 ? Math.round((pt.principal / pt.balance) * 100) : 100;
                        return (
                          <div
                            key={pt.yearOffset}
                            className="flex-1 h-full flex flex-col justify-end group relative"
                            title={`${pt.year}: ${formatMoney(pt.balance, { decimals: 0 })} (Contributions: ${formatMoney(pt.principal, { decimals: 0 })}, Tax-free gain: ${formatMoney(pt.earnings, { decimals: 0 })})`}
                          >
                            <div
                              className="w-full rounded-t overflow-hidden flex flex-col justify-end transition-all"
                              style={{ height: `${totalH}%` }}
                            >
                              <div
                                className="w-full bg-emerald-500/90"
                                style={{ height: `${Math.max(0, 100 - principalPctOfBar)}%` }}
                              />
                              <div
                                className="w-full bg-indigo-500"
                                style={{ height: `${principalPctOfBar}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 border-t border-slate-200 pt-1.5">
                      <span>Now ({liveGrowthPoints[0]?.year})</span>
                      {milestone10 ? (
                        <span>
                          +10yr ({milestone10.year}):{" "}
                          <strong className="text-slate-800">
                            {formatMoney(milestone10.balance, { decimals: 0 })}
                          </strong>
                        </span>
                      ) : null}
                      {finalPoint ? (
                        <span>
                          {finalPoint.year}:{" "}
                          <strong className="text-emerald-700">
                            {formatMoney(finalPoint.balance, { decimals: 0 })}
                          </strong>
                        </span>
                      ) : null}
                    </div>

                    <div className="flex items-center gap-4 text-[10px] text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-xs bg-indigo-500" />
                        Your Contributions &amp; Current Balance
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-xs bg-emerald-500" />
                        Tax-Free Compounding Growth
                      </span>
                    </div>
                  </div>
                );
              })()}
            </div>
          </div>
        </div>
      ) : null}

      {/* 3. Investment Activity & Dividends Feed (Collapsible compact drawer) */}
      <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => setActivityExpanded((v) => !v)}
            className="flex items-center gap-2.5 text-left cursor-pointer group"
          >
            <div className="w-8 h-8 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
              <Coins className="w-4 h-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900 group-hover:text-sky-700 transition-colors">
                  Investment Activity &amp; Dividends
                </h3>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                  {investmentTransactions.length}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Contributions, buys, sells &amp; dividends
                {investmentTransactions[0]
                  ? ` • Latest: ${formatShortDate(investmentTransactions[0].date)} (${formatMoney(
                      Math.abs(investmentTransactions[0].amount)
                    )})`
                  : ""}
              </p>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">
              Dividends: +{formatMoney(investmentInsights.dividendsAllTime)}
            </span>
            {visibleInvAccounts.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowAddForm((v) => !v)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Log
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setActivityExpanded((v) => !v)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/70 text-xs font-medium text-slate-700 cursor-pointer"
            >
              {activityExpanded ? (
                <>
                  Hide <ChevronUp className="w-3.5 h-3.5" />
                </>
              ) : (
                <>
                  Show <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>

        {showAddForm ? (
          <form
            id="inv-add-form"
            onSubmit={(e) => void handleAddEntry(e)}
            className="p-4 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-1 sm:grid-cols-6 gap-3 text-xs"
          >
            <div className="sm:col-span-2">
              <label className="block text-[10px] uppercase text-slate-500 mb-1">Account</label>
              <select
                value={addAccountId}
                onChange={(e) => setAddAccountId(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none"
              >
                {visibleInvAccounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.mask ? `••${a.mask}` : ""}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase text-slate-500 mb-1">Type</label>
              <select
                value={addSubtype}
                onChange={(e) =>
                  setAddSubtype(e.target.value as "contribution" | "dividend" | "withdrawal")
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none"
              >
                <option value="contribution">Contribution</option>
                <option value="dividend">Dividend</option>
                <option value="withdrawal">Withdrawal</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] uppercase text-slate-500 mb-1">Date</label>
              <input
                type="date"
                required
                value={addDate}
                onChange={(e) => setAddDate(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-slate-500 mb-1">Amount ($)</label>
              <input
                type="number"
                required
                min="0.01"
                step="0.01"
                placeholder="500"
                value={addAmount}
                onChange={(e) => setAddAmount(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono text-slate-900 outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] uppercase text-slate-500 mb-1">Tax Year</label>
              <select
                value={addTaxYear}
                disabled={addSubtype !== "contribution"}
                onChange={(e) => setAddTaxYear(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none disabled:opacity-50"
              >
                <option value={String(investmentInsights.activeRothTaxYear)}>
                  {investmentInsights.activeRothTaxYear}
                </option>
                <option value={String(investmentInsights.activeRothTaxYear - 1)}>
                  {investmentInsights.activeRothTaxYear - 1}
                </option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="block text-[10px] uppercase text-slate-500 mb-1">
                Description (optional)
              </label>
              <input
                type="text"
                placeholder="e.g. Fidelity Roth ACH Deposit"
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none"
              />
            </div>
            <div className="sm:col-span-1">
              <label className="block text-[10px] uppercase text-slate-500 mb-1">
                Ticker (opt.)
              </label>
              <input
                type="text"
                placeholder="FXAIX"
                value={addTicker}
                onChange={(e) => setAddTicker(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white font-mono uppercase text-slate-900 outline-none"
              />
            </div>
            <div className="sm:col-span-2 flex items-end justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-600 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingEntry}
                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {submittingEntry ? "Saving..." : "Save Entry"}
              </button>
            </div>
          </form>
        ) : null}

        {activityExpanded ? (
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                {(
                  [
                    ["all", "All"],
                    ["contribution", "Contributions"],
                    ["dividend", "Dividends"],
                    ["trade", "Buys & Sells"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setActivityFilter(val)}
                    className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                      activityFilter === val
                        ? "bg-white text-slate-900 font-semibold shadow-2xs"
                        : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={activitySearch}
                onChange={(e) => setActivitySearch(e.target.value)}
                placeholder="Filter ticker, account, type..."
                className="w-full sm:w-56 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-900 outline-none focus:bg-white focus:border-emerald-400"
              />
            </div>

            {filteredInvTxs.length > 0 ? (
              <>
              <div className="max-h-72 overflow-y-auto overflow-x-auto rounded-xl border border-slate-200/80">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-slate-50 z-10">
                    <tr className="border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                      <th className="py-2 pl-3 pr-2 font-medium">Date</th>
                      <th className="py-2 px-2 font-medium">Activity</th>
                      <th className="py-2 px-2 font-medium">Account</th>
                      <th className="py-2 px-2 font-medium">Type</th>
                      <th className="py-2 px-2 font-medium text-right">Amount</th>
                      <th className="py-2 pl-2 pr-3 font-medium text-right">Tax Yr</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70">
                    {filteredInvTxs.map((tx) => {
                      const isRoth =
                        (tx.accountSubtype ?? "").toLowerCase().includes("roth") ||
                        tx.accountName.toLowerCase().includes("roth");
                      const isContribution =
                        (tx.subtype ?? "").toLowerCase() === "contribution" ||
                        ((tx.type === "cash" || tx.type === "transfer") &&
                          tx.amount < 0 &&
                          !(tx.subtype ?? "").toLowerCase().includes("dividend") &&
                          !(tx.subtype ?? "").toLowerCase().includes("interest"));
                      const effectiveTaxYear = tx.taxYear ?? Number(tx.date.slice(0, 4));
                      const txMonth = Number(tx.date.slice(5, 7));
                      const txDay = Number(tx.date.slice(8, 10));
                      const txYearNum = Number(tx.date.slice(0, 4));
                      const canReassignTaxYear =
                        isRoth &&
                        isContribution &&
                        (txMonth < 4 ||
                          (txMonth === 4 && txDay <= 15) ||
                          (tx.taxYear !== null && tx.taxYear !== txYearNum));
                      const cleanLabel = formatInvestmentTxLabel(tx);

                      return (
                        <tr key={tx.id} className="hover:bg-slate-50/70">
                          <td className="py-1.5 pl-3 pr-2 font-mono text-slate-500 whitespace-nowrap">
                            {formatShortDate(tx.date)}
                          </td>
                          <td className="py-1.5 px-2 max-w-[340px]" title={tx.name}>
                            <div className="flex items-center gap-1.5 truncate">
                              {tx.ticker ? (
                                <span className="font-mono font-semibold text-sky-700 shrink-0">
                                  {tx.ticker}
                                </span>
                              ) : null}
                              <span className="font-medium text-slate-900 truncate">
                                {cleanLabel}
                              </span>
                              {tx.quantity !== 0 && tx.price > 0 ? (
                                <span className="text-[10px] font-mono text-slate-500 shrink-0">
                                  ({Math.abs(tx.quantity).toLocaleString("en-US", {
                                    maximumFractionDigits: 3,
                                  })}{" "}
                                  @ {formatMoney(tx.price)})
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className="py-1.5 px-2 text-slate-600 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1">
                              <Landmark className="w-3 h-3 text-slate-400" />
                              {tx.accountName}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px]">
                              {formatSecurityTypeLabel(tx.subtype || tx.type)}
                            </span>
                          </td>
                          <td
                            className={`py-1.5 px-2 text-right font-mono font-semibold whitespace-nowrap ${
                              tx.amount < 0 ? "text-emerald-700" : "text-slate-900"
                            }`}
                          >
                            {formatMoney(Math.abs(tx.amount))}
                          </td>
                          <td className="py-1.5 pl-2 pr-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              {canReassignTaxYear ? (
                                <select
                                  aria-label={`Tax year for ${tx.name}`}
                                  disabled={updatingTxId === tx.id}
                                  value={effectiveTaxYear}
                                  onChange={(e) =>
                                    void handleReassignTaxYear(tx.id, Number(e.target.value))
                                  }
                                  className="px-1.5 py-0.5 rounded border border-slate-200 bg-slate-50 font-mono text-[11px] text-slate-700 cursor-pointer"
                                >
                                  <option value={txYearNum}>{txYearNum}</option>
                                  <option value={txYearNum - 1}>{txYearNum - 1}</option>
                                </select>
                              ) : isRoth && isContribution ? (
                                <span className="font-mono text-[10px] text-slate-500">
                                  TY {effectiveTaxYear}
                                </span>
                              ) : null}

                              {tx.source === "manual" ? (
                                <button
                                  type="button"
                                  disabled={updatingTxId === tx.id}
                                  onClick={() => void handleDeleteManualTx(tx.id, cleanLabel)}
                                  title="Delete manual entry"
                                  className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {allFilteredInvTxs.length > 40 ? (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAllActivity((prev) => !prev)}
                    className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium cursor-pointer"
                  >
                    {showAllActivity
                      ? "Show fewer"
                      : `Show all ${allFilteredInvTxs.length} events`}
                  </button>
                </div>
              ) : null}
              </>
            ) : (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-center space-y-1 text-xs text-slate-500">
                <ArrowDownUp className="w-4 h-4 text-slate-400 mx-auto" />
                <p>No matching investment events.</p>
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}
