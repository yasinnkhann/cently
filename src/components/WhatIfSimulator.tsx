"use client";

import { useMemo, useState } from "react";
import { Calculator, RotateCcw, Sparkles, X } from "lucide-react";
import { simulateWhatIfScenario } from "@/lib/cashflowPlanner";
import { getLocalIsoDate } from "@/lib/format";
import { useMoney } from "@/components/PrivacyProvider";
import type {
  AccountLiabilityRecord,
  AccountRecord,
  EmergencyFundSummary,
  MonthlySummary,
  NeedsWantsSavingsSummary,
  RecurringStream,
  SafeToSpendSummary,
  TransactionRecord,
} from "@/types/finance";

interface WhatIfSimulatorProps {
  safeToSpend: SafeToSpendSummary;
  emergencyRunway?: EmergencyFundSummary;
  needsWantsSavings?: NeedsWantsSavingsSummary;
  monthlyHistory: MonthlySummary[];
  transactions: TransactionRecord[];
  recurringExpenses: RecurringStream[];
  recurringIncome: RecurringStream[];
  liabilities?: AccountLiabilityRecord[];
  accounts: AccountRecord[];
  onClose?: () => void;
}

export default function WhatIfSimulator({
  safeToSpend,
  emergencyRunway,
  needsWantsSavings,
  monthlyHistory,
  transactions,
  recurringExpenses,
  recurringIncome,
  liabilities,
  accounts,
  onClose,
}: WhatIfSimulatorProps) {
  const { formatMoney } = useMoney();
  const [oneTimeStr, setOneTimeStr] = useState("1500");
  const [monthlySpendStr, setMonthlySpendStr] = useState("0");
  const [monthlyIncomeStr, setMonthlyIncomeStr] = useState("0");
  const [spendBucket, setSpendBucket] = useState<"needs" | "wants">("wants");

  const result = useMemo(
    () =>
      simulateWhatIfScenario({
        oneTimeExpense: Math.max(0, Number(oneTimeStr) || 0),
        monthlySpendDelta: Math.max(0, Number(monthlySpendStr) || 0),
        monthlyIncomeDelta: Number(monthlyIncomeStr) || 0,
        monthlySpendBucket: spendBucket,
        safeToSpend,
        emergencyRunway,
        needsWantsSavings,
        monthlyHistory,
        transactions,
        recurringExpenses,
        recurringIncome,
        liabilities,
        accounts,
        todayIso: getLocalIsoDate(),
      }),
    [
      oneTimeStr,
      monthlySpendStr,
      monthlyIncomeStr,
      spendBucket,
      safeToSpend,
      emergencyRunway,
      needsWantsSavings,
      monthlyHistory,
      transactions,
      recurringExpenses,
      recurringIncome,
      liabilities,
      accounts,
    ]
  );

  const presets = [
    { label: "$2,500 Trip", oneTime: "2500", spend: "0", inc: "0", bucket: "wants" as const },
    { label: "$450/mo Car Payment", oneTime: "2000", spend: "450", inc: "0", bucket: "needs" as const },
    { label: "+$600/mo Raise", oneTime: "0", spend: "0", inc: "600", bucket: "wants" as const },
    { label: "$5,000 Purchase", oneTime: "5000", spend: "0", inc: "0", bucket: "wants" as const },
  ];

  return (
    <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-violet-50 text-violet-700 flex items-center justify-center shrink-0">
            <Calculator className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              &ldquo;Can I Afford This?&rdquo; What-If Simulator
            </h3>
            <p className="text-[11px] text-slate-500">
              Preview a big purchase, recurring bill, or paycheck change against your real Runway &amp; 50/30/20
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setOneTimeStr("0");
              setMonthlySpendStr("0");
              setMonthlyIncomeStr("0");
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] text-slate-600 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
          {onClose ? (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Quick Presets */}
      <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
        <span className="text-slate-500 mr-1 inline-flex items-center gap-1">
          <Sparkles className="w-3 h-3 text-violet-500" />
          Try:
        </span>
        {presets.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => {
              setOneTimeStr(p.oneTime);
              setMonthlySpendStr(p.spend);
              setMonthlyIncomeStr(p.inc);
              setSpendBucket(p.bucket);
            }}
            className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-violet-50 hover:text-violet-700 text-slate-700 transition-colors cursor-pointer"
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Scenario Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
        <div>
          <label className="block text-[10px] uppercase text-slate-500 mb-1">
            One-Time Purchase ($)
          </label>
          <input
            type="number"
            min="0"
            step="100"
            value={oneTimeStr}
            onChange={(e) => setOneTimeStr(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono font-semibold text-slate-900 outline-none focus:bg-white focus:border-violet-400"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-slate-500 mb-1">
            New Monthly Expense ($)
          </label>
          <input
            type="number"
            min="0"
            step="50"
            value={monthlySpendStr}
            onChange={(e) => setMonthlySpendStr(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono font-semibold text-slate-900 outline-none focus:bg-white focus:border-violet-400"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-slate-500 mb-1">
            Monthly Income Change ($)
          </label>
          <input
            type="number"
            step="100"
            value={monthlyIncomeStr}
            onChange={(e) => setMonthlyIncomeStr(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono font-semibold text-slate-900 outline-none focus:bg-white focus:border-violet-400"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-slate-500 mb-1">Expense Type</label>
          <div className="grid grid-cols-2 rounded-xl bg-slate-100 border border-slate-200 p-0.5 h-[38px]">
            <button
              type="button"
              onClick={() => setSpendBucket("needs")}
              className={`rounded-lg text-[11px] cursor-pointer ${
                spendBucket === "needs"
                  ? "bg-white text-slate-900 font-semibold shadow-2xs"
                  : "text-slate-500"
              }`}
            >
              Need
            </button>
            <button
              type="button"
              onClick={() => setSpendBucket("wants")}
              className={`rounded-lg text-[11px] cursor-pointer ${
                spendBucket === "wants"
                  ? "bg-white text-slate-900 font-semibold shadow-2xs"
                  : "text-slate-500"
              }`}
            >
              Want
            </button>
          </div>
        </div>
      </div>

      {/* Before vs After Impact Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1">
          <div className="text-[10px] uppercase text-slate-500">Checking Safe to Spend</div>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-slate-500 line-through text-xs">
              {formatMoney(result.beforeCheckingSafeToSpend, { decimals: 0 })}
            </span>
            <span
              className={`text-base font-bold ${
                result.afterCheckingSafeToSpend >= 0 ? "text-slate-900" : "text-rose-600"
              }`}
            >
              {formatMoney(result.afterCheckingSafeToSpend, { decimals: 0 })}
            </span>
          </div>
          <div className="text-[10px] text-slate-500">
            All Cash: {formatMoney(result.afterSafeToSpend, { decimals: 0 })}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1">
          <div className="text-[10px] uppercase text-slate-500">30-Day Checking Low</div>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-slate-500 line-through text-xs">
              {formatMoney(result.beforeRunwayMinChecking, { decimals: 0 })}
            </span>
            <span
              className={`text-base font-bold ${
                result.afterRunwayMinChecking >= 0 ? "text-emerald-700" : "text-rose-600"
              }`}
            >
              {formatMoney(result.afterRunwayMinChecking, { decimals: 0 })}
            </span>
          </div>
          <div className="text-[10px] text-slate-500">
            {result.afterRunwayMinChecking < 0
              ? "Would overdraw checking in next 30d"
              : "Stays positive all month"}
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1">
          <div className="text-[10px] uppercase text-slate-500">Emergency Runway</div>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-slate-500 line-through text-xs">
              {result.beforeEmergencyMonths.toFixed(1)} mo
            </span>
            <span
              className={`text-base font-bold ${
                result.afterEmergencyMonths >= 3 ? "text-emerald-700" : "text-amber-700"
              }`}
            >
              {result.afterEmergencyMonths.toFixed(1)} mo
            </span>
          </div>
          <div className="text-[10px] text-slate-500">
            Essentials-only: {result.afterEssentialsMonths.toFixed(1)} mo
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1">
          <div className="text-[10px] uppercase text-slate-500">50 / 30 / 20 Savings Rate</div>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-slate-500 line-through text-xs">
              {result.beforeSavingsPct}%
            </span>
            <span
              className={`text-base font-bold ${
                result.afterSavingsPct >= 20 ? "text-emerald-700" : "text-amber-700"
              }`}
            >
              {result.afterSavingsPct}%
            </span>
          </div>
          <div className="text-[10px] text-slate-500 font-mono">
            {result.afterNeedsPct}% Need • {result.afterWantsPct}% Want
          </div>
        </div>
      </div>
    </div>
  );
}
