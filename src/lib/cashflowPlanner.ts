import { projectRecurringEventsForMonth } from "@/lib/recurring";
import { computeEmergencyRunway, computeNeedsWantsSavings } from "@/lib/analyticsCore";
import { debtNamesMatch, findMatchingRecurringPayment } from "@/lib/futureForecast";
import { formatShortDate } from "@/lib/format";
import type {
  AccountLiabilityRecord,
  AccountRecord,
  CashRunwayPoint,
  DebtPayoffAccountResult,
  DebtPayoffPlan,
  EmergencyFundSummary,
  FinancialGoalRecord,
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
    const accLower = acc.name.toLowerCase().trim();
    const accTokens = accLower.split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
    const hasLoanQualifier = /\b(auto|lease|mortgage|student|loan)\b/i.test(accLower);
    // Avoid duplicating a card autopay or lease stream that's already tracked explicitly,
    // without letting a short issuer name like "Chase" suppress "Chase Auto".
    const alreadyTracked = existingNames.some((n) => {
      if (n === accLower) return true;
      const streamHasLoan = /\b(auto|lease|mortgage|student|loan)\b/i.test(n);
      if (streamHasLoan !== hasLoanQualifier) return false;
      if (acc.mask && n.includes(acc.mask)) return true;
      const matchCount = accTokens.filter((tok) => new RegExp(`\\b${tok}\\b`).test(n)).length;
      return accTokens.length >= 2 ? matchCount === accTokens.length : accTokens.length === 1 && matchCount === 1;
    });
    if (alreadyTracked) continue;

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
  aprIsEstimated?: boolean;
  minimumPayment: number;
  paymentSource: "synced" | "goal" | "recurring" | "estimated";
}

function parseAprFromNotes(...notesList: Array<string | null | undefined>): number | null {
  for (const raw of notesList) {
    if (!raw) continue;
    const match = raw.match(/\b(\d{1,2}(?:\.\d{1,2})?)\s*%\s*(?:apr|interest|rate)\b/i);
    if (match) {
      const val = Number(match[1]);
      if (Number.isFinite(val) && val >= 0 && val <= 60) return val;
    }
  }
  return null;
}

function runPayoffSimulation(
  items: SimDebtItem[],
  strategy: "avalanche" | "snowball",
  extraMonthly: number
): { months: number; neverPaidOff: boolean; totalInterest: number; results: DebtPayoffAccountResult[] } {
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

  const anyUnpaid = state.some((d) => d.remaining > 0.005);
  const totalInterest = state.reduce((s, d) => s + d.interestPaid, 0);
  return {
    months: month,
    neverPaidOff: anyUnpaid,
    totalInterest: Number(totalInterest.toFixed(2)),
    results: state.map((d) => ({
      accountId: d.accountId,
      name: d.name,
      balance: Number(d.balance.toFixed(2)),
      apr: Number(d.apr.toFixed(2)),
      ...(d.aprIsEstimated ? { aprIsEstimated: true } : {}),
      minimumPayment: Number(d.minimumPayment.toFixed(2)),
      paymentSource: d.paymentSource,
      payoffMonth: d.payoffMonth,
      totalInterest: Number(d.interestPaid.toFixed(2)),
      ...(d.remaining > 0.005 ? { neverPaidOff: true } : {}),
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
  goals?: FinancialGoalRecord[];
  recurringExpenses?: RecurringStream[];
  strategy: "avalanche" | "snowball";
  extraMonthly: number;
}): DebtPayoffPlan | null {
  const liabByAcc = new Map(input.liabilities.map((l) => [l.accountId, l]));
  const debtGoals = (input.goals ?? []).filter((g) => g.type === "debt_payoff");
  const recurringExpenses = input.recurringExpenses ?? [];
  const items: SimDebtItem[] = [];

  for (const acc of input.accounts) {
    if (acc.hidden) continue;
    if (acc.type !== "credit" && acc.type !== "loan") continue;
    const balance = Math.abs(acc.currentBalance);
    if (balance < 1) continue;

    const liab = liabByAcc.get(acc.id);
    const hasSyncedApr = liab?.apr !== null && liab?.apr !== undefined && Number.isFinite(liab.apr);
    const apr = hasSyncedApr ? liab!.apr! : acc.type === "credit" ? 21.99 : 6.5;

    let minPay: number;
    let paymentSource: SimDebtItem["paymentSource"];
    if (liab?.minimumPayment && liab.minimumPayment > 0) {
      minPay = liab.minimumPayment;
      paymentSource = "synced";
    } else if (acc.type === "loan") {
      const matchedGoal = debtGoals.find(
        (g) => g.monthlyContribution > 0 && (g.linkedAccountId === acc.id || debtNamesMatch(g.name, acc.name))
      );
      const matchedRec = !matchedGoal ? findMatchingRecurringPayment(acc.name, recurringExpenses) : null;
      if (matchedGoal) {
        minPay = matchedGoal.monthlyContribution;
        paymentSource = "goal";
      } else if (matchedRec && matchedRec.monthlyEquivalent > 0) {
        minPay = matchedRec.monthlyEquivalent;
        paymentSource = "recurring";
      } else {
        minPay = Math.max(25, Number((balance * 0.025).toFixed(2)));
        paymentSource = "estimated";
      }
    } else {
      minPay = Math.max(25, Number((balance * 0.025).toFixed(2)));
      paymentSource = "estimated";
    }

    items.push({
      accountId: acc.id,
      name: acc.mask ? `${acc.name} ••${acc.mask}` : acc.name,
      balance,
      apr,
      aprIsEstimated: !hasSyncedApr,
      minimumPayment: minPay,
      paymentSource,
    });
  }

  for (const ma of input.manualAssets ?? []) {
    if (ma.kind !== "liability" || ma.balance < 1) continue;
    const matchedGoal = debtGoals.find(
      (g) => g.monthlyContribution > 0 && debtNamesMatch(g.name, ma.name)
    );
    const matchedRec = findMatchingRecurringPayment(ma.name, recurringExpenses);
    const parsedApr = parseAprFromNotes(ma.notes, matchedGoal?.notes);
    const isIsa = /\b(isa|income\s+share)\b/i.test(ma.name);

    const apr =
      parsedApr !== null
        ? parsedApr
        : isIsa
          ? 0
          : ma.subtype === "auto_loan"
            ? 6.0
            : ma.subtype === "student_loan"
              ? 5.5
              : 6.5;

    let minPay: number;
    let paymentSource: SimDebtItem["paymentSource"];
    if (matchedGoal) {
      minPay = matchedGoal.monthlyContribution;
      paymentSource = "goal";
    } else if (matchedRec && matchedRec.monthlyEquivalent > 0) {
      minPay = matchedRec.monthlyEquivalent;
      paymentSource = "recurring";
    } else {
      minPay = Math.max(35, Number((ma.balance * 0.015).toFixed(2)));
      paymentSource = "estimated";
    }

    items.push({
      accountId: ma.id,
      name: ma.name,
      balance: ma.balance,
      apr,
      aprIsEstimated: parsedApr === null && !isIsa,
      minimumPayment: minPay,
      paymentSource,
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
  const interestSaved = baseline.neverPaidOff
    ? 0
    : Number(Math.max(0, baseline.totalInterest - simulated.totalInterest).toFixed(2));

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
    ...(baseline.neverPaidOff ? { baselineNeverPaidOff: true } : {}),
    interestSaved,
    monthsSaved: Math.max(0, baseline.months - simulated.months),
    ...(simulated.neverPaidOff ? { neverPaidOff: true } : {}),
    accounts: simulated.results,
  };
}

export type WhatIfPaymentMethod = "checking" | "savings" | "credit_card" | "installments";

export interface WhatIfScenarioInput {
  oneTimeExpense: number;
  monthlyIncomeDelta: number;
  monthlySpendDelta: number;
  monthlySpendBucket: "needs" | "wants";
  paymentMethod?: WhatIfPaymentMethod;
  installmentMonths?: number;
  installmentApr?: number;
  delayUntilNextPaycheck?: boolean;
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

export interface WhatIfRunwayComparisonPoint {
  date: string;
  label: string;
  beforeChecking: number;
  afterChecking: number;
  beforeAllCash: number;
  afterAllCash: number;
}

export interface WhatIfScenarioResult {
  paymentMethod: WhatIfPaymentMethod;
  verdict: "comfortable" | "tight" | "risky";
  verdictTitle: string;
  verdictReasons: string[];
  checkingTransferNeeded: number; // >0 when Checking dips negative but Savings/All Cash covers it cleanly
  beforeSafeToSpend: number;
  afterSafeToSpend: number;
  beforeCheckingSafeToSpend: number;
  afterCheckingSafeToSpend: number;
  beforeRunwayMinChecking: number;
  afterRunwayMinChecking: number;
  afterRunwayMinDate: string;
  beforeRunwayMinAllCash: number;
  afterRunwayMinAllCash: number;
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
  avgMonthlyNetSurplus: number;
  effectiveMonthlyPaymentAdded: number;
  totalInterestCost: number;
  lostAnnualInterest: number;
  recoveryMonths: number | null;
  nextPaycheckDate: string | null;
  nextPaycheckAmount: number | null;
  waitRunwayMinChecking: number | null;
  comparisonPoints: WhatIfRunwayComparisonPoint[];
}

function computeMonthlyLoanPayment(principal: number, aprPct: number, months: number): number {
  const n = Math.max(1, Math.round(months));
  if (principal <= 0) return 0;
  const r = Math.max(0, aprPct) / 100 / 12;
  if (r === 0) return principal / n;
  return (principal * r) / (1 - Math.pow(1 + r, -n));
}

function createSyntheticMonthlyStream(
  key: string,
  name: string,
  direction: "expense" | "income",
  category: string,
  amount: number,
  anchorDateIso: string,
  cadence: RecurringStream["cadence"] = "monthly"
): RecurringStream {
  return {
    merchantKey: key,
    merchantName: name,
    category,
    direction,
    cadence,
    lastAmount: Number(amount.toFixed(2)),
    previousAmount: null,
    averageAmount: Number(amount.toFixed(2)),
    monthlyEquivalent: Number(amount.toFixed(2)),
    annualEquivalent: Number((amount * 12).toFixed(2)),
    lastDate: anchorDateIso,
    nextExpectedDate: anchorDateIso,
    daysUntilNext: 0,
    occurrences: 1,
    priceChangeAmount: 0,
    priceChangePct: 0,
    status: "active",
    accountName: "Checking",
    isManual: true,
  };
}

/**
 * Simulates a hypothetical one-time purchase and/or ongoing monthly income/expense change
 * across Safe to Spend, 30-day Cash Runway, Emergency Fund Runway, and 50/30/20 allocation,
 * accounting for payment timing (Checking, HYSA, Credit Card statement, or Installments)
 * and Wait-Until-Paycheck recovery metrics.
 */
export function simulateWhatIfScenario(input: WhatIfScenarioInput): WhatIfScenarioResult {
  const oneTime = Math.max(0, Number(input.oneTimeExpense) || 0);
  const incDelta = Number(input.monthlyIncomeDelta) || 0;
  const spendDelta = Number(input.monthlySpendDelta) || 0;
  const paymentMethod: WhatIfPaymentMethod = input.paymentMethod ?? "checking";
  const instMonths = Math.max(2, Math.min(84, Math.round(Number(input.installmentMonths) || 12)));
  const instApr = Math.max(0, Math.min(40, Number(input.installmentApr) || 0));

  const installmentPayment =
    paymentMethod === "installments" && oneTime > 0
      ? Number(computeMonthlyLoanPayment(oneTime, instApr, instMonths).toFixed(2))
      : 0;
  const totalInterestCost =
    paymentMethod === "installments" && oneTime > 0
      ? Number(Math.max(0, installmentPayment * instMonths - oneTime).toFixed(2))
      : 0;

  const effectiveSpendDelta = spendDelta + installmentPayment;
  const monthlyCashFlowDelta = Number((incDelta - effectiveSpendDelta).toFixed(2));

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

  // Next real paycheck (ignore tiny interest/dividend/micro-deposit streams) within next 30 days
  const end30Iso = addDaysIso(input.todayIso, 30);
  const nonPaycheckRx = /\b(interest|dividend|rebate|cashback|reward|round[- ]?up|sweep|verify|micro)\b/i;
  const paycheckCandidates = input.recurringIncome
    .filter(
      (s) =>
        s.status === "active" &&
        s.nextExpectedDate > input.todayIso &&
        s.nextExpectedDate <= end30Iso &&
        s.lastAmount >= 100 &&
        !nonPaycheckRx.test(s.merchantName)
    )
    .sort((a, b) => a.nextExpectedDate.localeCompare(b.nextExpectedDate));
  const preferredPayroll = paycheckCandidates.find(
    (s) =>
      /\b(payroll|salary|direct\s*dep|wages|paycheck|gusto|adp|paychex|workday)\b/i.test(
        s.merchantName
      ) || s.lastAmount >= 250
  );
  const nextPaycheckStream = preferredPayroll ?? paycheckCandidates[0] ?? null;
  const nextPaycheckDate = nextPaycheckStream?.nextExpectedDate ?? null;
  const nextPaycheckAmount = nextPaycheckStream ? Number(nextPaycheckStream.lastAmount.toFixed(2)) : null;

  const buildHypStreams = (includeOneTimeOnDateIso: string | null) => {
    const hypExpenses = [...input.recurringExpenses];
    const hypIncome = [...input.recurringIncome];

    if (effectiveSpendDelta > 0) {
      hypExpenses.push(
        createSyntheticMonthlyStream(
          "whatif_spend",
          paymentMethod === "installments" && spendDelta === 0 ? "What-If Payment" : "What-If Expense",
          "expense",
          input.monthlySpendBucket === "needs" ? "Housing" : "Personal",
          effectiveSpendDelta,
          input.todayIso,
          "monthly"
        )
      );
    } else if (effectiveSpendDelta < 0) {
      hypIncome.push(
        createSyntheticMonthlyStream(
          "whatif_spend_cut",
          "What-If Savings",
          "income",
          "Income",
          Math.abs(effectiveSpendDelta),
          input.todayIso,
          "monthly"
        )
      );
    }
    if (incDelta > 0) {
      hypIncome.push(
        createSyntheticMonthlyStream(
          "whatif_income",
          "What-If Income",
          "income",
          "Income",
          incDelta,
          input.todayIso,
          "monthly"
        )
      );
    } else if (incDelta < 0) {
      hypExpenses.push(
        createSyntheticMonthlyStream(
          "whatif_income_cut",
          "What-If Income Cut",
          "expense",
          "Personal",
          Math.abs(incDelta),
          input.todayIso,
          "monthly"
        )
      );
    }
    if (includeOneTimeOnDateIso && oneTime > 0) {
      // Annual cadence anchored on future date so it triggers once inside the 30-day horizon
      hypExpenses.push(
        createSyntheticMonthlyStream(
          "whatif_onetime_delayed",
          "What-If Purchase",
          "expense",
          "Personal",
          oneTime,
          includeOneTimeOnDateIso,
          "annual"
        )
      );
    }
    return { hypExpenses, hypIncome };
  };

  // Determine Day-0 balance reductions vs future statement/paycheck timing
  let day0CheckingDelta = 0;
  let day0AllCashDelta = 0;
  let scheduledCheckingPurchaseDate: string | null = null;
  let safeToSpendOneTimeDeduction = 0;
  let checkingSafeToSpendOneTimeDeduction = 0;

  if (oneTime > 0) {
    if (paymentMethod === "checking") {
      safeToSpendOneTimeDeduction = oneTime;
      checkingSafeToSpendOneTimeDeduction = oneTime;
      if (input.delayUntilNextPaycheck && nextPaycheckDate) {
        scheduledCheckingPurchaseDate = nextPaycheckDate;
      } else {
        day0CheckingDelta = oneTime;
        day0AllCashDelta = oneTime;
      }
    } else if (paymentMethod === "savings") {
      safeToSpendOneTimeDeduction = oneTime;
      day0AllCashDelta = oneTime;
      // Checking Safe to Spend isn't reduced unless pulling below savings cushion, reserve stays checking-neutral
    } else if (paymentMethod === "credit_card") {
      // Putting it on card reserves against Safe to Spend immediately, while checking cash exits on next due date
      safeToSpendOneTimeDeduction = oneTime;
      checkingSafeToSpendOneTimeDeduction = oneTime;
      const cardDue =
        (input.liabilities ?? [])
          .map((l) => l.nextDueDate)
          .filter((d): d is string => Boolean(d && d > input.todayIso && d <= end30Iso))
          .sort()[0] ?? null;
      scheduledCheckingPurchaseDate = cardDue ?? addDaysIso(input.todayIso, 25);
    }
  }

  const { hypExpenses, hypIncome } = buildHypStreams(scheduledCheckingPurchaseDate);
  const afterRunway = computeCashRunway({
    startingChecking: input.safeToSpend.checkingCash - day0CheckingDelta,
    startingAllCash: input.safeToSpend.liquidCash - day0AllCashDelta,
    recurringExpenses: hypExpenses,
    recurringIncome: hypIncome,
    liabilities: input.liabilities,
    accounts: input.accounts,
    startDateIso: input.todayIso,
    days: 30,
  });

  // Compute "Wait Until Next Paycheck" comparison if paying from Checking today
  let waitRunwayMinChecking: number | null = null;
  if (paymentMethod === "checking" && oneTime > 0 && nextPaycheckDate && !input.delayUntilNextPaycheck) {
    const delayed = buildHypStreams(nextPaycheckDate);
    const waitRunway = computeCashRunway({
      startingChecking: input.safeToSpend.checkingCash,
      startingAllCash: input.safeToSpend.liquidCash,
      recurringExpenses: delayed.hypExpenses,
      recurringIncome: delayed.hypIncome,
      liabilities: input.liabilities,
      accounts: input.accounts,
      startDateIso: input.todayIso,
      days: 30,
    });
    waitRunwayMinChecking = waitRunway.minCheckingBalance;
  }

  const baseEmergency =
    input.emergencyRunway ??
    computeEmergencyRunway({
      liquidCash: input.safeToSpend.liquidCash,
      monthlyHistory: input.monthlyHistory,
      transactions: input.transactions,
      todayYm: input.todayIso.slice(0, 7),
    });

  const cashFromReserve =
    paymentMethod === "installments" ? 0 : oneTime;
  const afterLiquidCash = Math.max(0, baseEmergency.liquidCash - cashFromReserve);
  const afterAvgSpend = Math.max(0, baseEmergency.avgMonthlySpend + effectiveSpendDelta);
  const afterAvgNeeds = Math.max(
    0,
    baseEmergency.avgMonthlyNeeds + (input.monthlySpendBucket === "needs" ? effectiveSpendDelta : 0)
  );
  const afterEmergencyMonths =
    afterAvgSpend > 0 ? Number(Math.min(999, afterLiquidCash / afterAvgSpend).toFixed(1)) : 0;
  const afterEssentialsMonths =
    afterAvgNeeds > 0 ? Number(Math.min(999, afterLiquidCash / afterAvgNeeds).toFixed(1)) : 0;

  // Compute lost annual HYSA interest if pulling from savings (balance-weighted across savings/MM/CD)
  const savingsAccs = input.accounts.filter((a) => {
    if (a.hidden || a.type !== "depository") return false;
    const sub = (a.subtype ?? "").toLowerCase();
    return sub.includes("saving") || sub.includes("money market") || sub === "cd" || sub.includes("hysa");
  });
  const totalSavingsBal = savingsAccs.reduce((s, a) => s + Math.max(0, a.currentBalance), 0);
  const avgSavingsApy =
    totalSavingsBal > 0
      ? savingsAccs.reduce((s, a) => s + Math.max(0, a.currentBalance) * (a.apy ?? 4.2), 0) / totalSavingsBal
      : 4.2;
  const lostAnnualInterest =
    paymentMethod === "savings" && oneTime > 0
      ? Number((oneTime * (avgSavingsApy / 100)).toFixed(2))
      : 0;

  const baseNw = input.needsWantsSavings ?? computeNeedsWantsSavings({ income: 0, categoryTotals: [] });
  const simCats = [
    ...(baseNw.needsAmount > 0 ? [{ category: "Housing", spent: baseNw.needsAmount }] : []),
    ...(baseNw.wantsAmount > 0 ? [{ category: "Dining", spent: baseNw.wantsAmount }] : []),
    ...(baseNw.investedAmount > 0 ? [{ category: "Investments", spent: baseNw.investedAmount }] : []),
  ];
  if (effectiveSpendDelta !== 0) {
    simCats.push({
      category: input.monthlySpendBucket === "needs" ? "Housing" : "Dining",
      spent: effectiveSpendDelta,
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

  const beforeSafeToSpend = input.safeToSpend.safeToSpend;
  const afterSafeToSpend = Number((beforeSafeToSpend - safeToSpendOneTimeDeduction).toFixed(2));
  const beforeCheckingSafeToSpend = input.safeToSpend.checkingSafeToSpend;
  const afterCheckingSafeToSpend = Number(
    (beforeCheckingSafeToSpend - checkingSafeToSpendOneTimeDeduction).toFixed(2)
  );

  // Recovery months from net leftover cash surplus (Income - All Spending) over up to 6 completed months,
  // matching Cash Flow & Loan Payoff Outlook so both surfaces report the same monthly surplus.
  const recentCompleted = input.monthlyHistory
    .filter((m) => m.month < input.todayIso.slice(0, 7) && (m.income > 0 || m.spending > 0))
    .slice(-6);
  const avgHistNet =
    recentCompleted.length > 0
      ? recentCompleted.reduce((s, m) => s + m.net, 0) / recentCompleted.length
      : baseNw.cashSavedAmount;
  const avgMonthlyNetSurplus = Number(avgHistNet.toFixed(2));
  const effectiveMonthlySurplus = avgHistNet + monthlyCashFlowDelta;
  const recoveryMonths =
    oneTime > 0 && paymentMethod !== "installments" && effectiveMonthlySurplus > 25
      ? Number(Math.min(120, oneTime / effectiveMonthlySurplus).toFixed(1))
      : null;

  const checkingTransferNeeded =
    afterRunway.minCheckingBalance < 0 && afterRunway.minAllCashBalance >= 0
      ? Math.ceil(Math.abs(afterRunway.minCheckingBalance))
      : 0;

  // Judge OVERALL affordability using total cash reserves, runway, and net cash flow
  // (Checking-only timing gaps trigger helpful transfer/wait guidance rather than alarming "Risky" verdicts!)
  const verdictReasons: string[] = [];
  let verdict: "comfortable" | "tight" | "risky" = "comfortable";

  if (afterRunway.minAllCashBalance < 0) {
    verdict = "risky";
    verdictReasons.push(
      `Exceeds even combined Checking + Savings (short -$${Math.abs(
        Math.round(afterRunway.minAllCashBalance)
      ).toLocaleString()} on ${afterRunway.minAllCashDate})`
    );
  }
  if (afterSafeToSpend < 0 && beforeSafeToSpend >= 0) {
    verdict = "risky";
    verdictReasons.push(
      "Leaves total cash below upcoming bills and credit card balances"
    );
  }
  if (
    baseEmergency.liquidCash > 0 &&
    baseEmergency.avgMonthlySpend > 0 &&
    afterEmergencyMonths < 2.0 &&
    oneTime > 0
  ) {
    verdict = "risky";
    verdictReasons.push(
      `Drops total Emergency Runway to ${afterEmergencyMonths.toFixed(1)} mo (< 2 mo floor)`
    );
  }
  if (effectiveMonthlySurplus < 0 && monthlyCashFlowDelta < 0) {
    verdict = "risky";
    verdictReasons.push("New monthly cost pushes ongoing spending above monthly income");
  }

  if (verdict !== "risky") {
    if (beforeSafeToSpend >= 500 && afterSafeToSpend < 500) {
      verdict = "tight";
      verdictReasons.push("Leaves under $500 of unallocated cash after bills & cards");
    }
    if (baseEmergency.monthsTotalRunway >= 3 && afterEmergencyMonths < 3) {
      verdict = "tight";
      verdictReasons.push("Drops total Emergency Fund Runway below 3.0 months");
    }
    if (baseNw.income > 0 && baseNw.savingsPct >= 20 && afterNw.savingsPct < 20) {
      verdict = "tight";
      verdictReasons.push("Brings 50/30/20 savings rate below 20%");
    }
    if (recoveryMonths !== null && recoveryMonths > 4) {
      verdict = "tight";
      verdictReasons.push(
        `Your total cash rebuilds in ~${recoveryMonths} mo from leftover monthly savings (~$${Math.round(
          effectiveMonthlySurplus
        ).toLocaleString()}/mo net)`
      );
    }
  }

  if (verdictReasons.length === 0) {
    if (afterEmergencyMonths >= 3) {
      verdictReasons.push(
        `Easily covered: ${afterEmergencyMonths.toFixed(1)} mo Emergency Runway and $${Math.round(
          Math.max(0, afterSafeToSpend)
        ).toLocaleString()} free cash remain`
      );
    } else {
      verdictReasons.push("Total cash reserves and ongoing cash flow cover this cleanly");
    }
  }

  const verdictTitle =
    verdict === "comfortable"
      ? checkingTransferNeeded > 0
        ? "Yes, You Can Afford This (Transfer from Savings or Wait for Paycheck)"
        : "Yes, You Can Easily Afford This"
      : verdict === "tight"
        ? "Affordable, Though It Tightens Your Cushion"
        : "Risky — Strains Your Total Cash or Monthly Cash Flow";

  const comparisonPoints: WhatIfRunwayComparisonPoint[] = beforeRunway.points.map((bp, i) => ({
    date: bp.date,
    label: bp.label,
    beforeChecking: bp.checkingBalance,
    afterChecking: afterRunway.points[i]?.checkingBalance ?? bp.checkingBalance,
    beforeAllCash: bp.allCashBalance,
    afterAllCash: afterRunway.points[i]?.allCashBalance ?? bp.allCashBalance,
  }));

  return {
    paymentMethod,
    verdict,
    verdictTitle,
    verdictReasons,
    checkingTransferNeeded,
    beforeSafeToSpend,
    afterSafeToSpend,
    beforeCheckingSafeToSpend,
    afterCheckingSafeToSpend,
    beforeRunwayMinChecking: beforeRunway.minCheckingBalance,
    afterRunwayMinChecking: afterRunway.minCheckingBalance,
    afterRunwayMinDate: afterRunway.minCheckingDate,
    beforeRunwayMinAllCash: beforeRunway.minAllCashBalance,
    afterRunwayMinAllCash: afterRunway.minAllCashBalance,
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
    avgMonthlyNetSurplus,
    effectiveMonthlyPaymentAdded: effectiveSpendDelta,
    totalInterestCost,
    lostAnnualInterest,
    recoveryMonths,
    nextPaycheckDate,
    nextPaycheckAmount,
    waitRunwayMinChecking,
    comparisonPoints,
  };
}
