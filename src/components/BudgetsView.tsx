"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ArrowRightLeft,
  ArrowUpRight,
  Check,
  ChevronRight,
  EyeOff,
  GitFork,
  ListFilter,
  Pencil,
  PiggyBank,
  RefreshCcw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Tag,
  Trash2,
  X,
} from "lucide-react";
import {
  getCategoryColor,
  type BudgetRecord,
  type CategoryBreakdown,
  type CategoryName,
  type CustomCategoryRecord,
  type SafeToSpendSummary,
  type TransactionRecord,
} from "@/types/finance";
import { getBudgetCategoryContributors } from "@/lib/categoryContributors";
import { findMatchingTransactionsForMerchantKey } from "@/lib/rulePreview";
import { formatShortDate } from "@/lib/format";
import { fetchJson } from "@/lib/http";
import { useMoney } from "@/components/PrivacyProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import ModalOverlay from "@/components/ModalOverlay";

interface BudgetsViewProps {
  selectedMonth: string;
  monthLabel: string;
  categoryBreakdown: CategoryBreakdown[];
  budgets: BudgetRecord[];
  transactions: TransactionRecord[];
  allCategories: CategoryName[];
  expenseCategories: CategoryName[];
  customCategories: CustomCategoryRecord[];
  safeToSpend: SafeToSpendSummary;
  safeToSpendMode: "all" | "checking";
  onChangeSafeToSpendMode: (mode: "all" | "checking") => void;
  totalIncome: number;
  totalSpending: number;
  initialInspectCategory?: CategoryName | null;
  onInspectTransactions: (category: CategoryName) => void;
  onOpenTransaction: (txId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export default function BudgetsView({
  selectedMonth,
  monthLabel,
  categoryBreakdown,
  budgets,
  transactions,
  allCategories,
  expenseCategories,
  customCategories,
  safeToSpend,
  safeToSpendMode,
  onChangeSafeToSpendMode,
  totalIncome,
  totalSpending,
  initialInspectCategory = null,
  onInspectTransactions,
  onOpenTransaction,
  onRefresh,
  onNotify,
}: BudgetsViewProps) {
  const { formatMoney: formatCurrency } = useMoney();
  const confirm = useConfirm();
  const [editingCat, setEditingCat] = useState<CategoryName | null>(null);
  const [inspectCat, setInspectCat] = useState<CategoryName | null>(initialInspectCategory);
  const [limitInput, setLimitInput] = useState("");
  const [rolloverInput, setRolloverInput] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoSuggesting, setAutoSuggesting] = useState(false);

  // Inline transaction recategorization inside breakdown modal
  const [movingTxId, setMovingTxId] = useState<string | null>(null);
  const [moveCategory, setMoveCategory] = useState<CategoryName>("Other");
  const [moveApplyRule, setMoveApplyRule] = useState(true);
  const [savingMove, setSavingMove] = useState(false);

  useEffect(() => {
    if (initialInspectCategory) {
      setInspectCat(initialInspectCategory);
      setMovingTxId(null);
    }
  }, [initialInspectCategory]);

  const budgetMap = new Map(budgets.map((b) => [b.category, b]));
  const spentMap = new Map(categoryBreakdown.map((c) => [c.category, c]));

  const inspectedContributors = useMemo(() => {
    if (!inspectCat) return [];
    return getBudgetCategoryContributors(transactions, selectedMonth, inspectCat);
  }, [inspectCat, selectedMonth, transactions]);

  const totalBudgeted = budgets.reduce((s, b) => {
    const stats = spentMap.get(b.category);
    return s + (stats?.effectiveBudgetLimit ?? b.monthlyLimit);
  }, 0);
  const spentOnBudgeted = budgets.reduce(
    (s, b) => s + (spentMap.get(b.category)?.spent ?? 0),
    0
  );
  const overallPct = totalBudgeted > 0 ? Math.min(100, (spentOnBudgeted / totalBudgeted) * 100) : 0;
  const remaining = totalBudgeted - spentOnBudgeted;

  const suggestedCandidates = categoryBreakdown.filter(
    (c) => !budgetMap.has(c.category) && c.suggestedLimit != null && c.suggestedLimit > 0
  );

  const closeInspect = () => {
    setInspectCat(null);
    setMovingTxId(null);
  };

  const startEdit = (cat: CategoryName) => {
    closeInspect();
    setEditingCat(cat);
    const existing = budgetMap.get(cat);
    const suggested = spentMap.get(cat)?.suggestedLimit;
    setLimitInput(existing ? String(existing.monthlyLimit) : suggested ? String(suggested) : "");
    setRolloverInput(Boolean(existing?.rollover));
  };

  const handleSaveBudget = async (cat: CategoryName, rawValue: string, rollover = rolloverInput) => {
    const val = Number(rawValue);
    if (!Number.isFinite(val) || val < 0) {
      onNotify("Enter a valid dollar limit (or 0 to remove)", "error");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/budgets", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ category: cat, monthlyLimit: val, rollover }),
      });
      if (!res.ok) throw new Error("Failed to save budget");
      setEditingCat(null);
      await onRefresh();
      onNotify(
        val === 0
          ? `Removed ${cat} budget`
          : `Set ${cat} budget to ${formatCurrency(val, { decimals: 0 })}/mo${rollover ? " (rollover on)" : ""}`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save budget", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleAutoSuggest = async () => {
    if (suggestedCandidates.length === 0) {
      onNotify("All active spending categories already have budgets set.", "info");
      return;
    }
    setAutoSuggesting(true);
    try {
      const data = await fetchJson<{ saved?: number }>("/api/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          budgets: suggestedCandidates.map((c) => ({
            category: c.category,
            monthlyLimit: c.suggestedLimit!,
            rollover: false,
          })),
        }),
        fallbackError: "Auto-suggest failed",
      });
      await onRefresh();
      onNotify(
        `Applied suggested budgets for ${data.saved} categor${data.saved === 1 ? "y" : "ies"}`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Auto-suggest failed", "error");
    } finally {
      setAutoSuggesting(false);
    }
  };

  const handleInlineMove = async (
    txId: string,
    merchant: string,
    payload: {
      category?: CategoryName;
      isTransfer?: boolean;
      isExcluded?: boolean;
      applyRuleToMerchant?: boolean;
    }
  ) => {
    setSavingMove(true);
    try {
      const body = await fetchJson<{ backfilled?: number }>(`/api/transactions/${txId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        fallbackError: "Failed to update transaction",
      });
      setMovingTxId(null);
      await onRefresh();
      if (payload.isExcluded) {
        onNotify(`Excluded ${merchant} from spending`, "info");
      } else if (payload.isTransfer || payload.category === "Transfer") {
        onNotify(
          payload.applyRuleToMerchant && (body.backfilled ?? 0) > 1
            ? `Marked ${body.backfilled} ${merchant} items as Transfers`
            : `Marked ${merchant} as Internal Transfer`,
          "success"
        );
      } else {
        onNotify(
          payload.applyRuleToMerchant && (body.backfilled ?? 0) > 1
            ? `Moved ${merchant} → ${payload.category} (saved rule across ${body.backfilled} rows)`
            : `Moved ${merchant} → ${payload.category}`,
          "success"
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Update failed", "error");
    } finally {
      setSavingMove(false);
    }
  };

  const inspectedStats = inspectCat ? spentMap.get(inspectCat) ?? null : null;
  const inspectedBudget = inspectCat ? budgetMap.get(inspectCat) ?? null : null;
  const inspectedLimit =
    inspectedStats?.effectiveBudgetLimit ?? (inspectedBudget ? inspectedBudget.monthlyLimit : null);
  const inspectedSpent = inspectedStats?.spent ?? 0;
  const inspectedPrevSpent = inspectedStats?.previousSpent ?? 0;
  const inspectedOver = inspectedLimit !== null && inspectedSpent > inspectedLimit;
  const inspectedPct =
    inspectedLimit && inspectedLimit > 0 ? Math.round((inspectedSpent / inspectedLimit) * 100) : null;

  return (
    <div className="space-y-5">
      {/* Safe to Spend Strip */}
      {(() => {
        const displaySts =
          safeToSpendMode === "checking" ? safeToSpend.checkingSafeToSpend : safeToSpend.safeToSpend;
        const displayCash =
          safeToSpendMode === "checking" ? safeToSpend.checkingCash : safeToSpend.liquidCash;
        return (
          <div className="p-4 rounded-2xl bg-gradient-to-r from-sky-50/80 via-white to-emerald-50/50 shadow-xs border border-slate-200 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                  displaySts >= 0 ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"
                }`}
              >
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[11px] uppercase tracking-wider text-slate-500">
                    Safe to Spend
                  </span>
                  <div className="inline-flex rounded-md bg-slate-100 border border-slate-200 p-0.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => onChangeSafeToSpendMode("checking")}
                      className={`px-1.5 py-0.5 rounded cursor-pointer transition-all ${
                        safeToSpendMode === "checking"
                          ? "bg-white text-slate-900 font-semibold shadow-2xs"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      Checking Only
                    </button>
                    <button
                      type="button"
                      onClick={() => onChangeSafeToSpendMode("all")}
                      className={`px-1.5 py-0.5 rounded cursor-pointer transition-all ${
                        safeToSpendMode === "all"
                          ? "bg-white text-slate-900 font-semibold shadow-2xs"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      All Cash
                    </button>
                  </div>
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  {safeToSpendMode === "checking" ? "Checking" : "All Cash"}{" "}
                  {formatCurrency(displayCash, { decimals: 0 })} − Cards{" "}
                  {formatCurrency(safeToSpend.creditCardDebt, { decimals: 0 })} − Bills{" "}
                  {formatCurrency(safeToSpend.upcomingBills30d, { decimals: 0 })}
                  {safeToSpend.monthlyGoalSavings > 0
                    ? ` − Goals ${formatCurrency(safeToSpend.monthlyGoalSavings, { decimals: 0 })}`
                    : ""}
                </div>
              </div>
            </div>
            <div
              className={`text-2xl font-bold font-mono ${
                displaySts >= 0 ? "text-emerald-600" : "text-rose-600"
              }`}
            >
              {formatCurrency(displaySts, { decimals: 0 })}
            </div>
          </div>
        );
      })()}

      {/* Overall Budget Summary Banner */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <PiggyBank className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">{monthLabel} Budget Tracker</h3>
              <p className="text-xs text-slate-500">
                Click any category card to inspect and re-categorize charges inline without leaving Budgets.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
            {suggestedCandidates.length > 0 ? (
              <button
                type="button"
                disabled={autoSuggesting}
                onClick={() => void handleAutoSuggest()}
                className="px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-300 text-indigo-700 font-sans font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {autoSuggesting
                    ? "Applying..."
                    : `Auto-Suggest (${suggestedCandidates.length})`}
                </span>
              </button>
            ) : null}

            <div>
              <div className="text-[10px] uppercase text-slate-500">Budgeted Spend</div>
              <div className="text-sm font-bold text-slate-900">
                {formatCurrency(spentOnBudgeted, { decimals: 0 })}{" "}
                <span className="text-slate-500 font-normal">
                  / {formatCurrency(totalBudgeted, { decimals: 0 })}
                </span>
              </div>
              {totalSpending > spentOnBudgeted + 0.5 ? (
                <div className="text-[10px] text-slate-500 font-sans">
                  +{formatCurrency(totalSpending - spentOnBudgeted, { decimals: 0 })} unbudgeted
                </div>
              ) : null}
            </div>
            <div>
              <div className="text-[10px] uppercase text-slate-500">
                {remaining >= 0 ? "Left in Budget" : "Over Budget"}
              </div>
              <div
                className={`text-sm font-bold ${
                  remaining >= 0 ? "text-emerald-600" : "text-rose-600"
                }`}
              >
                {formatCurrency(Math.abs(remaining), { decimals: 0 })}
              </div>
            </div>
            {totalIncome > 0 ? (
              <div>
                <div className="text-[10px] uppercase text-slate-500">Projected Net</div>
                <div
                  className={`text-sm font-bold ${
                    totalIncome - totalSpending >= 0 ? "text-emerald-600" : "text-rose-600"
                  }`}
                >
                  {formatCurrency(totalIncome - totalSpending, { signed: true, decimals: 0 })}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {totalBudgeted > 0 ? (
          <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                remaining < 0
                  ? "bg-rose-500"
                  : overallPct >= 80
                    ? "bg-amber-400"
                    : "bg-emerald-500"
              }`}
              style={{ width: `${overallPct}%` }}
            />
          </div>
        ) : null}
      </div>

      {/* Category Budget Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {expenseCategories.map((category) => {
          const stats = spentMap.get(category);
          const spent = stats?.spent ?? 0;
          const prevSpent = stats?.previousSpent ?? 0;
          const txCount = stats?.transactionCount ?? 0;
          const budgetRec = budgetMap.get(category) ?? null;
          const baseLimit = budgetRec ? budgetRec.monthlyLimit : null;
          const rolloverAmount = stats?.rolloverAmount ?? 0;
          const effectiveLimit = stats?.effectiveBudgetLimit ?? baseLimit;
          const pct = effectiveLimit && effectiveLimit > 0 ? (spent / effectiveLimit) * 100 : 0;
          const isOver = effectiveLimit !== null && spent > effectiveLimit;
          const isWarn = effectiveLimit !== null && !isOver && pct >= 80;
          const isEditing = editingCat === category;
          const isInspected = inspectCat === category;
          const color = getCategoryColor(category, customCategories);

          return (
            <div
              key={category}
              onClick={() => {
                if (!isEditing) {
                  setInspectCat(category);
                  setMovingTxId(null);
                }
              }}
              className={`p-4 rounded-2xl bg-white shadow-xs border transition-all space-y-3 ${
                !isEditing ? "cursor-pointer hover:shadow-md hover:border-slate-300" : ""
              } ${
                isInspected
                  ? "ring-2 ring-emerald-500/40 border-emerald-400"
                  : isOver
                    ? "border-rose-300"
                    : isWarn
                      ? "border-amber-300"
                      : "border-slate-200/90"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: color }} />
                  <span className="text-sm font-semibold text-slate-900 truncate">{category}</span>
                  {budgetRec?.rollover ? (
                    <span
                      title="Unused balance rolls over into next month"
                      className="text-[9px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 inline-flex items-center gap-0.5 shrink-0"
                    >
                      <RefreshCcw className="w-2.5 h-2.5" />
                      Rollover
                    </span>
                  ) : null}
                </div>

                {!isEditing ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      startEdit(category);
                    }}
                    className="px-2 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-[11px] text-slate-600 inline-flex items-center gap-1 cursor-pointer border border-slate-200 shrink-0"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{baseLimit !== null ? "Edit" : "Set Limit"}</span>
                  </button>
                ) : null}
              </div>

              {isEditing ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveBudget(category, limitInput, rolloverInput);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="space-y-2.5"
                >
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      step="10"
                      autoFocus
                      value={limitInput}
                      onChange={(e) => setLimitInput(e.target.value)}
                      placeholder="Monthly $"
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-emerald-500/60 text-xs font-mono text-slate-900 outline-none"
                    />
                    <button
                      type="submit"
                      disabled={saving}
                      className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer"
                      title="Save"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    {baseLimit !== null ? (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => {
                          void (async () => {
                            const ok = await confirm({
                              title: "Remove budget",
                              message: `Remove the ${category} budget?`,
                              confirmLabel: "Remove",
                            });
                            if (!ok) return;
                            await handleSaveBudget(category, "0", false);
                          })();
                        }}
                        className="p-1.5 rounded-lg bg-rose-100 text-rose-700 cursor-pointer disabled:opacity-50"
                        title="Remove budget"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setEditingCat(null)}
                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                      title="Cancel"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rolloverInput}
                      onChange={(e) => setRolloverInput(e.target.checked)}
                      className="accent-sky-400"
                    />
                    <span>Roll over unused budget from prior month</span>
                  </label>
                </form>
              ) : (
                <>
                  <div className="flex items-baseline justify-between font-mono">
                    <span className="text-lg font-bold text-slate-900">
                      {formatCurrency(spent, { decimals: 0 })}
                    </span>
                    {effectiveLimit !== null ? (
                      <span className="text-xs text-slate-500">
                        of {formatCurrency(effectiveLimit, { decimals: 0 })}
                        {rolloverAmount > 0 ? (
                          <span className="text-sky-600 text-[10px] ml-1">
                            (+{formatCurrency(rolloverAmount, { decimals: 0 })})
                          </span>
                        ) : null}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-500">
                        {stats?.suggestedLimit
                          ? `Suggested: ${formatCurrency(stats.suggestedLimit, { decimals: 0 })}`
                          : "No limit set"}
                      </span>
                    )}
                  </div>

                  {effectiveLimit !== null ? (
                    <div className="space-y-1.5">
                      <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            isOver ? "bg-rose-500" : isWarn ? "bg-amber-400" : "bg-emerald-500"
                          }`}
                          style={{ width: `${Math.min(100, pct)}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px]">
                        <span
                          className={
                            isOver
                              ? "text-rose-600 font-medium"
                              : isWarn
                                ? "text-amber-700"
                                : "text-emerald-600"
                          }
                        >
                          {isOver
                            ? `Over by ${formatCurrency(spent - effectiveLimit, { decimals: 0 })}`
                            : `${formatCurrency(effectiveLimit - spent, { decimals: 0 })} left`}
                        </span>
                        <div className="flex items-center gap-2 font-mono text-slate-500">
                          {txCount > 0 ? (
                            <span className="inline-flex items-center gap-0.5 text-slate-500 font-sans">
                              {txCount} tx{txCount === 1 ? "" : "ns"}
                              <ChevronRight className="w-3 h-3 text-slate-400" />
                            </span>
                          ) : null}
                          <span>{Math.round(pct)}%</span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-[11px] text-slate-500">
                      <span>Last month: {formatCurrency(prevSpent, { decimals: 0 })}</span>
                      {txCount > 0 ? (
                        <span className="inline-flex items-center gap-0.5 text-emerald-700 font-medium">
                          {txCount} tx{txCount === 1 ? "" : "ns"}
                          <ChevronRight className="w-3 h-3" />
                        </span>
                      ) : null}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Category Spend Breakdown Modal with Inline Recategorize */}
      {inspectCat ? (
        <ModalOverlay onClose={closeInspect} ariaLabel={`Inspect ${inspectCat} budget`}>
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl bg-white border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: getCategoryColor(inspectCat, customCategories) }}
                  />
                  <h3 className="text-base font-bold text-slate-900">{inspectCat}</h3>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-medium">
                    {monthLabel}
                  </span>
                  {inspectedOver && inspectedLimit !== null ? (
                    <span className="px-2 py-0.5 rounded-full bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-semibold">
                      Over by {formatCurrency(inspectedSpent - inspectedLimit, { decimals: 0 })} ({inspectedPct}%)
                    </span>
                  ) : null}
                </div>
                <p className="text-[11px] text-slate-500 mt-1">
                  Exact transactions, splits, and refund offsets in {monthLabel} {inspectCat}. Fix any mis-categorized row right here.
                </p>
              </div>
              <button
                type="button"
                onClick={closeInspect}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer shrink-0"
                title="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* KPI Summary Row */}
            <div className="grid grid-cols-3 gap-2.5 font-mono">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-sans text-slate-500 uppercase">Spent ({monthLabel})</div>
                <div className={`text-base font-bold mt-0.5 ${inspectedOver ? "text-rose-600" : "text-slate-900"}`}>
                  {formatCurrency(inspectedSpent)}
                </div>
                <div className="text-[10px] font-sans text-slate-500 mt-0.5">
                  {inspectedContributors.length} item{inspectedContributors.length === 1 ? "" : "s"}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-sans text-slate-500 uppercase">Budget Limit</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">
                  {inspectedLimit !== null ? formatCurrency(inspectedLimit, { decimals: 0 }) : "—"}
                </div>
                <div className="text-[10px] font-sans text-slate-500 mt-0.5">
                  {inspectedStats?.rolloverAmount
                    ? `Incl. +${formatCurrency(inspectedStats.rolloverAmount, { decimals: 0 })} rollover`
                    : inspectedStats?.suggestedLimit
                      ? `Suggested: ${formatCurrency(inspectedStats.suggestedLimit, { decimals: 0 })}`
                      : "Monthly cap"}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-sans text-slate-500 uppercase">Last Month</div>
                <div className="text-base font-bold text-slate-700 mt-0.5">
                  {formatCurrency(inspectedPrevSpent, { decimals: 0 })}
                </div>
                <div className="text-[10px] font-sans text-slate-500 mt-0.5">
                  {inspectedPrevSpent > 0
                    ? `${inspectedSpent >= inspectedPrevSpent ? "+" : ""}${formatCurrency(
                        inspectedSpent - inspectedPrevSpent,
                        { decimals: 0 }
                      )} MoM`
                    : "Prior month"}
                </div>
              </div>
            </div>

            {/* Itemized Transactions */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
                <span>Breakdown ({inspectedContributors.length})</span>
                <span>Largest First</span>
              </div>

              {inspectedContributors.length === 0 ? (
                <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center text-slate-500 text-xs">
                  No expenses categorized as {inspectCat} in {monthLabel}.
                </div>
              ) : (
                <div className="divide-y divide-slate-200/80 max-h-72 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/40 px-3">
                  {inspectedContributors.map((item) => {
                    const isOffset = item.amount < 0;
                    const isMovingThis = movingTxId === item.transactionId;
                    const matchSummary = isMovingThis
                      ? findMatchingTransactionsForMerchantKey(transactions, item.normalizedMerchant)
                      : null;

                    return (
                      <div key={item.key} className="py-2.5 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => {
                                  closeInspect();
                                  onOpenTransaction(item.transactionId);
                                }}
                                title="Open full transaction editor (splits, tags, notes)"
                                className="font-semibold text-slate-900 hover:text-emerald-700 hover:underline truncate text-left cursor-pointer"
                              >
                                {item.merchant}
                              </button>
                              {item.kind === "split" ? (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[9px] font-medium inline-flex items-center gap-0.5">
                                  <GitFork className="w-2.5 h-2.5" /> Split
                                </span>
                              ) : item.kind === "reimbursement" ? (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[9px] font-medium inline-flex items-center gap-0.5">
                                  <RotateCcw className="w-2.5 h-2.5" /> Offset
                                </span>
                              ) : null}
                            </div>
                            {item.rawName && item.rawName.toLowerCase() !== item.merchant.toLowerCase() ? (
                              <div className="text-[10px] text-slate-500 font-mono truncate">
                                {item.rawName}
                              </div>
                            ) : null}
                            <div className="text-[10px] text-slate-500">
                              {formatShortDate(item.date)} • {item.accountName}
                              {item.notes ? ` • "${item.notes}"` : ""}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`font-mono font-semibold ${
                                isOffset ? "text-emerald-600" : "text-slate-900"
                              }`}
                            >
                              {isOffset
                                ? `+${formatCurrency(Math.abs(item.amount))}`
                                : `-${formatCurrency(item.amount)}`}
                            </span>

                            {item.kind === "charge" ? (
                              <button
                                type="button"
                                onClick={() => {
                                  if (isMovingThis) {
                                    setMovingTxId(null);
                                  } else {
                                    setMovingTxId(item.transactionId);
                                    setMoveCategory(
                                      inspectCat === "Loans & Debt" ? "Other" : "Loans & Debt"
                                    );
                                    setMoveApplyRule(true);
                                  }
                                }}
                                title="Re-categorize or exclude right here"
                                className={`px-2 py-1 rounded-lg border text-[10px] font-medium inline-flex items-center gap-1 cursor-pointer transition-colors ${
                                  isMovingThis
                                    ? "bg-emerald-50 border-emerald-300 text-emerald-700"
                                    : "bg-white hover:bg-slate-100 border-slate-200 text-slate-600"
                                }`}
                              >
                                <Tag className="w-3 h-3" />
                                <span>{isMovingThis ? "Close" : "Move"}</span>
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {/* Inline Quick Re-categorizer */}
                        {isMovingThis ? (
                          <div className="p-2.5 rounded-xl bg-white border border-emerald-200 shadow-2xs space-y-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <select
                                value={moveCategory}
                                onChange={(e) => setMoveCategory(e.target.value as CategoryName)}
                                className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-xs text-slate-900 outline-none"
                              >
                                {allCategories
                                  .filter((c) => c !== "Income")
                                  .map((c) => (
                                    <option key={c} value={c}>
                                      Move to {c}
                                    </option>
                                  ))}
                              </select>

                              <button
                                type="button"
                                disabled={savingMove}
                                onClick={() =>
                                  void handleInlineMove(item.transactionId, item.merchant, {
                                    category: moveCategory,
                                    isTransfer: moveCategory === "Transfer",
                                    applyRuleToMerchant: moveApplyRule,
                                  })
                                }
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                              >
                                <Check className="w-3 h-3" />
                                <span>{savingMove ? "Saving..." : "Apply"}</span>
                              </button>

                              <button
                                type="button"
                                disabled={savingMove}
                                onClick={() =>
                                  void handleInlineMove(item.transactionId, item.merchant, {
                                    category: "Transfer",
                                    isTransfer: true,
                                    applyRuleToMerchant: moveApplyRule,
                                  })
                                }
                                title="Mark as Internal Transfer (excluded from cash flow & budgets)"
                                className="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-indigo-50 hover:text-indigo-700 text-slate-600 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <ArrowRightLeft className="w-3 h-3" />
                                <span>Transfer</span>
                              </button>

                              <button
                                type="button"
                                disabled={savingMove}
                                onClick={() =>
                                  void handleInlineMove(item.transactionId, item.merchant, {
                                    isExcluded: true,
                                  })
                                }
                                title="Exclude from spending totals"
                                className="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 hover:text-rose-700 text-slate-600 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                              >
                                <EyeOff className="w-3 h-3" />
                                <span>Exclude</span>
                              </button>
                            </div>

                            {item.normalizedMerchant && item.normalizedMerchant !== "unknown" ? (
                              <label className="flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={moveApplyRule}
                                  onChange={(e) => setMoveApplyRule(e.target.checked)}
                                  className="accent-emerald-600"
                                />
                                <span>
                                  Always categorize <strong>&quot;{item.merchant}&quot;</strong> this way
                                  {matchSummary && matchSummary.totalMatches > 1 ? (
                                    <span className="ml-1 text-emerald-700 font-medium">
                                      (updates {matchSummary.totalMatches} matching transactions)
                                    </span>
                                  ) : null}
                                </span>
                              </label>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {inspectedOver ? (
              <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                Click <strong>Move</strong> on any row above to re-categorize it right here, or click the merchant name to split/tag it.
              </div>
            ) : null}

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200">
              <button
                type="button"
                onClick={() => startEdit(inspectCat)}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200/80 text-slate-700 font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Edit {inspectCat} Limit</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const cat = inspectCat;
                  closeInspect();
                  onInspectTransactions(cat);
                }}
                className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-xs"
              >
                <ListFilter className="w-3.5 h-3.5" />
                <span>Filter in Transactions</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </ModalOverlay>
      ) : null}
    </div>
  );
}
