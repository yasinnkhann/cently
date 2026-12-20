import type {
  AccountLiabilityRecord,
  AccountRecord,
  FinancialGoalRecord,
  ForecastDebtItem,
  ForecastMilestone,
  ForecastMonthPoint,
  FutureCashFlowForecast,
  ManualAssetRecord,
  MonthlySummary,
  NetWorthSummary,
  PlannedEventRecord,
  RecurringStream,
} from "@/types/finance";

const SHORT_MONTHS = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

const IGNORED_MATCH_TOKENS = new Set([
  "the", "my", "loan", "debt", "payment", "payments", "bill", "min", "due",
  "autopay", "account", "payoff", "monthly", "inc", "llc",
]);

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function shiftYearMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

function formatMonthLong(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${SHORT_MONTHS[(m || 1) - 1] ?? "Jan"} ${y}`;
}

function formatMonthAxis(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${SHORT_MONTHS[(m || 1) - 1] ?? "Jan"} '${String(y).slice(-2)}`;
}

export function monthsBetweenYearMonths(fromYm: string, toYm: string): number {
  const [fy, fm] = fromYm.split("-").map(Number);
  const [ty, tm] = toYm.split("-").map(Number);
  return (ty - fy) * 12 + (tm - fm);
}

function debtTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 2 && !IGNORED_MATCH_TOKENS.has(t));
}

export function debtNamesMatch(a: string, b: string): boolean {
  const al = a.toLowerCase().trim();
  const bl = b.toLowerCase().trim();
  if (!al || !bl) return false;
  if (al === bl) return true;
  const tokA = debtTokens(al);
  const tokB = debtTokens(bl);
  if (tokA.length === 0 || tokB.length === 0) return false;
  const setB = new Set(tokB);
  const shared = tokA.filter((t) => setB.has(t));
  if (shared.length === 0) return false;
  const minLen = Math.min(tokA.length, tokB.length);
  return shared.length / minLen >= 0.6 || (minLen === 1 && shared[0].length >= 3);
}

const namesLikelyMatch = debtNamesMatch;

export function findMatchingRecurringPayment(
  debtName: string,
  recurringExpenses: RecurringStream[]
): RecurringStream | null {
  const active = recurringExpenses.filter(
    (s) => s.status === "active" && s.direction === "expense" && s.monthlyEquivalent > 0
  );
  const candidates = active.filter((s) => namesLikelyMatch(debtName, s.merchantName));
  if (candidates.length === 0) return null;
  const loanPreferred = candidates.filter((c) => c.category === "Loans & Debt");
  const pool = loanPreferred.length > 0 ? loanPreferred : candidates;
  return pool.sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent)[0] ?? null;
}

export interface ForecastDebtInput {
  id: string;
  name: string;
  source: ForecastDebtItem["source"];
  balance: number;
  apr: number;
  monthlyPayment: number;
  includedInBaseline: boolean;
}

export interface CustomForecastDebtInput {
  name: string;
  balance: number;
  monthlyPayment: number;
  apr?: number;
  includedInBaseline?: boolean;
}

/**
 * Combines debt_payoff goals, synced Plaid loan accounts (with liability APR/minimums),
 * and manual liabilities into a single deduplicated list so no loan is double-counted.
 */
export function buildForecastDebts(input: {
  goals?: FinancialGoalRecord[];
  accounts?: AccountRecord[];
  liabilities?: AccountLiabilityRecord[];
  manualAssets?: ManualAssetRecord[];
  recurringExpenses?: RecurringStream[];
  additionalDebts?: CustomForecastDebtInput[];
}): {
  debts: ForecastDebtInput[];
  unmodeledDebts: Array<{ name: string; balance: number; reason: string }>;
} {
  const goals = input.goals ?? [];
  const accounts = input.accounts ?? [];
  const liabilities = input.liabilities ?? [];
  const manualAssets = input.manualAssets ?? [];
  const recurringExpenses = input.recurringExpenses ?? [];

  const liabByAccId = new Map(liabilities.map((l) => [l.accountId, l]));
  const coveredAccountIds = new Set<string>();
  const coveredNames: string[] = [];

  const debts: ForecastDebtInput[] = [];
  const unmodeledDebts: Array<{ name: string; balance: number; reason: string }> = [];

  // 1. Debt Payoff Goals (highest fidelity — user specifies target, paid/linked balance, & payment)
  for (const g of goals) {
    if (g.type !== "debt_payoff" || g.remainingAmount <= 0.01) continue;
    if (g.linkedAccountId) coveredAccountIds.add(g.linkedAccountId);
    coveredNames.push(g.name);
    const linkedLiab = g.linkedAccountId ? liabByAccId.get(g.linkedAccountId) : undefined;
    const matchedStream = g.monthlyContribution > 0
      ? null
      : findMatchingRecurringPayment(g.name, recurringExpenses);
    const monthlyPayment =
      g.monthlyContribution > 0
        ? g.monthlyContribution
        : matchedStream?.monthlyEquivalent ?? linkedLiab?.minimumPayment ?? 0;

    if (monthlyPayment <= 0) {
      unmodeledDebts.push({
        name: g.name,
        balance: round2(g.remainingAmount),
        reason: "No monthly payment set on this Debt Payoff goal yet.",
      });
      continue;
    }

    debts.push({
      id: `goal_${g.id}`,
      name: g.name,
      source: "goal",
      balance: round2(g.remainingAmount),
      apr: Math.max(0, linkedLiab?.apr ?? 0),
      monthlyPayment: round2(monthlyPayment),
      includedInBaseline: true,
    });
  }

  // 2. Synced Plaid Loan Accounts (skip credit cards paid in full and anything covered by a goal)
  for (const acc of accounts) {
    if (acc.hidden || acc.type !== "loan") continue;
    const bal = Math.abs(acc.currentBalance);
    if (bal <= 0.01) continue;
    if (coveredAccountIds.has(acc.id)) continue;
    if (coveredNames.some((n) => namesLikelyMatch(n, acc.name))) continue;

    coveredAccountIds.add(acc.id);
    coveredNames.push(acc.name);

    const liab = liabByAccId.get(acc.id);
    const matchedStream = findMatchingRecurringPayment(acc.name, recurringExpenses);
    const monthlyPayment = matchedStream?.monthlyEquivalent ?? liab?.minimumPayment ?? 0;

    if (monthlyPayment <= 0) {
      unmodeledDebts.push({
        name: acc.name,
        balance: round2(bal),
        reason: "Missing monthly payment — add a recurring bill or Debt Payoff goal to project payoff.",
      });
      continue;
    }

    debts.push({
      id: `acc_${acc.id}`,
      name: acc.name,
      source: "loan_account",
      balance: round2(bal),
      apr: Math.max(0, liab?.apr ?? 0),
      monthlyPayment: round2(monthlyPayment),
      includedInBaseline: true,
    });
  }

  // 3. Manual Liabilities (e.g., private ISA loan, car loan, family loan)
  for (const item of manualAssets) {
    if (item.kind !== "liability" || item.balance <= 0.01) continue;
    if (coveredNames.some((n) => namesLikelyMatch(n, item.name))) continue;

    coveredNames.push(item.name);
    const matchedStream = findMatchingRecurringPayment(item.name, recurringExpenses);
    if (!matchedStream || matchedStream.monthlyEquivalent <= 0) {
      unmodeledDebts.push({
        name: item.name,
        balance: round2(item.balance),
        reason: "No matching recurring payment found — add a recurring bill or Debt Payoff goal.",
      });
      continue;
    }

    debts.push({
      id: `man_${item.id}`,
      name: item.name,
      source: "manual_liability",
      balance: round2(item.balance),
      apr: 0,
      monthlyPayment: round2(matchedStream.monthlyEquivalent),
      includedInBaseline: true,
    });
  }

  // 4. Optional ad-hoc debts (e.g. hypothetical questions in Ask Cently)
  for (let i = 0; i < (input.additionalDebts ?? []).length; i += 1) {
    const ad = input.additionalDebts![i];
    if (!ad || ad.balance <= 0 || ad.monthlyPayment <= 0) continue;
    debts.push({
      id: `custom_${i}`,
      name: ad.name.trim() || `Loan ${i + 1}`,
      source: "custom",
      balance: round2(ad.balance),
      apr: Math.max(0, ad.apr ?? 0),
      monthlyPayment: round2(ad.monthlyPayment),
      includedInBaseline: ad.includedInBaseline ?? true,
    });
  }

  return { debts, unmodeledDebts };
}

export interface ProjectFutureCashFlowInput {
  todayIso: string;
  horizonMonths?: number;
  targetMonth?: string | null; // YYYY-MM (overrides horizonMonths when valid & in future)
  netWorth: NetWorthSummary;
  monthlyHistory: MonthlySummary[];
  recurringExpenses?: RecurringStream[];
  recurringIncome?: RecurringStream[];
  accounts?: AccountRecord[];
  liabilities?: AccountLiabilityRecord[];
  manualAssets?: ManualAssetRecord[];
  goals?: FinancialGoalRecord[];
  extraMonthlyIncome?: number;
  extraMonthlySpending?: number;
  extraMonthlyDebtPayment?: number;
  plannedEvents?: PlannedEventRecord[];
  additionalDebts?: CustomForecastDebtInput[];
}

/**
 * Deterministic month-by-month cash flow & debt payoff projector.
 *
 * Baseline spending from `monthlyHistory` already includes ongoing loan payments, so each
 * modeled debt with `includedInBaseline: true` leaves baseline cash flow unchanged while active,
 * frees `monthlyPayment - finalPayment` on the payoff month, and frees the full `monthlyPayment`
 * every month thereafter — zero double-counting.
 */
export function projectFutureCashFlow(input: ProjectFutureCashFlowInput): FutureCashFlowForecast {
  const curYm = input.todayIso.slice(0, 7);
  let horizonMonths = Math.max(1, Math.min(60, Math.round(input.horizonMonths ?? 24)));
  if (input.targetMonth && /^\d{4}-\d{2}$/.test(input.targetMonth)) {
    const diff = monthsBetweenYearMonths(curYm, input.targetMonth);
    if (diff >= 1) {
      horizonMonths = Math.min(60, diff);
    }
  }
  const targetMonth = shiftYearMonth(curYm, horizonMonths);

  // Use up to 6 most recent completed months (excluding partial current month when >= 2 exist).
  const activeHistory = input.monthlyHistory.filter((m) => m.income > 0 || m.spending > 0);
  const completedHistory = activeHistory.filter((m) => m.month < curYm);
  const sample = (completedHistory.length >= 2 ? completedHistory : activeHistory).slice(-6);
  const monthsSampled = sample.length;

  let baselineMonthlyIncome = 0;
  let baselineMonthlySpending = 0;
  if (monthsSampled > 0) {
    baselineMonthlyIncome = sample.reduce((s, m) => s + m.income, 0) / monthsSampled;
    baselineMonthlySpending = sample.reduce((s, m) => s + m.spending, 0) / monthsSampled;
  } else {
    baselineMonthlyIncome = (input.recurringIncome ?? [])
      .filter((r) => r.status === "active" && r.direction === "income")
      .reduce((s, r) => s + r.monthlyEquivalent, 0);
    baselineMonthlySpending = (input.recurringExpenses ?? [])
      .filter((r) => r.status === "active" && r.direction === "expense")
      .reduce((s, r) => s + r.monthlyEquivalent, 0);
  }

  baselineMonthlyIncome = round2(Math.max(0, baselineMonthlyIncome));
  baselineMonthlySpending = round2(Math.max(0, baselineMonthlySpending));
  const baselineMonthlyNet = round2(baselineMonthlyIncome - baselineMonthlySpending);

  const extraIncome = input.extraMonthlyIncome ?? 0;
  const extraSpend = input.extraMonthlySpending ?? 0;
  const extraDebtBudget = Math.max(0, input.extraMonthlyDebtPayment ?? 0);
  const plannedEvents = input.plannedEvents ?? [];

  const { debts: rawDebts, unmodeledDebts } = buildForecastDebts({
    goals: input.goals,
    accounts: input.accounts,
    liabilities: input.liabilities,
    manualAssets: input.manualAssets,
    recurringExpenses: input.recurringExpenses,
    additionalDebts: input.additionalDebts,
  });

  // Also track active recurring expenses/income that have an explicit end date / payments countdown
  // and aren't already represented by a modeled debt (so zero double-counting).
  const endingRecurring = [
    ...(input.recurringExpenses ?? []),
    ...(input.recurringIncome ?? []),
  ].filter(
    (s) =>
      s.status === "active" &&
      Boolean(s.effectiveEndDate) &&
      !rawDebts.some((d) => namesLikelyMatch(d.name, s.merchantName))
  );
  const endedRecurringKeys = new Set<string>();

  const simState = rawDebts
    .map((d) => ({
      ...d,
      remaining: d.balance,
      interestPaid: 0,
      payoffMonthIndex: null as number | null,
      payoffMonth: null as string | null,
      payoffLabel: null as string | null,
      neverPaidOff: false,
    }))
    // Avalanche ordering for extra debt payments (highest APR first, then smallest balance)
    .sort((a, b) => b.apr - a.apr || a.balance - b.balance);

  const startingCash = round2(input.netWorth.liquidCash);
  const startingDebt = round2(rawDebts.reduce((s, d) => s + d.balance, 0));
  const startingNetWorth = round2(input.netWorth.netWorth);
  // Keep starting net worth anchored to `netWorth.netWorth` (captures investments, credit cards, manual assets).
  const fixedNetWorthOffset = round2(startingNetWorth - (startingCash - startingDebt));

  let cash = startingCash;
  const milestones: ForecastMilestone[] = [];
  const points: ForecastMonthPoint[] = [];
  const notes: string[] = [];

  for (let m = 1; m <= horizonMonths; m += 1) {
    const ym = shiftYearMonth(curYm, m);
    let loanPaymentsPaid = 0;
    let freedFromPaidOffLoans = 0;
    let incomeAdjustment = extraIncome;
    let spendAdjustment = extraSpend;
    const paidOffDebtNames: string[] = [];
    const paymentById = new Map<string, number>();

    // 1. Accrue interest and pay scheduled minimum/regular payments first
    for (const d of simState) {
      if (d.remaining <= 0.005) {
        paymentById.set(d.id, 0);
        continue;
      }
      const monthlyRate = d.apr > 0 ? d.apr / 100 / 12 : 0;
      const interest = d.remaining * monthlyRate;
      const due = d.remaining + interest;
      const minPay = Math.min(due, d.monthlyPayment);
      d.interestPaid += interest;
      d.remaining = due - minPay;
      paymentById.set(d.id, minPay);

      if (monthlyRate > 0 && d.monthlyPayment + extraDebtBudget <= interest + 0.005) {
        d.neverPaidOff = true;
      }
    }

    // 2. Apply any extra monthly debt budget in avalanche priority order
    let extraPool = extraDebtBudget;
    for (const d of simState) {
      if (extraPool <= 0.005) break;
      if (d.remaining <= 0.005) continue;
      const extraPay = Math.min(d.remaining, extraPool);
      d.remaining -= extraPay;
      extraPool -= extraPay;
      paymentById.set(d.id, (paymentById.get(d.id) ?? 0) + extraPay);
    }

    // 3. Finalize debt balances, milestones, and cash-flow adjustments
    for (const d of simState) {
      const paymentThisMonth = paymentById.get(d.id) ?? 0;
      loanPaymentsPaid += paymentThisMonth;

      if (d.payoffMonthIndex === null && d.remaining <= 0.005) {
        d.remaining = 0;
        d.payoffMonthIndex = m;
        d.payoffMonth = ym;
        d.payoffLabel = formatMonthLong(ym);
        paidOffDebtNames.push(d.name);
        milestones.push({
          monthIndex: m,
          month: ym,
          label: formatMonthLong(ym),
          debtId: d.id,
          debtName: d.name,
          freedMonthly: round2(d.monthlyPayment),
          totalInterestPaid: round2(d.interestPaid),
          kind: "debt_payoff",
        });
      }

      if (d.includedInBaseline) {
        const delta = paymentThisMonth - d.monthlyPayment;
        spendAdjustment += delta;
        if (delta < 0) freedFromPaidOffLoans += Math.abs(delta);
      } else {
        spendAdjustment += paymentThisMonth;
      }
    }

    // 4. Recurring bills/income with explicit end dates or payment countdowns
    for (const s of endingRecurring) {
      const endYm = s.effectiveEndDate?.slice(0, 7);
      if (!endYm || ym <= endYm) continue;
      const key = `${s.direction}:${s.merchantKey}`;
      if (s.direction === "expense") {
        spendAdjustment -= s.monthlyEquivalent;
        freedFromPaidOffLoans += s.monthlyEquivalent;
      } else {
        incomeAdjustment -= s.monthlyEquivalent;
      }
      if (!endedRecurringKeys.has(key)) {
        endedRecurringKeys.add(key);
        paidOffDebtNames.push(s.merchantName);
        milestones.push({
          monthIndex: m,
          month: ym,
          label: formatMonthLong(ym),
          debtId: `rec_${key}`,
          debtName: s.merchantName,
          freedMonthly: round2(s.direction === "expense" ? s.monthlyEquivalent : -s.monthlyEquivalent),
          totalInterestPaid: 0,
          kind: s.direction === "expense" ? "recurring_end" : "income_end",
        });
      }
    }

    // 5. Planned one-time or recurring future events (bonuses, raises, planned expenses)
    for (const ev of plannedEvents) {
      const startYm = ev.effectiveDate.slice(0, 7);
      const endYm = ev.endDate ? ev.endDate.slice(0, 7) : null;
      const matches =
        ev.cadence === "one_time"
          ? startYm === ym
          : ym >= startYm && (!endYm || ym <= endYm);
      if (!matches) continue;
      if (ev.kind === "income") incomeAdjustment += ev.amount;
      else spendAdjustment += ev.amount;
    }

    const projectedIncome = round2(Math.max(0, baselineMonthlyIncome + incomeAdjustment));
    const projectedSpending = round2(Math.max(0, baselineMonthlySpending + spendAdjustment));
    const monthlyNet = round2(projectedIncome - projectedSpending);
    cash = round2(cash + monthlyNet);

    const endingDebt = round2(simState.reduce((s, d) => s + d.remaining, 0));
    const endingNetWorth = round2(cash + fixedNetWorthOffset - endingDebt);

    points.push({
      monthIndex: m,
      month: ym,
      label: formatMonthAxis(ym),
      projectedIncome,
      projectedSpending,
      loanPaymentsPaid: round2(loanPaymentsPaid),
      freedFromPaidOffLoans: round2(freedFromPaidOffLoans),
      monthlyNet,
      endingCash: cash,
      endingDebt,
      endingNetWorth,
      paidOffDebtNames,
    });
  }

  const lastPoint = points[points.length - 1];
  const endingCash = lastPoint ? lastPoint.endingCash : startingCash;
  const endingDebt = lastPoint ? lastPoint.endingDebt : startingDebt;
  const endingNetWorth = lastPoint ? lastPoint.endingNetWorth : startingNetWorth;
  const projectedEndingMonthlyNet = lastPoint ? lastPoint.monthlyNet : baselineMonthlyNet;
  const totalFreedMonthlyAfterPayoffs = round2(
    milestones.reduce((s, ms) => s + ms.freedMonthly, 0)
  );

  for (const d of simState) {
    if (d.neverPaidOff) {
      notes.push(
        `${d.name}'s ${d.monthlyPayment.toFixed(0)}/mo payment does not cover monthly interest at ${d.apr}% APR.`
      );
    }
  }
  if (monthsSampled < 2) {
    notes.push("Limited transaction history — projection improves once 2+ full months are tracked.");
  }
  notes.push("Investments and asset values are held flat (excludes market returns).");

  return {
    startDateIso: input.todayIso,
    targetMonth,
    horizonMonths,
    monthsSampled,
    baselineMonthlyIncome,
    baselineMonthlySpending,
    baselineMonthlyNet,
    projectedEndingMonthlyNet,
    startingCash,
    endingCash,
    cashDelta: round2(endingCash - startingCash),
    startingDebt,
    endingDebt,
    debtPaidDown: round2(Math.max(0, startingDebt - endingDebt)),
    startingNetWorth,
    endingNetWorth,
    netWorthDelta: round2(endingNetWorth - startingNetWorth),
    totalFreedMonthlyAfterPayoffs,
    debts: simState.map((d) => ({
      id: d.id,
      name: d.name,
      source: d.source,
      balance: d.balance,
      apr: d.apr,
      monthlyPayment: d.monthlyPayment,
      includedInBaseline: d.includedInBaseline,
      payoffMonthIndex: d.payoffMonthIndex,
      payoffMonth: d.payoffMonth,
      payoffLabel: d.payoffLabel,
      totalInterestPaid: round2(d.interestPaid),
      neverPaidOff: d.neverPaidOff || undefined,
    })),
    milestones,
    points,
    unmodeledDebts,
    notes,
  };
}
