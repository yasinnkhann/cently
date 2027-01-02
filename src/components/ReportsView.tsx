"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowUpRight,
  Award,
  BarChart3,
  Download,
  Flame,
  Hash,
  ListFilter,
  Plus,
  ReceiptText,
  Scale,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Trash2,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import {
  EXPENSE_CATEGORIES,
  getCategoryColor,
  type AccountLiabilityRecord,
  type AccountRecord,
  type AllocationOverrideRecord,
  type AnnualReportSummary,
  type BudgetBucket,
  type CategoryName,
  type CustomCategoryRecord,
  type EmergencyFundSummary,
  type FinancialGoalRecord,
  type FireProgressSummary,
  type FutureCashFlowForecast,
  type InvestmentTransactionRecord,
  type ManualAssetRecord,
  type MerchantInsightRecord,
  type MonthlySummary,
  type NeedsWantsSavingsSummary,
  type NetWorthSummary,
  type PlannedEventRecord,
  type RecurringStream,
  type SafeToSpendSummary,
  type SpendingAnomalyRecord,
  type TaxPrepSummary,
  type TransactionRecord,
} from "@/types/finance";
import {
  classifyBudgetBucket,
  computeNeedsWantsSavings,
  computePeriodInvestmentFlows,
} from "@/lib/analyticsCore";
import { projectFutureCashFlow } from "@/lib/futureForecast";
import { escapeCsvCell, formatShortDate, getLocalIsoDate } from "@/lib/format";
import { fetchJson } from "@/lib/http";
import { useMoney } from "@/components/PrivacyProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import { FutureCashFlowChart } from "@/components/Charts";
import ModalOverlay from "@/components/ModalOverlay";
import WhatIfSimulator from "@/components/WhatIfSimulator";

interface ReportsViewProps {
  annualReports: AnnualReportSummary[];
  merchantInsights: MerchantInsightRecord[];
  transactions: TransactionRecord[];
  accounts?: AccountRecord[];
  investmentTransactions?: InvestmentTransactionRecord[];
  customCategories: CustomCategoryRecord[];
  expenseCategories?: CategoryName[];
  allocationOverrides?: AllocationOverrideRecord[];
  emergencyRunway?: EmergencyFundSummary;
  selectedMonthLabel?: string;
  monthNeedsWantsSavings?: NeedsWantsSavingsSummary;
  taxPrep?: TaxPrepSummary[];
  spendingAnomalies?: SpendingAnomalyRecord[];
  fireProgress?: FireProgressSummary;
  futureForecast?: FutureCashFlowForecast;
  plannedEvents?: PlannedEventRecord[];
  netWorth?: NetWorthSummary;
  goals?: FinancialGoalRecord[];
  manualAssets?: ManualAssetRecord[];
  safeToSpend?: SafeToSpendSummary;
  liabilities?: AccountLiabilityRecord[];
  recurringExpenses?: RecurringStream[];
  recurringIncome?: RecurringStream[];
  monthlyHistory?: MonthlySummary[];
  onRefresh?: () => Promise<void>;
  onNotify?: (msg: string, type?: "success" | "error" | "info") => void;
  onJumpToTag: (tag: string) => void;
  onInspectMerchant: (merchantName: string) => void;
}

export default function ReportsView({
  annualReports,
  merchantInsights,
  transactions,
  accounts = [],
  investmentTransactions = [],
  customCategories,
  expenseCategories,
  allocationOverrides = [],
  emergencyRunway,
  selectedMonthLabel,
  monthNeedsWantsSavings,
  taxPrep = [],
  spendingAnomalies = [],
  fireProgress,
  futureForecast,
  plannedEvents = [],
  netWorth,
  goals = [],
  manualAssets = [],
  safeToSpend,
  liabilities = [],
  recurringExpenses = [],
  recurringIncome = [],
  monthlyHistory = [],
  onRefresh,
  onNotify,
  onJumpToTag,
  onInspectMerchant,
}: ReportsViewProps) {
  const { formatMoney: formatCurrency } = useMoney();
  const confirm = useConfirm();
  const [selectedYear, setSelectedYear] = useState<string>(
    annualReports.find((r) => r.monthsActive > 0)?.year ??
      annualReports[0]?.year ??
      String(new Date().getFullYear())
  );
  const [splitScope, setSplitScope] = useState<"month" | "annual">("annual");
  const [showRulesModal, setShowRulesModal] = useState(false);
  const [savingRuleKey, setSavingRuleKey] = useState<string | null>(null);
  const [newRuleMerchantPick, setNewRuleMerchantPick] = useState<string>("");
  const [newRuleCustomMerchant, setNewRuleCustomMerchant] = useState<string>("");
  const [newRuleBucket, setNewRuleBucket] = useState<BudgetBucket>("needs");
  const [forecastHorizon, setForecastHorizon] = useState<12 | 24>(24);
  const [extraDebtStr, setExtraDebtStr] = useState("0");
  const [showAddEvent, setShowAddEvent] = useState(false);
  const [evtName, setEvtName] = useState("");
  const [evtKind, setEvtKind] = useState<"income" | "expense">("income");
  const [evtCadence, setEvtCadence] = useState<"one_time" | "monthly">("one_time");
  const [evtAmount, setEvtAmount] = useState("");
  const [evtDate, setEvtDate] = useState(() => getLocalIsoDate());
  const [evtEndDate, setEvtEndDate] = useState("");
  const [savingEvt, setSavingEvt] = useState(false);

  const extraMonthlyDebtPayment = Math.max(0, Number(extraDebtStr) || 0);
  const activeForecast = useMemo(() => {
    if (!futureForecast) return undefined;
    if (extraMonthlyDebtPayment <= 0 || !netWorth) return futureForecast;
    return projectFutureCashFlow({
      todayIso: futureForecast.startDateIso,
      horizonMonths: 24,
      netWorth,
      monthlyHistory,
      recurringExpenses,
      recurringIncome,
      accounts,
      liabilities,
      manualAssets,
      goals,
      plannedEvents,
      extraMonthlyDebtPayment,
    });
  }, [
    futureForecast,
    extraMonthlyDebtPayment,
    netWorth,
    monthlyHistory,
    recurringExpenses,
    recurringIncome,
    accounts,
    liabilities,
    manualAssets,
    goals,
    plannedEvents,
  ]);

  const handleAddPlannedEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEvt(true);
    try {
      await fetchJson("/api/planned-events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: evtName.trim(),
          kind: evtKind,
          cadence: evtCadence,
          amount: Number(evtAmount),
          effectiveDate: evtDate,
          endDate: evtCadence === "monthly" ? evtEndDate.trim() || null : null,
        }),
        fallbackError: "Failed to save planned event",
      });
      setShowAddEvent(false);
      setEvtName("");
      setEvtAmount("");
      setEvtEndDate("");
      if (onRefresh) await onRefresh();
      onNotify?.("Added future event to forecast", "success");
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "Failed to save event", "error");
    } finally {
      setSavingEvt(false);
    }
  };

  const handleDeletePlannedEvent = async (ev: PlannedEventRecord) => {
    const ok = await confirm({
      title: "Remove planned event",
      message: `Remove "${ev.name}" from your future forecast?`,
      confirmLabel: "Remove",
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/planned-events/${ev.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      if (onRefresh) await onRefresh();
      onNotify?.(`Removed "${ev.name}"`, "info");
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "Failed to delete event", "error");
    }
  };
  const [merchantSearch, setMerchantSearch] = useState("");
  const [showAllMerchants, setShowAllMerchants] = useState(false);
  const [inspectedMerchantKey, setInspectedMerchantKey] = useState<string | null>(null);
  const [showAllMerchantTxs, setShowAllMerchantTxs] = useState(false);

  const report =
    annualReports.find((r) => r.year === selectedYear) ?? annualReports[0] ?? null;

  const annualNeedsWantsSavings = useMemo(() => {
    if (!report) return null;
    const annualInvFlows = computePeriodInvestmentFlows({
      periodPrefix: report.year,
      accounts,
      transactions,
      investmentTransactions,
    });
    return computeNeedsWantsSavings({
      income: report.totalIncome,
      categoryTotals: report.categoryTotals,
      periodInvestmentFlows: annualInvFlows,
      allocationOverrides,
      transactions,
      periodPrefix: report.year,
    });
  }, [report, accounts, transactions, investmentTransactions, allocationOverrides]);

  const overrideMaps = useMemo(() => {
    const categoryMap = new Map<string, AllocationOverrideRecord>();
    const merchantList: AllocationOverrideRecord[] = [];
    for (const ov of allocationOverrides) {
      if (ov.scope === "merchant") merchantList.push(ov);
      else categoryMap.set(ov.targetKey.trim().toLowerCase(), ov);
    }
    merchantList.sort((a, b) =>
      (a.displayLabel ?? a.targetKey).localeCompare(b.displayLabel ?? b.targetKey)
    );
    return { categoryMap, merchantList };
  }, [allocationOverrides]);

  const merchantRuleOptions = useMemo(() => {
    const seen = new Set<string>();
    const opts: Array<{ key: string; label: string; hint: string }> = [];
    const existingKeys = new Set(overrideMaps.merchantList.map((m) => m.targetKey.toLowerCase()));
    for (const m of merchantInsights) {
      const k = m.merchantKey.trim().toLowerCase();
      if (!k || seen.has(k) || existingKeys.has(k)) continue;
      seen.add(k);
      opts.push({
        key: k,
        label: m.merchantName,
        hint: `${formatCurrency(m.totalSpent, { decimals: 0 })} • ${m.category}`,
      });
    }
    for (const r of recurringExpenses) {
      const k = r.merchantKey.trim().toLowerCase();
      if (!k || seen.has(k) || existingKeys.has(k)) continue;
      seen.add(k);
      opts.push({
        key: k,
        label: r.merchantName,
        hint: `${formatCurrency(r.monthlyEquivalent, { decimals: 0 })}/mo • ${r.category}`,
      });
    }
    return opts;
  }, [merchantInsights, recurringExpenses, overrideMaps.merchantList, formatCurrency]);

  const ruleCategories = useMemo(() => {
    const customNamesLower = new Set(customCategories.map((c) => c.name.toLowerCase()));
    const rawList =
      expenseCategories && expenseCategories.length > 0
        ? expenseCategories
        : [...EXPENSE_CATEGORIES, ...customCategories.map((c) => c.name)];
    const unique = Array.from(new Set(rawList)).filter(
      (c) => c !== "Income" && c !== "Transfer"
    );
    return unique.sort((a, b) => {
      const aCustom = customNamesLower.has(a.toLowerCase()) ? 0 : 1;
      const bCustom = customNamesLower.has(b.toLowerCase()) ? 0 : 1;
      if (aCustom !== bCustom) return aCustom - bCustom;
      const aOv = overrideMaps.categoryMap.has(a.toLowerCase()) ? 0 : 1;
      const bOv = overrideMaps.categoryMap.has(b.toLowerCase()) ? 0 : 1;
      if (aOv !== bOv) return aOv - bOv;
      return a.localeCompare(b);
    });
  }, [expenseCategories, customCategories, overrideMaps.categoryMap]);

  const saveAllocationOverride = async (payload: {
    scope: "category" | "merchant";
    targetKey: string;
    displayLabel?: string | null;
    bucket: BudgetBucket;
  }) => {
    const lockKey = `${payload.scope}:${payload.targetKey.toLowerCase()}`;
    setSavingRuleKey(lockKey);
    try {
      await fetchJson("/api/allocation-overrides", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        fallbackError: "Failed to save bucket rule",
      });
      if (onRefresh) await onRefresh();
      const label = payload.displayLabel || payload.targetKey;
      const bucketName =
        payload.bucket === "needs"
          ? "Needs"
          : payload.bucket === "savings"
            ? "Savings"
            : "Wants";
      onNotify?.(`Mapped "${label}" to ${bucketName}`, "success");
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "Failed to save bucket rule", "error");
    } finally {
      setSavingRuleKey(null);
    }
  };

  const deleteAllocationOverride = async (
    scope: "category" | "merchant",
    targetKey: string,
    label?: string | null
  ) => {
    const lockKey = `${scope}:${targetKey.toLowerCase()}`;
    setSavingRuleKey(lockKey);
    try {
      const qs = new URLSearchParams({ scope, targetKey: targetKey.toLowerCase() });
      await fetchJson(`/api/allocation-overrides?${qs.toString()}`, {
        method: "DELETE",
        fallbackError: "Failed to reset bucket rule",
      });
      if (onRefresh) await onRefresh();
      onNotify?.(`Reset "${label || targetKey}" to default bucket`, "info");
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "Failed to reset bucket rule", "error");
    } finally {
      setSavingRuleKey(null);
    }
  };

  const handleAddMerchantRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const isCustom = newRuleMerchantPick === "__custom__";
    const pickedOpt = !isCustom
      ? merchantRuleOptions.find((o) => o.key === newRuleMerchantPick)
      : undefined;
    const rawKey = isCustom ? newRuleCustomMerchant.trim() : pickedOpt?.key ?? "";
    const label = isCustom ? newRuleCustomMerchant.trim() : pickedOpt?.label ?? rawKey;
    if (!rawKey) return;
    await saveAllocationOverride({
      scope: "merchant",
      targetKey: rawKey,
      displayLabel: label,
      bucket: newRuleBucket,
    });
    setNewRuleMerchantPick("");
    setNewRuleCustomMerchant("");
  };

  const activeSplit =
    splitScope === "month" && monthNeedsWantsSavings
      ? monthNeedsWantsSavings
      : annualNeedsWantsSavings ?? monthNeedsWantsSavings ?? null;

  const activeTaxPrep = useMemo(
    () =>
      taxPrep.find((t) => String(t.taxYear) === String(report?.year ?? selectedYear)) ??
      null,
    [taxPrep, report, selectedYear]
  );

  const handleDownloadTaxCsv = () => {
    if (!activeTaxPrep) return;
    const esc = escapeCsvCell;
    const lines = [
      ["Section", "Date / Year", "Tag / Item", "Category / Bucket", "Account", "Amount", "Notes"]
        .map(esc)
        .join(","),
      ["Bank Interest Summary", activeTaxPrep.taxYear, "Bank Savings & Checking Interest (1099-INT est.)", "Taxable Interest", "Depository", (activeTaxPrep.taxableInterestYtd ?? 0).toFixed(2), ""].map(esc).join(","),
      ["Investment Tax Summary", activeTaxPrep.taxYear, "Taxable Brokerage Dividends (1099-DIV est.)", "Taxable", "Brokerage", activeTaxPrep.taxableDividendsYtd.toFixed(2), ""].map(esc).join(","),
      ["Investment Tax Summary", activeTaxPrep.taxYear, "Tax-Free Roth Dividends", "Tax-Free", "Roth IRA", activeTaxPrep.taxFreeDividendsYtd.toFixed(2), "Not taxable"].map(esc).join(","),
      ["Investment Tax Summary", activeTaxPrep.taxYear, "Taxable Realized Sell Proceeds", "Taxable", "Brokerage", activeTaxPrep.taxableRealizedProceedsYtd.toFixed(2), "Check 1099-B for cost basis"].map(esc).join(","),
      ["Investment Tax Summary", activeTaxPrep.taxYear, "Roth IRA Contributions", "Retirement", "Roth IRA", activeTaxPrep.rothContributionsYtd.toFixed(2), ""].map(esc).join(","),
    ];
    for (const accInt of activeTaxPrep.interestByAccount ?? []) {
      lines.push(
        ["1099-INT Bank Breakdown", activeTaxPrep.taxYear, "Interest Income", "Taxable Interest", accInt.accountName, accInt.amount.toFixed(2), ""]
          .map(esc)
          .join(",")
      );
    }
    for (const bucket of activeTaxPrep.taxTags) {
      for (const tx of bucket.transactions) {
        lines.push(
          ["Tagged Expense", tx.date, `#${bucket.tag} - ${tx.merchant}`, tx.category, tx.accountName, tx.amount.toFixed(2), tx.notes ?? ""]
            .map(esc)
            .join(",")
        );
      }
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `cently-tax-prep-${activeTaxPrep.taxYear}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const allFilteredMerchants = useMemo(() => {
    const q = merchantSearch.trim().toLowerCase();
    if (!q) return merchantInsights;
    return merchantInsights.filter(
      (m) =>
        m.merchantName.toLowerCase().includes(q) ||
        m.category.toLowerCase().includes(q)
    );
  }, [merchantInsights, merchantSearch]);

  const filteredMerchants = useMemo(
    () => (showAllMerchants ? allFilteredMerchants : allFilteredMerchants.slice(0, 20)),
    [allFilteredMerchants, showAllMerchants]
  );

  const inspectedMerchant = useMemo(
    () =>
      inspectedMerchantKey
        ? merchantInsights.find((m) => m.merchantKey === inspectedMerchantKey) ?? null
        : null,
    [inspectedMerchantKey, merchantInsights]
  );

  const allInspectedMerchantTxs = useMemo(() => {
    if (!inspectedMerchantKey) return [];
    return transactions.filter(
      (t) =>
        !t.isTransfer &&
        !t.isExcluded &&
        t.amount > 0 &&
        t.normalizedMerchant === inspectedMerchantKey
    );
  }, [inspectedMerchantKey, transactions]);

  const inspectedMerchantTxs = useMemo(
    () => (showAllMerchantTxs ? allInspectedMerchantTxs : allInspectedMerchantTxs.slice(0, 30)),
    [allInspectedMerchantTxs, showAllMerchantTxs]
  );

  if (!report) {
    return (
      <div className="p-10 rounded-2xl bg-white shadow-xs border border-slate-200/90 text-center space-y-2">
        <BarChart3 className="w-8 h-8 text-slate-500 mx-auto" />
        <h3 className="text-sm font-semibold text-slate-900">No Annual Data Yet</h3>
        <p className="text-xs text-slate-500">
          Connect a bank, import a CSV, or load Demo Data to unlock Year-to-Date reports and merchant deep-dives.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Year Selector Header */}
      <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {report.year} Annual / YTD Financial Report
            </h2>
            <p className="text-xs text-slate-500">
              Netted for reimbursements &amp; internal transfers across {report.monthsActive} active month
              {report.monthsActive === 1 ? "" : "s"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {annualReports.map((r) => (
            <button
              key={r.year}
              type="button"
              onClick={() => setSelectedYear(r.year)}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold cursor-pointer ${
                r.year === report.year
                  ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
                  : "bg-slate-50 text-slate-500 border border-slate-200 hover:text-slate-900"
              }`}
            >
              {r.year}
            </button>
          ))}
        </div>
      </div>

      {/* Annual KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">
            Total Saved ({report.year})
          </div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              report.netSaved >= 0 ? "text-emerald-600" : "text-rose-600"
            }`}
          >
            {formatCurrency(report.netSaved, { signed: true, decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {report.savingsRate}% annual savings rate
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Total Earned</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
            {formatCurrency(report.totalIncome, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {report.bestSavingsMonth
              ? `Best month: ${report.bestSavingsMonth.label} (${formatCurrency(report.bestSavingsMonth.net, { signed: true, decimals: 0 })})`
              : "Excludes reimbursements"}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Total Net Spend</div>
          <div className="text-2xl font-bold font-mono text-rose-600 mt-1">
            {formatCurrency(report.totalSpending, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Avg {formatCurrency(report.avgMonthlySpend, { decimals: 0 })}/mo
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Peak Spend Month</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {report.highestSpendMonth
              ? formatCurrency(report.highestSpendMonth.spending, { decimals: 0 })
              : formatCurrency(0, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {report.highestSpendMonth ? report.highestSpendMonth.label : "No spending recorded"}
          </div>
        </div>
      </div>

      {/* Spending Anomalies (Unbudgeted 3-mo baseline creep detector) */}
      {spendingAnomalies.length > 0 ? (
        <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-200 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Unusual Spending Spikes ({selectedMonthLabel || "Selected Month"} vs. 3-Month Baseline)
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
            {spendingAnomalies.slice(0, 6).map((a) => (
              <div
                key={a.category}
                className="p-3 rounded-xl bg-white border border-amber-200/80 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{a.category}</div>
                  <div className="text-[10px] text-slate-500">
                    Avg {formatCurrency(a.trailing3MoAvg, { decimals: 0 })}/mo • {a.transactionCount} tx
                  </div>
                </div>
                <div className="text-right font-mono shrink-0">
                  <div className="font-bold text-rose-700">
                    {formatCurrency(a.selectedMonthSpent, { decimals: 0 })}
                  </div>
                  <div className="text-[10px] text-amber-700 font-semibold">
                    +{a.pctAboveAvg}% (+{formatCurrency(a.deltaAmount, { decimals: 0 })})
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Emergency Fund Runway + 50 / 30 / 20 Rule */}
      {(emergencyRunway && (emergencyRunway.liquidCash > 0 || emergencyRunway.avgMonthlySpend > 0)) ||
      activeSplit ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Emergency Fund Runway Card */}
          {emergencyRunway ? (
            <div className="xl:col-span-5 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">Emergency Fund Runway</h3>
                    <p className="text-[11px] text-slate-500">
                      Based on {emergencyRunway.monthsSampled || 1}-month average spending
                    </p>
                  </div>
                </div>
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase tracking-wide ${
                    emergencyRunway.tier === "strong"
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : emergencyRunway.tier === "solid"
                        ? "bg-sky-50 text-sky-700 border border-sky-200"
                        : emergencyRunway.tier === "building"
                          ? "bg-amber-50 text-amber-700 border border-amber-200"
                          : "bg-rose-50 text-rose-700 border border-rose-200"
                  }`}
                >
                  {emergencyRunway.tier === "strong"
                    ? "6+ Mo Funded"
                    : emergencyRunway.tier === "solid"
                      ? "3–6 Mo Solid"
                      : emergencyRunway.tier === "building"
                        ? "Building"
                        : "Low Buffer"}
                </span>
              </div>

              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <div className="text-3xl font-bold font-mono text-slate-900">
                    {emergencyRunway.monthsTotalRunway.toFixed(1)}{" "}
                    <span className="text-sm font-sans font-medium text-slate-500">months</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    at full spending ({formatCurrency(emergencyRunway.avgMonthlySpend, { decimals: 0 })}/mo)
                  </div>
                </div>

                {emergencyRunway.avgMonthlyNeeds > 0 ? (
                  <div className="text-right">
                    <div className="text-lg font-bold font-mono text-emerald-700">
                      {emergencyRunway.monthsEssentialsRunway.toFixed(1)} mo
                    </div>
                    <div className="text-[10px] text-slate-500">
                      essentials-only ({formatCurrency(emergencyRunway.avgMonthlyNeeds, { decimals: 0 })}/mo)
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-500">6-Month Benchmark ({formatCurrency(emergencyRunway.targetAmount6Mo, { decimals: 0 })})</span>
                  <span
                    className={`font-mono font-semibold ${
                      emergencyRunway.surplusOrGap6Mo >= 0 ? "text-emerald-700" : "text-amber-700"
                    }`}
                  >
                    {emergencyRunway.surplusOrGap6Mo >= 0
                      ? `+${formatCurrency(emergencyRunway.surplusOrGap6Mo, { decimals: 0 })} surplus`
                      : `${formatCurrency(Math.abs(emergencyRunway.surplusOrGap6Mo), { decimals: 0 })} to 6 mo`}
                  </span>
                </div>
                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      emergencyRunway.tier === "strong"
                        ? "bg-emerald-500"
                        : emergencyRunway.tier === "solid"
                          ? "bg-sky-500"
                          : "bg-amber-500"
                    }`}
                    style={{
                      width: `${Math.min(
                        100,
                        (emergencyRunway.monthsTotalRunway / Math.max(1, emergencyRunway.targetMonths)) *
                          100
                      )}%`,
                    }}
                  />
                </div>
                <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
                  <span>Cash: {formatCurrency(emergencyRunway.liquidCash, { decimals: 0 })}</span>
                  <span>Target: {emergencyRunway.targetMonths} mo</span>
                </div>
              </div>
            </div>
          ) : null}

          {/* 50 / 30 / 20 Rule Card */}
          {activeSplit ? (
            <div className="xl:col-span-7 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center shrink-0">
                    <Scale className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      50 / 30 / 20 Cash Allocation
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Needs (≤50%) • Wants (≤30%) • Savings &amp; Investing (≥20%)
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {monthNeedsWantsSavings ? (
                    <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setSplitScope("month")}
                        className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                          splitScope === "month"
                            ? "bg-white text-slate-900 font-semibold shadow-2xs"
                            : "text-slate-500 hover:text-slate-900"
                        }`}
                      >
                        {selectedMonthLabel || "Selected Month"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSplitScope("annual")}
                        className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                          splitScope === "annual"
                            ? "bg-white text-slate-900 font-semibold shadow-2xs"
                            : "text-slate-500 hover:text-slate-900"
                        }`}
                      >
                        {report.year} YTD
                      </button>
                    </div>
                  ) : null}
                  <button
                    type="button"
                    onClick={() => setShowRulesModal(true)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-medium cursor-pointer transition-colors"
                    title="Customize 50/30/20 bucket rules for categories and payees"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600" />
                    <span>Rules</span>
                    {allocationOverrides.length > 0 ? (
                      <span className="px-1.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-mono text-[10px] font-semibold leading-none">
                        {allocationOverrides.length}
                      </span>
                    ) : null}
                  </button>
                </div>
              </div>

              {/* Stacked ratio bar */}
              {(() => {
                const barTotal = Math.max(
                  1,
                  activeSplit.needsPct + activeSplit.wantsPct + activeSplit.savingsPct
                );
                return (
                  <div className="space-y-1.5">
                    <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex">
                      <div
                        className="h-full bg-indigo-500 transition-all duration-300"
                        style={{ width: `${(activeSplit.needsPct / barTotal) * 100}%` }}
                        title={`Needs: ${activeSplit.needsPct}%`}
                      />
                      <div
                        className="h-full bg-amber-400 transition-all duration-300"
                        style={{ width: `${(activeSplit.wantsPct / barTotal) * 100}%` }}
                        title={`Wants: ${activeSplit.wantsPct}%`}
                      />
                      <div
                        className="h-full bg-emerald-500 transition-all duration-300"
                        style={{ width: `${(activeSplit.savingsPct / barTotal) * 100}%` }}
                        title={`Savings & Investing: ${activeSplit.savingsPct}%`}
                      />
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                {/* Needs */}
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                      <span className="w-2 h-2 rounded-full bg-indigo-500" />
                      Needs
                    </span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        activeSplit.needsPct <= 50
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {activeSplit.needsPct}% / 50%
                    </span>
                  </div>
                  <div className="font-mono text-base font-bold text-slate-900">
                    {formatCurrency(activeSplit.needsAmount, { decimals: 0 })}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {activeSplit.needsCategories.slice(0, 3).map((c) => c.category).join(", ") ||
                      "Housing, Utilities, Groceries"}
                  </div>
                </div>

                {/* Wants */}
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                      Wants
                    </span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        activeSplit.wantsPct <= 30
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-rose-100 text-rose-700"
                      }`}
                    >
                      {activeSplit.wantsPct}% / 30%
                    </span>
                  </div>
                  <div className="font-mono text-base font-bold text-slate-900">
                    {formatCurrency(activeSplit.wantsAmount, { decimals: 0 })}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {activeSplit.wantsCategories.slice(0, 3).map((c) => c.category).join(", ") ||
                      "Dining, Shopping, Travel"}
                  </div>
                </div>

                {/* Savings */}
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      Savings
                    </span>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded ${
                        activeSplit.savingsPct >= 20
                          ? "bg-emerald-50 text-emerald-700"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {activeSplit.savingsPct}% / 20%
                    </span>
                  </div>
                  <div
                    className={`font-mono text-base font-bold ${
                      activeSplit.savingsAmount > 0 ? "text-emerald-700" : "text-slate-600"
                    }`}
                  >
                    {formatCurrency(activeSplit.savingsAmount, { decimals: 0 })}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {(() => {
                      const roth = activeSplit.rothSavedAmount ?? 0;
                      const brok = activeSplit.brokerageSavedAmount ?? 0;
                      const remCash = Math.max(0, activeSplit.savingsAmount - roth - brok);
                      if (roth > 0 || brok > 0) {
                        const parts: string[] = [];
                        if (roth > 0) parts.push(`${formatCurrency(roth, { decimals: 0 })} Roth`);
                        if (brok > 0) parts.push(`${formatCurrency(brok, { decimals: 0 })} Brokerage`);
                        if (remCash > 0) parts.push(`${formatCurrency(remCash, { decimals: 0 })} Cash`);
                        return parts.join(" • ");
                      }
                      return activeSplit.investedAmount > 0
                        ? `${formatCurrency(activeSplit.cashSavedAmount, { decimals: 0 })} cash + ${formatCurrency(activeSplit.investedAmount, { decimals: 0 })} inv`
                        : "Retained cash after spend";
                    })()}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Tax Prep Organizer + Financial Independence (FIRE) Progress */}
      {activeTaxPrep || fireProgress ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {activeTaxPrep ? (
            <div className="xl:col-span-7 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-600 flex items-center justify-center shrink-0">
                    <ReceiptText className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {activeTaxPrep.taxYear} Tax Prep &amp; 1099 Summary
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Separates taxable brokerage activity from tax-free Roth + deductible #tags
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadTaxCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Export Tax CSV
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 text-xs font-mono">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-sans uppercase text-slate-500">Bank Interest (1099-INT)</div>
                  <div className="font-bold text-slate-900 text-sm mt-0.5">
                    {formatCurrency(activeTaxPrep.taxableInterestYtd ?? 0)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-sans uppercase text-slate-500">Taxable Divs</div>
                  <div className="font-bold text-slate-900 text-sm mt-0.5">
                    {formatCurrency(activeTaxPrep.taxableDividendsYtd)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50/60 border border-emerald-200">
                  <div className="text-[10px] font-sans uppercase text-emerald-700">Roth Divs (Tax-Free)</div>
                  <div className="font-bold text-emerald-700 text-sm mt-0.5">
                    {formatCurrency(activeTaxPrep.taxFreeDividendsYtd)}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-sans uppercase text-slate-500">Brokerage Sells</div>
                  <div className="font-bold text-slate-900 text-sm mt-0.5">
                    {formatCurrency(activeTaxPrep.taxableRealizedProceedsYtd, { decimals: 0 })}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="text-[10px] font-sans uppercase text-slate-500">Tax-Tagged Spend</div>
                  <div className="font-bold text-indigo-700 text-sm mt-0.5">
                    {formatCurrency(activeTaxPrep.totalTaggedDeductibles, { decimals: 0 })}
                  </div>
                </div>
              </div>

              {(activeTaxPrep.interestByAccount ?? []).length > 0 ? (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                  <span className="font-medium text-slate-500">1099-INT sources:</span>
                  {(activeTaxPrep.interestByAccount ?? []).map((item) => (
                    <span
                      key={item.accountName}
                      className="px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 font-mono text-slate-800"
                    >
                      {item.accountName}: {formatCurrency(item.amount)}
                    </span>
                  ))}
                </div>
              ) : null}

              {activeTaxPrep.taxTags.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {activeTaxPrep.taxTags.map((tt) => (
                    <button
                      key={tt.tag}
                      type="button"
                      onClick={() => onJumpToTag(tt.tag)}
                      className="px-2.5 py-1.5 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-xs text-sky-900 inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <span className="font-mono font-semibold text-sky-700">#{tt.tag}</span>
                      <span className="font-mono font-bold">
                        {formatCurrency(tt.totalAmount, { decimals: 0 })}
                      </span>
                      <span className="text-[10px] text-sky-700">({tt.transactionCount})</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-500">
                  Tip: Tag expenses in Transactions with <code className="text-sky-700">#tax</code>,{" "}
                  <code className="text-sky-700">#charity</code>, <code className="text-sky-700">#business</code>, or{" "}
                  <code className="text-sky-700">#hsa</code> to group them here automatically.
                </p>
              )}
            </div>
          ) : null}

          {fireProgress ? (
            <div className="xl:col-span-5 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
                    <Flame className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      Financial Independence (FI) Progress
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      25× annual spending rule (4% safe withdrawal rate)
                    </p>
                  </div>
                </div>
                {fireProgress.estimatedYearsToFullFi !== null ? (
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 font-mono text-[11px] font-semibold">
                    {fireProgress.estimatedYearsToFullFi === 0
                      ? "FI Reached!"
                      : `~${fireProgress.estimatedYearsToFullFi} yrs`}
                  </span>
                ) : null}
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600 font-medium">
                      Lean FI (25× Essentials = {formatCurrency(fireProgress.leanFiTarget, { decimals: 0 })})
                    </span>
                    <span className="font-mono font-bold text-slate-900">{fireProgress.leanFiPct}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{ width: `${Math.min(100, fireProgress.leanFiPct)}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between mb-1">
                    <span className="text-slate-600 font-medium">
                      Full FI (25× All-In = {formatCurrency(fireProgress.fullFiTarget, { decimals: 0 })})
                    </span>
                    <span className="font-mono font-bold text-slate-900">{fireProgress.fullFiPct}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-indigo-500"
                      style={{ width: `${Math.min(100, fireProgress.fullFiPct)}%` }}
                    />
                  </div>
                </div>
              </div>

              <div className="text-[11px] text-slate-500 flex items-center justify-between pt-1 border-t border-slate-100">
                <span>
                  Tracked Portfolio:{" "}
                  <strong className="font-mono text-slate-900">
                    {formatCurrency(fireProgress.currentPortfolio, { decimals: 0 })}
                  </strong>
                </span>
                <span>Est. at 5% real return</span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Future Cash Flow & Loan Payoff Outlook */}
      {activeForecast && activeForecast.points.length > 0 ? (() => {
        const slicedPoints = activeForecast.points.slice(0, forecastHorizon);
        const endPt = slicedPoints[slicedPoints.length - 1];
        const slicedMilestones = activeForecast.milestones.filter(
          (ms) => ms.monthIndex <= forecastHorizon
        );
        const horizonCashDelta = Number((endPt.endingCash - activeForecast.startingCash).toFixed(2));
        const horizonDebtPaid = Number(
          Math.max(0, activeForecast.startingDebt - endPt.endingDebt).toFixed(2)
        );
        const baseInterest = futureForecast
          ? futureForecast.debts.reduce((s, d) => s + d.totalInterestPaid, 0)
          : 0;
        const activeInterest = activeForecast.debts.reduce((s, d) => s + d.totalInterestPaid, 0);
        const interestSaved = Math.max(0, Math.round(baseInterest - activeInterest));
        return (
          <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
                  <TrendingUp className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Cash Flow &amp; Loan Payoff Outlook
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Uses your last {activeForecast.monthsSampled || 0} full month(s), automatically freeing paid-off loans &amp; recurring end dates
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeForecast.startingDebt > 0 ? (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-2 py-1">
                    <span>Extra debt/mo: +$</span>
                    <input
                      type="number"
                      min="0"
                      step="50"
                      value={extraDebtStr}
                      onChange={(e) => setExtraDebtStr(e.target.value)}
                      className="w-16 bg-transparent font-mono font-semibold text-slate-900 outline-none"
                    />
                  </label>
                ) : null}

                {onRefresh ? (
                  <button
                    type="button"
                    onClick={() => setShowAddEvent((v) => !v)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Event</span>
                  </button>
                ) : null}

                <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                  {([12, 24] as const).map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setForecastHorizon(h)}
                      className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                        forecastHorizon === h
                          ? "bg-white text-slate-900 font-semibold shadow-2xs"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      {h} mo
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {showAddEvent ? (
              <form
                onSubmit={handleAddPlannedEvent}
                className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                  <input
                    type="text"
                    required
                    maxLength={80}
                    value={evtName}
                    onChange={(e) => setEvtName(e.target.value)}
                    placeholder="Event (e.g. Annual Bonus)"
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 outline-none"
                  />
                  <select
                    value={evtKind}
                    onChange={(e) => setEvtKind(e.target.value as "income" | "expense")}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 outline-none"
                  >
                    <option value="income">Income (+)</option>
                    <option value="expense">Expense (−)</option>
                  </select>
                  <select
                    value={evtCadence}
                    onChange={(e) => setEvtCadence(e.target.value as "one_time" | "monthly")}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 outline-none"
                  >
                    <option value="one_time">One-time</option>
                    <option value="monthly">Monthly ongoing</option>
                  </select>
                  <input
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={evtAmount}
                    onChange={(e) => setEvtAmount(e.target.value)}
                    placeholder="Amount $"
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 font-mono text-slate-900 outline-none"
                  />
                  <input
                    type="date"
                    required
                    value={evtDate}
                    onChange={(e) => setEvtDate(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 outline-none"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {evtCadence === "monthly" ? (
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                      <span>Optional end date:</span>
                      <input
                        type="date"
                        value={evtEndDate}
                        onChange={(e) => setEvtEndDate(e.target.value)}
                        className="px-2 py-1 rounded bg-white border border-slate-300 text-slate-900 outline-none"
                      />
                    </label>
                  ) : (
                    <span className="text-[11px] text-slate-500">
                      Applied once during that month in your 12/24-mo forecast
                    </span>
                  )}
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => setShowAddEvent(false)}
                      className="px-2.5 py-1 rounded-lg bg-slate-200 text-slate-700 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingEvt}
                      className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer disabled:opacity-50"
                    >
                      {savingEvt ? "Saving..." : "Save Event"}
                    </button>
                  </div>
                </div>
              </form>
            ) : null}

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Monthly Net ({endPt.label})
                </div>
                <div
                  className={`font-mono text-sm font-bold mt-0.5 ${
                    endPt.monthlyNet >= 0 ? "text-emerald-700" : "text-rose-600"
                  }`}
                >
                  {formatCurrency(endPt.monthlyNet, { signed: true, decimals: 0 })}/mo
                </div>
                {endPt.monthlyNet > activeForecast.baselineMonthlyNet + 1 ? (
                  <div className="text-[10px] text-emerald-700 mt-0.5">
                    Up from {formatCurrency(activeForecast.baselineMonthlyNet, { decimals: 0 })}/mo
                  </div>
                ) : null}
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Cash Gained ({forecastHorizon} mo)
                </div>
                <div
                  className={`font-mono text-sm font-bold mt-0.5 ${
                    horizonCashDelta >= 0 ? "text-emerald-700" : "text-rose-600"
                  }`}
                >
                  {formatCurrency(horizonCashDelta, { signed: true, decimals: 0 })}
                </div>
                <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                  → {formatCurrency(endPt.endingCash, { decimals: 0 })} cash
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/90">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">
                  Debt Paid Down
                </div>
                <div className="font-mono text-sm font-bold text-slate-900 mt-0.5">
                  {formatCurrency(horizonDebtPaid, { decimals: 0 })}
                </div>
                <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                  {activeForecast.startingDebt > 0
                    ? interestSaved > 0
                      ? `Saves ~${formatCurrency(interestSaved, { decimals: 0 })} interest`
                      : `${formatCurrency(endPt.endingDebt, { decimals: 0 })} left`
                    : "No modeled loans"}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200">
                <div className="text-[10px] uppercase tracking-wider text-indigo-700">
                  Ending Net Worth
                </div>
                <div className="font-mono text-sm font-bold text-indigo-800 mt-0.5">
                  {formatCurrency(endPt.endingNetWorth, { decimals: 0 })}
                </div>
                <div className="text-[10px] text-indigo-600 mt-0.5">
                  Investments held flat
                </div>
              </div>
            </div>

            <FutureCashFlowChart
              points={slicedPoints}
              startingCash={activeForecast.startingCash}
              startingNetWorth={activeForecast.startingNetWorth}
            />

            {plannedEvents.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 text-[11px]">
                <span className="text-slate-500 font-medium">Planned events:</span>
                {plannedEvents.map((ev) => (
                  <span
                    key={ev.id}
                    className={`px-2 py-0.5 rounded-full border inline-flex items-center gap-1.5 ${
                      ev.kind === "income"
                        ? "bg-sky-50 border-sky-200 text-sky-800"
                        : "bg-amber-50 border-amber-200 text-amber-800"
                    }`}
                  >
                    <span className="font-medium">{ev.name}</span>
                    <span className="font-mono font-semibold">
                      {ev.kind === "income" ? "+" : "−"}
                      {formatCurrency(ev.amount, { decimals: 0 })}
                      {ev.cadence === "monthly" ? "/mo" : ""}
                    </span>
                    <span className="text-[10px] opacity-75">
                      {ev.effectiveDate.slice(0, 7)}
                      {ev.endDate ? `–${ev.endDate.slice(0, 7)}` : ""}
                    </span>
                    {onRefresh ? (
                      <button
                        type="button"
                        onClick={() => void handleDeletePlannedEvent(ev)}
                        aria-label={`Delete ${ev.name}`}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    ) : null}
                  </span>
                ))}
              </div>
            ) : null}

            {slicedMilestones.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100 text-[11px]">
                <span className="text-slate-500 font-medium">Milestones:</span>
                {slicedMilestones.map((ms) => (
                  <span
                    key={`${ms.debtId}-${ms.month}`}
                    className={`px-2.5 py-1 rounded-full border font-medium inline-flex items-center gap-1 ${
                      ms.freedMonthly >= 0
                        ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                        : "bg-rose-50 border-rose-200 text-rose-800"
                    }`}
                  >
                    <span>{ms.label}:</span>
                    <span className="font-semibold">{ms.debtName}</span>
                    <span className="font-mono">
                      ({ms.freedMonthly >= 0 ? "+" : "−"}
                      {formatCurrency(Math.abs(ms.freedMonthly), { decimals: 0 })}/mo)
                    </span>
                  </span>
                ))}
              </div>
            ) : null}

            {activeForecast.unmodeledDebts.length > 0 ? (
              <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-[11px] text-amber-900">
                <strong>Not yet modeled:</strong>{" "}
                {activeForecast.unmodeledDebts
                  .map((u) => `${u.name} (${formatCurrency(u.balance, { decimals: 0 })})`)
                  .join(", ")}
                . Add a matching recurring bill (or enter its remaining payments) or create a Debt Payoff Goal so Cently can forecast its payoff date.
              </div>
            ) : null}
          </div>
        );
      })() : null}

      {/* What-If Purchase & Income Simulator */}
      {safeToSpend ? (
        <WhatIfSimulator
          safeToSpend={safeToSpend}
          emergencyRunway={emergencyRunway}
          needsWantsSavings={monthNeedsWantsSavings ?? activeSplit ?? undefined}
          futureForecast={activeForecast}
          monthlyHistory={monthlyHistory}
          transactions={transactions}
          recurringExpenses={recurringExpenses}
          recurringIncome={recurringIncome}
          liabilities={liabilities}
          accounts={accounts}
        />
      ) : null}

      {/* Category Breakdown + Top Tags Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {report.year} Spending by Category
            </h3>
            <span className="text-[11px] text-slate-500">YTD total &amp; monthly average</span>
          </div>

          <div className="space-y-2.5">
            {report.categoryTotals.map((cat) => (
              <div key={cat.category} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    {cat.category}
                  </span>
                  <span className="font-mono text-slate-700">
                    {formatCurrency(cat.spent, { decimals: 0 })}{" "}
                    <span className="text-[10px] text-slate-500">
                      ({formatCurrency(cat.monthlyAvg, { decimals: 0 })}/mo • {cat.pct}%)
                    </span>
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.min(100, cat.pct)}%`, backgroundColor: cat.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Top Annual Merchants + Custom Tags */}
        <div className="xl:col-span-5 space-y-5">
          <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Top Merchants ({report.year})
              </h3>
            </div>
            <div className="divide-y divide-slate-200/70 text-xs">
              {report.topMerchants.slice(0, 8).map((m, idx) => (
                <button
                  key={m.merchantKey}
                  type="button"
                  onClick={() => {
                  setShowAllMerchantTxs(false);
                  setInspectedMerchantKey(m.merchantKey);
                }}
                  className="w-full py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-100 rounded-lg px-1.5 -mx-1.5 cursor-pointer"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="text-[10px] font-mono text-slate-500 w-4">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{m.merchantName}</div>
                      <div className="text-[10px] text-slate-500">
                        {m.count}x • avg {formatCurrency(m.avgTicket, { decimals: 0 })}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono font-semibold text-slate-900 shrink-0">
                    {formatCurrency(m.spent, { decimals: 0 })}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
            <div className="flex items-center gap-2">
              <Hash className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-semibold text-slate-900">Tag Rollups ({report.year})</h3>
            </div>
            {report.topTags.length === 0 ? (
              <p className="text-xs text-slate-500">
                Add #tags like <span className="font-mono text-slate-600">#trip</span> or{" "}
                <span className="font-mono text-slate-600">#tax-deductible</span> to any transaction to track cross-category totals here.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {report.topTags.map((t) => (
                  <button
                    key={t.tag}
                    type="button"
                    onClick={() => onJumpToTag(t.tag)}
                    className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-xs inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <span className="text-sky-700 font-mono">#{t.tag}</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {formatCurrency(t.totalSpent, { decimals: 0 })}
                    </span>
                    <span className="text-[10px] text-slate-500">({t.transactionCount})</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* All-Time Merchant Explorer */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Store className="w-4 h-4 text-emerald-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Merchant Deep-Dive Explorer</h3>
              <p className="text-[11px] text-slate-500">
                Click any merchant to inspect lifetime spend, monthly trend, and full transaction history
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={merchantSearch}
              onChange={(e) => setMerchantSearch(e.target.value)}
              placeholder="Filter merchants..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder-slate-400 outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {filteredMerchants.map((m) => {
            const color = getCategoryColor(m.category, customCategories);
            return (
              <button
                key={m.merchantKey}
                type="button"
                onClick={() => {
                  setShowAllMerchantTxs(false);
                  setInspectedMerchantKey(m.merchantKey);
                }}
                className="p-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/90 hover:border-slate-300 text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{m.merchantName}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color }} />
                    <span>{m.category}</span>
                    <span>•</span>
                    <span>{m.transactionCount}x</span>
                  </div>
                </div>
                <div className="text-right font-mono shrink-0">
                  <div className="font-bold text-slate-900">
                    {formatCurrency(m.totalSpent, { decimals: 0 })}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    avg {formatCurrency(m.averageAmount, { decimals: 0 })}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
        {allFilteredMerchants.length > 20 ? (
          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={() => setShowAllMerchants((prev) => !prev)}
              className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium cursor-pointer"
            >
              {showAllMerchants
                ? "Show fewer"
                : `Show all ${allFilteredMerchants.length} merchants`}
            </button>
          </div>
        ) : null}
      </div>

      {/* 50 / 30 / 20 Bucket Rules Modal */}
      {showRulesModal ? (
        <ModalOverlay onClose={() => setShowRulesModal(false)} ariaLabel="50/30/20 bucket rules">
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl bg-white border border-slate-300 shadow-2xl p-5 space-y-5 text-xs"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">50 / 30 / 20 Bucket Rules</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Reclassify categories or specific recurring payees. Applied across 50/30/20, Emergency Runway, and FIRE.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowRulesModal(false)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Close bucket rules"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Payee / Recurring Merchant Overrides */}
            <div className="space-y-2.5">
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                  Payee &amp; Recurring Merchant Overrides
                </div>
                <p className="text-[10px] text-slate-500">
                  Takes priority over category rules — e.g., mark recurring Zelle rent as Needs while keeping other P2P &amp; Sent as Wants.
                </p>
              </div>

              <form onSubmit={handleAddMerchantRule} className="flex flex-col sm:flex-row gap-2">
                <select
                  value={newRuleMerchantPick}
                  onChange={(e) => setNewRuleMerchantPick(e.target.value)}
                  className="flex-1 min-w-0 px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                >
                  <option value="">Select a payee or recurring bill…</option>
                  {merchantRuleOptions.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.label} ({opt.hint})
                    </option>
                  ))}
                  <option value="__custom__">Type custom payee name…</option>
                </select>
                <select
                  value={newRuleBucket}
                  onChange={(e) => setNewRuleBucket(e.target.value as BudgetBucket)}
                  className="sm:w-28 px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                >
                  <option value="needs">Needs</option>
                  <option value="wants">Wants</option>
                  <option value="savings">Savings</option>
                </select>
                <button
                  type="submit"
                  disabled={
                    !newRuleMerchantPick ||
                    (newRuleMerchantPick === "__custom__" && !newRuleCustomMerchant.trim()) ||
                    savingRuleKey !== null
                  }
                  className="px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white font-semibold cursor-pointer inline-flex items-center justify-center gap-1 shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </form>

              {newRuleMerchantPick === "__custom__" ? (
                <input
                  type="text"
                  value={newRuleCustomMerchant}
                  onChange={(e) => setNewRuleCustomMerchant(e.target.value)}
                  placeholder="Exact normalized payee name (e.g. zelle to landlord)"
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-slate-800 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              ) : null}

              {overrideMaps.merchantList.length > 0 ? (
                <div className="divide-y divide-slate-200/80 rounded-xl border border-slate-200 bg-slate-50/50">
                  {overrideMaps.merchantList.map((ov) => {
                    const busy = savingRuleKey === `merchant:${ov.targetKey.toLowerCase()}`;
                    return (
                      <div
                        key={ov.targetKey}
                        className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">
                            {ov.displayLabel || ov.targetKey}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono truncate">
                            {ov.targetKey}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="inline-flex rounded-lg bg-white border border-slate-200 p-0.5 text-[10px]">
                            {(["needs", "wants", "savings"] as BudgetBucket[]).map((b) => (
                              <button
                                key={b}
                                type="button"
                                disabled={busy}
                                onClick={() =>
                                  b !== ov.bucket
                                    ? saveAllocationOverride({
                                        scope: "merchant",
                                        targetKey: ov.targetKey,
                                        displayLabel: ov.displayLabel,
                                        bucket: b,
                                      })
                                    : undefined
                                }
                                className={`px-2 py-0.5 rounded-md font-medium capitalize cursor-pointer transition-colors ${
                                  ov.bucket === b
                                    ? b === "needs"
                                      ? "bg-indigo-600 text-white"
                                      : b === "savings"
                                        ? "bg-emerald-600 text-white"
                                        : "bg-amber-500 text-white"
                                    : "text-slate-600 hover:text-slate-900"
                                }`}
                              >
                                {b}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              deleteAllocationOverride("merchant", ov.targetKey, ov.displayLabel)
                            }
                            className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                            title="Remove payee override"
                            aria-label={`Remove override for ${ov.displayLabel || ov.targetKey}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="px-3 py-2.5 rounded-xl border border-dashed border-slate-200 text-[11px] text-slate-500">
                  No payee-specific rules yet. Add one above to carve out recurring rent, family support, or transfers.
                </div>
              )}
            </div>

            {/* Category Overrides */}
            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Category Rules
              </div>
              <div className="divide-y divide-slate-200/80 rounded-xl border border-slate-200 overflow-hidden">
                {ruleCategories.map((cat) => {
                  const defaultBucket = classifyBudgetBucket(cat);
                  const ov = overrideMaps.categoryMap.get(cat.toLowerCase());
                  const activeBucket = ov?.bucket ?? defaultBucket;
                  const isCustomCat = customCategories.some(
                    (c) => c.name.toLowerCase() === cat.toLowerCase()
                  );
                  const busy = savingRuleKey === `category:${cat.toLowerCase()}`;
                  return (
                    <div
                      key={cat}
                      className={`px-3 py-2 flex items-center justify-between gap-2 ${
                        ov ? "bg-indigo-50/40" : "bg-white"
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: getCategoryColor(cat, customCategories) }}
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-900 truncate">{cat}</span>
                            {isCustomCat ? (
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-medium">
                                Custom
                              </span>
                            ) : null}
                            {ov ? (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700 text-[9px] font-medium">
                                Override
                              </span>
                            ) : null}
                          </div>
                          <div className="text-[10px] text-slate-500 capitalize">
                            Default: {defaultBucket}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[10px]">
                          {(["needs", "wants", "savings"] as BudgetBucket[]).map((b) => (
                            <button
                              key={b}
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (b === defaultBucket) {
                                  if (ov) deleteAllocationOverride("category", cat, cat);
                                } else if (b !== ov?.bucket) {
                                  saveAllocationOverride({
                                    scope: "category",
                                    targetKey: cat,
                                    displayLabel: cat,
                                    bucket: b,
                                  });
                                }
                              }}
                              className={`px-2 py-0.5 rounded-md font-medium capitalize cursor-pointer transition-colors ${
                                activeBucket === b
                                  ? b === "needs"
                                    ? "bg-indigo-600 text-white"
                                    : b === "savings"
                                      ? "bg-emerald-600 text-white"
                                      : "bg-amber-500 text-white"
                                  : "text-slate-600 hover:text-slate-900"
                              }`}
                            >
                              {b}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </ModalOverlay>
      ) : null}

      {/* Merchant Deep-Dive Modal */}
      {inspectedMerchant ? (
        <ModalOverlay onClose={() => setInspectedMerchantKey(null)} ariaLabel="Merchant details">
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">{inspectedMerchant.merchantName}</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {inspectedMerchant.category} • {inspectedMerchant.transactionCount} charges (
                  {formatShortDate(inspectedMerchant.firstDate)} – {formatShortDate(inspectedMerchant.lastDate)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedMerchantKey(null)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 font-mono">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-sans text-slate-500 uppercase">Lifetime Total</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">
                  {formatCurrency(inspectedMerchant.totalSpent)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-sans text-slate-500 uppercase">Avg Charge</div>
                <div className="text-base font-bold text-sky-700 mt-0.5">
                  {formatCurrency(inspectedMerchant.averageAmount)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-sans text-slate-500 uppercase">Transactions</div>
                <div className="text-base font-bold text-emerald-700 mt-0.5">
                  {inspectedMerchant.transactionCount}
                </div>
              </div>
            </div>

            {/* Monthly Sparkline Bars */}
            {inspectedMerchant.monthlySeries.length > 1 ? (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Monthly Spend Trend</div>
                <div className="flex items-end gap-2 h-20 pt-2">
                  {(() => {
                    const max = Math.max(1, ...inspectedMerchant.monthlySeries.map((s) => s.spent));
                    return inspectedMerchant.monthlySeries.map((pt) => (
                      <div key={pt.month} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                        <div
                          className="w-full max-w-[28px] rounded-t bg-emerald-500/80"
                          style={{ height: `${Math.max(8, (pt.spent / max) * 100)}%` }}
                          title={`${pt.month}: ${formatCurrency(pt.spent)}`}
                        />
                        <span className="text-[9px] font-mono text-slate-500">{pt.month.slice(5)}</span>
                      </div>
                    ));
                  })()}
                </div>
              </div>
            ) : null}

            {/* Recent Charges */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Recent Charges</div>
                <button
                  type="button"
                  onClick={() => {
                    const name = inspectedMerchant.merchantName;
                    setInspectedMerchantKey(null);
                    onInspectMerchant(name);
                  }}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <ListFilter className="w-3 h-3" />
                  <span>Edit all in Transactions</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
              <div className="divide-y divide-slate-200/80 max-h-56 overflow-y-auto">
                {inspectedMerchantTxs.map((tx) => (
                  <div key={tx.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-slate-700 truncate">{tx.name}</div>
                      <div className="text-[10px] text-slate-500">
                        {tx.date} • {tx.accountName}
                      </div>
                    </div>
                    <span className="font-mono font-semibold text-slate-900 shrink-0">
                      -{formatCurrency(tx.amount)}
                    </span>
                  </div>
                ))}
              </div>
              {allInspectedMerchantTxs.length > 30 ? (
                <div className="flex justify-center pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAllMerchantTxs((prev) => !prev)}
                    className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium cursor-pointer"
                  >
                    {showAllMerchantTxs
                      ? "Show fewer"
                      : `Show all ${allInspectedMerchantTxs.length} charges`}
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </ModalOverlay>
      ) : null}
    </div>
  );
}
