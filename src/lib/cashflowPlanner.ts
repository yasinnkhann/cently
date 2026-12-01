import { projectRecurringEventsForMonth } from "@/lib/recurring";
import { computeEmergencyRunway, computeNeedsWantsSavings } from "@/lib/analyticsCore";
import { formatShortDate } from "@/lib/format";
import type {
  AccountLiabilityRecord,
  AccountRecord,
  CashRunwayPoint,
  DebtPayoffAccountResult,
  DebtPayoffPlan,
  EmergencyFundSummary,
  ManualAssetRecord,
  MonthlySummary,
  NeedsWantsSavingsSummary,
  RecurringStream,
  SafeToSpendSummary,
  TransactionRecord,
} from "@/types/finance";

function shiftYearMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

function addDaysIso(baseIso: string, days: number): string {
  const [y, m, d] = baseIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(
    dt.getUTCDate()
  ).padStart(2, "0")}`;
}

/**
 * Turns synced credit-card / loan liability due dates into calendar/runway items,
 * skipping any liability already covered by an explicit recurring bill on the same name.
 */
export function buildLiabilityDueStreams(
  liabilities: AccountLiabilityRecord[],
  accounts: AccountRecord[],
  existingExpenseStreams: RecurringStream[]
): RecurringStream[] {
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const existingNames = existingExpenseStreams.map((e) => e.merchantName.toLowerCase());
  const extra: RecurringStream[] = [];

  for (const liab of liabilities) {
    if (!liab.nextDueDate || !/^\d{4}-\d{2}-\d{2}$/.test(liab.nextDueDate)) continue;
    const acc = accMap.get(liab.accountId);
    if (!acc || acc.hidden) continue;

    const amount = liab.minimumPayment ?? liab.lastStatementBalance ?? 0;
    if (amount <= 0) continue;

    const label = `${acc.name} Min Due`;
    const accLower = acc.name.toLowerCase();
    // Avoid duplicating a card autopay or lease stream that's already tracked explicitly
    if (existingNames.some((n) => n.includes(accLower) || accLower.includes(n))) continue;

    extra.push({
      merchantKey: `liab_due_${acc.id}`,
      merchantName: label,
      category: acc.type === "credit" ? "Transfer" : "Loans & Debt",
      direction: "expense",
      cadence: "monthly",
      lastAmount: Number(amount.toFixed(2)),
      previousAmount: null,
      averageAmount: Number(amount.toFixed(2)),
      monthlyEquivalent: Number(amount.toFixed(2)),
      annualEquivalent: Number((amount * 12).toFixed(2)),
      lastDate: liab.nextDueDate,
      nextExpectedDate: liab.nextDueDate,
      daysUntilNext: 0,
      occurrences: 1,
      priceChangeAmount: 0,
      priceChangePct: 0,
      status: "active",
      accountName: acc.name,
      isManual: true,
    });
  }

  return extra;
}

export interface CashRunwaySummary {
  points: CashRunwayPoint[];
  minCheckingBalance: number;
  minCheckingDate: string;
  minAllCashBalance: number;
  minAllCashDate: string;
  totalScheduledIn: number;
  totalScheduledOut: number;
}

/**
 * Projects daily Checking and All-Cash balances over `days` starting from `startDateIso`,
 * combining active recurring bills, expected paychecks, and synced credit card due dates.
 */
export function computeCashRunway(input: {
  startingChecking: number;
  startingAllCash: number;
  recurringExpenses: RecurringStream[];
  recurringIncome: RecurringStream[];
  liabilities?: AccountLiabilityRecord[];
  accounts?: AccountRecord[];
  startDateIso: string;
  days?: number;
}): CashRunwaySummary {
  const days = Math.max(7, Math.min(60, input.days ?? 30));
  const endDateIso = addDaysIso(input.startDateIso, days);

  const liabilityStreams = buildLiabilityDueStreams(
    input.liabilities ?? [],
    input.accounts ?? [],
    input.recurringExpenses
  );

  const allStreams = [
    ...input.recurringExpenses,
    ...input.recurringIncome,
    ...liabilityStreams,
  ];

  const monthsToProject = new Set<string>();
  for (let i = 0; i <= days; i += 7) {
    monthsToProject.add(addDaysIso(input.startDateIso, i).slice(0, 7));
  }
  monthsToProject.add(endDateIso.slice(0, 7));
  // Ensure next month is included even if horizon starts late in month
  monthsToProject.add(shiftYearMonth(input.startDateIso.slice(0, 7), 1));

  const eventsByDate = new Map<
    string,
    Array<{ name: string; amount: number; kind: "income" | "bill" | "card_due" }>
  >();

  for (const ym of monthsToProject) {
    const projected = projectRecurringEventsForMonth(allStreams, ym);
    for (const ev of projected) {
      if (ev.date < input.startDateIso || ev.date > endDateIso) continue;
      const list = eventsByDate.get(ev.date) ?? [];
      const isCardDue = ev.stream.merchantKey.startsWith("liab_due_");
      const signedAmt =
        ev.stream.direction === "income" ? ev.stream.lastAmount : -ev.stream.lastAmount;
      list.push({
        name: ev.stream.merchantName,
        amount: Number(signedAmt.toFixed(2)),
        kind: ev.stream.direction === "income" ? "income" : isCardDue ? "card_due" : "bill",
      });
      eventsByDate.set(ev.date, list);
    }
  }

  let checking = input.startingChecking;
  let allCash = input.startingAllCash;
  let minCheckingBalance = checking;
  let minCheckingDate = input.startDateIso;
  let minAllCashBalance = allCash;
  let minAllCashDate = input.startDateIso;
  let totalScheduledIn = 0;
  let totalScheduledOut = 0;

  const points: CashRunwayPoint[] = [];

  for (let i = 0; i <= days; i++) {
    const date = addDaysIso(input.startDateIso, i);
    const dayEvents = eventsByDate.get(date) ?? [];
    let delta = 0;
    for (const ev of dayEvents) {
      delta += ev.amount;
      if (ev.amount > 0) totalScheduledIn += ev.amount;
      else totalScheduledOut += Math.abs(ev.amount);
    }

    checking = Number((checking + delta).toFixed(2));
    allCash = Number((allCash + delta).toFixed(2));

    if (checking < minCheckingBalance) {
      minCheckingBalance = checking;
      minCheckingDate = date;
    }
    if (allCash < minAllCashBalance) {
      minAllCashBalance = allCash;
      minAllCashDate = date;
    }

    points.push({
      date,
      label: formatShortDate(date),
      checkingBalance: checking,
      allCashBalance: allCash,
      delta: Number(delta.toFixed(2)),
      events: dayEvents,
    });
  }

  return {
    points,
    minCheckingBalance: Number(minCheckingBalance.toFixed(2)),
    minCheckingDate,
    minAllCashBalance: Number(minAllCashBalance.toFixed(2)),
    minAllCashDate,
    totalScheduledIn: Number(totalScheduledIn.toFixed(2)),
    totalScheduledOut: Number(totalScheduledOut.toFixed(2)),
  };
}

interface SimDebtItem {
  accountId: string;
  name: string;
  balance: number;
  apr: number;
  minimumPayment: number;
}

function runPayoffSimulation(
  items: SimDebtItem[],
  strategy: "avalanche" | "snowball",
  extraMonthly: number
): { months: number; totalInterest: number; results: DebtPayoffAccountResult[] } {
  const ordered = [...items].sort((a, b) => {
    if (strategy === "avalanche") {
      return b.apr - a.apr || a.balance - b.balance;
    }
    return a.balance - b.balance || b.apr - a.apr;
  });

  const state = ordered.map((d) => ({
    ...d,
    remaining: d.balance,
    interestPaid: 0,
    payoffMonth: 0,
  }));

  const maxMonths = 360;
  let month = 0;

  while (month < maxMonths && state.some((d) => d.remaining > 0.005)) {
    month += 1;

    // 1. Accrue monthly interest
    for (const d of state) {
      if (d.remaining <= 0) continue;
      const monthlyRate = d.apr / 100 / 12;
      const interest = d.remaining * monthlyRate;
      d.interestPaid += interest;
      d.remaining += interest;
    }

    // 2. Determine total payment budget for this month (roll freed minimums + extra into target)
    let availablePool = Math.max(0, extraMonthly);
    for (const d of state) {
      if (d.remaining <= 0) {
        // Paid off debt's minimum rolls into the snowball/avalanche!
        availablePool += d.minimumPayment;
      }
    }

    // Pay minimums on all active debts first
    for (const d of state) {
      if (d.remaining <= 0) continue;
      const payment = Math.min(d.remaining, d.minimumPayment);
      d.remaining -= payment;
      if (d.minimumPayment > payment) {
        availablePool += d.minimumPayment - payment;
      }
      if (d.remaining <= 0.005) {
        d.remaining = 0;
        if (d.payoffMonth === 0) d.payoffMonth = month;
      }
    }

    // 3. Apply remaining pool in strategy priority order
    for (const d of state) {
      if (availablePool <= 0.005) break;
      if (d.remaining <= 0) continue;
      const payment = Math.min(d.remaining, availablePool);
      d.remaining -= payment;
      availablePool -= payment;
      if (d.remaining <= 0.005) {
        d.remaining = 0;
        if (d.payoffMonth === 0) d.payoffMonth = month;
      }
    }
  }

  for (const d of state) {
    if (d.remaining > 0.005 && d.payoffMonth === 0) {
      d.payoffMonth = maxMonths;
    }
  }

  const totalInterest = state.reduce((s, d) => s + d.interestPaid, 0);
  return {
    months: month,
    totalInterest: Number(totalInterest.toFixed(2)),
    results: state.map((d) => ({
      accountId: d.accountId,
      name: d.name,
      balance: Number(d.balance.toFixed(2)),
      apr: Number(d.apr.toFixed(2)),
      minimumPayment: Number(d.minimumPayment.toFixed(2)),
      payoffMonth: d.payoffMonth,
      totalInterest: Number(d.interestPaid.toFixed(2)),
    })),
  };
}

/**
 * Compares Avalanche (highest APR first) vs. Snowball (smallest balance first) across
 * visible credit cards, loans, and manual liabilities.
 */
export function computeDebtPayoffPlan(input: {
  accounts: AccountRecord[];
  liabilities: AccountLiabilityRecord[];
  manualAssets?: ManualAssetRecord[];
  strategy: "avalanche" | "snowball";
  extraMonthly: number;
}): DebtPayoffPlan | null {
  const liabByAcc = new Map(input.liabilities.map((l) => [l.accountId, l]));
  const items: SimDebtItem[] = [];

  for (const acc of input.accounts) {
    if (acc.hidden) continue;
    if (acc.type !== "credit" && acc.type !== "loan") continue;
    const balance = Math.abs(acc.currentBalance);
    if (balance < 1) continue;

    const liab = liabByAcc.get(acc.id);
    const apr = liab?.apr ?? (acc.type === "credit" ? 21.99 : 6.5);
    const minPay =
      liab?.minimumPayment && liab.minimumPayment > 0
        ? liab.minimumPayment
        : Math.max(25, Number((balance * 0.025).toFixed(2)));

    items.push({
      accountId: acc.id,
      name: acc.mask ? `${acc.name} ••${acc.mask}` : acc.name,
      balance,
      apr,
      minimumPayment: minPay,
    });
  }

  for (const ma of input.manualAssets ?? []) {
    if (ma.kind !== "liability" || ma.balance < 1) continue;
    items.push({
      accountId: ma.id,
      name: ma.name,
      balance: ma.balance,
      apr: ma.subtype === "auto_loan" ? 6.0 : ma.subtype === "student_loan" ? 5.5 : 6.5,
      minimumPayment: Math.max(35, Number((ma.balance * 0.015).toFixed(2))),
    });
  }

  if (items.length === 0) return null;

  const extra = Math.max(0, Number.isFinite(input.extraMonthly) ? input.extraMonthly : 0);
  const totalBalance = Number(items.reduce((s, i) => s + i.balance, 0).toFixed(2));
  const totalMinimumPayment = Number(items.reduce((s, i) => s + i.minimumPayment, 0).toFixed(2));
  const blendedApr =
    totalBalance > 0
      ? Number(
          (items.reduce((s, i) => s + i.balance * i.apr, 0) / totalBalance).toFixed(2)
        )
      : 0;

  const baseline = runPayoffSimulation(items, input.strategy, 0);
  const simulated = runPayoffSimulation(items, input.strategy, extra);

  return {
    strategy: input.strategy,
    extraMonthly: extra,
    totalBalance,
    totalMinimumPayment,
    blendedApr,
    monthsToDebtFree: simulated.months,
    baselineMonthsToDebtFree: baseline.months,
    totalInterest: simulated.totalInterest,
    baselineInterest: baseline.totalInterest,
    interestSaved: Number(Math.max(0, baseline.totalInterest - simulated.totalInterest).toFixed(2)),
    monthsSaved: Math.max(0, baseline.months - simulated.months),
    accounts: simulated.results,
  };
}

export interface WhatIfScenarioInput {
  oneTimeExpense: number;
  monthlyIncomeDelta: number;
  monthlySpendDelta: number;
  monthlySpendBucket: "needs" | "wants";
  safeToSpend: SafeToSpendSummary;
  emergencyRunway?: EmergencyFundSummary;
  needsWantsSavings?: NeedsWantsSavingsSummary;
  monthlyHistory: MonthlySummary[];
  transactions: TransactionRecord[];
  recurringExpenses: RecurringStream[];
  recurringIncome: RecurringStream[];
  liabilities?: AccountLiabilityRecord[];
  accounts: AccountRecord[];
  todayIso: string;
}

export interface WhatIfScenarioResult {
  beforeSafeToSpend: number;
  afterSafeToSpend: number;
  beforeCheckingSafeToSpend: number;
  afterCheckingSafeToSpend: number;
  beforeRunwayMinChecking: number;
  afterRunwayMinChecking: number;
  beforeEmergencyMonths: number;
  afterEmergencyMonths: number;
  beforeEssentialsMonths: number;
  afterEssentialsMonths: number;
  beforeSavingsPct: number;
  afterSavingsPct: number;
  beforeNeedsPct: number;
  afterNeedsPct: number;
  beforeWantsPct: number;
  afterWantsPct: number;
  monthlyCashFlowDelta: number;
}

/**
 * Simulates a hypothetical one-time purchase and/or ongoing monthly income/expense change
 * across Safe to Spend, 30-day Cash Runway, Emergency Fund Runway, and 50/30/20 allocation.
 */
export function simulateWhatIfScenario(input: WhatIfScenarioInput): WhatIfScenarioResult {
  const oneTime = Math.max(0, Number(input.oneTimeExpense) || 0);
  const incDelta = Number(input.monthlyIncomeDelta) || 0;
  const spendDelta = Number(input.monthlySpendDelta) || 0;
  const monthlyCashFlowDelta = Number((incDelta - spendDelta).toFixed(2));

  const beforeRunway = computeCashRunway({
    startingChecking: input.safeToSpend.checkingCash,
    startingAllCash: input.safeToSpend.liquidCash,
    recurringExpenses: input.recurringExpenses,
    recurringIncome: input.recurringIncome,
    liabilities: input.liabilities,
    accounts: input.accounts,
    startDateIso: input.todayIso,
    days: 30,
  });

  const hypExpenses = [...input.recurringExpenses];
  const hypIncome = [...input.recurringIncome];
  if (spendDelta > 0) {
    hypExpenses.push({
      merchantKey: "whatif_spend",
      merchantName: "What-If Expense",
      category: input.monthlySpendBucket === "needs" ? "Housing" : "Personal",
      direction: "expense",
      cadence: "monthly",
      lastAmount: spendDelta,
      previousAmount: null,
      averageAmount: spendDelta,
      monthlyEquivalent: spendDelta,
      annualEquivalent: spendDelta * 12,
      lastDate: input.todayIso,
      nextExpectedDate: input.todayIso,
      daysUntilNext: 0,
      occurrences: 1,
      priceChangeAmount: 0,
      priceChangePct: 0,
      status: "active",
      accountName: "Checking",
      isManual: true,
    });
  }
  if (incDelta > 0) {
    hypIncome.push({
      merchantKey: "whatif_income",
      merchantName: "What-If Income",
      category: "Income",
      direction: "income",
      cadence: "monthly",
      lastAmount: incDelta,
      previousAmount: null,
      averageAmount: incDelta,
      monthlyEquivalent: incDelta,
      annualEquivalent: incDelta * 12,
      lastDate: input.todayIso,
      nextExpectedDate: input.todayIso,
      daysUntilNext: 0,
      occurrences: 1,
      priceChangeAmount: 0,
      priceChangePct: 0,
      status: "active",
      accountName: "Checking",
      isManual: true,
    });
  }

  const afterRunway = computeCashRunway({
    startingChecking: input.safeToSpend.checkingCash - oneTime,
    startingAllCash: input.safeToSpend.liquidCash - oneTime,
    recurringExpenses: hypExpenses,
    recurringIncome: hypIncome,
    liabilities: input.liabilities,
    accounts: input.accounts,
    startDateIso: input.todayIso,
    days: 30,
  });

  const baseEmergency =
    input.emergencyRunway ??
    computeEmergencyRunway({
      liquidCash: input.safeToSpend.liquidCash,
      monthlyHistory: input.monthlyHistory,
      transactions: input.transactions,
      todayYm: input.todayIso.slice(0, 7),
    });

  const afterLiquidCash = Math.max(0, baseEmergency.liquidCash - oneTime);
  const afterAvgSpend = Math.max(0, baseEmergency.avgMonthlySpend + spendDelta);
  const afterAvgNeeds = Math.max(
    0,
    baseEmergency.avgMonthlyNeeds + (input.monthlySpendBucket === "needs" ? spendDelta : 0)
  );
  const afterEmergencyMonths =
    afterAvgSpend > 0 ? Number(Math.min(999, afterLiquidCash / afterAvgSpend).toFixed(1)) : 0;
  const afterEssentialsMonths =
    afterAvgNeeds > 0 ? Number(Math.min(999, afterLiquidCash / afterAvgNeeds).toFixed(1)) : 0;

  const baseNw = input.needsWantsSavings ?? computeNeedsWantsSavings({ income: 0, categoryTotals: [] });
  const simCats = [
    ...(baseNw.needsAmount > 0 ? [{ category: "Housing", spent: baseNw.needsAmount }] : []),
    ...(baseNw.wantsAmount > 0 ? [{ category: "Dining", spent: baseNw.wantsAmount }] : []),
    ...(baseNw.investedAmount > 0 ? [{ category: "Investments", spent: baseNw.investedAmount }] : []),
  ];
  if (spendDelta !== 0) {
    simCats.push({
      category: input.monthlySpendBucket === "needs" ? "Housing" : "Dining",
      spent: spendDelta,
    });
  }
  const combinedByCat = new Map<string, number>();
  for (const row of simCats) {
    combinedByCat.set(row.category, Math.max(0, (combinedByCat.get(row.category) ?? 0) + row.spent));
  }
  const afterNw = computeNeedsWantsSavings({
    income: Math.max(0, baseNw.income + incDelta),
    categoryTotals: Array.from(combinedByCat.entries()).map(([category, spent]) => ({
      category,
      spent,
    })),
  });

  return {
    beforeSafeToSpend: input.safeToSpend.safeToSpend,
    afterSafeToSpend: Number((input.safeToSpend.safeToSpend - oneTime).toFixed(2)),
    beforeCheckingSafeToSpend: input.safeToSpend.checkingSafeToSpend,
    afterCheckingSafeToSpend: Number((input.safeToSpend.checkingSafeToSpend - oneTime).toFixed(2)),
    beforeRunwayMinChecking: beforeRunway.minCheckingBalance,
    afterRunwayMinChecking: afterRunway.minCheckingBalance,
    beforeEmergencyMonths: baseEmergency.monthsTotalRunway,
    afterEmergencyMonths,
    beforeEssentialsMonths: baseEmergency.monthsEssentialsRunway,
    afterEssentialsMonths,
    beforeSavingsPct: baseNw.savingsPct,
    afterSavingsPct: afterNw.savingsPct,
    beforeNeedsPct: baseNw.needsPct,
    afterNeedsPct: afterNw.needsPct,
    beforeWantsPct: baseNw.wantsPct,
    afterWantsPct: afterNw.wantsPct,
    monthlyCashFlowDelta,
  };
}
