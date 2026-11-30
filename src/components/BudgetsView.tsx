"use client";

import { useState } from "react";
import { Check, Pencil, PiggyBank, Trash2 } from "lucide-react";
import {
  CATEGORY_COLORS,
  EXPENSE_CATEGORIES,
  type BudgetRecord,
  type CategoryBreakdown,
  type CategoryName,
} from "@/types/finance";
import { formatCurrency } from "@/lib/format";

interface BudgetsViewProps {
  monthLabel: string;
  categoryBreakdown: CategoryBreakdown[];
  budgets: BudgetRecord[];
  totalIncome: number;
  totalSpending: number;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export default function BudgetsView({
  monthLabel,
  categoryBreakdown,
  budgets,
  totalIncome,
  totalSpending,
  onRefresh,
  onNotify,
}: BudgetsViewProps) {
  const [editingCat, setEditingCat] = useState<CategoryName | null>(null);
  const [limitInput, setLimitInput] = useState("");
  const [saving, setSaving] = useState(false);

  const budgetMap = new Map(budgets.map((b) => [b.category, b.monthlyLimit]));
  const spentMap = new Map(categoryBreakdown.map((c) => [c.category, c]));

  const totalBudgeted = budgets.reduce((s, b) => s + b.monthlyLimit, 0);
  const spentOnBudgeted = budgets.reduce(
    (s, b) => s + (spentMap.get(b.category)?.spent ?? 0),
    0
  );
  const overallPct = totalBudgeted > 0 ? Math.min(100, (spentOnBudgeted / totalBudgeted) * 100) : 0;
  const remaining = totalBudgeted - spentOnBudgeted;

  const startEdit = (cat: CategoryName) => {
    setEditingCat(cat);
    const existing = budgetMap.get(cat);
    setLimitInput(existing ? String(existing) : "");
  };

  const handleSaveBudget = async (cat: CategoryName, rawValue: string) => {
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
        body: JSON.stringify({ category: cat, monthlyLimit: val }),
      });
      if (!res.ok) throw new Error("Failed to save budget");
      setEditingCat(null);
      await onRefresh();
      onNotify(
        val === 0 ? `Removed ${cat} budget` : `Set ${cat} budget to ${formatCurrency(val, { decimals: 0 })}/mo`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save budget", "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Overall Budget Summary Banner */}
      <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center">
              <PiggyBank className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-white">
                {monthLabel} Budget Tracker
              </h3>
              <p className="text-xs text-slate-400">
                Click any category below to set or adjust its monthly limit.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs font-mono">
            <div>
              <div className="text-[10px] uppercase text-slate-500">Budgeted Spend</div>
              <div className="text-sm font-bold text-white">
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
                  remaining >= 0 ? "text-emerald-400" : "text-rose-400"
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
                    totalIncome - totalSpending >= 0 ? "text-emerald-400" : "text-rose-400"
                  }`}
                >
                  {formatCurrency(totalIncome - totalSpending, { signed: true, decimals: 0 })}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {totalBudgeted > 0 ? (
          <div className="h-2.5 w-full rounded-full bg-slate-800/90 overflow-hidden">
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
        {EXPENSE_CATEGORIES.map((category) => {
          const stats = spentMap.get(category);
          const spent = stats?.spent ?? 0;
          const prevSpent = stats?.previousSpent ?? 0;
          const limit = budgetMap.get(category) ?? null;
          const pct = limit && limit > 0 ? (spent / limit) * 100 : 0;
          const isOver = limit !== null && spent > limit;
          const isWarn = limit !== null && !isOver && pct >= 80;
          const isEditing = editingCat === category;
          const color = CATEGORY_COLORS[category];

          return (
            <div
              key={category}
              className={`p-4 rounded-2xl bg-[#111722] border transition-colors space-y-3 ${
                isOver
                  ? "border-rose-500/40"
                  : isWarn
                    ? "border-amber-500/35"
                    : "border-slate-800/80"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: color }} />
                  <span className="text-sm font-semibold text-white">{category}</span>
                </div>

                {!isEditing ? (
                  <button
                    type="button"
                    onClick={() => startEdit(category)}
                    className="px-2 py-1 rounded-lg bg-[#0c121d] hover:bg-slate-800 text-[11px] text-slate-300 inline-flex items-center gap-1 cursor-pointer border border-slate-800"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{limit !== null ? "Edit" : "Set Limit"}</span>
                  </button>
                ) : null}
              </div>

              {isEditing ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleSaveBudget(category, limitInput);
                  }}
                  className="flex items-center gap-2"
                >
                  <input
                    type="number"
                    min="0"
                    step="10"
                    autoFocus
                    value={limitInput}
                    onChange={(e) => setLimitInput(e.target.value)}
                    placeholder="Monthly $"
                    className="flex-1 px-2.5 py-1.5 rounded-lg bg-[#0a0f18] border border-emerald-500/60 text-xs font-mono text-white outline-none"
                  />
                  <button
                    type="submit"
                    disabled={saving}
                    className="p-1.5 rounded-lg bg-emerald-500 text-[#07110d] cursor-pointer"
                    title="Save"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  {limit !== null ? (
                    <button
                      type="button"
                      onClick={() => void handleSaveBudget(category, "0")}
                      className="p-1.5 rounded-lg bg-rose-500/20 text-rose-300 cursor-pointer"
                      title="Remove budget"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </form>
              ) : (
                <>
                  <div className="flex items-baseline justify-between font-mono">
                    <span className="text-lg font-bold text-white">
                      {formatCurrency(spent, { decimals: 0 })}
                    </span>
                    {limit !== null ? (
                      <span className="text-xs text-slate-400">
                        of {formatCurrency(limit, { decimals: 0 })}
                      </span>
                    ) : (
                      <span className="text-[11px] text-slate-500">No limit set</span>
                    )}
                  </div>

                  {limit !== null ? (
                    <div className="space-y-1.5">
                      <div className="h-2 w-full rounded-full bg-slate-800/90 overflow-hidden">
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
                              ? "text-rose-400 font-medium"
                              : isWarn
                                ? "text-amber-300"
                                : "text-emerald-400"
                          }
                        >
                          {isOver
                            ? `Over by ${formatCurrency(spent - limit, { decimals: 0 })}`
                            : `${formatCurrency(limit - spent, { decimals: 0 })} left`}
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
