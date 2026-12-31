"use client";

import { useState } from "react";
import {
  Calendar,
  CheckCircle2,
  CreditCard,
  Link2,
  Pencil,
  PiggyBank,
  Plus,
  Target,
  Trash2,
  X,
} from "lucide-react";
import type {
  AccountRecord,
  FinancialGoalRecord,
  GoalType,
  ManualAssetRecord,
} from "@/types/finance";
import { formatShortDate } from "@/lib/format";
import { fetchJson } from "@/lib/http";
import { useMoney } from "@/components/PrivacyProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import ModalOverlay from "@/components/ModalOverlay";

interface GoalsViewProps {
  goals: FinancialGoalRecord[];
  accounts: AccountRecord[];
  manualAssets?: ManualAssetRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

const GOAL_COLORS = [
  "#10b981",
  "#38bdf8",
  "#6366f1",
  "#a855f7",
  "#ec4899",
  "#f59e0b",
  "#14b8a6",
  "#f43f5e",
];

export default function GoalsView({
  goals,
  accounts,
  manualAssets = [],
  onRefresh,
  onNotify,
}: GoalsViewProps) {
  const { formatMoney: formatCurrency } = useMoney();
  const confirm = useConfirm();
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<FinancialGoalRecord | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState<GoalType>("savings");
  const [targetAmount, setTargetAmount] = useState("");
  const [currentAmount, setCurrentAmount] = useState("");
  const [monthlyContribution, setMonthlyContribution] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [linkedAccountId, setLinkedAccountId] = useState("");
  const [linkedManualAssetId, setLinkedManualAssetId] = useState("");
  const [color, setColor] = useState(GOAL_COLORS[0]);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [addingId, setAddingId] = useState<string | null>(null);

  const totalSaved = goals.reduce((s, g) => s + g.effectiveCurrentAmount, 0);
  const totalTarget = goals.reduce((s, g) => s + g.targetAmount, 0);
  const totalMonthly = goals
    .filter((g) => g.remainingAmount > 0)
    .reduce((s, g) => s + g.monthlyContribution, 0);
  const completedCount = goals.filter((g) => g.remainingAmount <= 0.01).length;

  const openCreate = (presetType: GoalType = "savings") => {
    setEditing(null);
    setType(presetType);
    setName("");
    setTargetAmount("");
    setCurrentAmount("0");
    setMonthlyContribution("500");
    setTargetDate("");
    setLinkedAccountId("");
    setLinkedManualAssetId("");
    setColor(presetType === "debt_payoff" ? "#f59e0b" : "#10b981");
    setNotes("");
    setModalOpen(true);
  };

  const openEdit = (g: FinancialGoalRecord) => {
    setEditing(g);
    setType(g.type);
    setName(g.name);
    setTargetAmount(String(g.targetAmount));
    setCurrentAmount(String(g.currentAmount));
    setMonthlyContribution(String(g.monthlyContribution));
    setTargetDate(g.targetDate ?? "");
    setLinkedAccountId(g.linkedAccountId ?? "");
    setLinkedManualAssetId(!g.linkedAccountId ? g.linkedManualAssetId ?? "" : "");
    setColor(g.color);
    setNotes(g.notes ?? "");
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const url = editing ? `/api/goals/${editing.id}` : "/api/goals";
      const method = editing ? "PATCH" : "POST";
      await fetchJson(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          type,
          targetAmount: Number(targetAmount),
          currentAmount: Number(currentAmount || 0),
          monthlyContribution: Number(monthlyContribution || 0),
          targetDate: targetDate || null,
          linkedAccountId: linkedAccountId || null,
          linkedManualAssetId: linkedAccountId ? null : linkedManualAssetId || null,
          color,
          notes: notes.trim() || null,
        }),
        fallbackError: "Failed to save goal",
      });
      setModalOpen(false);
      await onRefresh();
      onNotify(editing ? `Updated "${name.trim()}"` : `Created goal "${name.trim()}"`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save goal", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleQuickContribute = async (goal: FinancialGoalRecord, amount: number) => {
    setAddingId(goal.id);
    try {
      const res = await fetch(`/api/goals/${goal.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ addContribution: amount }),
      });
      if (!res.ok) throw new Error("Failed to add contribution");
      await onRefresh();
      onNotify(
        `Added +${formatCurrency(amount, { decimals: Number.isInteger(amount) ? 0 : 2 })} to ${goal.name}`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to update goal", "error");
    } finally {
      setAddingId(null);
    }
  };

  const handleDelete = async (goal: FinancialGoalRecord) => {
    const ok = await confirm({
      title: "Delete goal",
      message: `Delete goal "${goal.name}"?`,
      confirmLabel: "Delete",
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/goals/${goal.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete goal");
      await onRefresh();
      onNotify(`Deleted goal "${goal.name}"`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Delete failed", "error");
    }
  };

  return (
    <div className="space-y-5">
      {/* Top KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Progress Saved / Paid</div>
          <div className="text-2xl font-bold font-mono text-emerald-600 mt-1">
            {formatCurrency(totalSaved, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            of {formatCurrency(totalTarget, { decimals: 0 })} combined target
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Monthly Goal Plan</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
            {formatCurrency(totalMonthly, { decimals: 0 })}
            <span className="text-xs font-normal text-slate-500">/mo</span>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Reserved inside Safe to Spend</div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Overall Completion</div>
          <div className="text-2xl font-bold font-mono text-sky-600 mt-1">
            {totalTarget > 0
              ? `${Math.min(100, (totalSaved / totalTarget) * 100)
                  .toFixed(1)
                  .replace(/\.0$/, "")}%`
              : "0%"}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {completedCount} of {goals.length} goal{goals.length === 1 ? "" : "s"} completed
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90 flex flex-col justify-between">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">New Goal</div>
          <div className="flex items-center gap-2 mt-2">
            <button
              type="button"
              onClick={() => openCreate("savings")}
              className="flex-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Savings
            </button>
            <button
              type="button"
              onClick={() => openCreate("debt_payoff")}
              className="flex-1 px-3 py-2 rounded-lg bg-amber-100 hover:bg-amber-100 border border-amber-300 text-amber-700 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Debt
            </button>
          </div>
        </div>
      </div>

      {/* Goal Cards */}
      {goals.length === 0 ? (
        <div className="p-10 rounded-2xl bg-white shadow-xs border border-slate-200/90 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
            <Target className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1.5">
            <h3 className="text-base font-semibold text-slate-900">Set Your Financial Goals</h3>
            <p className="text-xs text-slate-500 leading-relaxed">
              Track an Emergency Fund, House Down Payment, Vacation, or Credit Card / Student Loan Payoff. Optionally link a bank account to auto-sync live progress.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            <button
              type="button"
              onClick={() => openCreate("savings")}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <PiggyBank className="w-3.5 h-3.5" />
              Create Savings Goal
            </button>
            <button
              type="button"
              onClick={() => openCreate("debt_payoff")}
              className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-700 font-medium text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CreditCard className="w-3.5 h-3.5" />
              Create Debt Payoff Goal
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {goals.map((g) => {
            const isComplete = g.remainingAmount <= 0.01;
            return (
              <div
                key={g.id}
                className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                      style={{ backgroundColor: `${g.color}22`, color: g.color }}
                    >
                      {g.type === "debt_payoff" ? (
                        <CreditCard className="w-5 h-5" />
                      ) : (
                        <PiggyBank className="w-5 h-5" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-sm font-semibold text-slate-900 truncate">{g.name}</h3>
                        <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {g.type === "debt_payoff" ? "Debt Payoff" : "Savings"}
                        </span>
                        {isComplete ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3 h-3" /> Completed
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                        {g.syncSourceLabel || g.linkedAccountName ? (
                          <span className="inline-flex items-center gap-1 text-sky-600 font-medium">
                            <Link2 className="w-3 h-3" /> Synced: {g.syncSourceLabel ?? g.linkedAccountName}
                          </span>
                        ) : (
                          <span>Manual tracking</span>
                        )}
                        {g.targetDate ? (
                          <span className="inline-flex items-center gap-1">
                            <Calendar className="w-3 h-3" /> Target {formatShortDate(g.targetDate)} {g.targetDate.slice(0, 4)}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(g)}
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                      title="Edit goal"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(g)}
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                      title="Delete goal"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Progress Bar & Amounts */}
                <div className="space-y-2">
                  <div className="flex items-baseline justify-between font-mono">
                    <span className="text-xl font-bold text-slate-900">
                      {formatCurrency(g.effectiveCurrentAmount, { decimals: 0 })}
                      <span className="text-xs font-normal text-slate-500">
                        {" "}
                        / {formatCurrency(g.targetAmount, { decimals: 0 })}
                      </span>
                    </span>
                    <span className="text-xs font-semibold" style={{ color: g.color }}>
                      {g.progressPct}%
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${g.progressPct}%`, backgroundColor: g.color }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                    <span>
                      {isComplete
                        ? "Goal reached!"
                        : `${formatCurrency(g.remainingAmount, {
                            decimals: Number.isInteger(g.remainingAmount) ? 0 : 2,
                          })} remaining`}
                    </span>
                    {g.projectedDate && !isComplete ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span>
                          At {formatCurrency(g.monthlyContribution, { decimals: 0 })}/mo → Est.{" "}
                          {formatShortDate(g.projectedDate)} {g.projectedDate.slice(0, 4)}
                        </span>
                        {g.onTrack !== null ? (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                              g.onTrack
                                ? "bg-emerald-50 text-emerald-700"
                                : "bg-amber-50 text-amber-700"
                            }`}
                          >
                            {g.onTrack ? "On Track" : "Behind"}
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Quick Contributions for Manual Goals */}
                {!g.linkedAccountId && !g.linkedManualAssetId && !isComplete ? (
                  <div className="pt-3 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">Quick log progress:</span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {g.type === "debt_payoff" &&
                      g.monthlyContribution > 0 &&
                      ![100, 250, 500].includes(g.monthlyContribution) ? (
                        <button
                          key="one-pmt"
                          type="button"
                          disabled={addingId === g.id}
                          onClick={() => void handleQuickContribute(g, g.monthlyContribution)}
                          className="px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 font-mono text-[11px] font-medium cursor-pointer disabled:opacity-50"
                        >
                          +{formatCurrency(g.monthlyContribution, {
                            decimals: Number.isInteger(g.monthlyContribution) ? 0 : 2,
                          })}{" "}
                          <span className="font-sans text-[10px]">(1 pmt)</span>
                        </button>
                      ) : null}
                      {[100, 250, 500].map((amt) => (
                        <button
                          key={amt}
                          type="button"
                          disabled={addingId === g.id}
                          onClick={() => void handleQuickContribute(g, amt)}
                          className="px-2.5 py-1 rounded-lg bg-slate-50 hover:bg-emerald-100 border border-slate-200 hover:border-emerald-300 text-slate-700 hover:text-emerald-700 font-mono text-[11px] cursor-pointer disabled:opacity-50"
                        >
                          +${amt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : g.notes ? (
                  <div className="pt-2 border-t border-slate-200/80 text-[11px] text-slate-500">
                    {g.notes}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Goal Modal */}
      {modalOpen ? (
        <ModalOverlay onClose={() => setModalOpen(false)} ariaLabel="Add or edit financial goal">
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {editing ? "Edit Financial Goal" : "Create Financial Goal"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!editing ? (
              <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-slate-50 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setType("savings");
                    setColor("#10b981");
                  }}
                  className={`py-1.5 rounded-md font-medium cursor-pointer ${
                    type === "savings"
                      ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
                      : "text-slate-500"
                  }`}
                >
                  Savings Goal
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setType("debt_payoff");
                    setColor("#f59e0b");
                  }}
                  className={`py-1.5 rounded-md font-medium cursor-pointer ${
                    type === "debt_payoff"
                      ? "bg-amber-100 text-amber-700 border border-amber-300"
                      : "text-slate-500"
                  }`}
                >
                  Debt Payoff
                </button>
              </div>
            ) : null}

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Goal Name</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={type === "savings" ? "6-Month Emergency Fund" : "Pay Off Student Loan"}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {type === "debt_payoff" ? "Starting Debt Target ($)" : "Target Amount ($)"}
                </label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={targetAmount}
                  onChange={(e) => setTargetAmount(e.target.value)}
                  placeholder="15000"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {linkedAccountId || linkedManualAssetId
                    ? "Synced Automatically"
                    : type === "debt_payoff"
                      ? "Paid So Far ($)"
                      : "Saved So Far ($)"}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  disabled={Boolean(linkedAccountId || linkedManualAssetId)}
                  value={currentAmount}
                  onChange={(e) => setCurrentAmount(e.target.value)}
                  placeholder="2500"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none disabled:opacity-40"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Monthly Contribution ($)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={monthlyContribution}
                  onChange={(e) => setMonthlyContribution(e.target.value)}
                  placeholder="500"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Target Date (optional)</label>
                <input
                  type="date"
                  value={targetDate}
                  onChange={(e) => setTargetDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Link Account or Manual Loan for Live Progress (optional)
              </label>
              <select
                value={
                  linkedAccountId
                    ? `acc:${linkedAccountId}`
                    : linkedManualAssetId
                      ? `manual:${linkedManualAssetId}`
                      : ""
                }
                onChange={(e) => {
                  const val = e.target.value;
                  if (val.startsWith("acc:")) {
                    setLinkedAccountId(val.slice(4));
                    setLinkedManualAssetId("");
                  } else if (val.startsWith("manual:")) {
                    setLinkedAccountId("");
                    setLinkedManualAssetId(val.slice(7));
                  } else {
                    setLinkedAccountId("");
                    setLinkedManualAssetId("");
                  }
                }}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              >
                <option value="">Manual progress (no linked account)</option>
                {accounts.length > 0 ? (
                  <optgroup label="Plaid Connected Accounts">
                    {accounts.map((acc) => (
                      <option key={acc.id} value={`acc:${acc.id}`}>
                        {acc.name} ({formatCurrency(acc.currentBalance, { decimals: 0 })})
                      </option>
                    ))}
                  </optgroup>
                ) : null}
                {manualAssets.length > 0 ? (
                  <optgroup label="Manual Assets &amp; Loans">
                    {manualAssets.map((m) => (
                      <option key={m.id} value={`manual:${m.id}`}>
                        {m.name} ({m.kind === "liability" ? "-" : "+"}
                        {formatCurrency(m.balance, { decimals: Number.isInteger(m.balance) ? 0 : 2 })}
                        {m.paymentMatch ? " • Auto-synced" : ""})
                      </option>
                    ))}
                  </optgroup>
                ) : null}
              </select>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1.5">Accent Color</label>
              <div className="flex items-center gap-2">
                {GOAL_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setColor(c)}
                    className={`w-6 h-6 rounded-full cursor-pointer transition-transform ${
                      color === c ? "ring-2 ring-slate-900 scale-110" : "opacity-75 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Notes (optional)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Auto-transfer every payday..."
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3 py-2 rounded-lg bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving ? "Saving..." : editing ? "Save Changes" : "Create Goal"}
              </button>
            </div>
          </form>
        </ModalOverlay>
      ) : null}
    </div>
  );
}
