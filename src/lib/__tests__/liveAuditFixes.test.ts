import { describe, expect, it } from "vitest";
import {
  computeCreditHealth,
  computeInvestmentInsights,
  computeSafeToSpend,
} from "@/lib/analyticsCore";
import { computeDebtPayoffPlan, simulateWhatIfScenario } from "@/lib/cashflowPlanner";
import {
  cleanTransactionDisplay,
  formatAccountDisplayName,
  formatAccountMaskSuffix,
  formatSecurityTypeLabel,
} from "@/lib/format";
import { detectRecurringStreams } from "@/lib/recurring";
import { formatInvestmentTxLabel } from "@/components/InvestmentRothSection";
import type {
  AccountRecord,
  FinancialGoalRecord,
  InvestmentHoldingRecord,
  ManualAssetRecord,
  NetWorthSummary,
  RecurringStream,
  TransactionRecord,
} from "@/types/finance";

function makeAccount(overrides: Partial<AccountRecord>): AccountRecord {
  return {
    id: "acc_1",
    itemId: "item_1",
    institutionName: "Test Bank",
    plaidAccountId: null,
    name: "Checking",
    officialName: null,
    mask: "1234",
    type: "depository",
    subtype: "checking",
    currentBalance: 1000,
    availableBalance: 1000,
    limitAmount: null,
    isoCurrencyCode: "USD",
    hidden: false,
    updatedAt: 1,
    ...overrides,
  };
}

function makeTx(overrides: Partial<TransactionRecord>): TransactionRecord {
  return {
    id: "tx_1",
    accountId: "acc_1",
    accountName: "Checking",
    accountMask: "1234",
    institutionName: "Test Bank",
    plaidTransactionId: null,
    date: "2026-12-01",
    authorizedDate: null,
    name: "Sample",
    merchantName: "Sample",
    normalizedMerchant: "sample",
    amount: 50,
    isoCurrencyCode: "USD",
    category: "Other",
    plaidPrimaryCategory: null,
    plaidDetailedCategory: null,
    pending: false,
    isTransfer: false,
    isExcluded: false,
    userCategory: null,
    notes: null,
    source: "plaid",
    ...overrides,
  };
}

describe("Live walkthrough bug fixes & polish", () => {
  it("does not double-count debt payoff goals already included in upcoming 30-day bills", () => {
    const chk = makeAccount({ id: "chk", subtype: "checking", currentBalance: 2000 });
    const netWorth: NetWorthSummary = {
      liquidCash: 2000,
      investments: 0,
      manualAssets: 0,
      creditDebt: 0,
      loans: 0,
      manualLiabilities: 7055.22,
      totalAssets: 2000,
      totalLiabilities: 7055.22,
      netWorth: -5055.22,
    };
    const isaBill: RecurringStream = {
      merchantKey: "isa loan",
      merchantName: "ISA Loan",
      category: "Loans & Debt",
      direction: "expense",
      cadence: "monthly",
      averageAmount: 687.54,
      lastAmount: 687.54,
      previousAmount: 687.54,
      monthlyEquivalent: 687.54,
      annualEquivalent: 8250.48,
      lastDate: "2026-11-27",
      nextExpectedDate: "2026-12-27",
      daysUntilNext: 8,
      occurrences: 12,
      priceChangeAmount: 0,
      priceChangePct: 0,
      status: "active",
      accountName: "Checking",
    };
    const isaGoal: FinancialGoalRecord = {
      id: "g_isa",
      name: "ISA Loan",
      type: "debt_payoff",
      targetAmount: 22372,
      currentAmount: 15316.78,
      effectiveCurrentAmount: 15316.78,
      monthlyContribution: 687.54,
      targetDate: null,
      linkedAccountId: null,
      linkedAccountName: null,
      color: "#f59e0b",
      notes: null,
      progressPct: 68.5,
      remainingAmount: 7055.22,
      monthsToGoal: 11,
      projectedDate: "2027-11-20",
      onTrack: null,
      createdAt: 1,
      updatedAt: 1,
    };

    const sts = computeSafeToSpend({
      netWorth,
      accounts: [chk],
      upcomingBills: [isaBill],
      categoryBreakdown: [],
      goals: [isaGoal],
    });
    expect(sts.upcomingBills30d).toBeCloseTo(687.54, 2);
    expect(sts.monthlyGoalSavings).toBe(0);
    expect(sts.safeToSpend).toBeCloseTo(1312.46, 2);
  });

  it("uses matching goal/recurring payment for manual loans and avoids bogus negative-amortization interestSaved", () => {
    const cc = makeAccount({
      id: "cc7122",
      name: "CREDIT CARD",
      mask: "7122",
      type: "credit",
      subtype: "credit card",
      currentBalance: 2963.92,
    });
    const isaManual: ManualAssetRecord = {
      id: "man_isa",
      name: "ISA Loan",
      kind: "liability",
      subtype: "student_loan",
      balance: 7055.22,
      notes: null,
      updatedAt: 1,
    };
    const isaGoal: FinancialGoalRecord = {
      id: "g_isa",
      name: "ISA Loan",
      type: "debt_payoff",
      targetAmount: 22372,
      currentAmount: 15316.78,
      effectiveCurrentAmount: 15316.78,
      monthlyContribution: 687.54,
      targetDate: null,
      linkedAccountId: null,
      linkedAccountName: null,
      color: "#f59e0b",
      notes: null,
      progressPct: 68.5,
      remainingAmount: 7055.22,
      monthsToGoal: 11,
      projectedDate: "2027-11-20",
      onTrack: null,
      createdAt: 1,
      updatedAt: 1,
    };

    const plan = computeDebtPayoffPlan({
      accounts: [cc],
      liabilities: [
        {
          accountId: "cc7122",
          kind: "credit",
          apr: 27.74,
          minimumPayment: 40,
          nextDueDate: "2027-01-10",
          lastStatementBalance: 2963.92,
          originationPrincipal: null,
          updatedAt: 1,
        },
      ],
      manualAssets: [isaManual],
      goals: [isaGoal],
      strategy: "avalanche",
      extraMonthly: 250,
    })!;

    const isaResult = plan.accounts.find((a) => a.name === "ISA Loan")!;
    expect(isaResult.minimumPayment).toBeCloseTo(687.54, 2);
    expect(isaResult.paymentSource).toBe("goal");
    expect(isaResult.apr).toBe(0);
    // Once ISA Loan's real $687.54/mo rolls onto the card after payoff, baseline amortizes sanely!
    expect(plan.baselineNeverPaidOff).toBeUndefined();
    expect(plan.baselineInterest).toBeLessThan(2000);
    expect(plan.neverPaidOff).toBeUndefined();

    // When a standalone high-APR card's minimum is below monthly interest, baseline is flagged without bogus $1.9M savings
    const trapPlan = computeDebtPayoffPlan({
      accounts: [cc],
      liabilities: [
        {
          accountId: "cc7122",
          kind: "credit",
          apr: 27.74,
          minimumPayment: 40,
          nextDueDate: "2027-01-10",
          lastStatementBalance: 2963.92,
          originationPrincipal: null,
          updatedAt: 1,
        },
      ],
      strategy: "avalanche",
      extraMonthly: 250,
    })!;
    expect(trapPlan.baselineNeverPaidOff).toBe(true);
    expect(trapPlan.neverPaidOff).toBeUndefined();
    expect(trapPlan.interestSaved).toBe(0);
  });

  it("excludes SPAXX cash equivalents from unrealized gain/loss and surfaces implied Roth core cash", () => {
    const roth = makeAccount({
      id: "acc_roth",
      name: "ROTH IRA",
      mask: "7571",
      type: "investment",
      subtype: "roth",
      currentBalance: 7095.93,
    });
    const ind = makeAccount({
      id: "acc_ind",
      name: "Individual",
      mask: "9999",
      type: "investment",
      subtype: "brokerage",
      currentBalance: 1760.37,
    });
    const holdings: InvestmentHoldingRecord[] = [
      {
        id: "h_fxaix",
        accountId: "acc_roth",
        accountName: "ROTH IRA",
        accountSubtype: "roth",
        securityId: "s_fxaix",
        ticker: "FXAIX",
        name: "Fidelity 500 Index Fund",
        type: "mutual fund",
        quantity: 28.3,
        price: 242.98,
        value: 6876.25,
        costBasis: 7500,
        gainLoss: -623.75,
        isoCurrencyCode: "USD",
        updatedAt: 1,
      },
      {
        id: "h_spaxx",
        accountId: "acc_ind",
        accountName: "Individual",
        accountSubtype: "brokerage",
        securityId: "s_spaxx",
        ticker: "SPAXX",
        name: "Fidelity Government Money Market",
        type: "cash",
        quantity: 1760.37,
        price: 1,
        value: 1760.37,
        costBasis: 0,
        gainLoss: 1760.37,
        isoCurrencyCode: "USD",
        updatedAt: 1,
      },
    ];

    const insights = computeInvestmentInsights({
      accounts: [roth, ind],
      holdings,
      transactions: [],
      investmentTransactions: [],
      todayIso: "2026-12-19",
    });

    expect(insights.totalInvestments).toBeCloseTo(8856.3, 2);
    expect(insights.totalGainLoss).toBeCloseTo(-623.75, 2);
    expect(insights.rothUninvestedCash).toBeCloseTo(219.68, 2);
    expect(insights.totalHoldingsValue).toBeCloseTo(8856.3, 2);
  });

  it("ignores tiny bank interest in next paycheck detection and aligns recovery window to 6 months", () => {
    const chk = makeAccount({ id: "chk", subtype: "checking", currentBalance: 2000 });
    const hysa = makeAccount({ id: "sav", subtype: "savings", currentBalance: 20000, apy: 4.0 });
    const interestStream: RecurringStream = {
      merchantKey: "interest payment",
      merchantName: "Interest Payment",
      category: "Income",
      direction: "income",
      cadence: "monthly",
      averageAmount: 0.52,
      lastAmount: 0.52,
      previousAmount: 0.52,
      monthlyEquivalent: 0.52,
      annualEquivalent: 6.24,
      lastDate: "2026-11-30",
      nextExpectedDate: "2026-12-31",
      daysUntilNext: 12,
      occurrences: 5,
      priceChangeAmount: 0,
      priceChangePct: 0,
      status: "active",
      accountName: "Savings",
    };
    const payrollStream: RecurringStream = {
      merchantKey: "cabi payroll",
      merchantName: "Cabi Payroll",
      category: "Income",
      direction: "income",
      cadence: "biweekly",
      averageAmount: 3100,
      lastAmount: 3100,
      previousAmount: 3100,
      monthlyEquivalent: 6716.67,
      annualEquivalent: 80600,
      lastDate: "2026-12-18",
      nextExpectedDate: "2027-01-01",
      daysUntilNext: 13,
      occurrences: 6,
      priceChangeAmount: 0,
      priceChangePct: 0,
      status: "active",
      accountName: "Savings",
    };

    const sim = simulateWhatIfScenario({
      oneTimeExpense: 1500,
      monthlyIncomeDelta: 0,
      monthlySpendDelta: 0,
      monthlySpendBucket: "wants",
      paymentMethod: "savings",
      safeToSpend: {
        liquidCash: 22000,
        checkingCash: 2000,
        savingsCash: 20000,
        creditCardDebt: 0,
        upcomingBills30d: 0,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: 22000,
        checkingSafeToSpend: 2000,
      },
      monthlyHistory: [
        { month: "2026-06", label: "Jun", shortLabel: "Jun", income: 6000, spending: 3000, net: 3000, savingsRate: 50, transactionCount: 5 },
        { month: "2026-07", label: "Jul", shortLabel: "Jul", income: 6000, spending: 3000, net: 3000, savingsRate: 50, transactionCount: 5 },
        { month: "2026-08", label: "Aug", shortLabel: "Aug", income: 6000, spending: 3000, net: 3000, savingsRate: 50, transactionCount: 5 },
        { month: "2026-09", label: "Sep", shortLabel: "Sep", income: 4000, spending: 3000, net: 1000, savingsRate: 25, transactionCount: 5 },
        { month: "2026-10", label: "Oct", shortLabel: "Oct", income: 4000, spending: 3000, net: 1000, savingsRate: 25, transactionCount: 5 },
        { month: "2026-11", label: "Nov", shortLabel: "Nov", income: 4000, spending: 3000, net: 1000, savingsRate: 25, transactionCount: 5 },
      ],
      transactions: [],
      recurringExpenses: [],
      recurringIncome: [interestStream, payrollStream],
      accounts: [chk, hysa],
      todayIso: "2026-12-19",
    });

    expect(sim.nextPaycheckDate).toBe("2027-01-01");
    expect(sim.nextPaycheckAmount).toBe(3100);
    // 6-month average of [3000, 3000, 3000, 1000, 1000, 1000] = 2000 (not 1000 from 3-month slice)
    expect(sim.avgMonthlyNetSurplus).toBe(2000);
  });

  it("caps credit card statement due by current balance so paid-off cards do not trigger false shortfalls", () => {
    const chk = makeAccount({ id: "chk", subtype: "checking", currentBalance: 1067, availableBalance: 1067 });
    const ccActive = makeAccount({
      id: "cc_active",
      name: "CREDIT CARD",
      mask: "7122",
      type: "credit",
      subtype: "credit card",
      currentBalance: 2963.92,
    });
    const ccPaid = makeAccount({
      id: "cc_paid",
      name: "CREDIT CARD",
      mask: "7822",
      type: "credit",
      subtype: "credit card",
      currentBalance: 0,
    });

    const health = computeCreditHealth({
      accounts: [chk, ccActive, ccPaid],
      liabilities: [
        { accountId: "cc_active", apr: 27.74, minimumPayment: 40, nextDueDate: "2027-01-05", lastStatementBalance: 2963.92 },
        { accountId: "cc_paid", apr: 24.99, minimumPayment: 0, nextDueDate: "2027-01-05", lastStatementBalance: 1237.24 },
      ],
      transactions: [],
      todayIso: "2026-12-19",
    })!;

    expect(health.totalStatementsDue).toBeCloseTo(2963.92, 2);
    expect(health.statementShortfall).toBeCloseTo(1896.92, 2);
    expect(health.cards.find((c) => c.accountId === "cc_paid")?.effectiveStatementDue).toBe(0);
  });

  it("advances past recurring income dates and cleans account, transaction, and investment labels", () => {
    const txs = [
      makeTx({ id: "p1", date: "2026-11-20", name: "Cabi Payroll", normalizedMerchant: "cabi payroll", amount: -3100, category: "Income" }),
      makeTx({ id: "p2", date: "2026-12-04", name: "Cabi Payroll", normalizedMerchant: "cabi payroll", amount: -3100, category: "Income" }),
    ];
    const rec = detectRecurringStreams(txs, new Map(), "2026-12-20");
    expect(rec.income[0]?.nextExpectedDate).toBe("2027-01-01");

    expect(cleanTransactionDisplay("Cabi Cabi Payroll")).toBe("Cabi Payroll");
    expect(formatAccountDisplayName("Platinum Savings ...0199", "0199")).toBe("Platinum Savings ••0199");
    expect(formatAccountMaskSuffix("Everyday Checking ...7897", "7897")).toBeNull();
    expect(formatAccountMaskSuffix("CREDIT CARD", "7122")).toBe("••7122");
    expect(formatSecurityTypeLabel("mutual fund")).toBe("Mutual Fund");
    expect(formatSecurityTypeLabel("cash")).toBe("Cash & Money Market");
    expect(
      formatInvestmentTxLabel({
        name: "Purchase Into Core Account Fidelity Government Money Market (Spaxx) Morning Trade",
        ticker: "SPAXX",
        subtype: "buy",
      })
    ).toBe("Core Cash Sweep (SPAXX) · In");
    expect(
      formatInvestmentTxLabel({ name: "Schwacctverify", ticker: null, subtype: "deposit" })
    ).toBe("Bank Verification Micro-Deposit");
  });
});
