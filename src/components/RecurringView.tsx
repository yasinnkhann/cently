"use client";

import { useState } from "react";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Repeat,
  RotateCcw,
  TrendingUp,
  XCircle,
} from "lucide-react";
import { CATEGORY_COLORS, type RecurringStream } from "@/types/finance";
import { formatCurrency, formatShortDate } from "@/lib/format";

interface RecurringViewProps {
  expenses: RecurringStream[];
  income: RecurringStream[];
  upcomingBills: RecurringStream[];
  priceHikes: RecurringStream[];
  monthlyTotal: number;
  annualTotal: number;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export default function RecurringView({
  expenses,
  income,
  upcomingBills,
  priceHikes,
  monthlyTotal,
  annualTotal,
  onRefresh,
  onNotify,
}: RecurringViewProps) {
  const [showInactive, setShowInactive] = useState(false);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);

  const activeExpenses = expenses.filter((e) => e.status === "active");
  const inactiveExpenses = expenses.filter((e) => e.status !== "active");

  const updateStatus = async (merchantKey: string, status: "active" | "canceled" | "dismissed") => {
    setUpdatingKey(merchantKey);
    try {
      const res = await fetch("/api/recurring", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ merchantKey, status }),
      });
      if (!res.ok) throw new Error("Failed to update recurring status");
      await onRefresh();
      onNotify(
        status === "canceled"
          ? "Marked subscription as canceled"
          : status === "dismissed"
            ? "Dismissed from recurring list"
            : "Restored to active recurring",
        "info"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Update failed", "error");
    } finally {
      setUpdatingKey(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Monthly Recurring</div>
          <div className="text-2xl font-bold font-mono text-white mt-1">
            {formatCurrency(monthlyTotal)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {activeExpenses.length} active bills &amp; subscriptions
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Annualized Cost</div>
          <div className="text-2xl font-bold font-mono text-rose-400 mt-1">
            {formatCurrency(annualTotal, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Projected 12-month fixed spend</div>
        </div>

        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Due Next 30 Days</div>
          <div className="text-2xl font-bold font-mono text-sky-400 mt-1">
            {formatCurrency(
              upcomingBills.reduce((s, b) => s + b.lastAmount, 0),
              { decimals: 0 }
            )}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {upcomingBills.length} upcoming charge{upcomingBills.length === 1 ? "" : "s"}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Price Hikes Spotted</div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              priceHikes.length > 0 ? "text-amber-400" : "text-emerald-400"
            }`}
          >
            {priceHikes.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {priceHikes.length > 0 ? "Review flagged increases below" : "All subscriptions stable"}
          </div>
        </div>
      </div>

      {/* Price Hike Alert Banner */}
      {priceHikes.length > 0 ? (
        <div className="p-4 rounded-2xl bg-amber-950/35 border border-amber-500/35 space-y-2.5">
          <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold uppercase tracking-wider">
            <AlertTriangle className="w-4 h-4" />
            Subscription Price Increases Detected
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {priceHikes.map((hike) => (
              <div
                key={hike.merchantKey}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0e141f] border border-amber-500/20 text-xs"
              >
                <div>
                  <div className="font-semibold text-white">{hike.merchantName}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    Increased by{" "}
                    <span className="text-amber-300 font-mono font-semibold">
                      +{formatCurrency(hike.priceChangeAmount)} (+{hike.priceChangePct}%)
                    </span>{" "}
                    on {formatShortDate(hike.lastDate)}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="text-slate-500 line-through text-[10px]">
                    {formatCurrency(hike.lastAmount - hike.priceChangeAmount)}
                  </div>
                  <div className="text-amber-300 font-bold">{formatCurrency(hike.lastAmount)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Upcoming Bills Timeline */}
      {upcomingBills.length > 0 ? (
        <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-white">Upcoming Bills (Next 30 Days)</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {upcomingBills.map((bill) => (
              <div
                key={`up-${bill.merchantKey}`}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0c121d] border border-slate-800/80 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-100 truncate">{bill.merchantName}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {formatShortDate(bill.nextExpectedDate)} •{" "}
                    <span className={bill.daysUntilNext <= 3 ? "text-amber-300 font-medium" : "text-slate-400"}>
                      {bill.daysUntilNext <= 0
                        ? "Due today"
                        : bill.daysUntilNext === 1
                          ? "Tomorrow"
                          : `In ${bill.daysUntilNext} days`}
                    </span>
                  </div>
                </div>
                <span className="font-mono font-semibold text-white shrink-0">
                  {formatCurrency(bill.lastAmount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Active Subscriptions & Bills List */}
      <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Repeat className="w-4 h-4 text-pink-400" />
            <h3 className="text-sm font-semibold text-white">Active Recurring Bills &amp; Subscriptions</h3>
          </div>
          {inactiveExpenses.length > 0 ? (
            <button
              type="button"
              onClick={() => setShowInactive((v) => !v)}
              className="text-xs text-slate-400 hover:text-white cursor-pointer"
            >
              {showInactive ? "Hide" : "Show"} {inactiveExpenses.length} canceled/dismissed
            </button>
          ) : null}
        </div>

        {activeExpenses.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No recurring expenses detected yet. Connect a bank with at least 2 months of history or load Demo Data to test detection.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {activeExpenses.map((item) => (
              <div
                key={item.merchantKey}
                className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm shrink-0"
                    style={{
                      backgroundColor: `${CATEGORY_COLORS[item.category]}20`,
                      color: CATEGORY_COLORS[item.category],
                    }}
                  >
                    {item.merchantName.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-slate-100">{item.merchantName}</span>
                      <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                        {item.cadence}
                      </span>
                      {item.priceChangeAmount > 0 ? (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono">
                          +{formatCurrency(item.priceChangeAmount)} hike
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {item.category} • {item.accountName} • Last paid {formatShortDate(item.lastDate)} ({item.occurrences}x seen)
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-4 ml-auto">
                  <div className="text-right font-mono">
                    <div className="text-sm font-bold text-white">
                      {formatCurrency(item.lastAmount)}
                      <span className="text-[10px] font-normal text-slate-500">
                        /{item.cadence === "monthly" ? "mo" : item.cadence}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {formatCurrency(item.annualEquivalent, { decimals: 0 })}/yr
                    </div>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={updatingKey === item.merchantKey}
                      onClick={() => void updateStatus(item.merchantKey, "canceled")}
                      title="Mark as canceled"
                      className="px-2 py-1 rounded-lg bg-slate-800/80 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <XCircle className="w-3 h-3" />
                      <span>Cancel</span>
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Canceled / Dismissed list */}
        {showInactive && inactiveExpenses.length > 0 ? (
          <div className="pt-4 border-t border-slate-800 space-y-2">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">
              Canceled / Dismissed Subscriptions
            </div>
            {inactiveExpenses.map((item) => (
              <div
                key={`inact-${item.merchantKey}`}
                className="flex items-center justify-between p-2.5 rounded-xl bg-[#0c121d] border border-slate-800/70 text-xs opacity-70"
              >
                <div>
                  <span className="font-medium text-slate-300 line-through">{item.merchantName}</span>
                  <span className="ml-2 text-[10px] uppercase text-slate-500">{item.status}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void updateStatus(item.merchantKey, "active")}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restore
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Detected Recurring Income (Paychecks) */}
      {income.length > 0 ? (
        <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Detected Recurring Income (Paychecks &amp; Deposits)</h3>
            </div>
            <span className="text-xs font-mono text-emerald-400 font-semibold">
              ~{formatCurrency(income.reduce((s, i) => s + i.monthlyEquivalent, 0), { decimals: 0 })}/mo
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {income.map((inc) => (
              <div
                key={inc.merchantKey}
                className="flex items-center justify-between p-3.5 rounded-xl bg-emerald-950/20 border border-emerald-500/20 text-xs"
              >
                <div>
                  <div className="font-semibold text-white inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    {inc.merchantName}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {inc.cadence} • Next expected {formatShortDate(inc.nextExpectedDate)} • {inc.accountName}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="text-emerald-400 font-bold">+{formatCurrency(inc.lastAmount)}</div>
                  <div className="text-[10px] text-slate-500">
                    ~{formatCurrency(inc.monthlyEquivalent, { decimals: 0 })}/mo
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
