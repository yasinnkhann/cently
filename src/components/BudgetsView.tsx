"use client";

import { useState } from "react";
import { Check, Pencil, PiggyBank, RefreshCcw, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import {
  getCategoryColor,
  type BudgetRecord,
  type CategoryBreakdown,
  type CategoryName,
  type CustomCategoryRecord,
  type SafeToSpendSummary,
} from "@/types/finance";
import { formatCurrency } from "@/lib/format";

interface BudgetsViewProps {
  monthLabel: string;
  categoryBreakdown: CategoryBreakdown[];
  budgets: BudgetRecord[];
  expenseCategories: CategoryName[];
  customCategories: CustomCategoryRecord[];
  safeToSpend: SafeToSpendSummary;
  totalIncome: number;
  totalSpending: number;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export default function BudgetsView({
  monthLabel,
  categoryBreakdown,
  budgets,
  expenseCategories,
  customCategories,
  safeToSpend,
  totalIncome,
  totalSpending,
  onRefresh,
  onNotify,
}: BudgetsViewProps) {
  const [editingCat, setEditingCat] = useState<CategoryName | null>(null);
  const [limitInput, setLimitInput] = useState("");
  const [rolloverInput, setRolloverInput] = useState(false);
  const [saving, setSaving] = useState(false);
  const [autoSuggesting, setAutoSuggesting] = useState(false);

  const budgetMap = new Map(budgets.map((b) => [b.category, b]));
  const spentMap = new Map(categoryBreakdown.map((c) => [c.category, c]));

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

  const startEdit = (cat: CategoryName) => {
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
      const res = await fetch("/api/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          budgets: suggestedCandidates.map((c) => ({
            category: c.category,
            monthlyLimit: c.suggestedLimit!,
            rollover: false,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Auto-suggest failed");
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

  return (
    <div className="space-y-5">
      {/* Safe to Spend Strip */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-sky-50/80 via-white to-emerald-50/50 shadow-xs border border-slate-200 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center ${
              safeToSpend.safeToSpend >= 0
                ? "bg-emerald-50 text-emerald-600"
                : "bg-rose-50 text-rose-600"
            }`}
          >
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-wider text-slate-500">Safe to Spend</div>
            <div className="text-[11px] text-slate-500">
              Cash {formatCurrency(safeToSpend.liquidCash, { decimals: 0 })} − Cards{" "}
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
            safeToSpend.safeToSpend >= 0 ? "text-emerald-600" : "text-rose-600"
          }`}
        >
          {formatCurrency(safeToSpend.safeToSpend, { decimals: 0 })}
        </div>
      </div>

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
                Set monthly limits, enable unused-budget rollover, or auto-suggest from past spending.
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
          const budgetRec = budgetMap.get(category) ?? null;
          const baseLimit = budgetRec ? budgetRec.monthlyLimit : null;
          const rolloverAmount = stats?.rolloverAmount ?? 0;
          const effectiveLimit = stats?.effectiveBudgetLimit ?? baseLimit;
          const pct = effectiveLimit && effectiveLimit > 0 ? (spent / effectiveLimit) * 100 : 0;
          const isOver = effectiveLimit !== null && spent > effectiveLimit;
          const isWarn = effectiveLimit !== null && !isOver && pct >= 80;
          const isEditing = editingCat === category;
          const color = getCategoryColor(category, customCategories);

          return (
            <div
              key={category}
              className={`p-4 rounded-2xl bg-white shadow-xs border transition-colors space-y-3 ${
                isOver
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
                    onClick={() => startEdit(category)}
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
                        onClick={() => void handleSaveBudget(category, "0", false)}
                        className="p-1.5 rounded-lg bg-rose-100 text-rose-700 cursor-pointer"
                        title="Remove budget"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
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
                        <span className="text-slate-500 font-mono">{Math.round(pct)}%</span>
                      </div>
                    </div>
                  ) : (
                    <div className="text-[11px] text-slate-500">
                      Last month: {formatCurrency(prevSpent, { decimals: 0 })}
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
