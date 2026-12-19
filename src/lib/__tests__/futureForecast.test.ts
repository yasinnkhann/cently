import { describe, expect, it } from "vitest";
import { askCently, parseAskQuestion, type AskContext } from "@/lib/askCently";
import { projectFutureCashFlow } from "@/lib/futureForecast";
import {
  CATEGORIES,
  type FinancialGoalRecord,
  type ManualAssetRecord,
  type MonthlySummary,
  type NetWorthSummary,
  type RecurringStream,
} from "@/types/finance";

const baseNetWorth: NetWorthSummary = {
  liquidCash: 20_000,
  investments: 10_000,
  manualAssets: 0,
  creditDebt: 0,
  loans: 0,
  manualLiabilities: 7_000,
  totalAssets: 30_000,
  totalLiabilities: 7_000,
  netWorth: 23_000,
};

const baseHistory: MonthlySummary[] = [
  { month: "2026-09", label: "September 2026", shortLabel: "Sep", income: 6_500, spending: 4_500, net: 2_000, savingsRate: 30.8, transactionCount: 25 },
  { month: "2026-10", label: "October 2026", shortLabel: "Oct", income: 6_500, spending: 4_500, net: 2_000, savingsRate: 30.8, transactionCount: 25 },
  { month: "2026-11", label: "November 2026", shortLabel: "Nov", income: 6_500, spending: 4_500, net: 2_000, savingsRate: 30.8, transactionCount: 25 },
  { month: "2026-12", label: "December 2026", shortLabel: "Dec", income: 3_000, spending: 1_500, net: 1_500, savingsRate: 50.0, transactionCount: 12 },
];

const isaManualLiability: ManualAssetRecord = {
  id: "ma_isa",
  name: "ISA Loan",
  kind: "liability",
  subtype: "student_loan",
  balance: 7_000,
  notes: null,
  updatedAt: Date.now(),
};

const isaRecurring: RecurringStream = {
  merchantKey: "isa loan payment",
  merchantName: "ISA Loan Payment",
  category: "Loans & Debt",
  direction: "expense",
  cadence: "monthly",
  lastAmount: 672,
  previousAmount: 672,
  averageAmount: 672,
  monthlyEquivalent: 672,
  annualEquivalent: 672 * 12,
  lastDate: "2026-12-01",
  nextExpectedDate: "2027-01-01",
  daysUntilNext: 13,
  occurrences: 5,
  priceChangeAmount: 0,
  priceChangePct: 0,
  status: "active",
  accountName: "Checking",
};

describe("Future Cash Flow & Loan Payoff Projector", () => {
  it("models the ISA loan payoff month and rolls freed cash into monthly net without double-counting", () => {
    const forecast = projectFutureCashFlow({
      todayIso: "2026-12-19",
      targetMonth: "2027-12",
      netWorth: baseNetWorth,
      monthlyHistory: baseHistory,
      manualAssets: [isaManualLiability],
      recurringExpenses: [isaRecurring],
    });

    expect(forecast.horizonMonths).toBe(12);
    expect(forecast.targetMonth).toBe("2027-12");
    expect(forecast.monthsSampled).toBe(3); // excludes partial Dec 2026
    expect(forecast.baselineMonthlyNet).toBe(2_000);
    expect(forecast.debts).toHaveLength(1);
    expect(forecast.milestones).toHaveLength(1);

    // $7,000 / $672 = 10 full payments ($6,720) + $280 final payment in month 11 (Nov 2027)
    expect(forecast.milestones[0].monthIndex).toBe(11);
    expect(forecast.milestones[0].month).toBe("2027-11");
    expect(forecast.milestones[0].freedMonthly).toBe(672);

    const month10 = forecast.points[9];
    const month11 = forecast.points[10];
    const month12 = forecast.points[11];

    expect(month10.monthlyNet).toBe(2_000);
    expect(month10.loanPaymentsPaid).toBe(672);

    expect(month11.loanPaymentsPaid).toBe(280);
    expect(month11.freedFromPaidOffLoans).toBe(392);
    expect(month11.monthlyNet).toBe(2_392);

    expect(month12.loanPaymentsPaid).toBe(0);
    expect(month12.freedFromPaidOffLoans).toBe(672);
    expect(month12.monthlyNet).toBe(2_672);

    // Cash delta = 12 * 2,000 + 392 + 672 = 25,064
    expect(forecast.cashDelta).toBe(25_064);
    expect(forecast.endingCash).toBe(45_064);
    expect(forecast.debtPaidDown).toBe(7_000);
    expect(forecast.endingDebt).toBe(0);
    // Net worth grows by exact non-debt surplus: (6500 - (4500 - 672)) * 12 = 2672 * 12 = 32,064
    expect(forecast.netWorthDelta).toBe(32_064);
    expect(forecast.endingNetWorth).toBe(55_064);
  });

  it("handles APR interest and flags negative amortization loans", () => {
    const amortizing = projectFutureCashFlow({
      todayIso: "2026-12-19",
      horizonMonths: 24,
      netWorth: baseNetWorth,
      monthlyHistory: baseHistory,
      additionalDebts: [{ name: "Auto Loan", balance: 10_000, monthlyPayment: 500, apr: 6, includedInBaseline: false }],
    });
    expect(amortizing.milestones).toHaveLength(1);
    expect(amortizing.milestones[0].monthIndex).toBe(22);
    expect(amortizing.milestones[0].totalInterestPaid).toBeGreaterThan(500);

    const stuck = projectFutureCashFlow({
      todayIso: "2026-12-19",
      horizonMonths: 12,
      netWorth: baseNetWorth,
      monthlyHistory: baseHistory,
      additionalDebts: [{ name: "High APR Card", balance: 10_000, monthlyPayment: 100, apr: 24, includedInBaseline: false }],
    });
    expect(stuck.debts[0].neverPaidOff).toBe(true);
    expect(stuck.milestones).toHaveLength(0);
    expect(stuck.notes.some((n) => n.includes("does not cover monthly interest"))).toBe(true);
  });

  it("deduplicates debt_payoff goals against matching loans and surfaces unmodeled debts", () => {
    const isaGoal: FinancialGoalRecord = {
      id: "g_isa",
      name: "ISA Loan Payoff",
      type: "debt_payoff",
      targetAmount: 10_000,
      currentAmount: 3_000,
      effectiveCurrentAmount: 3_000,
      monthlyContribution: 672,
      targetDate: null,
      linkedAccountId: null,
      linkedAccountName: null,
      color: "#f59e0b",
      notes: null,
      progressPct: 30,
      remainingAmount: 7_000,
      monthsToGoal: 11,
      projectedDate: "2027-11-19",
      onTrack: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    const mysteryDebt: ManualAssetRecord = {
      id: "ma_mystery",
      name: "Family Loan",
      kind: "liability",
      subtype: "other",
      balance: 2_500,
      notes: null,
      updatedAt: Date.now(),
    };

    const forecast = projectFutureCashFlow({
      todayIso: "2026-12-19",
      targetMonth: "2027-12",
      netWorth: baseNetWorth,
      monthlyHistory: baseHistory,
      goals: [isaGoal],
      manualAssets: [isaManualLiability, mysteryDebt],
      recurringExpenses: [isaRecurring],
    });

    expect(forecast.debts).toHaveLength(1); // ISA goal deduplicated ISA manual liability
    expect(forecast.debts[0].source).toBe("goal");
    expect(forecast.unmodeledDebts).toHaveLength(1);
    expect(forecast.unmodeledDebts[0].name).toBe("Family Loan");
  });

  it("routes future income/savings/loan-payoff questions in Ask Cently cleanly", () => {
    const ctx: AskContext = {
      todayIso: "2026-12-19",
      transactions: [],
      recurringExpenses: [isaRecurring],
      priceHikes: [],
      safeToSpend: {
        liquidCash: 20_000,
        checkingCash: 5_000,
        savingsCash: 15_000,
        creditCardDebt: 0,
        upcomingBills30d: 672,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: 19_328,
        checkingSafeToSpend: 4_328,
      },
      netWorth: baseNetWorth,
      budgets: [],
      allCategories: [...CATEGORIES],
      manualAssets: [isaManualLiability],
      monthlyHistory: baseHistory,
    };

    const parsed = parseAskQuestion(
      "At the end of next year, how much do you think I will be making?",
      ctx
    );
    expect(parsed.query?.intent).toBe("cashflow_forecast");
    expect(parsed.query?.targetMonth).toBe("2027-12");

    const ans = askCently("At the end of next year, how much do you think I will be making?", ctx);
    expect(ans.handled).toBe(true);
    expect(ans.intent).toBe("cashflow_forecast");
    expect(ans.summary).toContain("ISA Loan");
    expect(ans.summary).toContain("Nov 2027");
    expect(ans.summary).toContain("leftover cash, not gross pay");
    expect(ans.rows).toHaveLength(1);
    expect(ans.rows[0].amount).toBe(672);

    const bills = parseAskQuestion("Upcoming bills", ctx);
    expect(bills.query?.intent).toBe("upcoming_bills");

    const thisYear = askCently("How much will I save by the end of this year?", ctx);
    expect(thisYear.handled).toBe(true);
    expect(thisYear.summary).toContain("ends this month");
  });
});
