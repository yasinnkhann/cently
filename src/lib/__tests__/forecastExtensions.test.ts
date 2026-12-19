import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb, resetDbForTests } from "@/lib/db";
import { cleanTransactionDisplay } from "@/lib/format";
import {
  computeStreamEndDate,
  projectRecurringEventsForMonth,
} from "@/lib/recurring";
import { projectFutureCashFlow } from "@/lib/futureForecast";
import type {
  MonthlySummary,
  NetWorthSummary,
  PlannedEventRecord,
  RecurringStream,
} from "@/types/finance";

const baseNetWorth: NetWorthSummary = {
  liquidCash: 15_000,
  investments: 5_000,
  manualAssets: 0,
  creditDebt: 0,
  loans: 0,
  manualLiabilities: 0,
  totalAssets: 20_000,
  totalLiabilities: 0,
  netWorth: 20_000,
};

const baseHistory: MonthlySummary[] = [
  { month: "2026-10", label: "October 2026", shortLabel: "Oct", income: 6_000, spending: 4_000, net: 2_000, savingsRate: 33.3, transactionCount: 20 },
  { month: "2026-11", label: "November 2026", shortLabel: "Nov", income: 6_000, spending: 4_000, net: 2_000, savingsRate: 33.3, transactionCount: 20 },
];

describe("Forecast Extensions, Recurring End Dates & Descriptor Cleanup", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("computes effective end dates and hides ended recurring bills from Bill Calendar", () => {
    const endIso = computeStreamEndDate("2027-01-01", "monthly", null, 6);
    expect(endIso).toBe("2027-06-01"); // Jan, Feb, Mar, Apr, May, Jun (6 payments)

    const stream: RecurringStream = {
      merchantKey: "isa loan",
      merchantName: "ISA Loan",
      category: "Loans & Debt",
      direction: "expense",
      cadence: "monthly",
      averageAmount: 672,
      lastAmount: 672,
      previousAmount: 672,
      monthlyEquivalent: 672,
      annualEquivalent: 672 * 12,
      lastDate: "2026-12-01",
      nextExpectedDate: "2027-01-01",
      paymentsRemaining: 6,
      effectiveEndDate: endIso,
      daysUntilNext: 13,
      occurrences: 4,
      priceChangeAmount: 0,
      priceChangePct: 0,
      status: "active",
      accountName: "Checking",
    };

    expect(projectRecurringEventsForMonth([stream], "2027-06")).toHaveLength(1);
    expect(projectRecurringEventsForMonth([stream], "2027-07")).toHaveLength(0);
  });

  it("drops ended recurring bills/income automatically and applies planned events", () => {
    const isaBill: RecurringStream = {
      merchantKey: "isa loan",
      merchantName: "ISA Loan",
      category: "Loans & Debt",
      direction: "expense",
      cadence: "monthly",
      averageAmount: 672,
      lastAmount: 672,
      previousAmount: 672,
      monthlyEquivalent: 672,
      annualEquivalent: 672 * 12,
      lastDate: "2026-12-01",
      nextExpectedDate: "2027-01-01",
      paymentsRemaining: 6,
      effectiveEndDate: "2027-06-01",
      daysUntilNext: 13,
      occurrences: 4,
      priceChangeAmount: 0,
      priceChangePct: 0,
      status: "active",
      accountName: "Checking",
    };

    const tempStipend: RecurringStream = {
      ...isaBill,
      merchantKey: "stipend",
      merchantName: "Grad Stipend",
      category: "Income",
      direction: "income",
      lastAmount: 500,
      averageAmount: 500,
      monthlyEquivalent: 500,
      annualEquivalent: 6_000,
      effectiveEndDate: "2027-03-01",
    };

    const events: PlannedEventRecord[] = [
      { id: "e1", name: "Annual Bonus", kind: "income", cadence: "one_time", amount: 5_000, effectiveDate: "2027-03-15", endDate: null, notes: null, createdAt: 1, updatedAt: 1 },
      { id: "e2", name: "Car Reg", kind: "expense", cadence: "one_time", amount: 400, effectiveDate: "2027-07-01", endDate: null, notes: null, createdAt: 1, updatedAt: 1 },
      { id: "e3", name: "Raise", kind: "income", cadence: "monthly", amount: 300, effectiveDate: "2027-06-01", endDate: null, notes: null, createdAt: 1, updatedAt: 1 },
    ];

    const fc = projectFutureCashFlow({
      todayIso: "2026-12-19",
      targetMonth: "2027-12",
      netWorth: baseNetWorth,
      monthlyHistory: baseHistory,
      recurringExpenses: [isaBill],
      recurringIncome: [tempStipend],
      plannedEvents: events,
    });

    const mar = fc.points[2]; // 2027-03
    expect(mar.projectedIncome).toBe(11_000); // 6,000 + 5,000 bonus
    const apr = fc.points[3]; // 2027-04 (stipend ended)
    expect(apr.projectedIncome).toBe(5_500);
    const jun = fc.points[5]; // 2027-06 (raise starts, ISA last payment)
    expect(jun.projectedIncome).toBe(5_800);
    expect(jun.projectedSpending).toBe(4_000);
    const jul = fc.points[6]; // 2027-07 (ISA dropped + $400 reg)
    expect(jul.projectedSpending).toBe(3_728); // 4,000 - 672 + 400
    const aug = fc.points[7]; // 2027-08
    expect(aug.projectedSpending).toBe(3_328);

    expect(fc.milestones.find((m) => m.debtName === "ISA Loan")?.month).toBe("2027-07");
    expect(fc.milestones.find((m) => m.debtName === "Grad Stipend")?.freedMonthly).toBe(-500);
  });

  it("accelerates loan payoff and lowers interest with extraMonthlyDebtPayment (avalanche)", () => {
    const base = projectFutureCashFlow({
      todayIso: "2026-12-19",
      horizonMonths: 24,
      netWorth: baseNetWorth,
      monthlyHistory: baseHistory,
      additionalDebts: [
        { name: "High APR Loan", balance: 6_000, monthlyPayment: 300, apr: 18, includedInBaseline: true },
      ],
    });
    const accelerated = projectFutureCashFlow({
      todayIso: "2026-12-19",
      horizonMonths: 24,
      netWorth: baseNetWorth,
      monthlyHistory: baseHistory,
      additionalDebts: [
        { name: "High APR Loan", balance: 6_000, monthlyPayment: 300, apr: 18, includedInBaseline: true },
      ],
      extraMonthlyDebtPayment: 300,
    });

    expect(accelerated.milestones[0].monthIndex).toBeLessThan(base.milestones[0].monthIndex);
    expect(accelerated.debts[0].totalInterestPaid).toBeLessThan(base.debts[0].totalInterestPaid);
    expect(accelerated.endingNetWorth).toBeGreaterThan(base.endingNetWorth);
  });

  it("cleans verbose bank/card descriptors for display", () => {
    expect(
      cleanTransactionDisplay("PURCHASE AUTHORIZED ON 12/10 SQ *BLUE BOTTLE COFFEE #1234", null)
    ).toBe("Blue Bottle Coffee");
    expect(cleanTransactionDisplay("POS DEBIT TRADER JOE'S #402 CARD 9981", null)).toBe("Trader Joe's");
    expect(cleanTransactionDisplay("TST* PIZZA SPOT", "Pizza Spot")).toBe("Pizza Spot");
  });

  it("initializes planned_events and recurring end-date columns cleanly in SQLite", async () => {
    vi.stubEnv("DATABASE_URL", ":memory:");
    await resetDbForTests();
    const db = await getDb();

    const recCols = await db.execute("PRAGMA table_info(recurring_overrides)");
    const recNames = recCols.rows.map((r) => String(r.name));
    expect(recNames).toContain("end_date");
    expect(recNames).toContain("payments_remaining");

    const peCols = await db.execute("PRAGMA table_info(planned_events)");
    expect(peCols.rows.length).toBeGreaterThan(0);
  });
});
