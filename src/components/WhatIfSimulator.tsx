"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Calculator,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Landmark,
  Layers,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Wallet,
  X,
} from "lucide-react";
import {
  simulateWhatIfScenario,
  type WhatIfPaymentMethod,
} from "@/lib/cashflowPlanner";
import { formatShortDate, getLocalIsoDate } from "@/lib/format";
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

interface ScenarioDraft {
  label: string;
  oneTimeStr: string;
  monthlySpendStr: string;
  monthlyIncomeStr: string;
  spendBucket: "needs" | "wants";
  paymentMethod: WhatIfPaymentMethod;
  installmentMonthsStr: string;
  installmentAprStr: string;
  delayUntilNextPaycheck: boolean;
}

const DEFAULT_OPTION_A: ScenarioDraft = {
  label: "Option A",
  oneTimeStr: "1500",
  monthlySpendStr: "0",
  monthlyIncomeStr: "0",
  spendBucket: "wants",
  paymentMethod: "checking",
  installmentMonthsStr: "12",
  installmentAprStr: "0",
  delayUntilNextPaycheck: false,
};

const DEFAULT_OPTION_B: ScenarioDraft = {
  label: "Option B",
  oneTimeStr: "1500",
  monthlySpendStr: "0",
  monthlyIncomeStr: "0",
  spendBucket: "wants",
  paymentMethod: "installments",
  installmentMonthsStr: "12",
  installmentAprStr: "0",
  delayUntilNextPaycheck: false,
};

const PAYMENT_OPTIONS: Array<{
  id: WhatIfPaymentMethod;
  label: string;
  hint: string;
  icon: typeof Wallet;
}> = [
  { id: "checking", label: "Checking", hint: "Pays cash today", icon: Wallet },
  { id: "savings", label: "HYSA / Cash", hint: "Preserves checking", icon: Landmark },
  { id: "credit_card", label: "Credit Card", hint: "Next statement due", icon: CreditCard },
  { id: "installments", label: "Monthly Plan", hint: "Split over months", icon: Layers },
];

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
  const [optA, setOptA] = useState<ScenarioDraft>(DEFAULT_OPTION_A);
  const [optB, setOptB] = useState<ScenarioDraft>(DEFAULT_OPTION_B);
  const [compareOpen, setCompareOpen] = useState(false);

  const todayIso = useMemo(() => getLocalIsoDate(), []);

  const runSim = (draft: ScenarioDraft) =>
    simulateWhatIfScenario({
      oneTimeExpense: Math.max(0, Number(draft.oneTimeStr) || 0),
      monthlySpendDelta: Math.max(0, Number(draft.monthlySpendStr) || 0),
      monthlyIncomeDelta: Number(draft.monthlyIncomeStr) || 0,
      monthlySpendBucket: draft.spendBucket,
      paymentMethod: draft.paymentMethod,
      installmentMonths: Math.max(2, Number(draft.installmentMonthsStr) || 12),
      installmentApr: Math.max(0, Number(draft.installmentAprStr) || 0),
      delayUntilNextPaycheck: draft.delayUntilNextPaycheck,
      safeToSpend,
      emergencyRunway,
      needsWantsSavings,
      monthlyHistory,
      transactions,
      recurringExpenses,
      recurringIncome,
      liabilities,
      accounts,
      todayIso,
    });

  const result = useMemo(
    () => runSim(optA),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      optA,
      safeToSpend,
      emergencyRunway,
      needsWantsSavings,
      monthlyHistory,
      transactions,
      recurringExpenses,
      recurringIncome,
      liabilities,
      accounts,
      todayIso,
    ]
  );

  const resultB = useMemo(
    () => (compareOpen ? runSim(optB) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      compareOpen,
      optB,
      safeToSpend,
      emergencyRunway,
      needsWantsSavings,
      monthlyHistory,
      transactions,
      recurringExpenses,
      recurringIncome,
      liabilities,
      accounts,
      todayIso,
    ]
  );

  const presets: Array<{ label: string; patch: Partial<ScenarioDraft> }> = [
    {
      label: "$2,500 Trip",
      patch: {
        oneTimeStr: "2500",
        monthlySpendStr: "0",
        monthlyIncomeStr: "0",
        spendBucket: "wants",
        paymentMethod: "checking",
        delayUntilNextPaycheck: false,
      },
    },
    {
      label: "$450/mo Car Payment",
      patch: {
        oneTimeStr: "2000",
        monthlySpendStr: "450",
        monthlyIncomeStr: "0",
        spendBucket: "needs",
        paymentMethod: "checking",
        delayUntilNextPaycheck: false,
      },
    },
    {
      label: "12m 0% Split ($1,800)",
      patch: {
        oneTimeStr: "1800",
        monthlySpendStr: "0",
        monthlyIncomeStr: "0",
        spendBucket: "wants",
        paymentMethod: "installments",
        installmentMonthsStr: "12",
        installmentAprStr: "0",
        delayUntilNextPaycheck: false,
      },
    },
    {
      label: "+$600/mo Raise",
      patch: {
        oneTimeStr: "0",
        monthlySpendStr: "0",
        monthlyIncomeStr: "600",
        spendBucket: "wants",
        paymentMethod: "checking",
        delayUntilNextPaycheck: false,
      },
    },
  ];

  const verdictStyles =
    result.verdict === "comfortable"
      ? {
          wrap: "bg-emerald-50/80 border-emerald-200 text-emerald-950",
          badge: "bg-emerald-600 text-white",
          icon: CheckCircle2,
          iconClass: "text-emerald-600",
        }
      : result.verdict === "tight"
        ? {
            wrap: "bg-amber-50/80 border-amber-200 text-amber-950",
            badge: "bg-amber-600 text-white",
            icon: AlertTriangle,
            iconClass: "text-amber-600",
          }
        : {
            wrap: "bg-rose-50/80 border-rose-200 text-rose-950",
            badge: "bg-rose-600 text-white",
            icon: ShieldAlert,
            iconClass: "text-rose-600",
          };
  const VerdictIcon = verdictStyles.icon;

  return (
    <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-violet-50 text-violet-700 flex items-center justify-center shrink-0">
            <Calculator className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              &ldquo;Can I Afford This?&rdquo; Decision Co-Pilot
            </h3>
            <p className="text-[11px] text-slate-500">
              Test cash vs. card vs. monthly financing &amp; paycheck timing against your live buffers
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (!compareOpen) {
                setOptB({
                  ...optA,
                  label: "Option B",
                  paymentMethod: optA.paymentMethod === "checking" ? "installments" : "checking",
                });
              }
              setCompareOpen((v) => !v);
            }}
            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
              compareOpen
                ? "bg-violet-50 border-violet-300 text-violet-700"
                : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
            }`}
          >
            <ArrowLeftRight className="w-3 h-3" />
            {compareOpen ? "Hide Compare" : "Compare A vs B"}
          </button>

          <button
            type="button"
            onClick={() => {
              setOptA({
                ...DEFAULT_OPTION_A,
                oneTimeStr: "0",
              });
              setCompareOpen(false);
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
            onClick={() => setOptA((prev) => ({ ...prev, ...p.patch }))}
            className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-violet-50 hover:text-violet-700 text-slate-700 transition-colors cursor-pointer"
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Verdict Banner */}
      <div className={`p-3.5 rounded-xl border flex flex-wrap items-start justify-between gap-3 ${verdictStyles.wrap}`}>
        <div className="flex items-start gap-2.5 min-w-0">
          <VerdictIcon className={`w-5 h-5 shrink-0 mt-0.5 ${verdictStyles.iconClass}`} />
          <div className="space-y-0.5 text-xs">
            <div className="font-bold flex items-center gap-2 flex-wrap">
              <span>{result.verdictTitle}</span>
              {result.recoveryMonths !== null ? (
                <span className="px-2 py-0.5 rounded-full bg-white/80 border border-current/15 font-mono text-[10px] font-semibold">
                  ~{result.recoveryMonths} mo to recover
                </span>
              ) : null}
            </div>
            <ul className="text-[11px] opacity-90 space-y-0.5">
              {result.verdictReasons.map((r) => (
                <li key={r}>• {r}</li>
              ))}
            </ul>
          </div>
        </div>

        {/* Buy Today vs Wait Until Next Paycheck hint */}
        {result.nextPaycheckDate &&
        optA.paymentMethod === "checking" &&
        Number(optA.oneTimeStr) > 0 &&
        (result.waitRunwayMinChecking !== null || optA.delayUntilNextPaycheck) ? (
          <button
            type="button"
            onClick={() =>
              setOptA((prev) => ({
                ...prev,
                delayUntilNextPaycheck: !prev.delayUntilNextPaycheck,
              }))
            }
            className={`px-3 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 border cursor-pointer shrink-0 transition-colors ${
              optA.delayUntilNextPaycheck
                ? "bg-indigo-600 border-indigo-600 text-white"
                : "bg-white border-slate-300 text-slate-800 hover:bg-slate-50"
            }`}
          >
            <CalendarClock className="w-3.5 h-3.5" />
            {optA.delayUntilNextPaycheck
              ? `Buying on ${formatShortDate(result.nextPaycheckDate)} paycheck ✓`
              : `Wait til ${formatShortDate(result.nextPaycheckDate)} (Low: ${formatMoney(
                  result.waitRunwayMinChecking ?? result.afterRunwayMinChecking,
                  { decimals: 0 }
                )})`}
          </button>
        ) : null}
      </div>

      {/* Funding Method Selector */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
        {PAYMENT_OPTIONS.map((pm) => {
          const Icon = pm.icon;
          const active = optA.paymentMethod === pm.id;
          return (
            <button
              key={pm.id}
              type="button"
              onClick={() =>
                setOptA((prev) => ({
                  ...prev,
                  paymentMethod: pm.id,
                  delayUntilNextPaycheck: pm.id === "checking" ? prev.delayUntilNextPaycheck : false,
                }))
              }
              className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                active
                  ? "bg-violet-50/90 border-violet-400 text-violet-950 shadow-2xs"
                  : "bg-slate-50 border-slate-200/90 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <Icon className={`w-3.5 h-3.5 ${active ? "text-violet-600" : "text-slate-500"}`} />
                <span>{pm.label}</span>
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">{pm.hint}</div>
            </button>
          );
        })}
      </div>

      {/* Scenario Inputs */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div>
          <label className="block text-[10px] uppercase text-slate-500 mb-1">
            Purchase Amount ($)
          </label>
          <input
            type="number"
            min="0"
            step="100"
            value={optA.oneTimeStr}
            onChange={(e) => setOptA((p) => ({ ...p, oneTimeStr: e.target.value }))}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono font-semibold text-slate-900 outline-none focus:bg-white focus:border-violet-400"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-slate-500 mb-1">
            Extra Monthly Spend ($)
          </label>
          <input
            type="number"
            min="0"
            step="50"
            value={optA.monthlySpendStr}
            onChange={(e) => setOptA((p) => ({ ...p, monthlySpendStr: e.target.value }))}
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
            value={optA.monthlyIncomeStr}
            onChange={(e) => setOptA((p) => ({ ...p, monthlyIncomeStr: e.target.value }))}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono font-semibold text-slate-900 outline-none focus:bg-white focus:border-violet-400"
          />
        </div>
        <div>
          <label className="block text-[10px] uppercase text-slate-500 mb-1">Expense Type</label>
          <div className="grid grid-cols-2 rounded-xl bg-slate-100 border border-slate-200 p-0.5 h-[38px]">
            <button
              type="button"
              onClick={() => setOptA((p) => ({ ...p, spendBucket: "needs" }))}
              className={`rounded-lg text-[11px] cursor-pointer ${
                optA.spendBucket === "needs"
                  ? "bg-white text-slate-900 font-semibold shadow-2xs"
                  : "text-slate-500"
              }`}
            >
              Need
            </button>
            <button
              type="button"
              onClick={() => setOptA((p) => ({ ...p, spendBucket: "wants" }))}
              className={`rounded-lg text-[11px] cursor-pointer ${
                optA.spendBucket === "wants"
                  ? "bg-white text-slate-900 font-semibold shadow-2xs"
                  : "text-slate-500"
              }`}
            >
              Want
            </button>
          </div>
        </div>
      </div>

      {/* Installment Term & APR Controls when Monthly Plan is selected */}
      {optA.paymentMethod === "installments" ? (
        <div className="p-3 rounded-xl bg-violet-50/60 border border-violet-200 grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-[10px] uppercase text-violet-800 mb-1">Term (Months)</label>
            <input
              type="number"
              min="2"
              max="84"
              value={optA.installmentMonthsStr}
              onChange={(e) => setOptA((p) => ({ ...p, installmentMonthsStr: e.target.value }))}
              className="w-full px-2.5 py-1.5 rounded-lg border border-violet-200 bg-white font-mono text-slate-900 outline-none"
            />
          </div>
          <div>
            <label className="block text-[10px] uppercase text-violet-800 mb-1">APR (%)</label>
            <input
              type="number"
              min="0"
              max="40"
              step="0.5"
              value={optA.installmentAprStr}
              onChange={(e) => setOptA((p) => ({ ...p, installmentAprStr: e.target.value }))}
              className="w-full px-2.5 py-1.5 rounded-lg border border-violet-200 bg-white font-mono text-slate-900 outline-none"
            />
          </div>
          <div className="flex flex-col justify-center">
            <div className="text-[10px] uppercase text-violet-800">Estimated Payment</div>
            <div className="font-mono font-bold text-violet-900 text-sm">
              {formatMoney(result.effectiveMonthlyPaymentAdded)}/mo
            </div>
            <div className="text-[10px] text-violet-700">
              {result.totalInterestCost > 0
                ? `+${formatMoney(result.totalInterestCost, { decimals: 0 })} total interest`
                : "0% financing (no interest)"}
            </div>
          </div>
        </div>
      ) : null}

      {/* 30-Day Checking Runway Comparison Chart */}
      {result.comparisonPoints.length > 1 ? (
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-slate-800">
              30-Day Checking Trajectory (Before vs. After)
            </span>
            <div className="flex items-center gap-3 text-[10px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="w-3 border-t-2 border-dashed border-slate-400" />
                Current Path
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className={`w-3 border-t-2 ${
                    result.afterRunwayMinChecking < 0 ? "border-rose-500" : "border-violet-600"
                  }`}
                />
                After Decision
              </span>
            </div>
          </div>

          {(() => {
            const pts = result.comparisonPoints;
            const vals = pts.flatMap((p) => [p.beforeChecking, p.afterChecking]);
            const minV = Math.min(0, ...vals);
            const maxV = Math.max(100, ...vals);
            const span = Math.max(1, maxV - minV);
            const w = 520;
            const h = 74;
            const toX = (i: number) => (i / Math.max(1, pts.length - 1)) * w;
            const toY = (v: number) => h - 6 - ((v - minV) / span) * (h - 12);
            const beforePath = pts.map((p, i) => `${toX(i).toFixed(1)},${toY(p.beforeChecking).toFixed(1)}`).join(" ");
            const afterPath = pts.map((p, i) => `${toX(i).toFixed(1)},${toY(p.afterChecking).toFixed(1)}`).join(" ");
            const zeroY = toY(0);

            return (
              <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-20 overflow-visible">
                {minV < 0 ? (
                  <line
                    x1="0"
                    x2={w}
                    y1={zeroY}
                    y2={zeroY}
                    stroke="#fda4af"
                    strokeDasharray="3 3"
                    strokeWidth="1"
                  />
                ) : null}
                <polyline
                  fill="none"
                  stroke="#94a3b8"
                  strokeWidth="1.75"
                  strokeDasharray="4 3"
                  points={beforePath}
                />
                <polyline
                  fill="none"
                  stroke={result.afterRunwayMinChecking < 0 ? "#e11d48" : "#7c3aed"}
                  strokeWidth="2.25"
                  points={afterPath}
                />
              </svg>
            );
          })()}

          <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
            <span>{result.comparisonPoints[0]?.label}</span>
            <span>
              Low:{" "}
              <strong
                className={
                  result.afterRunwayMinChecking < 0 ? "text-rose-600" : "text-slate-900"
                }
              >
                {formatMoney(result.afterRunwayMinChecking, { decimals: 0 })}
              </strong>{" "}
              ({formatShortDate(result.afterRunwayMinDate)})
            </span>
            <span>{result.comparisonPoints[result.comparisonPoints.length - 1]?.label}</span>
          </div>
        </div>
      ) : null}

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
              ? `Shortfall on ${formatShortDate(result.afterRunwayMinDate)}`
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
            {result.lostAnnualInterest > 0
              ? `-${formatMoney(result.lostAnnualInterest, { decimals: 0 })}/yr HYSA interest`
              : `Essentials: ${result.afterEssentialsMonths.toFixed(1)} mo`}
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

      {/* Optional Side-by-Side Comparison (Option A vs Option B) */}
      {compareOpen && resultB ? (
        <div className="p-4 rounded-xl bg-slate-50 border border-violet-200 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
              <ArrowLeftRight className="w-3.5 h-3.5 text-violet-600" />
              Side-by-Side Comparison (Option A vs. Option B)
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="number"
                min="0"
                step="100"
                value={optB.oneTimeStr}
                onChange={(e) => setOptB((p) => ({ ...p, oneTimeStr: e.target.value }))}
                aria-label="Option B Purchase Amount"
                className="w-24 px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900 outline-none"
              />
              <select
                value={optB.paymentMethod}
                onChange={(e) =>
                  setOptB((p) => ({ ...p, paymentMethod: e.target.value as WhatIfPaymentMethod }))
                }
                aria-label="Option B Payment Method"
                className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-slate-900 outline-none"
              >
                {PAYMENT_OPTIONS.map((pm) => (
                  <option key={pm.id} value={pm.id}>
                    {pm.label}
                  </option>
                ))}
              </select>
              {optB.paymentMethod === "installments" ? (
                <input
                  type="number"
                  min="2"
                  max="84"
                  value={optB.installmentMonthsStr}
                  onChange={(e) => setOptB((p) => ({ ...p, installmentMonthsStr: e.target.value }))}
                  aria-label="Option B Months"
                  className="w-16 px-2 py-1 rounded-lg border border-slate-200 bg-white font-mono text-slate-900 outline-none"
                />
              ) : null}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              { title: `Option A (${optA.paymentMethod.replace("_", " ")})`, r: result },
              { title: `Option B (${optB.paymentMethod.replace("_", " ")})`, r: resultB },
            ].map((item) => (
              <div
                key={item.title}
                className="p-3 rounded-xl bg-white border border-slate-200 space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 capitalize">{item.title}</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase ${
                      item.r.verdict === "comfortable"
                        ? "bg-emerald-50 text-emerald-700"
                        : item.r.verdict === "tight"
                          ? "bg-amber-50 text-amber-800"
                          : "bg-rose-50 text-rose-700"
                    }`}
                  >
                    {item.r.verdict}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                  <div>
                    <div className="text-[9px] font-sans text-slate-500">30d Low</div>
                    <div className="font-bold text-slate-900">
                      {formatMoney(item.r.afterRunwayMinChecking, { decimals: 0 })}
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] font-sans text-slate-500">Runway</div>
                    <div className="font-bold text-slate-900">
                      {item.r.afterEmergencyMonths.toFixed(1)} mo
                    </div>
                  </div>
                  <div>
                    <div className="text-[9px] font-sans text-slate-500">Savings</div>
                    <div className="font-bold text-slate-900">{item.r.afterSavingsPct}%</div>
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
