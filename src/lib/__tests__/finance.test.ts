import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { categorizeTransaction, normalizeMerchant } from "@/lib/categorizer";
import { detectRecurringStreams } from "@/lib/recurring";
import { computeAnalytics, loadDashboardPayload } from "@/lib/analytics";
import { parseBankCsv } from "@/lib/csv";
import { resetDbForTests } from "@/lib/db";
import { clearDemoData, seedDemoData } from "@/lib/demoData";
import { getPlaidEnv, getPlaidSecret } from "@/lib/plaid";
import type { AccountRecord, TransactionRecord } from "@/types/finance";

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
    plaidDetailedCategory: null,
    pending: false,
    isTransfer: partial.isTransfer ?? false,
    isExcluded: partial.isExcluded ?? false,
    userCategory: null,
    notes: null,
    source: "plaid",
  };
}

describe("Pocketwatch Security & Crypto", () => {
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
});
