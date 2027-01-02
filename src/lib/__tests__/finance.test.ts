import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { categorizeTransaction, normalizeMerchant } from "@/lib/categorizer";
import { detectRecurringStreams, projectRecurringEventsForMonth } from "@/lib/recurring";
import {
  buildNetWorthHistory,
  classifyTaxBucket,
  computeAnalytics,
  computeAnnualReports,
  computeNetWorthInsights,
  computeCashYieldSummary,
  computeHysaSweepPlan,
  computeCreditHealth,
  computeEmergencyRunway,
  computeFireProgress,
  computeGoalsProgress,
  computeInvestmentInsights,
  computeMerchantInsights,
  computeNeedsWantsSavings,
  computePeriodInvestmentFlows,
  computeSafeToSpend,
  computeSharedIousSummary,
  computeSmartAlerts,
  computeSpendingAnomalies,
  computeTagSummaries,
  computeTaxPrepSummaries,
  getEffectiveExpenseAmount,
  getRothAnnualLimit,
  isCashEquivalentHolding,
  loadDashboardPayload,
  projectCompoundGrowth,
} from "@/lib/analytics";
import {
  computeManualAssetsWithSync,
  isBankInterestTransaction,
} from "@/lib/analyticsCore";
import {
  createGoogleSessionToken,
  createSessionToken,
  getAuthMode,
  getSessionInfo,
  isAllowedGoogleEmail,
  isGoogleAuthEnabled,
  signOAuthStateCookie,
  verifyOAuthStateCookie,
  verifyPassword,
  verifySessionToken,
} from "@/lib/auth";
import {
  buildGoogleAuthorizeUrl,
  generatePkcePair,
  sanitizeNextPath,
  verifyGoogleIdToken,
} from "@/lib/googleOAuth";
import { filterAlertsBySettings } from "@/lib/notifications";
import {
  getBudgetCategoryContributors,
  getMonthCashFlowBreakdown,
} from "@/lib/categoryContributors";
import {
  findMatchingTransactionsForMerchantKey,
  findMatchingTransactionsForRule,
} from "@/lib/rulePreview";
import { computeReviewQueue, matchSameMerchantRefundCategory } from "@/lib/refundMatcher";
import {
  computeCashRunway,
  computeDebtPayoffPlan,
  simulateWhatIfScenario,
} from "@/lib/cashflowPlanner";
import { getCancellationLink } from "@/lib/cancelLinks";
import { parseBankCsv } from "@/lib/csv";
import { getDb, resetDbForTests } from "@/lib/db";
import { clearDemoData, seedDemoData } from "@/lib/demoData";
import { getPlaidEnv, getPlaidSecret } from "@/lib/plaid";
import { recategorizeAutoTransactions } from "@/lib/recategorize";
import { filterTransactions, getDatePresetRange } from "@/lib/transactionFilters";
import { isSameOriginMutationRequest } from "@/lib/security";
import { exportCentlyBackup, restoreCentlyBackup } from "@/lib/backup";
import { maskCurrencyValue, redactDollarText } from "@/components/PrivacyProvider";
import type {
  AccountRecord,
  InvestmentHoldingRecord,
  InvestmentTransactionRecord,
  RecurringOverride,
  TransactionRecord,
} from "@/types/finance";

function makeTx(partial: Partial<TransactionRecord>): TransactionRecord {
  const name = partial.name ?? "Sample Merchant";
  const norm = normalizeMerchant(name, partial.merchantName);
  return {
    id: partial.id ?? `tx_${Math.random().toString(36).slice(2, 9)}`,
    accountId: partial.accountId ?? "acc_1",
    accountName: partial.accountName ?? "Chase Sapphire",
    accountMask: "1234",
    institutionName: "Chase",
    plaidTransactionId: null,
    date: partial.date ?? "2026-11-10",
    authorizedDate: null,
    name,
    merchantName: partial.merchantName ?? norm.display,
    normalizedMerchant: partial.normalizedMerchant ?? norm.key,
    amount: partial.amount ?? 10,
    isoCurrencyCode: "USD",
    category: partial.category ?? "Other",
    plaidPrimaryCategory: null,
    plaidDetailedCategory: partial.plaidDetailedCategory ?? null,
    pending: false,
    isTransfer: partial.isTransfer ?? false,
    isExcluded: partial.isExcluded ?? false,
    userCategory: null,
    offsetCategory: partial.offsetCategory ?? null,
    tags: partial.tags ?? [],
    notes: null,
    source: "plaid",
    splits: partial.splits,
    iou: partial.iou,
  };
}

describe("Cently Security & Crypto", () => {
  it("encrypts and decrypts Plaid access tokens using AES-256-GCM", () => {
    const token = "access-production-a8f72b1c-9e4d-4c21-b811-secret";
    const encrypted = encryptSecret(token);
    expect(encrypted).not.toContain(token);
    expect(decryptSecret(encrypted)).toBe(token);
  });

  it("rejects tampered ciphertext", () => {
    const encrypted = encryptSecret("access-sandbox-12345");
    const tampered = `${encrypted.slice(0, -4)}AAAA`;
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it("resolves environment secrets conditionally based on PLAID_ENV", () => {
    const origEnv = process.env.PLAID_ENV;
    const origProd = process.env.PLAID_PRODUCTION_SECRET;
    const origSand = process.env.PLAID_SANDBOX_SECRET;
    const origLegacy = process.env.PLAID_SECRET;

    process.env.PLAID_PRODUCTION_SECRET = "test-mock-prod-key";
    process.env.PLAID_SANDBOX_SECRET = "test-mock-sand-key";
    delete process.env.PLAID_SECRET;

    process.env.PLAID_ENV = "production";
    expect(getPlaidEnv()).toBe("production");
    expect(getPlaidSecret("production")).toBe("test-mock-prod-key");

    process.env.PLAID_ENV = "sandbox";
    expect(getPlaidEnv()).toBe("sandbox");
    expect(getPlaidSecret("sandbox")).toBe("test-mock-sand-key");

    // Restores original env
    process.env.PLAID_ENV = origEnv;
    process.env.PLAID_PRODUCTION_SECRET = origProd;
    process.env.PLAID_SANDBOX_SECRET = origSand;
    if (origLegacy) process.env.PLAID_SECRET = origLegacy;
  });
});

describe("Categorizer & Transfer Deduplication", () => {
  it("normalizes noisy bank descriptions cleanly", () => {
    const n1 = normalizeMerchant("NETFLIX.COM *883219 CA");
    const n2 = normalizeMerchant("NETFLIX.COM *991024 CA");
    expect(n1.key).toBe("netflix");
    expect(n1.key).toBe(n2.key);
  });

  it("flags internal credit card payments as transfers so gain/loss is never inflated", () => {
    const ccOut = categorizeTransaction({
      name: "CHASE CREDIT CRD EPAY AUTOPAY",
      amount: 1450,
    });
    const ccIn = categorizeTransaction({
      name: "PAYMENT THANK YOU - WEB",
      amount: -1450,
    });
    expect(ccOut.isTransfer).toBe(true);
    expect(ccOut.category).toBe("Transfer");
    expect(ccIn.isTransfer).toBe(true);
  });

  it("respects user custom rules over Plaid & keyword defaults", () => {
    const res = categorizeTransaction({
      name: "BLUE BOTTLE COFFEE SF",
      amount: 7.5,
      plaidPrimary: "FOOD_AND_DRINK",
      rules: [
        {
          id: "r1",
          pattern: "blue bottle",
          category: "Personal",
          isTransfer: false,
          createdAt: 1,
        },
      ],
    });
    expect(res.category).toBe("Personal");
  });

  it("cleans Zelle descriptions and categorizes P2P, loans, and Plaid PFC v2 categories accurately", () => {
    const z1 = normalizeMerchant("ZELLE TO ALIYA KHAN ON 11/05 REF # WFCT22VGWW5J");
    const z2 = normalizeMerchant("ZELLE TO ALIYA KHAN ON 11/19 REF # WFCT22WZQ2S8");
    expect(z1.display).toBe("Zelle to Aliya Khan");
    expect(z1.key).toBe("zelle to aliya khan");
    expect(z1.key).toBe(z2.key);

    const p2pPlain = categorizeTransaction({
      name: "ZELLE TO ALIYA KHAN ON 11/19 REF # WFCT22WZQ2S8",
      amount: 1000,
      plaidPrimary: "TRANSFER_OUT",
      plaidDetailed: "TRANSFER_OUT_TRANSFER_OUT_FROM_APPS",
    });
    expect(p2pPlain.category).toBe("P2P & Sent");
    expect(p2pPlain.isTransfer).toBe(false);

    const p2pTravel = categorizeTransaction({
      name: "ZELLE TO BRYAN ON 11/17 REF # WFCT22WVYHP3 FOR IVAN MEXICALI HOTEL",
      amount: 35.75,
      plaidPrimary: "TRANSFER_OUT",
      plaidDetailed: "TRANSFER_OUT_TRANSFER_OUT_FROM_APPS",
    });
    expect(p2pTravel.category).toBe("Travel");

    const studentLoan = categorizeTransaction({
      name: "DEPT OF ED / NELNET",
      amount: 687.54,
      plaidPrimary: "LOAN_PAYMENTS",
      plaidDetailed: "LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT",
    });
    expect(studentLoan.category).toBe("Loans & Debt");

    const govServices = categorizeTransaction({
      name: "CA DMV RENEWAL",
      amount: 180,
      plaidPrimary: "GOVERNMENT_AND_NON_PROFIT",
      plaidDetailed: "GOVERNMENT_AND_NON_PROFIT_GOVERNMENT_DEPARTMENTS_AND_AGENCIES",
    });
    expect(govServices.category).toBe("Personal");

    // Own bank/brokerage transfers tagged TRANSFER_IN_FROM_APPS must stay Transfer (never inflate Income)
    const schwabTransfer = categorizeTransaction({
      name: "SCHWAB BANK P2P 261109 JANE DOE",
      amount: -4800,
      plaidPrimary: "TRANSFER_IN",
      plaidDetailed: "TRANSFER_IN_TRANSFER_IN_FROM_APPS",
    });
    expect(schwabTransfer.category).toBe("Transfer");
    expect(schwabTransfer.isTransfer).toBe(true);

    // Apple Cash normalization + categorization
    const appleCashNorm = normalizeMerchant(
      "MONEY TRANSFER AUTHORIZED ON 11/19 APPLE CASH SENT MO 1INFINITELOOP CA S356323673340053 CARD 3422"
    );
    expect(appleCashNorm).toEqual({ key: "apple cash sent", display: "Apple Cash (Sent)" });
    const appleCashCat = categorizeTransaction({
      name: "MONEY TRANSFER AUTHORIZED ON 11/19 APPLE CASH SENT MO 1INFINITELOOP CA S356323673340053 CARD 3422",
      amount: 78,
      plaidPrimary: "TRANSFER_OUT",
      plaidDetailed: "TRANSFER_OUT_ACCOUNT_TRANSFER",
    });
    expect(appleCashCat.category).toBe("P2P & Sent");
    expect(appleCashCat.isTransfer).toBe(false);

    // Truncated brokerage & bank ACH inflows (even when Plaid mis-tags INCOME_OTHER_INCOME) stay Transfer, while interest stays Income
    const fidTruncatedIn = categorizeTransaction({
      name: "FID BKG SVC LLC|FID BKG SVC L...",
      merchantName: "Fidelity",
      amount: -1760,
      plaidPrimary: "INCOME",
      plaidDetailed: "INCOME_OTHER_INCOME",
    });
    expect(fidTruncatedIn.category).toBe("Transfer");
    expect(fidTruncatedIn.isTransfer).toBe(true);

    const everbankIn = categorizeTransaction({
      name: "EVERBANK PERFORMANCE SAVINGS",
      amount: -5000,
    });
    expect(everbankIn.category).toBe("Transfer");
    expect(everbankIn.isTransfer).toBe(true);

    const bankInterestIn = categorizeTransaction({
      name: "Ally Bank Interest",
      amount: -10.63,
    });
    expect(bankInterestIn.category).toBe("Income");
    expect(bankInterestIn.isTransfer).toBe(false);

    const chaseTravelRefund = categorizeTransaction({
      name: "CHASE TRAVEL",
      amount: -320,
    });
    expect(chaseTravelRefund.isTransfer).toBe(false);
    expect(chaseTravelRefund.suggestedOffsetCategory).toBe("Travel");
  });
});

describe("Monthly Cash Flow & Net Worth Engine", () => {
  it("computes accurate monthly Gain/Loss, Savings Rate, Daily Pace, and Net Worth", () => {
    const accounts: AccountRecord[] = [
      {
        id: "a1",
        itemId: "i1",
        institutionName: "Chase",
        plaidAccountId: null,
        name: "Checking",
        officialName: null,
        mask: "1111",
        type: "depository",
        subtype: "checking",
        currentBalance: 5000,
        availableBalance: 5000,
        limitAmount: null,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 1,
      },
      {
        id: "a2",
        itemId: "i1",
        institutionName: "Chase",
        plaidAccountId: null,
        name: "Sapphire",
        officialName: null,
        mask: "2222",
        type: "credit",
        subtype: "credit card",
        currentBalance: 1200,
        availableBalance: null,
        limitAmount: 15000,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 1,
      },
    ];

    const txs: TransactionRecord[] = [
      // Nov 2026: $6,000 income, $2,500 spending => +$3,500 net gain (58.3% saved)
      makeTx({ date: "2026-11-01", name: "PAYROLL", amount: -3000, category: "Income" }),
      makeTx({ date: "2026-11-15", name: "PAYROLL", amount: -3000, category: "Income" }),
      makeTx({ date: "2026-11-02", name: "RENT", amount: 2000, category: "Housing" }),
      makeTx({ date: "2026-11-10", name: "TRADER JOES", amount: 500, category: "Groceries" }),
      // Internal CC transfer MUST be ignored in both income and spending
      makeTx({ date: "2026-11-18", name: "CC PAYMENT", amount: 1200, category: "Transfer", isTransfer: true }),
      makeTx({ date: "2026-11-18", name: "PAYMENT THANK YOU", amount: -1200, category: "Transfer", isTransfer: true }),
      // Oct 2026 previous month
      makeTx({ date: "2026-10-01", name: "PAYROLL", amount: -6000, category: "Income" }),
      makeTx({ date: "2026-10-05", name: "RENT", amount: 2000, category: "Housing" }),
      makeTx({ date: "2026-10-12", name: "TRAVEL", amount: 4500, category: "Travel" }),
    ];

    const analytics = computeAnalytics({
      transactions: txs,
      accounts,
      budgets: [{ category: "Groceries", monthlyLimit: 600, updatedAt: 1 }],
      requestedMonth: "2026-11",
      referenceDateIso: "2026-11-25",
    });

    expect(analytics.currentMonth.income).toBe(6000);
    expect(analytics.currentMonth.spending).toBe(2500);
    expect(analytics.currentMonth.net).toBe(3500);
    expect(analytics.currentMonth.savingsRate).toBeCloseTo(58.3, 1);

    // Oct had $6,000 income and $6,500 spending => -$500 net loss
    expect(analytics.previousMonth?.net).toBe(-500);

    // Net worth: $5,000 cash - $1,200 credit card = $3,800
    expect(analytics.netWorth.liquidCash).toBe(5000);
    expect(analytics.netWorth.creditDebt).toBe(1200);
    expect(analytics.netWorth.netWorth).toBe(3800);
  });

  it("keeps full Spending Pace on month-end local evenings (no UTC rollover cutoff) and fills empty months", () => {
    const txs: TransactionRecord[] = [
      makeTx({ date: "2026-09-10", name: "INSURANCE", amount: 500, category: "Utilities" }),
      makeTx({ date: "2026-11-05", name: "ZELLE TO ALIYA", amount: 1000, category: "P2P & Sent" }),
      makeTx({ date: "2026-11-19", name: "ZELLE TO ALIYA", amount: 1000, category: "P2P & Sent" }),
    ];

    // Local Nov 30 at 11:30 PM (rolls to Dec 1 UTC in negative-offset timezones)
    const lateLocalNov30 = new Date(2026, 10, 30, 23, 30, 0);
    const analytics = computeAnalytics({
      transactions: txs,
      accounts: [],
      budgets: [],
      requestedMonth: "2026-11",
      now: lateLocalNov30,
    });

    // Continuous timeline includes Sep, Oct (empty), Nov
    expect(analytics.monthlyHistory.map((m) => m.month)).toEqual(["2026-09", "2026-10", "2026-11"]);
    expect(analytics.monthlyHistory[1].spending).toBe(0);

    // All 30 days of November must be populated in Spending Pace (not cut off at Day 1!)
    const nonNullDays = analytics.dailyPace.filter((p) => p.currentCumulative !== null);
    expect(nonNullDays).toHaveLength(30);
    expect(analytics.dailyPace[29].currentCumulative).toBe(2000);
  });
});

describe("Recurring Subscriptions & Price Hike Detector", () => {
  it("detects monthly subscriptions, biweekly paychecks, and flags price hikes", () => {
    const txs: TransactionRecord[] = [
      // Netflix monthly with price hike from $17.99 -> $22.99
      makeTx({ date: "2026-08-05", name: "NETFLIX.COM *111", merchantName: "Netflix", amount: 17.99, category: "Subscriptions" }),
      makeTx({ date: "2026-09-05", name: "NETFLIX.COM *222", merchantName: "Netflix", amount: 17.99, category: "Subscriptions" }),
      makeTx({ date: "2026-10-05", name: "NETFLIX.COM *333", merchantName: "Netflix", amount: 17.99, category: "Subscriptions" }),
      makeTx({ date: "2026-11-05", name: "NETFLIX.COM *444", merchantName: "Netflix", amount: 22.99, category: "Subscriptions" }),
      // Biweekly paycheck
      makeTx({ date: "2026-10-02", name: "ACME PAYROLL", merchantName: "Acme Payroll", amount: -3200, category: "Income" }),
      makeTx({ date: "2026-10-16", name: "ACME PAYROLL", merchantName: "Acme Payroll", amount: -3200, category: "Income" }),
      makeTx({ date: "2026-10-30", name: "ACME PAYROLL", merchantName: "Acme Payroll", amount: -3200, category: "Income" }),
      makeTx({ date: "2026-11-13", name: "ACME PAYROLL", merchantName: "Acme Payroll", amount: -3200, category: "Income" }),
    ];

    const recurring = detectRecurringStreams(txs, new Map(), "2026-11-20");
    expect(recurring.expenses).toHaveLength(1);
    expect(recurring.expenses[0].merchantName).toBe("Netflix");
    expect(recurring.expenses[0].cadence).toBe("monthly");
    expect(recurring.expenses[0].priceChangeAmount).toBe(5);
    expect(recurring.priceHikes).toHaveLength(1);

    expect(recurring.income).toHaveLength(1);
    expect(recurring.income[0].cadence).toBe("biweekly");
  });

  it("does not flag pooled Apple Cash / variable P2P sends as recurring subscriptions or price hikes", () => {
    const txs: TransactionRecord[] = [
      makeTx({ date: "2026-11-09", name: "MONEY TRANSFER AUTHORIZED ON 11/06 APPLE CASH SENT MO 1INFINITELOOP CA", amount: 17, category: "P2P & Sent" }),
      makeTx({ date: "2026-11-16", name: "MONEY TRANSFER AUTHORIZED ON 11/15 APPLE CASH SENT MO 1INFINITELOOP CA", amount: 78, category: "P2P & Sent" }),
      makeTx({ date: "2026-11-23", name: "MONEY TRANSFER AUTHORIZED ON 11/19 APPLE CASH SENT MO 1INFINITELOOP CA", amount: 92, category: "P2P & Sent" }),
    ];

    const recurring = detectRecurringStreams(txs, new Map(), "2026-11-30");
    expect(recurring.expenses).toHaveLength(0);
    expect(recurring.priceHikes).toHaveLength(0);
  });

  it("ignores historical settled hikes, promo dip bounce-backs, stale charges, and acknowledged hikes", () => {
    // Spotify increased months ago (Aug), and already billed at $12.99 in Sep, Oct, Nov -> NOT a Nov 30 hike
    const historicalSpotify: TransactionRecord[] = [
      makeTx({ date: "2026-04-30", name: "SPOTIFY USA", amount: 11.99, category: "Subscriptions" }),
      makeTx({ date: "2026-05-30", name: "SPOTIFY USA", amount: 11.99, category: "Subscriptions" }),
      makeTx({ date: "2026-06-30", name: "SPOTIFY USA", amount: 11.99, category: "Subscriptions" }),
      makeTx({ date: "2026-07-30", name: "SPOTIFY USA", amount: 11.99, category: "Subscriptions" }),
      makeTx({ date: "2026-08-30", name: "SPOTIFY USA", amount: 12.99, category: "Subscriptions" }),
      makeTx({ date: "2026-09-30", name: "SPOTIFY USA", amount: 12.99, category: "Subscriptions" }),
      makeTx({ date: "2026-10-30", name: "SPOTIFY USA", amount: 12.99, category: "Subscriptions" }),
      makeTx({ date: "2026-11-30", name: "SPOTIFY USA", amount: 12.99, category: "Subscriptions" }),
    ];
    const rHist = detectRecurringStreams(historicalSpotify, new Map(), "2026-12-01");
    expect(rHist.expenses).toHaveLength(1);
    expect(rHist.priceHikes).toHaveLength(0);

    // One-month promo discount ($7.99 in Oct) returning to normal $15.99 in Nov -> NOT a price hike
    const promoDip: TransactionRecord[] = [
      makeTx({ date: "2026-08-15", name: "ICLOUD+", amount: 15.99, category: "Subscriptions" }),
      makeTx({ date: "2026-09-15", name: "ICLOUD+", amount: 15.99, category: "Subscriptions" }),
      makeTx({ date: "2026-10-15", name: "ICLOUD+", amount: 7.99, category: "Subscriptions" }),
      makeTx({ date: "2026-11-15", name: "ICLOUD+", amount: 15.99, category: "Subscriptions" }),
    ];
    expect(detectRecurringStreams(promoDip, new Map(), "2026-12-01").priceHikes).toHaveLength(0);

    // Fresh hike on Nov 25 ($572 -> $687.54) is flagged until acknowledged at $687.54
    const freshHike: TransactionRecord[] = [
      makeTx({ date: "2026-09-27", name: "LAUNCH SERVICING", amount: 572, category: "Loans & Debt" }),
      makeTx({ date: "2026-10-27", name: "LAUNCH SERVICING", amount: 572, category: "Loans & Debt" }),
      makeTx({ date: "2026-11-27", name: "LAUNCH SERVICING", amount: 687.54, category: "Loans & Debt" }),
    ];
    const beforeAck = detectRecurringStreams(freshHike, new Map(), "2026-12-01");
    expect(beforeAck.priceHikes).toHaveLength(1);
    expect(beforeAck.priceHikes[0].priceChangeAmount).toBeCloseTo(115.54, 2);

    const ackKey = freshHike[0].normalizedMerchant;
    const afterAck = detectRecurringStreams(
      freshHike,
      new Map<string, RecurringOverride>([
        [ackKey, { merchantKey: ackKey, status: "active", customName: null, acknowledgedHikeAmount: 687.54 }],
      ]),
      "2026-12-01"
    );
    expect(afterAck.priceHikes).toHaveLength(0);
  });
});

describe("Multi-Bank CSV Importer", () => {
  it("parses Chase negative-expense CSVs with deterministic deduplication IDs", () => {
    const chaseCsv = [
      "Transaction Date,Post Date,Description,Category,Type,Amount",
      "11/10/2026,11/11/2026,\"TRADER JOE'S #142\",Groceries,Sale,-84.50",
      "11/12/2026,11/13/2026,CHIPOTLE,Food & Drink,Sale,-18.25",
      "11/15/2026,11/15/2026,ACME DIRECT DEP,Income,Credit,3200.00",
    ].join("\n");

    const parsed1 = parseBankCsv(chaseCsv, { invertSign: "auto", accountId: "acc_chase" });
    const parsed2 = parseBankCsv(chaseCsv, { invertSign: "auto", accountId: "acc_chase" });

    expect(parsed1.transactions).toHaveLength(3);
    // Normalized to Plaid sign convention: expense positive, income negative
    expect(parsed1.transactions[0].amount).toBe(84.5);
    expect(parsed1.transactions[0].date).toBe("2026-11-10");
    expect(parsed1.transactions[2].amount).toBe(-3200);
    // Re-importing yields identical IDs for safe deduplication
    expect(parsed1.transactions[0].deterministicId).toBe(parsed2.transactions[0].deterministicId);
  });
});

describe("SQLite Schema, Demo Seeder & Full Dashboard Loader", () => {
  it("seeds 6-month demo data, loads analytics cleanly, and clears demo without leftovers", async () => {
    const memClient = createClient({ url: ":memory:" });
    resetDbForTests(memClient);

    const seeded = await seedDemoData();
    expect(seeded.accounts).toBe(3);
    expect(seeded.transactions).toBeGreaterThan(80);

    const dashboard = await loadDashboardPayload();
    expect(dashboard.hasDemoData).toBe(true);
    expect(dashboard.accounts).toHaveLength(3);
    expect(dashboard.monthlyHistory.length).toBeGreaterThanOrEqual(5);
    expect(dashboard.recurringExpenses.length).toBeGreaterThan(0);
    expect(dashboard.priceHikes.length).toBeGreaterThan(0);

    await clearDemoData();
    const afterClear = await loadDashboardPayload();
    expect(afterClear.hasDemoData).toBe(false);
    expect(afterClear.accounts).toHaveLength(0);
    expect(afterClear.transactions).toHaveLength(0);
  });

  it("backfills auto-categorized rows without overwriting user manual categories", async () => {
    const memClient = createClient({ url: ":memory:" });
    resetDbForTests(memClient);
    await getDb();
    const now = Date.now();

    await memClient.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('i1', 'pi1', 'Wells Fargo', 'enc', 'active', 0, ?)",
      args: [now],
    });
    await memClient.execute({
      sql: "INSERT INTO accounts (id, item_id, name, type, current_balance, updated_at) VALUES ('a1', 'i1', 'Checking', 'depository', 1000, ?)",
      args: [now],
    });
    await memClient.execute({
      sql: `INSERT INTO transactions (id, account_id, date, name, merchant_name, normalized_merchant, amount, category, plaid_primary_category, plaid_detailed_category, pending, is_transfer, is_excluded, user_category, source, created_at, updated_at)
            VALUES
            ('tx1', 'a1', '2026-11-19', 'ZELLE TO ALIYA KHAN ON 11/19 REF # WFCT22WZQ2S8', NULL, 'zelle to aliya', 1000, 'Other', 'TRANSFER_OUT', 'TRANSFER_OUT_TRANSFER_OUT_FROM_APPS', 0, 0, 0, NULL, 'plaid', ?, ?),
            ('tx2', 'a1', '2026-11-20', 'ZELLE TO ALIYA KHAN ON 11/20 REF # WFCT99999999', NULL, 'zelle to aliya', 500, 'Housing', 'TRANSFER_OUT', 'TRANSFER_OUT_TRANSFER_OUT_FROM_APPS', 0, 0, 0, 'Housing', 'plaid', ?, ?)`,
      args: [now, now, now, now],
    });

    const summary = await recategorizeAutoTransactions();
    expect(summary.scanned).toBe(1);
    expect(summary.updated).toBe(1);

    const rows = await memClient.execute("SELECT id, merchant_name, normalized_merchant, category, user_category FROM transactions ORDER BY id ASC");
    expect(String(rows.rows[0].category)).toBe("P2P & Sent");
    expect(String(rows.rows[0].merchant_name)).toBe("Zelle to Aliya Khan");
    expect(String(rows.rows[0].normalized_merchant)).toBe("zelle to aliya khan");
    // Manual override row must remain untouched
    expect(String(rows.rows[1].category)).toBe("Housing");
    expect(String(rows.rows[1].user_category)).toBe("Housing");
  });
});

describe("Rocket Money Parity Features (Splits, Rollover, Safe to Spend, Net Worth, Goals, Calendar, Alerts)", () => {
  it("allocates split transactions per split category, computes rollover budgets, and includes manual assets in Net Worth", () => {
    const txs: TransactionRecord[] = [
      // Oct: spent $200 of $500 Groceries budget -> $300 rolls into Nov!
      makeTx({ date: "2026-10-10", name: "COSTCO", amount: 200, category: "Groceries" }),
      // Nov: $200 Costco trip split $120 Groceries + $80 Shopping
      makeTx({
        id: "tx_split_1",
        date: "2026-11-12",
        name: "COSTCO WHOLESALE",
        amount: 200,
        category: "Shopping",
        splits: [
          { id: "s1", transactionId: "tx_split_1", category: "Groceries", amount: 120, notes: null },
          { id: "s2", transactionId: "tx_split_1", category: "Shopping", amount: 80, notes: null },
        ],
      }),
    ];

    const analytics = computeAnalytics({
      transactions: txs,
      accounts: [
        {
          id: "a1",
          itemId: "i1",
          institutionName: "Chase",
          plaidAccountId: null,
          name: "Checking",
          officialName: null,
          mask: "1111",
          type: "depository",
          subtype: "checking",
          currentBalance: 4000,
          availableBalance: 4000,
          limitAmount: null,
          isoCurrencyCode: "USD",
          hidden: false,
          updatedAt: 1,
        },
        {
          id: "a2",
          itemId: "i1",
          institutionName: "Chase",
          plaidAccountId: null,
          name: "Hidden Old Checking",
          officialName: null,
          mask: "9999",
          type: "depository",
          subtype: "checking",
          currentBalance: 9999,
          availableBalance: 9999,
          limitAmount: null,
          isoCurrencyCode: "USD",
          hidden: true,
          updatedAt: 1,
        },
      ],
      manualAssets: [
        { id: "ma1", name: "401(k)", kind: "asset", subtype: "retirement", balance: 50000, notes: null, updatedAt: 1 },
        { id: "ma2", name: "Student Loan", kind: "liability", subtype: "student_loan", balance: 14000, notes: null, updatedAt: 1 },
      ],
      budgets: [{ category: "Groceries", monthlyLimit: 500, rollover: true, updatedAt: 1 }],
      requestedMonth: "2026-11",
      referenceDateIso: "2026-11-25",
    });

    // Total spending must stay $200 (never double-counted)
    expect(analytics.currentMonth.spending).toBe(200);
    const groc = analytics.categoryBreakdown.find((c) => c.category === "Groceries");
    const shop = analytics.categoryBreakdown.find((c) => c.category === "Shopping");
    expect(groc?.spent).toBe(120);
    expect(shop?.spent).toBe(80);
    // Rollover: $500 - $200 Oct spent = $300 rollover => $800 effective limit
    expect(groc?.rolloverAmount).toBe(300);
    expect(groc?.effectiveBudgetLimit).toBe(800);

    // Net Worth includes manual assets/liabilities and ignores hidden accounts:
    // $4,000 cash + $50,000 401k - $14,000 loan = $40,000
    expect(analytics.netWorth.liquidCash).toBe(4000);
    expect(analytics.netWorth.manualAssets).toBe(50000);
    expect(analytics.netWorth.manualLiabilities).toBe(14000);
    expect(analytics.netWorth.netWorth).toBe(40000);

    // Net Worth history backfills estimated points from cash flow when < 2 snapshots exist
    const history = buildNetWorthHistory({
      snapshots: [],
      currentNetWorth: analytics.netWorth,
      monthlyHistory: analytics.monthlyHistory,
      todayIso: "2026-11-25",
    });
    expect(history.length).toBeGreaterThanOrEqual(2);
    expect(history[history.length - 1].netWorth).toBe(40000);
    expect(history[0].isEstimated).toBe(true);
  });

  it("merges manual recurring bills, attaches cancellation links, and projects monthly Bill Calendar dates", () => {
    const recurring = detectRecurringStreams(
      [],
      new Map(),
      "2026-11-10",
      [
        {
          id: "mrec_1",
          merchantKey: "spotify",
          name: "Spotify",
          category: "Subscriptions",
          direction: "expense",
          amount: 12.99,
          cadence: "monthly",
          nextDueDate: "2026-11-25",
          accountName: "Chase",
          cancelUrl: null,
          status: "active",
          notes: null,
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: "mrec_2",
          merchantKey: "acme payroll",
          name: "Acme Payroll",
          category: "Income",
          direction: "income",
          amount: 3000,
          cadence: "biweekly",
          nextDueDate: "2026-11-13",
          accountName: "Checking",
          cancelUrl: null,
          status: "active",
          notes: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ]
    );

    expect(recurring.expenses).toHaveLength(1);
    expect(recurring.expenses[0].cancelUrl).toContain("spotify.com");
    expect(recurring.expenses[0].cancelUrlIsDirect).toBe(true);
    expect(recurring.monthlyRecurringTotal).toBe(12.99);

    const decEvents = projectRecurringEventsForMonth(
      [...recurring.expenses, ...recurring.income],
      "2026-12"
    );
    expect(decEvents.some((e) => e.stream.merchantName === "Spotify" && e.day === 25)).toBe(true);
    // Biweekly from Nov 13 -> Nov 27 -> Dec 11 -> Dec 25 (2 paychecks in Dec)
    const decPaychecks = decEvents.filter((e) => e.stream.merchantName === "Acme Payroll");
    expect(decPaychecks.map((e) => e.day)).toEqual([11, 25]);

    const fallbackCancel = getCancellationLink("Local Gym XYZ");
    expect(fallbackCancel.isDirect).toBe(false);
    expect(fallbackCancel.url).toContain("google.com/search");
  });

  it("computes Financial Goals, Safe to Spend, and Smart Alerts cleanly", () => {
    const accounts: AccountRecord[] = [
      {
        id: "acc_sav",
        itemId: "i1",
        institutionName: "Ally",
        plaidAccountId: null,
        name: "HYSA",
        officialName: null,
        mask: "9104",
        type: "depository",
        subtype: "savings",
        currentBalance: 3000,
        availableBalance: 3000,
        limitAmount: null,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 1,
      },
    ];

    const goals = computeGoalsProgress(
      [
        {
          id: "g1",
          name: "Emergency Fund",
          type: "savings",
          targetAmount: 10000,
          currentAmount: 0,
          monthlyContribution: 500,
          targetDate: "2028-06-01",
          linkedAccountId: "acc_sav",
          color: "#10b981",
          notes: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      accounts,
      "2026-11-30"
    );

    // Syncs live balance ($3,000) from linked account
    expect(goals[0].effectiveCurrentAmount).toBe(3000);
    expect(goals[0].progressPct).toBe(30);
    expect(goals[0].monthsToGoal).toBe(14);
    expect(goals[0].onTrack).toBe(true);

    const safeToSpend = computeSafeToSpend({
      netWorth: {
        liquidCash: 3000,
        investments: 0,
        manualAssets: 0,
        creditDebt: 1000,
        loans: 0,
        manualLiabilities: 0,
        totalAssets: 3000,
        totalLiabilities: 1000,
        netWorth: 2000,
      },
      upcomingBills: [
        {
          merchantKey: "rent",
          merchantName: "Rent",
          category: "Housing",
          direction: "expense",
          cadence: "monthly",
          averageAmount: 1200,
          lastAmount: 1200,
          previousAmount: null,
          monthlyEquivalent: 1200,
          annualEquivalent: 14400,
          lastDate: "2026-11-01",
          nextExpectedDate: "2026-12-01",
          daysUntilNext: 1,
          occurrences: 3,
          priceChangeAmount: 0,
          priceChangePct: 0,
          status: "active",
          accountName: "Checking",
        },
      ],
      categoryBreakdown: [],
      goals,
    });

    // $3,000 cash - $1,000 CC - $1,200 bill - $500 goal = $300
    expect(safeToSpend.safeToSpend).toBe(300);

    const alerts = computeSmartAlerts({
      transactions: [
        makeTx({ id: "d1", date: "2026-11-10", name: "STARBUCKS", amount: 8.5, category: "Dining" }),
        makeTx({ id: "d2", date: "2026-11-11", name: "STARBUCKS", amount: 8.5, category: "Dining" }),
      ],
      selectedMonth: "2026-11",
      categoryBreakdown: [
        {
          category: "Dining",
          spent: 320,
          previousSpent: 200,
          pctOfSpending: 100,
          budgetLimit: 250,
          effectiveBudgetLimit: 250,
          transactionCount: 10,
          color: "#f97316",
        },
      ],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend,
      hasAccounts: true,
    });

    const overAlert = alerts.find((a) => a.kind === "over_budget");
    const dupAlert = alerts.find((a) => a.kind === "duplicate");
    expect(overAlert?.targetCategory).toBe("Dining");
    expect(dupAlert?.targetSearch).toBeTruthy();
  });

  it("nets reimbursements/refunds against expense categories, aggregates #tags, and builds Annual Reports + Merchant Insights", () => {
    const txs: TransactionRecord[] = [
      makeTx({ date: "2026-11-01", name: "ACME PAYROLL", amount: -5000, category: "Income" }),
      makeTx({
        date: "2026-11-10",
        name: "SUSHI RAN",
        merchantName: "Sushi Ran",
        amount: 100,
        category: "Dining",
        tags: ["mexico-trip", "reimbursable"],
      }),
      // Friend reimburses $40 of the $100 dinner -> should net Dining down to $60 and NOT inflate Income!
      makeTx({
        date: "2026-11-11",
        name: "ZELLE FROM ALEX",
        merchantName: "Zelle from Alex",
        amount: -40,
        category: "Income",
        offsetCategory: "Dining",
        tags: ["mexico-trip", "reimbursable"],
      }),
      makeTx({
        date: "2026-11-12",
        name: "DELTA AIR LINES",
        merchantName: "Delta Air Lines",
        amount: 340,
        category: "Travel",
        tags: ["mexico-trip"],
      }),
    ];

    const analytics = computeAnalytics({
      transactions: txs,
      accounts: [],
      budgets: [],
      requestedMonth: "2026-11",
      referenceDateIso: "2026-11-25",
    });

    // Income stays $5,000 (not $5,040), spending nets to $400 ($100 - $40 + $340)
    expect(analytics.currentMonth.income).toBe(5000);
    expect(analytics.currentMonth.spending).toBe(400);
    expect(analytics.currentMonth.net).toBe(4600);
    const dining = analytics.categoryBreakdown.find((c) => c.category === "Dining");
    expect(dining?.spent).toBe(60);

    // #mexico-trip tag nets to $400 ($100 - $40 + $340) across 3 transactions
    const tags = computeTagSummaries(txs);
    const tripTag = tags.find((t) => t.tag === "mexico-trip");
    expect(tripTag?.totalSpent).toBe(400);
    expect(tripTag?.transactionCount).toBe(3);

    // Annual report & merchant insights
    const annual = computeAnnualReports(txs);
    expect(annual).toHaveLength(1);
    expect(annual[0].year).toBe("2026");
    expect(annual[0].totalIncome).toBe(5000);
    expect(annual[0].totalSpending).toBe(400);
    expect(annual[0].topMerchants[0].merchantName).toBe("Delta Air Lines");

    const merchants = computeMerchantInsights(txs);
    expect(merchants[0].merchantName).toBe("Delta Air Lines");
    expect(merchants[0].totalSpent).toBe(340);
  });

  it("signs/verifies passcode auth session tokens and filters proactive alert preferences", async () => {
    const prevPw = process.env.CENTLY_PASSWORD;
    process.env.CENTLY_PASSWORD = "super-secret-passcode";

    try {
      expect(await verifyPassword("super-secret-passcode")).toBe(true);
      expect(await verifyPassword("wrong-passcode")).toBe(false);

      const now = Date.now();
      const token = await createSessionToken(now);
      expect(await verifySessionToken(token, now + 1000)).toBe(true);
      expect(await verifySessionToken(`${token}tampered`, now + 1000)).toBe(false);
      // Expired (>30 days)
      expect(await verifySessionToken(token, now + 35 * 24 * 60 * 60 * 1000)).toBe(false);
    } finally {
      if (prevPw === undefined) delete process.env.CENTLY_PASSWORD;
      else process.env.CENTLY_PASSWORD = prevPw;
    }

    const filtered = filterAlertsBySettings(
      [
        { id: "1", severity: "warning", kind: "price_hike", title: "Hike", detail: "", targetTab: "recurring" },
        { id: "2", severity: "danger", kind: "over_budget", title: "Budget", detail: "", targetTab: "budgets" },
      ],
      {
        webhookUrl: null,
        emailTo: null,
        notifyPriceHikes: true,
        notifyBillsDue: false,
        notifyOverBudget: false,
        notifyLargeTx: false,
        largeTxThreshold: 500,
        updatedAt: 0,
      }
    );
    expect(filtered).toHaveLength(1);
    expect(filtered[0].kind).toBe("price_hike");
  });

  it("enforces Google OAuth allowlist, signed sessions, PKCE/state cookies, and RS256 ID token checks", async () => {
    const prevPw = process.env.CENTLY_PASSWORD;
    const prevCid = process.env.GOOGLE_CLIENT_ID;
    const prevCsec = process.env.GOOGLE_CLIENT_SECRET;
    const prevAllowed = process.env.ALLOWED_GOOGLE_EMAILS;

    try {
      delete process.env.CENTLY_PASSWORD;
      process.env.GOOGLE_CLIENT_ID = "test-client-id.apps.googleusercontent.com";
      process.env.GOOGLE_CLIENT_SECRET = "test-google-secret-value";
      delete process.env.ALLOWED_GOOGLE_EMAILS;

      // Safety invariant: Google OAuth MUST stay disabled if ALLOWED_GOOGLE_EMAILS is unset
      expect(isGoogleAuthEnabled()).toBe(false);
      expect(getAuthMode()).toBe("none");

      process.env.ALLOWED_GOOGLE_EMAILS = "Owner@Gmail.com, partner@example.com";
      expect(isGoogleAuthEnabled()).toBe(true);
      expect(getAuthMode()).toBe("google");
      expect(isAllowedGoogleEmail("owner@gmail.com")).toBe(true);
      expect(isAllowedGoogleEmail("stranger@gmail.com")).toBe(false);

      // Google session token creation, verification & revocation on allowlist change
      const now = Date.now();
      const gToken = await createGoogleSessionToken("Owner@Gmail.com", now);
      const info = await getSessionInfo(gToken, now + 5000);
      expect(info).toEqual({ valid: true, provider: "google", email: "owner@gmail.com" });
      expect(await verifySessionToken(`${gToken}x`, now + 5000)).toBe(false);
      expect(await verifySessionToken(gToken, now + 35 * 24 * 60 * 60 * 1000)).toBe(false);

      // Old passcode tokens are rejected when CENTLY_PASSWORD is removed
      const pwToken = await createSessionToken(now);
      expect(await verifySessionToken(pwToken, now + 1000)).toBe(false);

      // Removing an email from ALLOWED_GOOGLE_EMAILS immediately invalidates its cookie
      process.env.ALLOWED_GOOGLE_EMAILS = "partner@example.com";
      expect(await verifySessionToken(gToken, now + 5000)).toBe(false);
      process.env.ALLOWED_GOOGLE_EMAILS = "owner@gmail.com";

      // OAuth state cookie HMAC round-trip + tamper/expiry rejection + open-redirect sanitization
      expect(sanitizeNextPath("/accounts")).toBe("/accounts");
      expect(sanitizeNextPath("//evil.com")).toBe("/");
      expect(sanitizeNextPath("https://evil.com")).toBe("/");

      const { codeVerifier, codeChallenge } = generatePkcePair();
      const authUrl = buildGoogleAuthorizeUrl({
        clientId: process.env.GOOGLE_CLIENT_ID,
        redirectUri: "https://cently.vercel.app/api/auth/google/callback",
        state: "state-123",
        nonce: "nonce-456",
        codeChallenge,
      });
      expect(authUrl).toContain("code_challenge_method=S256");
      expect(authUrl).toContain("prompt=select_account");

      const signedCookie = await signOAuthStateCookie({
        state: "state-123",
        nonce: "nonce-456",
        codeVerifier,
        next: "/",
        redirectUri: "https://cently.vercel.app/api/auth/google/callback",
        issuedAt: now,
      });
      const verifiedState = await verifyOAuthStateCookie(signedCookie, now + 30_000);
      expect(verifiedState?.state).toBe("state-123");
      expect(verifiedState?.nonce).toBe("nonce-456");
      expect(await verifyOAuthStateCookie(`${signedCookie}bad`, now + 30_000)).toBeNull();
      expect(await verifyOAuthStateCookie(signedCookie, now + 15 * 60 * 1000)).toBeNull();

      // Full RS256 Google ID-token verification with a freshly generated RSA keypair
      const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
      const pubJwk = { ...(publicKey.export({ format: "jwk" }) as crypto.JsonWebKey), kid: "test-kid-1" };
      const nowSec = Math.floor(now / 1000);

      const signJwt = (claims: Record<string, unknown>) => {
        const hdr = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "test-kid-1" })).toString("base64url");
        const pay = Buffer.from(JSON.stringify(claims)).toString("base64url");
        const sig = crypto.sign("sha256", Buffer.from(`${hdr}.${pay}`, "utf8"), privateKey).toString("base64url");
        return `${hdr}.${pay}.${sig}`;
      };

      const validIdToken = signJwt({
        iss: "https://accounts.google.com",
        aud: "test-client-id.apps.googleusercontent.com",
        sub: "google-sub-12345",
        email: "Owner@Gmail.com",
        email_verified: true,
        nonce: "nonce-456",
        iat: nowSec - 10,
        exp: nowSec + 3600,
        name: "Yasin",
      });

      const identity = await verifyGoogleIdToken(validIdToken, {
        expectedClientId: "test-client-id.apps.googleusercontent.com",
        expectedNonce: "nonce-456",
        nowSec,
        resolveJwk: async (kid) => (kid === "test-kid-1" ? pubJwk : undefined),
      });
      expect(identity.email).toBe("owner@gmail.com");
      expect(identity.emailVerified).toBe(true);

      // Wrong nonce rejected
      await expect(
        verifyGoogleIdToken(validIdToken, {
          expectedClientId: "test-client-id.apps.googleusercontent.com",
          expectedNonce: "wrong-nonce",
          nowSec,
          resolveJwk: async () => pubJwk,
        })
      ).rejects.toThrow(/nonce/i);

      // Unverified email rejected
      const unverifiedToken = signJwt({
        iss: "https://accounts.google.com",
        aud: "test-client-id.apps.googleusercontent.com",
        sub: "google-sub-12345",
        email: "owner@gmail.com",
        email_verified: false,
        nonce: "nonce-456",
        exp: nowSec + 3600,
      });
      await expect(
        verifyGoogleIdToken(unverifiedToken, {
          expectedClientId: "test-client-id.apps.googleusercontent.com",
          expectedNonce: "nonce-456",
          nowSec,
          resolveJwk: async () => pubJwk,
        })
      ).rejects.toThrow(/not verified/i);

      // Expired token rejected
      const expiredToken = signJwt({
        iss: "https://accounts.google.com",
        aud: "test-client-id.apps.googleusercontent.com",
        sub: "google-sub-12345",
        email: "owner@gmail.com",
        email_verified: true,
        nonce: "nonce-456",
        exp: nowSec - 10,
      });
      await expect(
        verifyGoogleIdToken(expiredToken, {
          expectedClientId: "test-client-id.apps.googleusercontent.com",
          expectedNonce: "nonce-456",
          nowSec,
          resolveJwk: async () => pubJwk,
        })
      ).rejects.toThrow(/expired/i);
    } finally {
      if (prevPw === undefined) delete process.env.CENTLY_PASSWORD;
      else process.env.CENTLY_PASSWORD = prevPw;
      if (prevCid === undefined) delete process.env.GOOGLE_CLIENT_ID;
      else process.env.GOOGLE_CLIENT_ID = prevCid;
      if (prevCsec === undefined) delete process.env.GOOGLE_CLIENT_SECRET;
      else process.env.GOOGLE_CLIENT_SECRET = prevCsec;
      if (prevAllowed === undefined) delete process.env.ALLOWED_GOOGLE_EMAILS;
      else process.env.ALLOWED_GOOGLE_EMAILS = prevAllowed;
    }
  });

  it("extracts exact budget category contributors matching charges, splits, and refund offsets", () => {
    const txs: TransactionRecord[] = [
      makeTx({
        id: "tx_uber",
        date: "2026-11-18",
        merchantName: "Uber",
        amount: 64.5,
        category: "Transportation",
      }),
      makeTx({
        id: "tx_split_multi",
        date: "2026-11-12",
        merchantName: "Target",
        amount: 120,
        category: "Shopping",
        splits: [
          { id: "sp1", transactionId: "tx_split_multi", category: "Groceries", amount: 80, notes: null },
          { id: "sp2", transactionId: "tx_split_multi", category: "Transportation", amount: 40, notes: "Transit pass" },
        ],
      }),
      makeTx({
        id: "tx_refund",
        date: "2026-11-20",
        merchantName: "Lyft Refund",
        amount: -15,
        category: "Income",
        offsetCategory: "Transportation",
      }),
      makeTx({
        id: "tx_transfer_ignored",
        date: "2026-11-21",
        merchantName: "Payment Thank You",
        amount: 300,
        category: "Transportation",
        isTransfer: true,
      }),
      makeTx({
        id: "tx_other_month",
        date: "2026-10-15",
        merchantName: "Shell",
        amount: 55,
        category: "Transportation",
      }),
    ];

    const contributors = getBudgetCategoryContributors(txs, "2026-11", "Transportation");
    expect(contributors).toHaveLength(3);
    expect(contributors.map((c) => c.kind)).toEqual(["charge", "split", "reimbursement"]);
    const netSum = contributors.reduce((s, c) => s + c.amount, 0);
    expect(netSum).toBeCloseTo(89.5, 2);
  });

  it("previews rule matches across SQL-equivalent patterns and highlights distinct merchants", () => {
    const txs: TransactionRecord[] = [
      makeTx({ id: "t1", name: "HONDA PMT 1234", merchantName: "Honda Financial", amount: 315.2, category: "Transportation" }),
      makeTx({ id: "t2", name: "HONDA PMT 5678", merchantName: "Honda Financial", amount: 315.2, category: "Transportation" }),
      makeTx({ id: "t3", name: "UBER TRIP", merchantName: "Uber", amount: 18.0, category: "Transportation" }),
      makeTx({ id: "t4", name: "UBER EATS", merchantName: "Uber Eats", amount: 32.5, category: "Dining" }),
    ];

    const broadRule = findMatchingTransactionsForRule(txs, "uber");
    expect(broadRule.totalMatches).toBe(2);
    expect(broadRule.distinctMerchants).toEqual(["Uber", "Uber Eats"]);

    const hondaByKey = findMatchingTransactionsForMerchantKey(txs, "honda financial");
    expect(hondaByKey.totalMatches).toBe(2);
    expect(findMatchingTransactionsForRule(txs, "a").totalMatches).toBe(0);
  });

  it("routes auto loans/leases to Loans & Debt, auto-nets merchant refunds, and flags P2P payback matches for review", async () => {
    // 1. Auto lease/loan Plaid CAR_PAYMENT & Honda PMT route to Loans & Debt instead of Transportation
    const hondaLease = categorizeTransaction({
      name: "HONDA PMT C26306 2X5DTE6TL9NBH6N YASIN KHAN",
      merchantName: "Honda Financial Services",
      amount: 315.2,
      plaidPrimary: "LOAN_PAYMENTS",
      plaidDetailed: "LOAN_PAYMENTS_CAR_PAYMENT",
    });
    expect(hondaLease.category).toBe("Loans & Debt");
    expect(hondaLease.isTransfer).toBe(false);

    // 2. Merchant return auto-detects suggestedOffsetCategory without inflating Income
    const zaraReturn = categorizeTransaction({
      name: "ZARA USA #412",
      amount: -85.0,
      plaidPrimary: "GENERAL_MERCHANDISE",
    });
    expect(zaraReturn.category).toBe("Income");
    expect(zaraReturn.suggestedOffsetCategory).toBe("Shopping");

    // True payroll / deposit never gets treated as a refund offset
    const payroll = categorizeTransaction({
      name: "ACME TECH DIRECT DEP PAYROLL",
      amount: -3250,
    });
    expect(payroll.category).toBe("Income");
    expect(payroll.suggestedOffsetCategory ?? null).toBeNull();

    // 3. Niche merchant refund matches prior purchase from same normalizedMerchant in recategorize
    const memClient = createClient({ url: ":memory:" });
    resetDbForTests(memClient);
    await getDb();
    const now = Date.now();

    await memClient.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('i_ref', 'pi_ref', 'Chase', 'enc', 'active', 0, ?)",
      args: [now],
    });
    await memClient.execute({
      sql: "INSERT INTO accounts (id, item_id, name, type, current_balance, updated_at) VALUES ('a_ref', 'i_ref', 'Chase Checking', 'depository', 4000, ?)",
      args: [now],
    });
    await memClient.execute({
      sql: `INSERT INTO transactions (id, account_id, date, name, merchant_name, normalized_merchant, amount, category, plaid_primary_category, plaid_detailed_category, pending, is_transfer, is_excluded, source, created_at, updated_at)
            VALUES ('tx_honda', 'a_ref', '2026-11-03', 'HONDA PMT C26306', 'Honda Financial Services', 'honda financial services', 315.20, 'Transportation', 'LOAN_PAYMENTS', 'LOAN_PAYMENTS_CAR_PAYMENT', 0, 0, 0, 'plaid', ?, ?)`,
      args: [now, now],
    });
    await memClient.execute({
      sql: `INSERT INTO transactions (id, account_id, date, name, merchant_name, normalized_merchant, amount, category, pending, is_transfer, is_excluded, source, created_at, updated_at)
            VALUES ('tx_boutique_buy', 'a_ref', '2026-11-05', 'LOCAL BOUTIQUE SF', 'Local Boutique', 'local boutique', 90.00, 'Shopping', 0, 0, 0, 'plaid', ?, ?)`,
      args: [now, now],
    });
    await memClient.execute({
      sql: `INSERT INTO transactions (id, account_id, date, name, merchant_name, normalized_merchant, amount, category, pending, is_transfer, is_excluded, source, created_at, updated_at)
            VALUES ('tx_boutique_ret', 'a_ref', '2026-11-12', 'LOCAL BOUTIQUE SF', 'Local Boutique', 'local boutique', -90.00, 'Income', 0, 0, 0, 'plaid', ?, ?)`,
      args: [now, now],
    });

    const summary = await recategorizeAutoTransactions();
    expect(summary.updated).toBeGreaterThanOrEqual(2);

    const payload = await loadDashboardPayload("2026-11");
    const updatedHonda = payload.transactions.find((t) => t.id === "tx_honda");
    const updatedReturn = payload.transactions.find((t) => t.id === "tx_boutique_ret");
    expect(updatedHonda?.category).toBe("Loans & Debt");
    expect(updatedReturn?.offsetCategory).toBe("Shopping");
    // $90 boutique purchase minus $90 boutique return = $0 Shopping, $0 Income inflation
    expect(payload.currentMonth.income).toBe(0);
    expect(payload.currentMonth.spending).toBeCloseTo(315.2, 2);

    // 4. Same-merchant helper & Needs Review P2P payback + uncategorized detection
    expect(
      matchSameMerchantRefundCategory(
        { normalizedMerchant: "local boutique", date: "2026-11-12", amount: -90 },
        [
          {
            id: "e1",
            date: "2026-11-05",
            merchantName: "Local Boutique",
            name: "LOCAL BOUTIQUE",
            normalizedMerchant: "local boutique",
            amount: 90,
            category: "Shopping",
            isTransfer: false,
            isExcluded: false,
          },
        ]
      )
    ).toBe("Shopping");

    const review = computeReviewQueue([
      makeTx({ id: "r_exp", date: "2026-11-10", name: "SUSHI RAN", merchantName: "Sushi Ran", amount: 80, category: "Dining" }),
      makeTx({ id: "r_p2p", date: "2026-11-11", name: "VENMO FROM ALEX", merchantName: "Venmo", amount: -40, category: "Income" }),
      makeTx({ id: "r_oth", date: "2026-11-14", name: "MYSTERY VENDOR", merchantName: "Mystery Vendor", amount: 42, category: "Other" }),
    ]);
    expect(review.map((r) => r.kind)).toEqual(["refund_match", "uncategorized"]);
    expect(review[0].suggestedOffsetCategory).toBe("Dining");
  });

  it("computes Checking-only Safe to Spend, 30-day Cash Runway, and Debt Payoff Avalanche vs Snowball plans", () => {
    const accounts: AccountRecord[] = [
      {
        id: "chk",
        itemId: "i1",
        institutionName: "Wells Fargo",
        plaidAccountId: null,
        name: "Everyday Checking",
        officialName: null,
        mask: "7897",
        type: "depository",
        subtype: "checking",
        currentBalance: 4500,
        availableBalance: 4500,
        limitAmount: null,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 0,
      },
      {
        id: "sav",
        itemId: "i1",
        institutionName: "Wells Fargo",
        plaidAccountId: null,
        name: "Platinum Savings",
        officialName: null,
        mask: "0199",
        type: "depository",
        subtype: "savings",
        currentBalance: 60000,
        availableBalance: 60000,
        limitAmount: null,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 0,
      },
      {
        id: "cc1",
        itemId: "i2",
        institutionName: "Chase",
        plaidAccountId: null,
        name: "Sapphire",
        officialName: null,
        mask: "1111",
        type: "credit",
        subtype: "credit card",
        currentBalance: 3000,
        availableBalance: null,
        limitAmount: 10000,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 0,
      },
      {
        id: "cc2",
        itemId: "i2",
        institutionName: "Amex",
        plaidAccountId: null,
        name: "Gold",
        officialName: null,
        mask: "2222",
        type: "credit",
        subtype: "credit card",
        currentBalance: 1000,
        availableBalance: null,
        limitAmount: 5000,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 0,
      },
    ];

    const net = computeAnalytics({
      transactions: [],
      accounts,
      budgets: [],
    }).netWorth;

    const sts = computeSafeToSpend({
      netWorth: net,
      accounts,
      upcomingBills: [
        {
          merchantKey: "rent",
          merchantName: "Avalon Rent",
          category: "Housing",
          direction: "expense",
          cadence: "monthly",
          lastAmount: 2000,
          previousAmount: null,
          averageAmount: 2000,
          monthlyEquivalent: 2000,
          annualEquivalent: 24000,
          lastDate: "2026-11-01",
          nextExpectedDate: "2026-12-05",
          daysUntilNext: 4,
          occurrences: 3,
          priceChangeAmount: 0,
          priceChangePct: 0,
          status: "active",
          accountName: "Everyday Checking",
        },
      ],
      categoryBreakdown: [],
      goals: [],
    });

    // $4,500 checking vs $64,500 combined liquidCash; $4,000 cards + $2,000 bill = $6,000 obligations
    expect(sts.checkingCash).toBe(4500);
    expect(sts.savingsCash).toBe(60000);
    expect(sts.checkingSafeToSpend).toBe(-1500);
    expect(sts.safeToSpend).toBe(58500);

    // 30-day Cash Runway includes rent (-2000 on Dec 5) and paycheck (+3200 on Dec 15) and card min due
    const runway = computeCashRunway({
      startingChecking: 4500,
      startingAllCash: 64500,
      recurringExpenses: [
        {
          merchantKey: "rent",
          merchantName: "Avalon Rent",
          category: "Housing",
          direction: "expense",
          cadence: "monthly",
          lastAmount: 2000,
          previousAmount: null,
          averageAmount: 2000,
          monthlyEquivalent: 2000,
          annualEquivalent: 24000,
          lastDate: "2026-11-01",
          nextExpectedDate: "2026-12-05",
          daysUntilNext: 4,
          occurrences: 3,
          priceChangeAmount: 0,
          priceChangePct: 0,
          status: "active",
          accountName: "Everyday Checking",
        },
      ],
      recurringIncome: [
        {
          merchantKey: "payroll",
          merchantName: "Payroll",
          category: "Income",
          direction: "income",
          cadence: "monthly",
          lastAmount: 3200,
          previousAmount: null,
          averageAmount: 3200,
          monthlyEquivalent: 3200,
          annualEquivalent: 38400,
          lastDate: "2026-11-15",
          nextExpectedDate: "2026-12-15",
          daysUntilNext: 14,
          occurrences: 3,
          priceChangeAmount: 0,
          priceChangePct: 0,
          status: "active",
          accountName: "Everyday Checking",
        },
      ],
      liabilities: [
        {
          accountId: "cc1",
          kind: "credit",
          apr: 24.99,
          minimumPayment: 100,
          nextDueDate: "2026-12-10",
          lastStatementBalance: 3000,
          originationPrincipal: null,
          updatedAt: 0,
        },
        {
          accountId: "cc2",
          kind: "credit",
          apr: 14.99,
          minimumPayment: 50,
          nextDueDate: "2026-12-12",
          lastStatementBalance: 1000,
          originationPrincipal: null,
          updatedAt: 0,
        },
      ],
      accounts,
      startDateIso: "2026-12-01",
      days: 30,
    });

    expect(runway.points).toHaveLength(31);
    expect(runway.totalScheduledOut).toBe(2150);
    expect(runway.totalScheduledIn).toBe(3200);
    // Before Dec 15 paycheck, after Rent (-2000) and both card mins (-150), checking hits low of $2,350
    expect(runway.minCheckingBalance).toBe(2350);

    // Avalanche targets 24.99% Sapphire first; Snowball targets $1,000 Gold first
    const avalanche = computeDebtPayoffPlan({
      accounts,
      liabilities: [
        {
          accountId: "cc1",
          kind: "credit",
          apr: 24.99,
          minimumPayment: 100,
          nextDueDate: null,
          lastStatementBalance: null,
          originationPrincipal: null,
          updatedAt: 0,
        },
        {
          accountId: "cc2",
          kind: "credit",
          apr: 14.99,
          minimumPayment: 50,
          nextDueDate: null,
          lastStatementBalance: null,
          originationPrincipal: null,
          updatedAt: 0,
        },
      ],
      strategy: "avalanche",
      extraMonthly: 400,
    });
    const snowball = computeDebtPayoffPlan({
      accounts,
      liabilities: [
        {
          accountId: "cc1",
          kind: "credit",
          apr: 24.99,
          minimumPayment: 100,
          nextDueDate: null,
          lastStatementBalance: null,
          originationPrincipal: null,
          updatedAt: 0,
        },
        {
          accountId: "cc2",
          kind: "credit",
          apr: 14.99,
          minimumPayment: 50,
          nextDueDate: null,
          lastStatementBalance: null,
          originationPrincipal: null,
          updatedAt: 0,
        },
      ],
      strategy: "snowball",
      extraMonthly: 400,
    });

    expect(avalanche?.accounts[0].accountId).toBe("cc1");
    expect(snowball?.accounts[0].accountId).toBe("cc2");
    expect(avalanche!.totalInterest).toBeLessThan(snowball!.totalInterest);
    expect(avalanche!.interestSaved).toBeGreaterThan(0);
    expect(avalanche!.monthsSaved).toBeGreaterThan(0);
  });
});

describe("Finer Control: Transaction Filters, Account Nicknames & Recurring Overrides", () => {
  it("filters transactions by date range presets and min/max absolute dollar amount", () => {
    const sample = [
      makeTx({ id: "t1", date: "2025-12-20", name: "Flight Delta", amount: 420, category: "Travel", tags: ["tax"] }),
      makeTx({ id: "t2", date: "2026-10-15", name: "PG&E Utility", amount: 185, category: "Utilities" }),
      makeTx({ id: "t3", date: "2026-11-08", name: "Whole Foods", amount: 94.5, category: "Groceries" }),
      makeTx({ id: "t4", date: "2026-11-28", name: "Refund Airline", amount: -250, category: "Travel" }),
    ];

    const byDateAndAmt = filterTransactions(sample, {
      scope: "month",
      selectedMonth: "2026-11",
      dateFrom: "2026-10-01",
      dateTo: "2026-11-30",
      minAmount: 150,
      maxAmount: 300,
      categoryFilter: "ALL",
      accountFilter: "ALL",
      tagFilter: "ALL",
      typeFilter: "all",
      search: "",
    });
    expect(byDateAndAmt.map((t) => t.id)).toEqual(["t2", "t4"]);

    const presets30 = getDatePresetRange("last_30", "2026-12-01");
    expect(presets30).toEqual({ dateFrom: "2026-11-02", dateTo: "2026-12-01" });

    const presetLastYr = getDatePresetRange("last_year", "2026-12-01");
    expect(presetLastYr).toEqual({ dateFrom: "2025-01-01", dateTo: "2025-12-31" });

    const priorYrTax = filterTransactions(sample, {
      scope: "all",
      selectedMonth: "2026-12",
      dateFrom: presetLastYr.dateFrom,
      dateTo: presetLastYr.dateTo,
      minAmount: 200,
      maxAmount: null,
      categoryFilter: "ALL",
      accountFilter: "ALL",
      tagFilter: "tax",
      typeFilter: "all",
      search: "",
    });
    expect(priorYrTax.map((t) => t.id)).toEqual(["t1"]);
  });

  it("applies custom name, amount, cadence, category, and due-date overrides to auto-detected recurring streams", () => {
    const txs = [
      makeTx({ id: "p1", date: "2026-09-10", name: "PGE WEB ONLINE", amount: 110, category: "Utilities" }),
      makeTx({ id: "p2", date: "2026-10-10", name: "PGE WEB ONLINE", amount: 115, category: "Utilities" }),
      makeTx({ id: "p3", date: "2026-11-10", name: "PGE WEB ONLINE", amount: 210, category: "Utilities" }),
    ];

    const key = txs[0].normalizedMerchant;
    const overrides = new Map<string, RecurringOverride>([
      [
        key,
        {
          merchantKey: key,
          status: "active",
          customName: "PG&E Electric & Gas",
          customAmount: 145,
          customCadence: "quarterly",
          customNextDueDate: "2026-10-15",
          customCategory: "Housing",
        },
      ],
    ]);

    const res = detectRecurringStreams(txs, overrides, "2026-12-01");
    expect(res.expenses).toHaveLength(1);
    const stream = res.expenses[0];
    expect(stream.merchantName).toBe("PG&E Electric & Gas");
    expect(stream.lastAmount).toBe(145);
    expect(stream.cadence).toBe("quarterly");
    expect(stream.category).toBe("Housing");
    // 2026-10-15 + 3 months rolls forward past 2026-12-01 to 2027-01-15
    expect(stream.nextExpectedDate).toBe("2027-01-15");
    expect(stream.monthlyEquivalent).toBeCloseTo(145 / 3, 2);
    expect(stream.isCustomized).toBe(true);
    expect(stream.detectedAmount).toBe(210);
    expect(stream.detectedCadence).toBe("monthly");
    // Pinning an expected amount suppresses synthetic price-hike alerts
    expect(stream.priceChangeAmount).toBe(0);
  });

  it("persists custom account nicknames and recurring overrides cleanly through SQLite loadDashboardPayload", async () => {
    const mem = createClient({ url: ":memory:" });
    resetDbForTests(mem);

    const db = await getDb();
    await seedDemoData();

    const accRes = await db.execute("SELECT id, name FROM accounts ORDER BY name ASC LIMIT 1");
    const accId = String(accRes.rows[0].id);
    const origAccName = String(accRes.rows[0].name);

    await db.execute({
      sql: "UPDATE accounts SET custom_name = ? WHERE id = ?",
      args: ["Daily Spending Card", accId],
    });

    const futureDt = new Date();
    futureDt.setDate(futureDt.getDate() + 10);
    const futureDueDate = `${futureDt.getFullYear()}-${String(futureDt.getMonth() + 1).padStart(2, "0")}-${String(futureDt.getDate()).padStart(2, "0")}`;

    await db.execute({
      sql: `
        INSERT INTO recurring_overrides (
          merchant_key, status, custom_name, custom_amount, custom_cadence, custom_next_due_date, custom_category, updated_at
        ) VALUES ('netflix', 'active', 'Netflix 4K', 25.00, 'monthly', ?, 'Entertainment', 123456)
      `,
      args: [futureDueDate],
    });

    const payload = await loadDashboardPayload();
    const renamedAcc = payload.accounts.find((a) => a.id === accId);
    expect(renamedAcc?.name).toBe("Daily Spending Card");
    expect(renamedAcc?.originalName).toBe(origAccName);
    expect(renamedAcc?.customName).toBe("Daily Spending Card");

    const renamedTx = payload.transactions.find((t) => t.accountId === accId);
    if (renamedTx) {
      expect(renamedTx.accountName).toBe("Daily Spending Card");
    }

    const netflix = payload.recurringExpenses.find((r) => r.merchantKey === "netflix");
    expect(netflix?.merchantName).toBe("Netflix 4K");
    expect(netflix?.lastAmount).toBe(25);
    expect(netflix?.category).toBe("Entertainment");
    expect(netflix?.nextExpectedDate).toBe(futureDueDate);
    expect(netflix?.isCustomized).toBe(true);

    resetDbForTests();
  });
});

describe("Cash Yield, Backup/Restore, Schedule History, Security & Privacy", () => {
  it("computes Cash Yield APY, projected annual interest, and idle low-yield savings alert", () => {
    const accounts: AccountRecord[] = [
      {
        id: "chk",
        itemId: "i1",
        institutionName: "Wells Fargo",
        plaidAccountId: null,
        name: "Everyday Checking",
        officialName: null,
        mask: "7897",
        type: "depository",
        subtype: "checking",
        currentBalance: 4000,
        availableBalance: 4000,
        limitAmount: null,
        isoCurrencyCode: "USD",
        apy: 0.01,
        hidden: false,
        updatedAt: 0,
      },
      {
        id: "sav_low",
        itemId: "i1",
        institutionName: "Wells Fargo",
        plaidAccountId: null,
        name: "Platinum Savings",
        officialName: null,
        mask: "0199",
        type: "depository",
        subtype: "savings",
        currentBalance: 60000,
        availableBalance: 60000,
        limitAmount: null,
        isoCurrencyCode: "USD",
        apy: 0.01,
        hidden: false,
        updatedAt: 0,
      },
    ];

    const idleSummary = computeCashYieldSummary(accounts);
    expect(idleSummary.totalCash).toBe(64000);
    expect(idleSummary.projectedAnnualInterest).toBeCloseTo(6.4, 2);
    expect(idleSummary.idleSavingsBalance).toBe(60000);
    expect(idleSummary.idleAccountNames).toEqual(["Platinum Savings"]);
    expect(idleSummary.potentialExtraAnnualInterest).toBeGreaterThan(2500);

    const net = computeAnalytics({ transactions: [], accounts, budgets: [] }).netWorth;
    const sts = computeSafeToSpend({
      netWorth: net,
      accounts,
      upcomingBills: [],
      categoryBreakdown: [],
      goals: [],
    });
    const alerts = computeSmartAlerts({
      transactions: [],
      selectedMonth: "2026-12",
      categoryBreakdown: [],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend: sts,
      cashYield: idleSummary,
      hasAccounts: true,
    });
    expect(alerts.some((a) => a.kind === "low_yield_cash")).toBe(true);

    // Moving to 4.20% APY EverBank clears the idle-cash alert and shows projected interest
    const hysaSummary = computeCashYieldSummary([
      accounts[0],
      { ...accounts[1], name: "EverBank Performance Savings", apy: 4.2 },
    ]);
    expect(hysaSummary.projectedAnnualInterest).toBeCloseTo(2520.4, 2);
    expect(hysaSummary.idleSavingsBalance).toBe(0);
    expect(hysaSummary.weightedAvgApy).toBeCloseTo(3.94, 2);
  });

  it("tracks implied APY from bank interest payouts, handles mid-month deposits & holidays, and alerts on APY dips", () => {
    const everbankAcc: AccountRecord = {
      id: "acc_everbank",
      itemId: "item_everbank",
      institutionName: "EverBank - Personal",
      plaidAccountId: "plaid_eb",
      name: "EverBank Performance Savings",
      officialName: null,
      mask: "2871",
      type: "depository",
      subtype: "savings",
      currentBalance: 8409.56,
      availableBalance: 8409.56,
      limitAmount: null,
      isoCurrencyCode: "USD",
      apy: 4.2,
      hidden: false,
      updatedAt: 0,
    };

    const wfLowAcc: AccountRecord = {
      id: "acc_wf_sav",
      itemId: "item_wf",
      institutionName: "Wells Fargo",
      plaidAccountId: "plaid_wf",
      name: "Platinum Savings",
      officialName: null,
      mask: "0199",
      type: "depository",
      subtype: "savings",
      currentBalance: 3800,
      availableBalance: 3800,
      limitAmount: null,
      isoCurrencyCode: "USD",
      apy: 0.01,
      hidden: false,
      updatedAt: 0,
    };

    // 1. Before any payout arrives, high-APY savings stays in pending_payout without false alarm
    const pendingSummary = computeCashYieldSummary([everbankAcc], 4.2, {
      transactions: [],
      todayIso: "2026-12-23",
    });
    expect(pendingSummary.accounts[0]?.apyStatus).toBe("pending_payout");
    expect(pendingSummary.dippedAccountCount).toBe(0);

    // 2. Verify bank interest transaction filtering rejects fees, refunds, bonuses, and micro-deposits
    expect(
      isBankInterestTransaction(
        makeTx({ accountId: "acc_everbank", name: "INTEREST PAID", amount: -10.63, category: "Income" })
      )
    ).toBe(true);
    expect(
      isBankInterestTransaction(
        makeTx({ accountId: "acc_everbank", name: "SIGNUP BONUS INTEREST", amount: -50, category: "Income" })
      )
    ).toBe(false);
    expect(
      isBankInterestTransaction(
        makeTx({ accountId: "acc_everbank", name: "INTEREST CHARGE", amount: 18.5, category: "Fees & Interest" })
      )
    ).toBe(false);

    // 3. Exact EverBank Dec 2026 mid-month funding trajectory + Dec 31 interest ($10.63 -> ~4.20% APY, NO false dip)
    const midMonthTxs: TransactionRecord[] = [
      makeTx({ accountId: "acc_everbank", date: "2026-12-01", name: "External Transfer", amount: -100, isTransfer: true, category: "Transfer" }),
      makeTx({ accountId: "acc_everbank", date: "2026-12-18", name: "Cabi Payroll", amount: -3298.93, category: "Income" }),
      makeTx({ accountId: "acc_everbank", date: "2026-12-23", name: "Wells Fargo Transfer", amount: -5000, isTransfer: true, category: "Transfer" }),
      makeTx({ accountId: "acc_everbank", date: "2026-12-31", name: "INTEREST PAID", amount: -10.63, category: "Income", plaidDetailedCategory: "INCOME_INTEREST_EARNED" }),
      makeTx({ accountId: "acc_wf_sav", date: "2026-11-30", name: "Interest Payment", amount: -0.45, category: "Income" }),
      makeTx({ accountId: "acc_wf_sav", date: "2026-12-31", name: "Interest Payment", amount: -0.46, category: "Income" }),
    ];

    const healthySummary = computeCashYieldSummary([everbankAcc, wfLowAcc], 4.2, {
      transactions: midMonthTxs,
      todayIso: "2027-01-02",
    });
    const healthyEverbank = healthySummary.accounts.find((a) => a.accountId === "acc_everbank")!;
    const wfLowItem = healthySummary.accounts.find((a) => a.accountId === "acc_wf_sav")!;

    expect(healthyEverbank.apyStatus).toBe("ok");
    expect(healthyEverbank.impliedApy).toBeCloseTo(4.2, 1);
    expect(healthyEverbank.lastInterestMonth).toBe("2026-12");
    expect(wfLowItem.apyStatus).toBe("untracked");
    expect(healthySummary.dippedAccountCount).toBe(0);

    const ytdSummary = computeCashYieldSummary([everbankAcc, wfLowAcc], 4.2, {
      transactions: midMonthTxs,
      todayIso: "2026-12-31",
    });
    expect(ytdSummary.totalInterestEarnedYtd).toBeCloseTo(11.54, 2);

    // 4. Holiday posting on Jan 2 for Dec on $50,000 ($174.70 = 31/365 @ 4.20% APY) attributes cleanly to 2026-12
    const holidaySummary = computeCashYieldSummary(
      [{ ...everbankAcc, currentBalance: 50174.7 }],
      4.2,
      {
        transactions: [
          makeTx({
            accountId: "acc_everbank",
            date: "2027-01-02",
            name: "INTEREST PAID",
            amount: -174.7,
            category: "Income",
          }),
        ],
        todayIso: "2027-01-03",
      }
    );
    expect(holidaySummary.accounts[0]?.apyStatus).toBe("ok");
    expect(holidaySummary.accounts[0]?.lastInterestMonth).toBe("2026-12");
    expect(holidaySummary.accounts[0]?.impliedApy).toBeCloseTo(4.2, 1);

    // 5. Genuine APY cut (4.20% pinned -> bank only pays ~3.35% / $142.35 on $50k) triggers warning "apy_dip" alert
    const dippedAcc = { ...everbankAcc, currentBalance: 50142.35 };
    const dippedSummary = computeCashYieldSummary([dippedAcc], 4.2, {
      transactions: [
        makeTx({
          accountId: "acc_everbank",
          date: "2027-01-31",
          name: "INTEREST PAID",
          amount: -142.35,
          category: "Income",
        }),
      ],
      todayIso: "2027-02-01",
    });
    const dippedItem = dippedSummary.accounts[0]!;
    expect(dippedItem.apyStatus).toBe("dipped");
    expect(dippedItem.impliedApy).toBeCloseTo(3.41, 1);
    expect(dippedSummary.dippedAccountCount).toBe(1);

    const net = computeAnalytics({ transactions: [], accounts: [dippedAcc], budgets: [] }).netWorth;
    const sts = computeSafeToSpend({
      netWorth: net,
      accounts: [dippedAcc],
      upcomingBills: [],
      categoryBreakdown: [],
      goals: [],
    });
    const dippedAlerts = computeSmartAlerts({
      transactions: [],
      selectedMonth: "2027-01",
      categoryBreakdown: [],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend: sts,
      cashYield: dippedSummary,
      hasAccounts: true,
    });
    const apyAlert = dippedAlerts.find((a) => a.kind === "apy_dip");
    expect(apyAlert).toBeDefined();
    expect(apyAlert?.severity).toBe("warning");
    expect(apyAlert?.targetTab).toBe("accounts");

    // 6. Severe promo expiration (4.20% -> ~1.00%) escalates alert severity to "danger"
    const severeSummary = computeCashYieldSummary(
      [{ ...everbankAcc, currentBalance: 50042.5 }],
      4.2,
      {
        transactions: [
          makeTx({
            accountId: "acc_everbank",
            date: "2027-02-28",
            name: "INTEREST PAID",
            amount: -38.4,
            category: "Income",
          }),
        ],
        todayIso: "2027-03-01",
      }
    );
    const severeAlerts = computeSmartAlerts({
      transactions: [],
      selectedMonth: "2027-02",
      categoryBreakdown: [],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend: sts,
      cashYield: severeSummary,
      hasAccounts: true,
    });
    expect(severeAlerts.find((a) => a.kind === "apy_dip")?.severity).toBe("danger");
  });

  it("enforces same-origin checks on mutating API requests", () => {
    expect(
      isSameOriginMutationRequest({
        method: "GET",
        originHeader: "https://evil.example",
        hostHeader: "cently.vercel.app",
      }).ok
    ).toBe(true);

    expect(
      isSameOriginMutationRequest({
        method: "POST",
        originHeader: "https://cently.vercel.app",
        hostHeader: "cently.vercel.app",
        secFetchSiteHeader: "same-origin",
      }).ok
    ).toBe(true);

    expect(
      isSameOriginMutationRequest({
        method: "PATCH",
        originHeader: "https://attacker.test",
        hostHeader: "cently.vercel.app",
      }).ok
    ).toBe(false);

    expect(
      isSameOriginMutationRequest({
        method: "DELETE",
        hostHeader: "cently.vercel.app",
        secFetchSiteHeader: "cross-site",
      }).ok
    ).toBe(false);

    // Non-browser curl/webhook style without Origin/Referer/Sec-Fetch-Site remains permitted
    expect(
      isSameOriginMutationRequest({
        method: "POST",
        hostHeader: "cently.vercel.app",
      }).ok
    ).toBe(true);
  });

  it("exports full JSON backup (excluding tokens) and restores onto a fresh database plus reads schedule runs", async () => {
    const srcDb = createClient({ url: ":memory:" });
    resetDbForTests(srcDb);

    const db1 = await getDb();
    await seedDemoData();

    const accRes = await db1.execute("SELECT id, plaid_account_id FROM accounts LIMIT 1");
    const accId = String(accRes.rows[0].id);
    const plaidAccId = accRes.rows[0].plaid_account_id ? String(accRes.rows[0].plaid_account_id) : null;

    await db1.execute({
      sql: "UPDATE accounts SET custom_name = ?, apy = ? WHERE id = ?",
      args: ["EverBank HYSA", 4.2, accId],
    });
    await db1.execute({
      sql: `
        INSERT INTO schedule_runs (execution_id, schedule_name, status, summary, ran_at)
        VALUES ('exec_1', 'daily-sync', 'ok', ?, ?)
      `,
      args: [
        JSON.stringify({ syncedItems: 2, totalAdded: 5, alertsDispatched: 1, errors: [] }),
        1796140000000,
      ],
    });

    const dash1 = await loadDashboardPayload();
    expect(dash1.systemStatus.scheduleRuns?.[0]?.summary?.totalAdded).toBe(5);
    expect(dash1.cashYield?.accounts.some((a) => a.apy === 4.2)).toBe(true);

    const backup = await exportCentlyBackup(db1);
    expect(backup.version).toBe(1);
    const serialized = JSON.stringify(backup);
    expect(serialized).not.toContain("access_token");
    expect(serialized).not.toContain("demo-token");
    expect(backup.accountCustomizations.some((a) => a.customName === "EverBank HYSA" && a.apy === 4.2)).toBe(
      true
    );

    // Restore onto a brand-new database where the bank account has been re-linked
    const dstDb = createClient({ url: ":memory:" });
    resetDbForTests(dstDb);
    const db2 = await getDb();
    await db2.execute({
      sql: `INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at)
            VALUES ('item_new', 'plaid_item_new', 'EverBank', 'enc_secret', 'active', 0, 1)`,
      args: [],
    });
    await db2.execute({
      sql: `INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at)
            VALUES ('acc_new_internal', 'item_new', ?, 'Performance Savings', 'depository', 'savings', 60000, 'USD', 0, 1)`,
      args: [plaidAccId ?? "plaid_acc_fallback"],
    });

    // If src demo account didn't have a plaid_account_id, insert exact id match to verify fallback too
    if (!plaidAccId) {
      await db2.execute({
        sql: `INSERT OR IGNORE INTO accounts (id, item_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at)
              VALUES (?, 'item_new', 'Performance Savings', 'depository', 'savings', 60000, 'USD', 0, 1)`,
        args: [accId],
      });
    }

    const restored = await restoreCentlyBackup(db2, JSON.parse(serialized));
    expect(restored.budgets).toBeGreaterThan(0);
    expect(restored.accountsUpdated).toBe(1);

    const dash2 = await loadDashboardPayload();
    const restoredAcc = dash2.accounts.find((a) => a.customName === "EverBank HYSA");
    expect(restoredAcc?.apy).toBe(4.2);

    resetDbForTests();
  });

  it("masks dollar figures cleanly in Privacy Mode", () => {
    expect(maskCurrencyValue(1234.56)).toBe("$••••");
    expect(maskCurrencyValue(-50)).toBe("-$••••");
    expect(maskCurrencyValue(200, { signed: true })).toBe("+$••••");
    expect(redactDollarText("Dining is over budget by $192.50 (+$40)", true)).toBe(
      "Dining is over budget by $•••• (+$••••)"
    );
    expect(redactDollarText("Dining is over budget by $192", false)).toBe(
      "Dining is over budget by $192"
    );
  });

  it("computes 50/30/20 Needs, Wants, and Savings including split transactions and deficit clamping", () => {
    const txs = [
      makeTx({
        id: "inc-1",
        date: "2026-10-01",
        amount: -6000,
        category: "Income",
      }),
      makeTx({
        id: "rent-1",
        date: "2026-10-02",
        amount: 2000,
        category: "Housing",
      }),
      makeTx({
        id: "costco-split",
        date: "2026-10-05",
        amount: 500,
        category: "Shopping",
        splits: [
          { id: "sp1", transactionId: "costco-split", category: "Groceries", amount: 300, notes: null },
          { id: "sp2", transactionId: "costco-split", category: "Entertainment", amount: 200, notes: null },
        ],
      }),
      makeTx({
        id: "dining-1",
        date: "2026-10-08",
        amount: 700,
        category: "Dining",
      }),
      makeTx({
        id: "invest-1",
        date: "2026-10-15",
        amount: 500,
        category: "Investments",
      }),
    ];

    const analytics = computeAnalytics({
      transactions: txs,
      budgets: [],
      accounts: [],
      requestedMonth: "2026-10",
    });

    const summary = computeNeedsWantsSavings({
      income: analytics.currentMonth.income,
      categoryTotals: analytics.categoryBreakdown,
    });

    // Needs: Housing ($2000) + Groceries split ($300) = $2300
    // Wants: Entertainment split ($200) + Dining ($700) = $900
    // Savings: Investments ($500) + cash retained ($6000 - $3700 = $2300) = $2800
    expect(summary.needsAmount).toBe(2300);
    expect(summary.wantsAmount).toBe(900);
    expect(summary.cashSavedAmount).toBe(2300);
    expect(summary.savingsAmount).toBe(2800);

    // Deficit month clamps cashSavedAmount to 0 and bases shares cleanly on inflow/outflow
    const deficit = computeNeedsWantsSavings({
      income: 1000,
      categoryTotals: [
        { category: "Housing", spent: 1200 },
        { category: "Dining", spent: 400 },
        { category: "Investments", spent: 100 },
      ],
    });
    expect(deficit.needsAmount).toBe(1200);
    expect(deficit.wantsAmount).toBe(400);
    expect(deficit.cashSavedAmount).toBe(0);
    expect(deficit.savingsAmount).toBe(100);

    // Zero income & spend edge case yields zeros without NaN
    const empty = computeNeedsWantsSavings({ income: 0, categoryTotals: [] });
    expect(empty.needsAmount).toBe(0);
    expect(empty.wantsAmount).toBe(0);
    expect(empty.savingsAmount).toBe(0);
    expect(empty.cashSavedAmount).toBe(0);
  });

  it("computes Emergency Fund Runway using completed prior months and essentials split", () => {
    const txs = [
      // Completed month 2026-09: $3000 total ($2000 Need, $1000 Want)
      makeTx({ id: "sep-need", date: "2026-09-02", amount: 1700, category: "Housing" }),
      makeTx({
        id: "sep-split",
        date: "2026-09-10",
        amount: 600,
        category: "Shopping",
        splits: [
          { id: "sp3", transactionId: "sep-split", category: "Groceries", amount: 300, notes: null },
          { id: "sp4", transactionId: "sep-split", category: "Shopping", amount: 300, notes: null },
        ],
      }),
      makeTx({ id: "sep-want", date: "2026-09-14", amount: 700, category: "Dining" }),
      // Completed month 2026-10: $3000 total ($1000 Need, $2000 Want)
      makeTx({ id: "oct-need", date: "2026-10-02", amount: 1000, category: "Utilities" }),
      makeTx({ id: "oct-want", date: "2026-10-12", amount: 2000, category: "Travel" }),
      // Incomplete current month 2026-11: should be excluded because completed months exist
      makeTx({ id: "nov-cur", date: "2026-11-01", amount: 200, category: "Dining" }),
    ];

    const monthlyHistory = [
      { month: "2026-09", label: "September 2026", shortLabel: "Sep", income: 5000, spending: 3000, net: 2000, savingsRate: 40, transactionCount: 3 },
      { month: "2026-10", label: "October 2026", shortLabel: "Oct", income: 5000, spending: 3000, net: 2000, savingsRate: 40, transactionCount: 2 },
      { month: "2026-11", label: "November 2026", shortLabel: "Nov", income: 5000, spending: 200, net: 4800, savingsRate: 96, transactionCount: 1 },
    ];

    // Average total spend across Sep & Oct = $3000/mo; average essentials = ($2000 + $1000)/2 = $1500/mo
    // With $9000 liquid cash: 3.0 total months, 6.0 essentials months, 6-mo target = $18000, gap = -$9000
    const runway = computeEmergencyRunway({
      liquidCash: 9000,
      monthlyHistory,
      transactions: txs,
      todayYm: "2026-11",
    });

    expect(runway.monthsTotalRunway).toBeCloseTo(3, 1);
    expect(runway.monthsEssentialsRunway).toBeCloseTo(6, 1);
    expect(runway.targetAmount6Mo).toBe(18000);
    expect(runway.surplusOrGap6Mo).toBe(-9000);
    expect(runway.tier).toBeDefined();
  });

  it("populates emergencyRunway and needsWantsSavings in loadDashboardPayload", async () => {
    const client = createClient({ url: ":memory:" });
    resetDbForTests(client);
    await getDb();
    await seedDemoData();

    const payload = await loadDashboardPayload();
    expect(payload.emergencyRunway).toBeDefined();
    expect(payload.emergencyRunway!.monthsTotalRunway).toBeGreaterThan(0);
    expect(payload.emergencyRunway!.monthsEssentialsRunway).toBeGreaterThanOrEqual(
      payload.emergencyRunway!.monthsTotalRunway
    );
    expect(payload.needsWantsSavings).toBeDefined();
    expect(payload.needsWantsSavings!.needsAmount).toBeGreaterThan(0);
    expect(
      payload.needsWantsSavings!.needsAmount +
        payload.needsWantsSavings!.wantsAmount +
        payload.needsWantsSavings!.savingsAmount
    ).toBeGreaterThan(0);
  });

  it("computes Roth IRA limits, tax buckets, uninvested cash alerts, dividend deduplication, and 50/30/20 savings split", () => {
    expect(getRothAnnualLimit(2025, false).annualLimit).toBe(7000);
    expect(getRothAnnualLimit(2025, true).annualLimit).toBe(8000);
    expect(getRothAnnualLimit(2026, false).annualLimit).toBe(7500);
    expect(getRothAnnualLimit(2026, true).annualLimit).toBe(8600);

    const checkingAcc: AccountRecord = {
      id: "acc_chk",
      itemId: "item_wf",
      institutionName: "Wells Fargo",
      plaidAccountId: "p_chk",
      name: "Everyday Checking",
      officialName: null,
      mask: "1100",
      type: "depository",
      subtype: "checking",
      currentBalance: 4500,
      availableBalance: 4500,
      limitAmount: null,
      isoCurrencyCode: "USD",
      hidden: false,
      updatedAt: 1,
    };

    const rothAcc: AccountRecord = {
      id: "acc_roth",
      itemId: "item_fid",
      institutionName: "Fidelity",
      plaidAccountId: "p_roth",
      name: "ROTH IRA",
      officialName: "FIDELITY ROTH IRA",
      mask: "7571",
      type: "investment",
      subtype: "roth",
      currentBalance: 7235.49,
      availableBalance: null,
      limitAmount: null,
      isoCurrencyCode: "USD",
      hidden: false,
      updatedAt: 1,
    };

    const brokAcc: AccountRecord = {
      id: "acc_brok",
      itemId: "item_fid",
      institutionName: "Fidelity",
      plaidAccountId: "p_brok",
      name: "Individual",
      officialName: "FIDELITY INDIVIDUAL BROKERAGE",
      mask: "7944",
      type: "investment",
      subtype: "brokerage",
      currentBalance: 2764.51,
      availableBalance: null,
      limitAmount: null,
      isoCurrencyCode: "USD",
      hidden: false,
      updatedAt: 1,
    };

    expect(classifyTaxBucket(rothAcc)).toBe("tax_free");
    expect(classifyTaxBucket(brokAcc)).toBe("taxable");

    const holdings: InvestmentHoldingRecord[] = [
      {
        id: "h1",
        accountId: "acc_roth",
        accountName: "ROTH IRA",
        accountSubtype: "roth",
        securityId: "sec_spaxx",
        ticker: "SPAXX",
        name: "Fidelity Government Money Market",
        type: "mutual fund",
        quantity: 600,
        price: 1,
        value: 600,
        costBasis: 600,
        gainLoss: 0,
        isoCurrencyCode: "USD",
        updatedAt: 1,
      },
      {
        id: "h2",
        accountId: "acc_roth",
        accountName: "ROTH IRA",
        accountSubtype: "roth",
        securityId: "sec_fxaix",
        ticker: "FXAIX",
        name: "Fidelity 500 Index Fund",
        type: "mutual fund",
        quantity: 32.5,
        price: 204.17,
        value: 6635.49,
        costBasis: 5900,
        gainLoss: 735.49,
        isoCurrencyCode: "USD",
        updatedAt: 1,
      },
      {
        id: "h3",
        accountId: "acc_brok",
        accountName: "Individual",
        accountSubtype: "brokerage",
        securityId: "sec_vti",
        ticker: "VTI",
        name: "Vanguard Total Stock Market ETF",
        type: "etf",
        quantity: 9.8,
        price: 282.09,
        value: 2764.51,
        costBasis: 2400,
        gainLoss: 364.51,
        isoCurrencyCode: "USD",
        updatedAt: 1,
      },
    ];

    expect(isCashEquivalentHolding(holdings[0])).toBe(true);
    expect(isCashEquivalentHolding(holdings[1])).toBe(false);

    const invTxs: InvestmentTransactionRecord[] = [
      // Prior-year Roth contribution made in Feb 2026 assigned to TY 2025
      {
        id: "itx_prior",
        accountId: "acc_roth",
        accountName: "ROTH IRA",
        accountSubtype: "roth",
        plaidInvestmentTransactionId: "p_itx_1",
        securityId: null,
        ticker: null,
        name: "Electronic Funds Transfer Received",
        date: "2026-02-10",
        type: "cash",
        subtype: "contribution",
        quantity: 0,
        price: 0,
        amount: -1000,
        fees: null,
        isoCurrencyCode: "USD",
        taxYear: 2025,
        source: "plaid",
      },
      // 2026 Roth contribution in Nov 2026
      {
        id: "itx_2026",
        accountId: "acc_roth",
        accountName: "ROTH IRA",
        accountSubtype: "roth",
        plaidInvestmentTransactionId: "p_itx_2",
        securityId: null,
        ticker: null,
        name: "Roth IRA Contribution",
        date: "2026-11-05",
        type: "cash",
        subtype: "contribution",
        quantity: 0,
        price: 0,
        amount: -1500,
        fees: null,
        isoCurrencyCode: "USD",
        taxYear: 2026,
        source: "plaid",
      },
      // Internal ETF buy inside Roth must NOT count against IRS contribution limit
      {
        id: "itx_buy",
        accountId: "acc_roth",
        accountName: "ROTH IRA",
        accountSubtype: "roth",
        plaidInvestmentTransactionId: "p_itx_3",
        securityId: "sec_fxaix",
        ticker: "FXAIX",
        name: "Buy FXAIX",
        date: "2026-11-06",
        type: "buy",
        subtype: "buy",
        quantity: 4,
        price: 200,
        amount: 800,
        fees: 0,
        isoCurrencyCode: "USD",
        taxYear: null,
        source: "plaid",
      },
      // Dividend + matching DRIP reinvestment on same date/amount must NOT double count dividends
      {
        id: "itx_div_cash",
        accountId: "acc_roth",
        accountName: "ROTH IRA",
        accountSubtype: "roth",
        plaidInvestmentTransactionId: "p_itx_4",
        securityId: "sec_fxaix",
        ticker: "FXAIX",
        name: "FXAIX Dividend",
        date: "2026-10-01",
        type: "cash",
        subtype: "dividend",
        quantity: 0,
        price: 0,
        amount: -45,
        fees: null,
        isoCurrencyCode: "USD",
        taxYear: null,
        source: "plaid",
      },
      {
        id: "itx_div_reinv",
        accountId: "acc_roth",
        accountName: "ROTH IRA",
        accountSubtype: "roth",
        plaidInvestmentTransactionId: "p_itx_5",
        securityId: "sec_fxaix",
        ticker: "FXAIX",
        name: "FXAIX Dividend Reinvestment",
        date: "2026-10-01",
        type: "buy",
        subtype: "dividend reinvestment",
        quantity: 0.22,
        price: 204.5,
        amount: 45,
        fees: 0,
        isoCurrencyCode: "USD",
        taxYear: null,
        source: "plaid",
      },
      // Brokerage deposit
      {
        id: "itx_brok",
        accountId: "acc_brok",
        accountName: "Individual",
        accountSubtype: "brokerage",
        plaidInvestmentTransactionId: "p_itx_6",
        securityId: null,
        ticker: null,
        name: "Brokerage Deposit",
        date: "2026-11-12",
        type: "cash",
        subtype: "deposit",
        quantity: 0,
        price: 0,
        amount: -400,
        fees: null,
        isoCurrencyCode: "USD",
        taxYear: null,
        source: "plaid",
      },
    ];

    const bankTxs = [
      // Duplicate bank-side view of the $1500 Fidelity transfer within 1 day — must deduplicate!
      makeTx({
        id: "tx_chk_fid",
        accountId: "acc_chk",
        accountName: "Everyday Checking",
        date: "2026-11-04",
        name: "FID BKG SVC LLC MONEYLINE",
        amount: 1500,
        category: "Transfer",
        isTransfer: true,
      }),
    ];

    const insights = computeInvestmentInsights({
      accounts: [checkingAcc, rothAcc, brokAcc],
      holdings,
      transactions: bankTxs,
      investmentTransactions: invTxs,
      rothSettings: {
        isCatchUp50: false,
        priorContributionsBasis: 4000,
        expectedReturnPct: 8,
        yearsToRetirement: 20,
        updatedAt: 1,
      },
      todayIso: "2026-11-15",
    });

    expect(insights.totalInvestments).toBe(10000);
    expect(insights.hasRothAccount).toBe(true);
    expect(insights.rothUninvestedCash).toBe(600);
    expect(insights.dividendsYtd).toBe(45);
    expect(insights.rothPrincipalBasis).toBe(6500); // $4000 prior + $1000 + $1500
    expect(insights.rothEstimatedEarnings).toBeCloseTo(735.49, 2);

    const ty2026 = insights.rothTaxYears.find((y) => y.taxYear === 2026)!;
    expect(ty2026.contributedYtd).toBe(1500);
    expect(ty2026.remainingRoom).toBe(6000);
    const ty2025 = insights.rothTaxYears.find((y) => y.taxYear === 2025)!;
    expect(ty2025.contributedYtd).toBe(1000);

    // 50/30/20 savings decomposition for Nov 2026 ($1500 Roth + $400 Brokerage without double counting checking transfer)
    const novFlows = computePeriodInvestmentFlows({
      periodPrefix: "2026-11",
      accounts: [checkingAcc, rothAcc, brokAcc],
      transactions: bankTxs,
      investmentTransactions: invTxs,
    });
    expect(novFlows.rothAmount).toBe(1500);
    expect(novFlows.brokerageAmount).toBe(400);

    const splitNov = computeNeedsWantsSavings({
      income: 6000,
      categoryTotals: [
        { category: "Housing", spent: 2000 },
        { category: "Dining", spent: 1000 },
      ],
      periodInvestmentFlows: novFlows,
    });
    expect(splitNov.savingsAmount).toBe(3000);
    expect(splitNov.rothSavedAmount).toBe(1500);
    expect(splitNov.brokerageSavedAmount).toBe(400);

    // Uninvested Roth cash smart alert triggers cleanly
    const alerts = computeSmartAlerts({
      transactions: bankTxs,
      selectedMonth: "2026-11",
      categoryBreakdown: [],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend: {
        liquidCash: 4500,
        checkingCash: 4500,
        savingsCash: 0,
        creditCardDebt: 0,
        upcomingBills30d: 0,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: 4500,
        checkingSafeToSpend: 4500,
      },
      investmentInsights: insights,
      hasAccounts: true,
    });
    expect(alerts.some((a) => a.kind === "uninvested_roth_cash")).toBe(true);

    // Compound growth simulator progression
    const proj = projectCompoundGrowth({
      currentBalance: 7235.49,
      monthlyContribution: 625,
      annualReturnPct: 8,
      years: 20,
      startYear: 2026,
    });
    expect(proj.length).toBe(21);
    expect(proj[0].balance).toBeCloseTo(7235.49, 2);
    expect(proj[20].earnings).toBeGreaterThan(proj[20].principal);
  });

  it("persists and backs up rothSettings and investment_transactions tax-year overrides cleanly", async () => {
    const dbClient = createClient({ url: ":memory:" });
    resetDbForTests(dbClient);
    const db = await getDb();
    await seedDemoData();

    await db.execute({
      sql: `
        INSERT INTO accounts (id, item_id, plaid_account_id, name, mask, type, subtype, current_balance, updated_at)
        VALUES ('acc_fid_roth', 'item_demo_cently', 'plaid_fid_roth', 'ROTH IRA', '7571', 'investment', 'roth', 7235.49, ?)
      `,
      args: [Date.now()],
    });
    await db.execute({
      sql: `
        INSERT INTO investment_transactions (
          id, account_id, plaid_investment_transaction_id, name, date, type, subtype,
          quantity, price, amount, tax_year, source, created_at
        )
        VALUES
          ('itx_plaid_1', 'acc_fid_roth', 'ptx_1', 'Prior Year Roth Contribution', '2026-03-01', 'cash', 'contribution', 0, 0, -1200, 2025, 'plaid', ?),
          ('itx_man_1', 'acc_fid_roth', NULL, 'Manual Roth Deposit', '2026-11-10', 'cash', 'contribution', 0, 0, -500, 2026, 'manual', ?)
      `,
      args: [Date.now(), Date.now()],
    });
    await db.execute({
      sql: `
        INSERT INTO roth_settings (id, is_catch_up_50, prior_contributions_basis, expected_return_pct, years_to_retirement, updated_at)
        VALUES ('default', 1, 3500, 9.5, 22, ?)
      `,
      args: [Date.now()],
    });

    const payload = await loadDashboardPayload();
    expect(payload.rothSettings?.isCatchUp50).toBe(true);
    expect(payload.rothSettings?.priorContributionsBasis).toBe(3500);
    expect(payload.investmentInsights?.hasRothAccount).toBe(true);
    expect(payload.investmentInsights?.rothTrackedContributions).toBe(1700);
    expect(payload.investmentInsights?.rothPrincipalBasis).toBe(5200);

    const backup = await exportCentlyBackup(db);
    expect(backup.rothSettings?.expectedReturnPct).toBe(9.5);
    expect(backup.manualInvestmentTransactions?.length).toBe(1);
    expect(backup.investmentTaxYearOverrides?.length).toBe(1);

    // Restore into a fresh DB (simulating Plaid re-sync before restore)
    const db2Client = createClient({ url: ":memory:" });
    resetDbForTests(db2Client);
    const db2 = await getDb();
    await db2.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_fid', 'pfid', 'Fidelity', 'enc', 'active', 0, ?)",
      args: [Date.now()],
    });
    await db2.execute({
      sql: "INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, updated_at) VALUES ('acc_fid_roth', 'item_fid', 'plaid_fid_roth', 'ROTH IRA', 'investment', 'roth', 7235.49, ?)",
      args: [Date.now()],
    });
    await db2.execute({
      sql: "INSERT INTO investment_transactions (id, account_id, plaid_investment_transaction_id, name, date, type, subtype, amount, tax_year, source, created_at) VALUES ('itx_plaid_1', 'acc_fid_roth', 'ptx_1', 'Prior Year Roth Contribution', '2026-03-01', 'cash', 'contribution', -1200, NULL, 'plaid', ?)",
      args: [Date.now()],
    });

    await restoreCentlyBackup(db2, backup);
    const restored = await loadDashboardPayload();
    expect(restored.rothSettings?.isCatchUp50).toBe(true);
    expect(restored.rothSettings?.priorContributionsBasis).toBe(3500);
    expect(restored.investmentTransactions?.find((t) => t.id === "itx_plaid_1")?.taxYear).toBe(2025);
    expect(restored.investmentTransactions?.some((t) => t.id === "itx_man_1")).toBe(true);
  });

  it("computes Credit Health utilization, paydown targets, statement shortfall, and annual card fee audit", () => {
    const accounts: AccountRecord[] = [
      {
        id: "chk",
        itemId: "i1",
        institutionName: "Wells Fargo",
        plaidAccountId: null,
        name: "Checking",
        officialName: null,
        mask: "1100",
        type: "depository",
        subtype: "checking",
        currentBalance: 1200,
        availableBalance: 1200,
        limitAmount: null,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 1,
      },
      {
        id: "cc1",
        itemId: "i1",
        institutionName: "Chase",
        plaidAccountId: null,
        name: "Sapphire",
        officialName: null,
        mask: "4422",
        type: "credit",
        subtype: "credit card",
        currentBalance: 2000,
        availableBalance: null,
        limitAmount: 5000,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 1,
      },
    ];

    const txs: TransactionRecord[] = [
      makeTx({
        id: "fee1",
        accountId: "cc1",
        date: "2026-09-15",
        name: "CHASE SAPPHIRE ANNUAL FEE",
        amount: 95,
        category: "Fees & Interest",
      }),
      makeTx({
        id: "late1",
        accountId: "cc1",
        date: "2026-10-01",
        name: "INTEREST CHARGE",
        amount: 22,
        category: "Fees & Interest",
      }),
      makeTx({
        id: "dine1",
        accountId: "cc1",
        date: "2026-10-15",
        name: "Bistro",
        amount: 400,
        category: "Dining",
      }),
    ];

    const health = computeCreditHealth({
      accounts,
      liabilities: [
        {
          accountId: "cc1",
          apr: 24.99,
          minimumPayment: 55,
          nextDueDate: "2026-12-10",
          lastStatementBalance: 1650,
        },
      ],
      transactions: txs,
      todayIso: "2026-11-20",
    })!;

    expect(health.overallUtilizationPct).toBe(40);
    expect(health.utilizationTier).toBe("high");
    expect(health.payDownTo30Pct).toBe(500);
    expect(health.payDownTo10Pct).toBe(1500);
    expect(health.statementShortfall).toBe(450); // $1650 statement - $1200 checking
    expect(health.trailingAnnualFeesTotal).toBe(95);
    expect(health.cards[0].annualSpend12m).toBe(517);

    const alerts = computeSmartAlerts({
      transactions: txs,
      selectedMonth: "2026-11",
      categoryBreakdown: [],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend: {
        liquidCash: 1200,
        checkingCash: 1200,
        savingsCash: 0,
        creditCardDebt: 2000,
        upcomingBills30d: 0,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: -800,
        checkingSafeToSpend: -800,
      },
      creditHealth: health,
      hasAccounts: true,
    });
    expect(alerts.some((a) => a.kind === "credit_util")).toBe(true);
    expect(alerts.some((a) => a.kind === "statement_shortfall")).toBe(true);
  });

  it("computes Tax Prep (1099 taxable vs Roth + #tags), unbudgeted Spending Anomalies, and FIRE targets", () => {
    const accounts: AccountRecord[] = [
      {
        id: "acc_roth",
        itemId: "i_fid",
        institutionName: "Fidelity",
        plaidAccountId: null,
        name: "ROTH IRA",
        officialName: null,
        mask: "7571",
        type: "investment",
        subtype: "roth",
        currentBalance: 7235.49,
        availableBalance: null,
        limitAmount: null,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 1,
      },
      {
        id: "acc_brok",
        itemId: "i_fid",
        institutionName: "Fidelity",
        plaidAccountId: null,
        name: "Individual",
        officialName: null,
        mask: "7944",
        type: "investment",
        subtype: "brokerage",
        currentBalance: 12764.51,
        availableBalance: null,
        limitAmount: null,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 1,
      },
    ];

    const txs: TransactionRecord[] = [
      // Trailing 3 months Dining baseline: Aug $100, Sep $100, Oct $100 -> Nov $300 (+200% anomaly!)
      makeTx({ id: "d_aug", date: "2026-08-05", amount: 100, category: "Dining" }),
      makeTx({ id: "d_sep", date: "2026-09-05", amount: 100, category: "Dining" }),
      makeTx({ id: "d_oct", date: "2026-10-05", amount: 100, category: "Dining" }),
      makeTx({ id: "d_nov", date: "2026-11-10", amount: 300, category: "Dining" }),
      // Tagged tax expenses
      makeTx({
        id: "tax_1",
        date: "2026-10-15",
        name: "Red Cross",
        amount: 250,
        category: "Personal",
        tags: ["charity", "tax"],
      }),
      makeTx({
        id: "tax_2",
        date: "2026-11-01",
        name: "Figma Pro",
        amount: 144,
        category: "Subscriptions",
        tags: ["business"],
      }),
    ];

    const invTxs: InvestmentTransactionRecord[] = [
      {
        id: "it_roth_div",
        accountId: "acc_roth",
        accountName: "ROTH IRA",
        accountSubtype: "roth",
        plaidInvestmentTransactionId: null,
        securityId: null,
        ticker: "FXAIX",
        name: "FXAIX Dividend",
        date: "2026-10-01",
        type: "cash",
        subtype: "dividend",
        quantity: 0,
        price: 0,
        amount: -80,
        fees: null,
        isoCurrencyCode: "USD",
        taxYear: null,
        source: "plaid",
      },
      {
        id: "it_brok_div",
        accountId: "acc_brok",
        accountName: "Individual",
        accountSubtype: "brokerage",
        plaidInvestmentTransactionId: null,
        securityId: null,
        ticker: "VTI",
        name: "VTI Dividend",
        date: "2026-09-25",
        type: "cash",
        subtype: "dividend",
        quantity: 0,
        price: 0,
        amount: -120,
        fees: null,
        isoCurrencyCode: "USD",
        taxYear: null,
        source: "plaid",
      },
      {
        id: "it_brok_sell",
        accountId: "acc_brok",
        accountName: "Individual",
        accountSubtype: "brokerage",
        plaidInvestmentTransactionId: null,
        securityId: null,
        ticker: "VTI",
        name: "Sell VTI",
        date: "2026-10-20",
        type: "sell",
        subtype: "sell",
        quantity: -2,
        price: 250,
        amount: -500,
        fees: 0,
        isoCurrencyCode: "USD",
        taxYear: null,
        source: "plaid",
      },
    ];

    const taxSummaries = computeTaxPrepSummaries({
      accounts,
      transactions: txs,
      investmentTransactions: invTxs,
      todayIso: "2026-11-20",
    });
    const ty2026 = taxSummaries.find((t) => t.taxYear === 2026)!;
    expect(ty2026.taxableDividendsYtd).toBe(120);
    expect(ty2026.taxFreeDividendsYtd).toBe(80);
    expect(ty2026.taxableRealizedProceedsYtd).toBe(500);
    expect(ty2026.totalTaggedDeductibles).toBe(394); // $250 (deduped across charity+tax) + $144
    expect(ty2026.taxTags.some((t) => t.tag === "charity" && t.totalAmount === 250)).toBe(true);

    const analytics = computeAnalytics({
      transactions: txs,
      accounts,
      budgets: [],
      requestedMonth: "2026-11",
    });
    const anomalies = computeSpendingAnomalies({
      transactions: txs,
      selectedMonth: "2026-11",
      categoryBreakdown: analytics.categoryBreakdown,
    });
    expect(anomalies.length).toBe(1);
    expect(anomalies[0].category).toBe("Dining");
    expect(anomalies[0].pctAboveAvg).toBe(200);

    const fire = computeFireProgress({
      netWorth: {
        liquidCash: 30000,
        investments: 20000,
        manualAssets: 0,
        creditDebt: 0,
        loans: 0,
        manualLiabilities: 0,
        totalAssets: 50000,
        totalLiabilities: 0,
        netWorth: 50000,
      },
      emergencyRunway: {
        liquidCash: 30000,
        avgMonthlySpend: 2000,
        avgMonthlyNeeds: 1200,
        monthsTotalRunway: 15,
        monthsEssentialsRunway: 25,
        targetMonths: 6,
        targetAmount6Mo: 12000,
        surplusOrGap6Mo: 18000,
        monthsSampled: 3,
        tier: "strong",
      },
      monthlyHistory: [
        { month: "2026-09", label: "Sep", shortLabel: "Sep", income: 4500, spending: 2000, net: 2500, savingsRate: 55.6, transactionCount: 2 },
        { month: "2026-10", label: "Oct", shortLabel: "Oct", income: 4500, spending: 2000, net: 2500, savingsRate: 55.6, transactionCount: 2 },
      ],
      todayYm: "2026-11",
    })!;
    expect(fire.leanFiTarget).toBe(1200 * 12 * 25);
    expect(fire.fullFiTarget).toBe(2000 * 12 * 25);
    expect(fire.estimatedYearsToFullFi).toBeGreaterThan(0);
  });

  it("nets Shared IOUs in analytics/budgets, matches Zelle paybacks, survives restore, and runs What-If simulator", async () => {
    const dbClient = createClient({ url: ":memory:" });
    resetDbForTests(dbClient);
    const db = await getDb();
    await seedDemoData();

    const now = Date.now();
    await db.execute({
      sql: `
        INSERT INTO transactions (
          id, account_id, date, name, merchant_name, normalized_merchant, amount,
          category, pending, is_transfer, is_excluded, source, created_at, updated_at
        )
        VALUES
          ('tx_airbnb', 'acc_demo_checking', '2026-11-10', 'AIRBNB GROUP TRIP', 'Airbnb', 'airbnb', 400, 'Travel', 0, 0, 0, 'manual', ?, ?),
          ('tx_zelle_bryan', 'acc_demo_checking', '2026-11-12', 'ZELLE FROM BRYAN', 'Zelle from Bryan', 'zelle from bryan', -200, 'Income', 0, 0, 0, 'manual', ?, ?)
      `,
      args: [now, now, now, now],
    });
    await db.execute({
      sql: `
        INSERT INTO shared_ious (
          id, transaction_id, owed_amount, person_name, status, settled_tx_id, notes, created_at, updated_at
        )
        VALUES ('iou_1', 'tx_airbnb', 200, 'Bryan', 'open', NULL, 'Half of Airbnb', ?, ?)
      `,
      args: [now, now],
    });

    const payload = await loadDashboardPayload("2026-11");
    const airbnbTx = payload.transactions.find((t) => t.id === "tx_airbnb")!;
    expect(airbnbTx.iou?.owedAmount).toBe(200);
    expect(getEffectiveExpenseAmount(airbnbTx)).toBe(200);

    // Budget contributors reflect only user's $200 share
    const travelContributors = getBudgetCategoryContributors(
      payload.transactions,
      "2026-11",
      "Travel"
    );
    const airbnbItem = travelContributors.find((c) => c.transactionId === "tx_airbnb")!;
    expect(airbnbItem.amount).toBe(200);

    // Suggested Zelle payback match appears on Open IOU
    const iouSummary = computeSharedIousSummary(payload.transactions, [
      {
        id: "iou_1",
        transactionId: "tx_airbnb",
        owedAmount: 200,
        personName: "Bryan",
        status: "open",
        settledTxId: null,
        notes: "Half of Airbnb",
        createdAt: now,
        updatedAt: now,
      },
    ]);
    expect(iouSummary[0].suggestedMatches.some((m) => m.transactionId === "tx_zelle_bryan")).toBe(
      true
    );

    // What-If Simulator accurately computes Before -> After delta
    const sim = simulateWhatIfScenario({
      oneTimeExpense: 1500,
      monthlyIncomeDelta: 500,
      monthlySpendDelta: 300,
      monthlySpendBucket: "wants",
      safeToSpend: payload.safeToSpend,
      emergencyRunway: payload.emergencyRunway,
      needsWantsSavings: payload.needsWantsSavings,
      monthlyHistory: payload.monthlyHistory,
      transactions: payload.transactions,
      recurringExpenses: payload.recurringExpenses,
      recurringIncome: payload.recurringIncome,
      liabilities: payload.liabilities,
      accounts: payload.accounts,
      todayIso: "2026-11-15",
    });
    expect(sim.afterSafeToSpend).toBeCloseTo(sim.beforeSafeToSpend - 1500, 2);
    expect(sim.monthlyCashFlowDelta).toBe(200);
    expect(sim.afterEmergencyMonths).toBeLessThanOrEqual(sim.beforeEmergencyMonths);

    // JSON Backup & Restore preserves shared_ious
    const backup = await exportCentlyBackup(db);
    expect(backup.sharedIous?.length).toBe(1);

    const db2Client = createClient({ url: ":memory:" });
    resetDbForTests(db2Client);
    await getDb();
    await seedDemoData();
    await restoreCentlyBackup(await getDb(), backup);
    const restoredPayload = await loadDashboardPayload("2026-11");
    expect(restoredPayload.sharedIous?.length).toBe(1);
    expect(restoredPayload.sharedIous?.[0].owedAmount).toBe(200);
  });

  it("simulates What-If payment methods, paycheck timing delay, installment APR, lost interest, and verdict", () => {
    const accounts: AccountRecord[] = [
      {
        id: "chk",
        itemId: "i1",
        institutionName: "Wells Fargo",
        plaidAccountId: null,
        name: "Checking",
        officialName: null,
        mask: "1100",
        type: "depository",
        subtype: "checking",
        currentBalance: 1800,
        availableBalance: 1800,
        limitAmount: null,
        isoCurrencyCode: "USD",
        hidden: false,
        updatedAt: 1,
      },
      {
        id: "hysa",
        itemId: "i1",
        institutionName: "Ally",
        plaidAccountId: null,
        name: "High Yield Savings",
        officialName: null,
        mask: "2200",
        type: "depository",
        subtype: "savings",
        currentBalance: 20000,
        availableBalance: 20000,
        limitAmount: null,
        isoCurrencyCode: "USD",
        apy: 4.5,
        hidden: false,
        updatedAt: 1,
      },
    ];

    const recurringIncome = [
      {
        merchantKey: "payroll",
        merchantName: "Payroll",
        category: "Income",
        direction: "income" as const,
        cadence: "biweekly" as const,
        lastAmount: 2500,
        previousAmount: 2500,
        averageAmount: 2500,
        monthlyEquivalent: 5416,
        annualEquivalent: 65000,
        lastDate: "2026-11-06",
        nextExpectedDate: "2026-11-20",
        daysUntilNext: 5,
        occurrences: 4,
        priceChangeAmount: 0,
        priceChangePct: 0,
        status: "active" as const,
        accountName: "Checking",
      },
    ];

    const baseInput = {
      oneTimeExpense: 2200,
      monthlyIncomeDelta: 0,
      monthlySpendDelta: 0,
      monthlySpendBucket: "wants" as const,
      safeToSpend: {
        liquidCash: 21800,
        checkingCash: 1800,
        savingsCash: 20000,
        creditCardDebt: 0,
        upcomingBills30d: 0,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: 21800,
        checkingSafeToSpend: 1800,
      },
      emergencyRunway: {
        liquidCash: 21800,
        avgMonthlySpend: 3500,
        avgMonthlyNeeds: 2200,
        monthsTotalRunway: 6.2,
        monthsEssentialsRunway: 9.9,
        targetMonths: 6,
        targetAmount6Mo: 21000,
        surplusOrGap6Mo: 800,
        monthsSampled: 3,
        tier: "strong" as const,
      },
      needsWantsSavings: {
        income: 5400,
        needsAmount: 2200,
        wantsAmount: 1200,
        investedAmount: 0,
        cashSavedAmount: 2000,
        savingsAmount: 2000,
        needsPct: 40.7,
        wantsPct: 22.2,
        savingsPct: 37.0,
        needsCategories: [],
        wantsCategories: [],
      },
      monthlyHistory: [
        { month: "2026-09", label: "Sep", shortLabel: "Sep", income: 5400, spending: 3400, net: 2000, savingsRate: 37, transactionCount: 4 },
        { month: "2026-10", label: "Oct", shortLabel: "Oct", income: 5400, spending: 3400, net: 2000, savingsRate: 37, transactionCount: 4 },
      ],
      transactions: [],
      recurringExpenses: [],
      recurringIncome,
      accounts,
      todayIso: "2026-11-15",
    };

    // 1. Checking alone is -$400 before Nov 20 paycheck, BUT $20k HYSA easily covers it -> verdict stays comfortable with $400 transfer guidance!
    const chkToday = simulateWhatIfScenario({ ...baseInput, paymentMethod: "checking" });
    expect(chkToday.verdict).toBe("comfortable");
    expect(chkToday.checkingTransferNeeded).toBe(400);
    expect(chkToday.afterRunwayMinChecking).toBe(-400);
    expect(chkToday.nextPaycheckDate).toBe("2026-11-20");
    expect(chkToday.nextPaycheckAmount).toBe(2500);
    expect(chkToday.waitRunwayMinChecking).toBeGreaterThan(0);
    expect(chkToday.comparisonPoints.length).toBe(31);
    expect(chkToday.recoveryMonths).toBeCloseTo(1.1, 1);

    // Truly risky only when even combined Checking + Savings cannot cover it
    const trulyRisky = simulateWhatIfScenario({
      ...baseInput,
      safeToSpend: {
        ...baseInput.safeToSpend,
        liquidCash: 1800,
        savingsCash: 0,
        safeToSpend: 1800,
      },
      emergencyRunway: {
        ...baseInput.emergencyRunway,
        liquidCash: 1800,
        monthsTotalRunway: 0.5,
      },
      paymentMethod: "checking",
    });
    expect(trulyRisky.verdict).toBe("risky");
    expect(trulyRisky.checkingTransferNeeded).toBe(0);

    const chkWait = simulateWhatIfScenario({
      ...baseInput,
      paymentMethod: "checking",
      delayUntilNextPaycheck: true,
    });
    expect(chkWait.afterRunwayMinChecking).toBeGreaterThan(0);
    expect(chkWait.checkingTransferNeeded).toBe(0);

    // 2. HYSA keeps Checking untouched, deducts lost 4.5% annual interest ($99)
    const fromSavings = simulateWhatIfScenario({ ...baseInput, paymentMethod: "savings" });
    expect(fromSavings.afterCheckingSafeToSpend).toBe(1800);
    expect(fromSavings.afterRunwayMinChecking).toBe(1800);
    expect(fromSavings.lostAnnualInterest).toBe(99);
    expect(fromSavings.verdict).toBe("comfortable");

    // 3. Monthly Installments spreads cost cleanly across 12 months at 12% APR
    const financed = simulateWhatIfScenario({
      ...baseInput,
      paymentMethod: "installments",
      installmentMonths: 12,
      installmentApr: 12,
    });
    expect(financed.effectiveMonthlyPaymentAdded).toBeGreaterThan(190);
    expect(financed.effectiveMonthlyPaymentAdded).toBeLessThan(200);
    expect(financed.totalInterestCost).toBeGreaterThan(100);
    expect(financed.verdict).toBe("comfortable");
  });

  it("reconciles Money In and Money Out breakdowns with computeAnalytics including splits, offsets, IOUs, and transfer exclusions", () => {
    const txs: TransactionRecord[] = [
      // Payroll + Interest + Zelle inflow
      makeTx({
        id: "inc_pay",
        date: "2026-07-15",
        name: "GUSTO PAYROLL",
        amount: -6500,
        category: "Income",
      }),
      makeTx({
        id: "inc_int",
        date: "2026-07-31",
        name: "INTEREST PAID",
        amount: -18.73,
        category: "Income",
        plaidDetailedCategory: "INCOME_INTEREST_EARNED",
      }),
      makeTx({
        id: "inc_zelle",
        date: "2026-07-20",
        name: "Zelle from Friend",
        amount: -1000,
        category: "Income",
      }),
      // Excluded transfer + excluded expense + refund offset (should NOT inflate Income)
      makeTx({
        id: "xfer_cc",
        date: "2026-07-18",
        name: "CHASE CREDIT CRD EPAY",
        amount: 2000,
        isTransfer: true,
        category: "Transfer",
      }),
      makeTx({
        id: "exp_excl",
        date: "2026-07-19",
        name: "Excluded Item",
        amount: 500,
        isExcluded: true,
        category: "Shopping",
      }),
      makeTx({
        id: "offset_retail",
        date: "2026-07-22",
        name: "ZARA REFUND",
        amount: -120,
        category: "Income",
        offsetCategory: "Shopping",
      }),
      // Regular expense + IOU expense + split expense
      makeTx({
        id: "exp_shop",
        date: "2026-07-10",
        name: "Zara",
        amount: 400,
        category: "Shopping",
      }),
      makeTx({
        id: "exp_dinner_iou",
        date: "2026-07-12",
        name: "Sushi Dinner",
        amount: 300,
        category: "Dining",
        iou: {
          id: "iou_dinner",
          personName: "Sam",
          owedAmount: 150,
          status: "open",
          settledTxId: null,
          notes: null,
        },
      }),
      makeTx({
        id: "exp_split",
        date: "2026-07-25",
        name: "Target",
        amount: 160,
        category: "Shopping",
        splits: [
          {
            id: "sp_1",
            transactionId: "exp_split",
            category: "Groceries",
            amount: 100,
            notes: "Food",
          },
          {
            id: "sp_2",
            transactionId: "exp_split",
            category: "Shopping",
            amount: 60,
            notes: "Home",
          },
        ],
      }),
    ];

    const analytics = computeAnalytics({
      transactions: txs,
      accounts: [],
      budgets: [],
      requestedMonth: "2026-07",
    });

    const incomeBd = getMonthCashFlowBreakdown(txs, "2026-07", "income");
    const spendingBd = getMonthCashFlowBreakdown(txs, "2026-07", "spending");

    // Exact penny reconciliation with KPI card totals
    expect(incomeBd.total).toBeCloseTo(analytics.currentMonth.income, 2);
    expect(incomeBd.total).toBe(7518.73);
    expect(incomeBd.groups.map((g) => g.label)).toEqual([
      "Payroll & Salary",
      "Zelle / P2P Received",
      "Interest & Dividends",
    ]);

    expect(spendingBd.total).toBeCloseTo(analytics.currentMonth.spending, 2);
    // 400 + (300 - 150 IOU) + 160 - 120 refund offset = 590
    expect(spendingBd.total).toBe(590);
    expect(spendingBd.groups.find((g) => g.label === "Shopping")?.amount).toBe(340);
    expect(spendingBd.groups.find((g) => g.label === "Dining")?.amount).toBe(150);
    expect(spendingBd.groups.find((g) => g.label === "Groceries")?.amount).toBe(100);

    // Budget contributor helper stays in parity with extracted Shopping lines
    const shopContribs = getBudgetCategoryContributors(txs, "2026-07", "Shopping");
    expect(shopContribs).toHaveLength(3);
    expect(shopContribs.reduce((s, c) => s + c.amount, 0)).toBe(340);
  });

  it("canonicalizes Launch Servicing ACH variants, auto-syncs manual liabilities from bank payments, syncs linked goals, and survives backup restore", async () => {
    // 1. Both merchant formats collapse to clean "Launch Servicing" key/display
    expect(normalizeMerchant("LAUNCH SERVICING")).toEqual({
      key: "launch servicing",
      display: "Launch Servicing",
    });
    expect(
      normalizeMerchant("Launch Servicing Acct Paymt 261224 Xxxxx3000 Yasin Khan")
    ).toEqual({
      key: "launch servicing",
      display: "Launch Servicing",
    });

    // 2. Pure auto-sync & linked debt goal progression math
    const rawIsa = {
      id: "masset_isa",
      name: "ISA Loan",
      kind: "liability" as const,
      subtype: "student_loan" as const,
      balance: 7055.22,
      baseBalance: 7055.22,
      paymentMatch: "launch servicing",
      balanceAsOfDate: "2026-12-20",
      notes: "0% APR",
      updatedAt: 1,
    };
    const sampleTxs: TransactionRecord[] = [
      // Prior payment before anchor date -> ignored (already reflected in $7,055.22)
      makeTx({
        id: "tx_nov",
        date: "2026-11-27",
        name: "Launch Servicing",
        amount: 687.54,
        category: "Loans & Debt",
      }),
      // Dec 28 posted payment after anchor date -> subtracts $687.54!
      makeTx({
        id: "tx_dec",
        date: "2026-12-28",
        name: "Launch Servicing Acct Paymt 261224 Xxxxx3000 Yasin Khan",
        amount: 687.54,
        category: "Loans & Debt",
      }),
      // Pending future payment -> ignored until posted
      {
        ...makeTx({
          id: "tx_pend",
          date: "2027-01-27",
          name: "Launch Servicing Acct Paymt",
          amount: 687.54,
          category: "Loans & Debt",
        }),
        pending: true,
      },
    ];

    const syncedAssets = computeManualAssetsWithSync([rawIsa], sampleTxs);
    expect(syncedAssets[0]?.balance).toBe(6367.68);
    expect(syncedAssets[0]?.baseBalance).toBe(7055.22);
    expect(syncedAssets[0]?.autoSyncedPaid).toBe(687.54);
    expect(syncedAssets[0]?.autoSyncedCount).toBe(1);

    const syncedGoals = computeGoalsProgress(
      [
        {
          id: "goal_isa",
          name: "ISA Loan",
          type: "debt_payoff",
          targetAmount: 22372,
          currentAmount: 15316.78,
          monthlyContribution: 687.54,
          targetDate: null,
          linkedAccountId: null,
          linkedManualAssetId: "masset_isa",
          color: "#f59e0b",
          notes: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      [],
      "2026-12-31",
      syncedAssets
    );
    expect(syncedGoals[0]?.effectiveCurrentAmount).toBe(16004.32);
    expect(syncedGoals[0]?.remainingAmount).toBe(6367.68);
    expect(syncedGoals[0]?.syncSourceLabel).toBe("ISA Loan (Auto)");

    // 3. Full SQLite + loadDashboardPayload + Backup/Restore round-trip
    const c1 = createClient({ url: ":memory:" });
    resetDbForTests(c1);
    const db1 = await getDb();
    const now = Date.now();
    await db1.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, is_demo, created_at) VALUES ('item_wf', 'wf_1', 'Wells Fargo', 'enc', 0, ?)",
      args: [now],
    });
    await db1.execute({
      sql: "INSERT INTO accounts (id, item_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_sav', 'item_wf', 'Platinum Savings', 'depository', 'savings', 10000, 'USD', 0, ?)",
      args: [now],
    });
    await db1.execute({
      sql: `
        INSERT INTO transactions (
          id, account_id, date, name, merchant_name, normalized_merchant, amount, iso_currency_code,
          category, pending, is_transfer, is_excluded, source, created_at, updated_at
        ) VALUES ('tx_launch_dec', 'acc_sav', '2026-12-28', 'Launch Servicing Acct Paymt 261224 Xxxxx3000 Yasin Khan', 'Launch Servicing', 'launch servicing', 687.54, 'USD', 'Loans & Debt', 0, 0, 0, 'plaid', ?, ?)
      `,
      args: [now, now],
    });
    await db1.execute({
      sql: `
        INSERT INTO manual_assets (id, name, kind, subtype, balance, payment_match, balance_as_of_date, notes, updated_at)
        VALUES ('masset_isa', 'ISA Loan', 'liability', 'student_loan', 7055.22, 'launch servicing', '2026-12-20', '0% APR', ?)
      `,
      args: [now],
    });
    await db1.execute({
      sql: `
        INSERT INTO financial_goals (id, name, type, target_amount, current_amount, monthly_contribution, linked_account_id, linked_manual_asset_id, color, created_at, updated_at)
        VALUES ('goal_isa', 'ISA Loan', 'debt_payoff', 22372, 15316.78, 687.54, NULL, 'masset_isa', '#f59e0b', ?, ?)
      `,
      args: [now, now],
    });

    const dash = await loadDashboardPayload("2026-12", { readOnly: true });
    expect(dash.manualAssets[0]?.balance).toBe(6367.68);
    expect(dash.netWorth.manualLiabilities).toBe(6367.68);
    expect(dash.goals[0]?.remainingAmount).toBe(6367.68);
    expect(dash.goals[0]?.syncSourceLabel).toBe("ISA Loan (Auto)");

    const backup = await exportCentlyBackup(db1);
    expect(backup.manualAssets[0]?.balance).toBe(7055.22);
    expect(backup.manualAssets[0]?.paymentMatch).toBe("launch servicing");
    expect(backup.manualAssets[0]?.balanceAsOfDate).toBe("2026-12-20");
    expect(backup.goals[0]?.linkedManualAssetId).toBe("masset_isa");

    const c2 = createClient({ url: ":memory:" });
    resetDbForTests(c2);
    await getDb();
    await db1.execute("SELECT 1");
    await restoreCentlyBackup(await getDb(), backup);
    const db2 = await getDb();
    await db2.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, is_demo, created_at) VALUES ('item_wf', 'wf_1', 'Wells Fargo', 'enc', 0, ?)",
      args: [now],
    });
    await db2.execute({
      sql: "INSERT INTO accounts (id, item_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_sav', 'item_wf', 'Platinum Savings', 'depository', 'savings', 10000, 'USD', 0, ?)",
      args: [now],
    });
    await db2.execute({
      sql: `
        INSERT INTO transactions (
          id, account_id, date, name, merchant_name, normalized_merchant, amount, iso_currency_code,
          category, pending, is_transfer, is_excluded, source, created_at, updated_at
        ) VALUES ('tx_launch_dec', 'acc_sav', '2026-12-28', 'Launch Servicing Acct Paymt 261224 Xxxxx3000 Yasin Khan', 'Launch Servicing', 'launch servicing', 687.54, 'USD', 'Loans & Debt', 0, 0, 0, 'plaid', ?, ?)
      `,
      args: [now, now],
    });

    const dashRestored = await loadDashboardPayload("2026-12", { readOnly: true });
    expect(dashRestored.manualAssets[0]?.balance).toBe(6367.68);
    expect(dashRestored.goals[0]?.remainingAmount).toBe(6367.68);
    expect(dashRestored.goals[0]?.linkedManualAssetId).toBe("masset_isa");
  });

  const makeTestDepository = (
    id: string,
    name: string,
    subtype: string,
    currentBalance: number
  ) => ({
    id,
    itemId: `item_${id}`,
    institutionName: "Test Bank",
    plaidAccountId: `plaid_${id}`,
    name,
    officialName: null,
    mask: null,
    type: "depository" as const,
    subtype,
    currentBalance,
    availableBalance: currentBalance,
    limitAmount: null,
    isoCurrencyCode: "USD",
    apy: null,
    hidden: false,
    updatedAt: 1,
  });

  it("unlocks current calendar month and year on rollover without defaulting to empty zero screen", () => {
    const chk = makeTestDepository("acc_chk", "Checking", "checking", 5000);
    const txs = [
      makeTx({ id: "tx_nov", date: "2026-11-15", amount: 120, name: "Trader Joe's", category: "Groceries" }),
      makeTx({ id: "tx_dec_inc", date: "2026-12-18", amount: -3200, name: "Payroll", category: "Income" }),
      makeTx({ id: "tx_dec_sp", date: "2026-12-20", amount: 250, name: "Utility", category: "Utilities" }),
    ];

    // Default (no includeCurrentMonth): keeps Dec as newest without Jan 2027
    const defaultAnalytics = computeAnalytics({
      transactions: txs,
      accounts: [chk],
      budgets: [],
      referenceDateIso: "2027-01-01",
    });
    expect(defaultAnalytics.availableMonths).toEqual(["2026-12", "2026-11"]);
    expect(defaultAnalytics.selectedMonth).toBe("2026-12");

    // Opt-in rollover: includes 2027-01 in availableMonths while keeping Dec 2026 as default
    const rolledDefault = computeAnalytics({
      transactions: txs,
      accounts: [chk],
      budgets: [],
      referenceDateIso: "2027-01-01",
      includeCurrentMonth: true,
    });
    expect(rolledDefault.availableMonths).toEqual(["2027-01", "2026-12", "2026-11"]);
    expect(rolledDefault.selectedMonth).toBe("2026-12");
    expect(rolledDefault.monthlyHistory.map((m) => m.month)).toEqual(["2026-11", "2026-12"]);

    // Stepping into Jan 2027 explicitly works cleanly
    const janSelected = computeAnalytics({
      transactions: txs,
      accounts: [chk],
      budgets: [],
      requestedMonth: "2027-01",
      referenceDateIso: "2027-01-01",
      includeCurrentMonth: true,
    });
    expect(janSelected.selectedMonth).toBe("2027-01");
    expect(janSelected.currentMonth.income).toBe(0);
    expect(janSelected.currentMonth.spending).toBe(0);
    expect(janSelected.currentMonth.transactionCount).toBe(0);
    expect(janSelected.previousMonth?.month).toBe("2026-12");

    const reports = computeAnnualReports(txs, [], { includeYears: ["2027"] });
    expect(reports.map((r) => r.year)).toEqual(["2027", "2026"]);
    expect(reports[0]?.monthsActive).toBe(0);
    expect(reports[1]?.monthsActive).toBe(2);
  });

  it("detects in-flight transfer lag and newly added pre-existing manual debt jumps", () => {
    const wfSav = makeTestDepository("acc_wf", "Platinum Savings", "savings", 48515);
    const everSav = makeTestDepository("acc_ever", "EverBank Savings", "savings", 3410);
    const baseNetWorth = {
      liquidCash: 51925,
      investments: 7200,
      manualAssets: 0,
      creditDebt: 3305,
      loans: 0,
      manualLiabilities: 6368,
      totalAssets: 59125,
      totalLiabilities: 9673,
      netWorth: 49452,
    };

    const history = [
      { date: "2026-12-01", liquidCash: 56889, investments: 7200, manualAssets: 0, creditDebt: 3729, loans: 0, manualLiabilities: 0, totalAssets: 64089, totalLiabilities: 3729, netWorth: 60360, isEstimated: false },
      { date: "2026-12-20", liquidCash: 56889, investments: 7200, manualAssets: 0, creditDebt: 3305, loans: 0, manualLiabilities: 7055.22, totalAssets: 64089, totalLiabilities: 10360.22, netWorth: 53728.78, isEstimated: false },
      { date: "2026-12-30", liquidCash: 56889, investments: 7200, manualAssets: 0, creditDebt: 3305, loans: 0, manualLiabilities: 6368, totalAssets: 64089, totalLiabilities: 9673, netWorth: 54416, isEstimated: false },
      { date: "2027-01-01", liquidCash: 51925, investments: 7200, manualAssets: 0, creditDebt: 3305, loans: 0, manualLiabilities: 6368, totalAssets: 59125, totalLiabilities: 9673, netWorth: 49452, isEstimated: false },
    ];

    // 1) Snapshot balance drop before ACH transaction posts
    const pendingDrop = computeNetWorthInsights({
      transactions: [],
      accounts: [wfSav, everSav],
      netWorthHistory: history,
      netWorth: baseNetWorth,
      todayIso: "2027-01-01",
    });
    expect(pendingDrop.inFlightKind).toBe("pending_balance_drop");
    expect(pendingDrop.inFlightTransferAmount).toBe(4964);
    expect(pendingDrop.addedManualDebtSinceStart).toBe(7055.22);
    expect(pendingDrop.addedManualDebtBaselineDate).toBe("2026-12-20");

    // 2) Unmatched transfer outflow posted before receiving bank credits it
    const outboundTx = makeTx({
      id: "tx_wf_out",
      accountId: "acc_wf",
      date: "2026-12-31",
      name: "WELLS FARGO IFI|WELLS FARGO I...",
      amount: 5000,
      category: "Transfer",
      isTransfer: true,
    });
    expect(normalizeMerchant("WELLS FARGO IFI|WELLS FARGO I...")).toEqual({
      key: "wells fargo transfer",
      display: "Wells Fargo Transfer",
    });
    expect(
      categorizeTransaction({
        name: "WELLS FARGO IFI|WELLS FARGO I...",
        amount: 5000,
        plaidPrimary: "TRANSFER_OUT",
      }).isTransfer
    ).toBe(true);

    const unmatched = computeNetWorthInsights({
      transactions: [outboundTx],
      accounts: [wfSav, everSav],
      netWorthHistory: history,
      netWorth: baseNetWorth,
      todayIso: "2027-01-01",
    });
    expect(unmatched.inFlightKind).toBe("unmatched_transfer");
    expect(unmatched.inFlightTransferAmount).toBe(5000);

    // 3) Cleared once destination inflow settles and balance returns
    const matchedInflow = makeTx({
      id: "tx_ever_in",
      accountId: "acc_ever",
      date: "2027-01-02",
      name: "ACH DEPOSIT WELLS FARGO",
      amount: -5000,
      category: "Transfer",
      isTransfer: true,
    });
    const clearedHistory = [
      ...history.slice(0, 3),
      { ...history[3], date: "2027-01-02", liquidCash: 56925, totalAssets: 64125, netWorth: 54452 },
    ];
    const cleared = computeNetWorthInsights({
      transactions: [outboundTx, matchedInflow],
      accounts: [wfSav, everSav],
      netWorthHistory: clearedHistory,
      netWorth: { ...baseNetWorth, liquidCash: 56925, totalAssets: 64125, netWorth: 54452 },
      todayIso: "2027-01-02",
    });
    expect(cleared.inFlightTransferAmount).toBe(0);
    expect(cleared.inFlightKind).toBeNull();
  });

  it("auto-decrements recurring paymentsRemaining for payments posted after override update", () => {
    const txs = [
      makeTx({ id: "l1", date: "2026-10-27", name: "Launch Servicing Acct Paymt", merchantName: "Launch Servicing", normalizedMerchant: "launch servicing", amount: 687.54, category: "Loans & Debt" }),
      makeTx({ id: "l2", date: "2026-11-27", name: "Launch Servicing Acct Paymt", merchantName: "Launch Servicing", normalizedMerchant: "launch servicing", amount: 687.54, category: "Loans & Debt" }),
      makeTx({ id: "l3", date: "2026-12-28", name: "Launch Servicing Acct Paymt 261224", merchantName: "Launch Servicing", normalizedMerchant: "launch servicing", amount: 687.54, category: "Loans & Debt" }),
    ];

    const overrides = new Map([
      [
        "expense:launch servicing",
        {
          merchantKey: "expense:launch servicing",
          status: "active" as const,
          customName: "ISA Loan",
          customNextDueDate: "2026-12-27",
          paymentsRemaining: 11,
          updatedAt: Date.UTC(2026, 11, 20, 12, 0, 0),
        },
      ],
    ]);

    const rec = detectRecurringStreams(txs, overrides, "2027-01-01");
    expect(rec.expenses).toHaveLength(1);
    expect(rec.expenses[0]?.merchantName).toBe("ISA Loan");
    expect(rec.expenses[0]?.paymentsRemaining).toBe(10);
    expect(rec.expenses[0]?.nextExpectedDate).toBe("2027-01-27");
    expect(rec.expenses[0]?.effectiveEndDate).toBe("2027-10-27");

    // Final payment reaches 0 remaining and anchors effectiveEndDate to latest payment date
    overrides.set("expense:launch servicing", {
      merchantKey: "expense:launch servicing",
      status: "active",
      customName: "ISA Loan",
      customNextDueDate: "2026-12-27",
      paymentsRemaining: 1,
      updatedAt: Date.UTC(2026, 11, 20, 12, 0, 0),
    });
    const completed = detectRecurringStreams(txs, overrides, "2027-01-01");
    expect(completed.expenses[0]?.paymentsRemaining).toBe(0);
    expect(completed.expenses[0]?.effectiveEndDate).toBe("2026-12-28");
  });

  it("computes Safe HYSA sweep plan and refines Overview statement/transfer/bank-sync alerts", () => {
    const wfSav = {
      ...makeTestDepository("acc_wf", "Platinum Savings", "savings", 48515),
      apy: 0.01,
    };
    const everSav = {
      ...makeTestDepository("acc_ever", "EverBank Performance Savings", "savings", 3410),
      apy: 4.2,
    };
    const chk = {
      ...makeTestDepository("acc_chk", "Everyday Checking", "checking", 1805),
      apy: 0.0,
    };

    const cashYield = computeCashYieldSummary([wfSav, everSav, chk], 4.2);
    const plan1Mo = computeHysaSweepPlan({
      cashYield,
      emergencyRunway: {
        liquidCash: 53730,
        avgMonthlySpend: 6000,
        avgMonthlyNeeds: 4000,
        monthsTotalRunway: 9,
        monthsEssentialsRunway: 13.4,
        targetMonths: 6,
        targetAmount6Mo: 36000,
        surplusOrGap6Mo: 17730,
        monthsSampled: 6,
        tier: "strong",
      },
      safeToSpend: {
        liquidCash: 53730,
        checkingCash: 1805,
        savingsCash: 51925,
        creditCardDebt: 3305,
        upcomingBills30d: 1000,
        monthlyGoalSavings: 688,
        remainingBudgets: 0,
        safeToSpend: 48737,
        checkingSafeToSpend: -3188,
      },
      reserveMonths: 1,
      inFlightTransferAmount: 4964,
    })!;

    expect(plan1Mo.destinationAccountName).toBe("EverBank Performance Savings");
    expect(plan1Mo.destinationApy).toBe(4.2);
    expect(plan1Mo.reserveNeededFromSavings).toBe(4195); // 6000 - 1805 checking
    expect(plan1Mo.safeToMove).toBe(44320); // 48515 - 4195
    expect(plan1Mo.projectedAnnualGain).toBeGreaterThan(1850);
    expect(plan1Mo.inFlightTransferAmount).toBe(4964);

    // Savings covers credit statements -> NO noisy statement_shortfall alert, but shows in-transit + sync error
    const alerts = computeSmartAlerts({
      transactions: [],
      selectedMonth: "2026-12",
      categoryBreakdown: [],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend: {
        liquidCash: 53730,
        checkingCash: 1805,
        savingsCash: 51925,
        creditCardDebt: 3305,
        upcomingBills30d: 1000,
        monthlyGoalSavings: 688,
        remainingBudgets: 0,
        safeToSpend: 48737,
        checkingSafeToSpend: -3188,
      },
      creditHealth: {
        totalCreditBalance: 3305,
        totalCreditLimit: 61000,
        overallUtilizationPct: 5.4,
        utilizationTier: "excellent",
        payDownTo30Pct: 0,
        payDownTo10Pct: 0,
        checkingAvailable: 1805,
        totalStatementsDue: 3305,
        statementShortfall: 1500,
        trailingAnnualFeesTotal: 95,
        cards: [],
      },
      netWorthInsights: {
        inFlightTransferAmount: 4964,
        inFlightDetail: "Liquid cash dropped $4,964 without offsetting spending.",
      },
      items: [{ id: "it_1", institutionName: "Fidelity", status: "error" }],
      hasAccounts: true,
    });

    expect(alerts.some((a) => a.kind === "statement_shortfall")).toBe(false);
    expect(alerts.some((a) => a.kind === "transfer_in_transit")).toBe(true);
    expect(alerts.some((a) => a.kind === "bank_sync_error")).toBe(true);
  });

  it("tracks 1099-INT bank interest in Tax Prep, supports alert dismissal & priority, and skips micro budget digest spam", () => {
    const everSav = {
      ...makeTestDepository("acc_ever", "EverBank Performance Savings", "savings", 3410),
      apy: 4.2,
    };
    const wfSav = {
      ...makeTestDepository("acc_wf", "Platinum Savings", "savings", 48515),
      apy: 0.01,
    };

    const interestTxs = [
      makeTx({
        id: "int_1",
        accountId: "acc_ever",
        accountName: "EverBank Performance Savings",
        date: "2026-12-31",
        name: "Interest Credit",
        merchantName: "Interest Credit",
        amount: -11.79,
        category: "Income",
      }),
      makeTx({
        id: "int_2",
        accountId: "acc_wf",
        accountName: "Platinum Savings",
        date: "2026-11-30",
        name: "Interest Payment",
        merchantName: "Interest Payment",
        amount: -0.52,
        category: "Income",
      }),
    ];

    const tax = computeTaxPrepSummaries({
      accounts: [everSav, wfSav],
      transactions: interestTxs,
      investmentTransactions: [],
      todayIso: "2026-12-31",
    });
    const y2026 = tax.find((t) => t.taxYear === 2026)!;
    expect(y2026.taxableInterestYtd).toBe(12.31);
    expect(y2026.interestByAccount).toEqual([
      { accountName: "EverBank Performance Savings", amount: 11.79 },
      { accountName: "Platinum Savings", amount: 0.52 },
    ]);

    // Dismissible duplicate + priority keeping transfer_in_transit above tiny $2 over-budget alerts
    const cafeTxs = [
      makeTx({
        id: "cafe1",
        accountId: "acc_wf",
        date: "2026-12-20",
        name: "Cafe No Se",
        merchantName: "Cafe No Se",
        normalizedMerchant: "cafe no se",
        amount: 24,
        category: "Dining",
      }),
      makeTx({
        id: "cafe2",
        accountId: "acc_wf",
        date: "2026-12-21",
        name: "Cafe No Se",
        merchantName: "Cafe No Se",
        normalizedMerchant: "cafe no se",
        amount: 24,
        category: "Dining",
      }),
    ];

    const rawAlerts = computeSmartAlerts({
      transactions: cafeTxs,
      selectedMonth: "2026-12",
      categoryBreakdown: [
        {
          category: "Groceries",
          spent: 502,
          previousSpent: 480,
          pctOfSpending: 20,
          budgetLimit: 500,
          transactionCount: 10,
          color: "#10b981",
        },
        {
          category: "Shopping",
          spent: 450,
          previousSpent: 200,
          pctOfSpending: 20,
          budgetLimit: 300,
          transactionCount: 5,
          color: "#6366f1",
        },
      ],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend: {
        liquidCash: 53730,
        checkingCash: 1805,
        savingsCash: 51925,
        creditCardDebt: 0,
        upcomingBills30d: 0,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: 53730,
        checkingSafeToSpend: 1805,
      },
      netWorthInsights: {
        inFlightTransferAmount: 4964,
        inFlightDetail: "Cash drop settling",
      },
      hasAccounts: true,
    });

    const dupAlert = rawAlerts.find((a) => a.kind === "duplicate");
    expect(dupAlert?.dismissible).toBe(true);
    const transitIdx = rawAlerts.findIndex((a) => a.kind === "transfer_in_transit");
    const microIdx = rawAlerts.findIndex((a) => a.title.includes("Groceries is over budget by $2"));
    expect(transitIdx).toBeGreaterThan(-1);
    expect(microIdx).toBeGreaterThan(transitIdx);

    // Dismissing duplicate hides it immediately
    const afterDismiss = computeSmartAlerts({
      transactions: cafeTxs,
      selectedMonth: "2026-12",
      categoryBreakdown: [],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend: {
        liquidCash: 53730,
        checkingCash: 1805,
        savingsCash: 51925,
        creditCardDebt: 0,
        upcomingBills30d: 0,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: 53730,
        checkingSafeToSpend: 1805,
      },
      dismissedAlertIds: [dupAlert!.id],
      hasAccounts: true,
    });
    expect(afterDismiss.some((a) => a.kind === "duplicate")).toBe(false);

    // Daily digest filter drops trivial <$25 over-budget noise while keeping >=$25 overages
    const digestAlerts = filterAlertsBySettings(rawAlerts, {
      webhookUrl: null,
      emailTo: null,
      notifyPriceHikes: true,
      notifyBillsDue: true,
      notifyOverBudget: true,
      notifyLargeTx: true,
      largeTxThreshold: 500,
      updatedAt: 0,
    });
    expect(digestAlerts.some((a) => a.title.includes("Groceries is over budget by $2"))).toBe(false);
    expect(digestAlerts.some((a) => a.title.includes("Shopping is over budget by $150"))).toBe(true);
  });
});
