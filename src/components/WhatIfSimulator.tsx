"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowRightLeft,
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
  FutureCashFlowForecast,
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
  futureForecast?: FutureCashFlowForecast;
  monthlyHistory: MonthlySummary[];
  transactions: TransactionRecord[];
  recurringExpenses: RecurringStream[];
  recurringIncome: RecurringStream[];
  liabilities?: AccountLiabilityRecord[];
  accounts: AccountRecord[];
  initialAmount?: number | null;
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
  { id: "checking", label: "Checking", hint: "Pays from checking today", icon: Wallet },
  { id: "savings", label: "Savings / HYSA", hint: "Uses savings reserve", icon: Landmark },
  { id: "credit_card", label: "Credit Card", hint: "Paid on next due date", icon: CreditCard },
  { id: "installments", label: "Monthly Plan", hint: "Split over months", icon: Layers },
];

export default function WhatIfSimulator({
  safeToSpend,
  emergencyRunway,
  needsWantsSavings,
  futureForecast,
  monthlyHistory,
  transactions,
  recurringExpenses,
  recurringIncome,
  liabilities,
  accounts,
  initialAmount,
  onClose,
}: WhatIfSimulatorProps) {
  const { formatMoney, redactText } = useMoney();

  // Default to Savings if user keeps most cash in Savings & Checking < $1500
  const preferSavingsDefault =
    safeToSpend.savingsCash >= 5000 && safeToSpend.checkingCash < 1500;

  const startingAmount =
    initialAmount !== undefined && initialAmount !== null && initialAmount > 0
      ? String(Math.round(initialAmount))
      : DEFAULT_OPTION_A.oneTimeStr;

  const [optA, setOptA] = useState<ScenarioDraft>(() => ({
    ...DEFAULT_OPTION_A,
    oneTimeStr: startingAmount,
    paymentMethod: preferSavingsDefault ? "savings" : "checking",
  }));
  const [optB, setOptB] = useState<ScenarioDraft>(() => ({
    ...DEFAULT_OPTION_B,
    oneTimeStr: startingAmount,
  }));
  const [compareOpen, setCompareOpen] = useState(false);
  const [chartScope, setChartScope] = useState<"checking" | "all_cash">(() =>
    preferSavingsDefault ? "all_cash" : "checking"
  );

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

  const defaultCashMethod: WhatIfPaymentMethod = preferSavingsDefault ? "savings" : "checking";

  const presets: Array<{ label: string; patch: Partial<ScenarioDraft> }> = [
    {
      label: "$2,500 Trip",
      patch: {
        oneTimeStr: "2500",
        monthlySpendStr: "0",
        monthlyIncomeStr: "0",
        spendBucket: "wants",
        paymentMethod: defaultCashMethod,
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
        paymentMethod: defaultCashMethod,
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
          wrap: "bg-emerald-50/85 border-emerald-200 text-emerald-950",
          icon: CheckCircle2,
          iconClass: "text-emerald-600",
        }
      : result.verdict === "tight"
        ? {
            wrap: "bg-amber-50/85 border-amber-200 text-amber-950",
            icon: AlertTriangle,
            iconClass: "text-amber-600",
          }
        : {
            wrap: "bg-rose-50/85 border-rose-200 text-rose-950",
            icon: ShieldAlert,
            iconClass: "text-rose-600",
          };
  const VerdictIcon = verdictStyles.icon;

  return (
    <div className="relative p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
      {onClose ? (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close simulator"
          title="Close (Esc)"
          className="absolute top-3.5 right-3.5 p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      ) : null}

      {/* Header */}
      <div className={`flex flex-wrap items-center justify-between gap-3 ${onClose ? "pr-9" : ""}`}>
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-violet-50 text-violet-700 flex items-center justify-center shrink-0">
            <Calculator className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              &ldquo;Can I Afford This?&rdquo; Decision Co-Pilot
            </h3>
            <p className="text-[11px] text-slate-500">
              Checks your total cash ({formatMoney(safeToSpend.liquidCash, { decimals: 0 })} across Checking + Savings), upcoming bills &amp; Emergency Runway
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
                paymentMethod: defaultCashMethod,
              });
              setCompareOpen(false);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-[11px] text-slate-600 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset
          </button>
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
              setOptA((prev) => ({ ...prev, ...p.patch }));
              if (p.patch.paymentMethod === "savings") setChartScope("all_cash");
            }}
            className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-violet-50 hover:text-violet-700 text-slate-700 transition-colors cursor-pointer"
          >
            {p.label}
          </button>
        ))}
      </div>

      {/* Verdict Banner */}
      <div className={`p-3.5 rounded-xl border space-y-2.5 ${verdictStyles.wrap}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5 min-w-0">
            <VerdictIcon className={`w-5 h-5 shrink-0 mt-0.5 ${verdictStyles.iconClass}`} />
            <div className="space-y-1 text-xs">
              <div className="font-bold flex items-center gap-2 flex-wrap">
                <span>{redactText(result.verdictTitle)}</span>
              </div>
              <ul className="text-[11px] opacity-90 space-y-0.5">
                {result.verdictReasons.map((r) => (
                  <li key={r}>• {redactText(r)}</li>
                ))}
                {result.recoveryMonths !== null && result.avgMonthlyNetSurplus > 25 ? (
                  <li title="Time for your unspent monthly cash (6-mo avg income minus all spending) to rebuild this amount">
                    • Rebuilt in ~{result.recoveryMonths} mo from your {formatMoney(result.avgMonthlyNetSurplus, { decimals: 0 })}/mo leftover (6-mo avg)
                  </li>
                ) : null}
                {result.nextPaycheckDate && result.nextPaycheckAmount ? (
                  <li>
                    • Next paycheck: {formatShortDate(result.nextPaycheckDate)} (+
                    {formatMoney(result.nextPaycheckAmount, { decimals: 0 })}) refills Checking
                  </li>
                ) : null}
                {futureForecast && futureForecast.points.length >= 12 ? (() => {
                  const pt12 = futureForecast.points[11];
                  const oneTimeAmt =
                    optA.paymentMethod === "installments"
                      ? 0
                      : Math.max(0, Number(optA.oneTimeStr) || 0);
                  const monthsOfMonthlyImpact =
                    optA.paymentMethod === "installments"
                      ? Math.min(12, Math.max(2, Number(optA.installmentMonthsStr) || 12))
                      : 12;
                  const netMonthlyShift = Number(optA.monthlyIncomeStr) || 0;
                  const recurringSpendShift = Math.max(0, Number(optA.monthlySpendStr) || 0);
                  const installmentPart = Math.max(
                    0,
                    result.effectiveMonthlyPaymentAdded - recurringSpendShift
                  );
                  const impact12Mo =
                    -oneTimeAmt +
                    (netMonthlyShift - recurringSpendShift) * 12 -
                    installmentPart * monthsOfMonthlyImpact;
                  if (Math.abs(impact12Mo) < 1) return null;
                  const after12MoCash = pt12.endingCash + impact12Mo;
                  return (
                    <li>
                      • 12-mo cash outlook ({pt12.label}):{" "}
                      <span className="font-mono font-semibold">
                        {formatMoney(pt12.endingCash, { decimals: 0 })} →{" "}
                        {formatMoney(after12MoCash, { decimals: 0 })}
                      </span>{" "}
                      ({formatMoney(impact12Mo, { signed: true, decimals: 0 })})
                    </li>
                  );
                })() : null}
              </ul>
            </div>
          </div>
        </div>

        {/* Helpful Action Strip when Checking alone needs a transfer or paycheck wait */}
        {(result.checkingTransferNeeded > 0 || optA.delayUntilNextPaycheck) && result.verdict !== "risky" ? (
          <div className="pt-2 border-t border-emerald-200/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-700">
              {optA.delayUntilNextPaycheck && result.nextPaycheckDate
                ? `Timed for your ${formatShortDate(result.nextPaycheckDate)} paycheck — Checking stays positive.`
                : `Your Checking alone is ~${formatMoney(result.checkingTransferNeeded, { decimals: 0 })} short before payday, so move cash from Savings or wait:`}
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {result.checkingTransferNeeded > 0 && optA.paymentMethod === "checking" ? (
                <button
                  type="button"
                  onClick={() => {
                    setOptA((prev) => ({
                      ...prev,
                      paymentMethod: "savings",
                      delayUntilNextPaycheck: false,
                    }));
                    setChartScope("all_cash");
                  }}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <ArrowRightLeft className="w-3 h-3" />
                  Use Savings Reserve
                </button>
              ) : null}

              {result.nextPaycheckDate && optA.paymentMethod === "checking" ? (
                <button
                  type="button"
                  onClick={() =>
                    setOptA((prev) => ({
                      ...prev,
                      delayUntilNextPaycheck: !prev.delayUntilNextPaycheck,
                    }))
                  }
                  className={`px-2.5 py-1 rounded-lg font-medium inline-flex items-center gap-1 border cursor-pointer transition-colors ${
                    optA.delayUntilNextPaycheck
                      ? "bg-indigo-600 border-indigo-600 text-white"
                      : "bg-white border-slate-300 text-slate-800 hover:bg-slate-50"
                  }`}
                >
                  <CalendarClock className="w-3 h-3" />
                  {optA.delayUntilNextPaycheck
                    ? `Paying on ${formatShortDate(result.nextPaycheckDate)} ✓`
                    : `Wait til ${formatShortDate(result.nextPaycheckDate)} (Low: ${formatMoney(
                        result.waitRunwayMinChecking ?? result.afterRunwayMinChecking,
                        { decimals: 0 }
                      )})`}
                </button>
              ) : null}
            </div>
          </div>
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
              onClick={() => {
                setOptA((prev) => ({
                  ...prev,
                  paymentMethod: pm.id,
                  delayUntilNextPaycheck: pm.id === "checking" ? prev.delayUntilNextPaycheck : false,
                }));
                if (pm.id === "savings") setChartScope("all_cash");
                else if (pm.id === "checking") setChartScope("checking");
              }}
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

      {/* 30-Day Cash Trajectory Chart (Checking vs All Cash toggle) */}
      {result.comparisonPoints.length > 1 ? (
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-800">
                30-Day Cash Trajectory
              </span>
              <div className="inline-flex rounded-lg bg-slate-200/70 p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setChartScope("all_cash")}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    chartScope === "all_cash"
                      ? "bg-white text-slate-900 font-semibold shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  All Cash
                </button>
                <button
                  type="button"
                  onClick={() => setChartScope("checking")}
                  className={`px-2 py-0.5 rounded-md cursor-pointer ${
                    chartScope === "checking"
                      ? "bg-white text-slate-900 font-semibold shadow-2xs"
                      : "text-slate-600"
                  }`}
                >
                  Checking Only
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3 text-[10px] text-slate-500">
              <span className="inline-flex items-center gap-1">
                <span className="w-3 border-t-2 border-dashed border-slate-400" />
                Current Path
              </span>
              <span className="inline-flex items-center gap-1">
                <span
                  className={`w-3 border-t-2 ${
                    (chartScope === "all_cash"
                      ? result.afterRunwayMinAllCash
                      : result.afterRunwayMinChecking) < 0
                      ? "border-rose-500"
                      : "border-violet-600"
                  }`}
                />
                After Decision
              </span>
            </div>
          </div>

          {(() => {
            const pts = result.comparisonPoints;
            const vals = pts.flatMap((p) =>
              chartScope === "all_cash"
                ? [p.beforeAllCash, p.afterAllCash]
                : [p.beforeChecking, p.afterChecking]
            );
            const minV = Math.min(0, ...vals);
            const maxV = Math.max(100, ...vals);
            const span = Math.max(1, maxV - minV);
            const w = 520;
            const h = 74;
            const toX = (i: number) => (i / Math.max(1, pts.length - 1)) * w;
            const toY = (v: number) => h - 6 - ((v - minV) / span) * (h - 12);
            const beforePath = pts
              .map(
                (p, i) =>
                  `${toX(i).toFixed(1)},${toY(
                    chartScope === "all_cash" ? p.beforeAllCash : p.beforeChecking
                  ).toFixed(1)}`
              )
              .join(" ");
            const afterPath = pts
              .map(
                (p, i) =>
                  `${toX(i).toFixed(1)},${toY(
                    chartScope === "all_cash" ? p.afterAllCash : p.afterChecking
                  ).toFixed(1)}`
              )
              .join(" ");
            const zeroY = toY(0);
            const displayedMin =
              chartScope === "all_cash"
                ? result.afterRunwayMinAllCash
                : result.afterRunwayMinChecking;

            return (
              <>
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
                    stroke={displayedMin < 0 ? "#e11d48" : "#7c3aed"}
                    strokeWidth="2.25"
                    points={afterPath}
                  />
                </svg>

                <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
                  <span>{pts[0]?.label}</span>
                  <span>
                    30d Low ({chartScope === "all_cash" ? "All Cash" : "Checking"}):{" "}
                    <strong className={displayedMin < 0 ? "text-rose-600" : "text-slate-900"}>
                      {formatMoney(displayedMin, { decimals: 0 })}
                    </strong>
                  </span>
                  <span>{pts[pts.length - 1]?.label}</span>
                </div>
              </>
            );
          })()}
        </div>
      ) : null}

      {/* Before vs After Impact Cards (Total Cash Reserve first so Checking-only doesn't mislead!) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1">
          <div className="text-[10px] uppercase text-slate-500">Total Free Cash (After Bills &amp; Cards)</div>
          <div className="flex items-baseline gap-2 font-mono">
            <span className="text-slate-500 line-through text-xs">
              {formatMoney(result.beforeSafeToSpend, { decimals: 0 })}
            </span>
            <span
              className={`text-base font-bold ${
                result.afterSafeToSpend >= 0 ? "text-emerald-700" : "text-rose-600"
              }`}
            >
              {formatMoney(result.afterSafeToSpend, { decimals: 0 })}
            </span>
          </div>
          <div className="text-[10px] text-slate-500">
            Checking + Savings cushion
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
                result.afterRunwayMinChecking >= 0
                  ? "text-emerald-700"
                  : result.checkingTransferNeeded > 0
                    ? "text-amber-700"
                    : "text-rose-600"
              }`}
            >
              {formatMoney(result.afterRunwayMinChecking, { decimals: 0 })}
            </span>
          </div>
          <div className="text-[10px] text-slate-500">
            {result.checkingTransferNeeded > 0
              ? `Transfer ${formatMoney(result.checkingTransferNeeded, { decimals: 0 })} from Savings`
              : result.afterRunwayMinChecking < 0
                ? `Shortfall on ${formatShortDate(result.afterRunwayMinDate)}`
                : "Checking stays positive"}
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

      {/* Side-by-Side Comparison (Option A vs Option B) */}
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
                    <div className="text-[9px] font-sans text-slate-500">All Cash</div>
                    <div className="font-bold text-slate-900">
                      {formatMoney(item.r.afterSafeToSpend, { decimals: 0 })}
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
