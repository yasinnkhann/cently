import { describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import {
  classifyTaxBucket,
  computeAnalytics,
  computeAnnualReports,
  computeMerchantInsights,
  computeSafeToSpend,
  computeSmartAlerts,
  computeTagSummaries,
  extractDeduplicatedContributions,
} from "@/lib/analyticsCore";
import { categorizeTransaction, normalizeMerchant } from "@/lib/categorizer";
import { detectRecurringStreams } from "@/lib/recurring";
import { computeDebtPayoffPlan, simulateWhatIfScenario } from "@/lib/cashflowPlanner";
import { parseBankCsv } from "@/lib/csv";
import { askCently } from "@/lib/askCently";
import { getDb, resetDbForTests } from "@/lib/db";
import { PATCH as patchTx } from "@/app/api/transactions/[id]/route";
import { POST as postRule } from "@/app/api/rules/route";
import { DELETE as deleteIou, PATCH as patchIou, PUT as putIou } from "@/app/api/ious/route";
import { DELETE as deleteCategory } from "@/app/api/categories/route";
import { POST as postBudgets } from "@/app/api/budgets/route";
import { POST as postBulk } from "@/app/api/transactions/bulk/route";
import type { AccountRecord, InvestmentTransactionRecord, TransactionRecord } from "@/types/finance";

function makeTx(partial: Partial<TransactionRecord>): TransactionRecord {
  const name = partial.name ?? "Merchant";
  const norm = normalizeMerchant(name, partial.merchantName);
  return {
    id: partial.id ?? `tx_${Math.random().toString(36).slice(2, 9)}`,
    accountId: partial.accountId ?? "acc_chk",
    accountName: partial.accountName ?? "Checking",
    accountMask: partial.accountMask ?? "1111",
    institutionName: "Chase",
    plaidTransactionId: null,
    date: partial.date ?? "2026-11-10",
    authorizedDate: null,
    name,
    merchantName: partial.merchantName ?? norm.display,
    normalizedMerchant: partial.normalizedMerchant ?? norm.key,
    amount: partial.amount ?? 50,
    isoCurrencyCode: "USD",
    category: partial.category ?? "Other",
    plaidPrimaryCategory: null,
    plaidDetailedCategory: null,
    pending: false,
    isTransfer: partial.isTransfer ?? false,
    isExcluded: partial.isExcluded ?? false,
    userCategory: partial.userCategory ?? null,
    offsetCategory: partial.offsetCategory ?? null,
    tags: partial.tags ?? [],
    notes: partial.notes ?? null,
    source: "plaid",
    splits: partial.splits,
    iou: partial.iou,
  };
}

function makeAcc(partial: Partial<AccountRecord>): AccountRecord {
  return {
    id: partial.id ?? "acc_chk",
    itemId: "item_1",
    institutionName: "Chase",
    plaidAccountId: null,
    name: partial.name ?? "Checking",
    officialName: null,
    mask: partial.mask ?? "1111",
    type: partial.type ?? "depository",
    subtype: partial.subtype ?? "checking",
    currentBalance: partial.currentBalance ?? 5000,
    availableBalance: partial.availableBalance ?? 5000,
    limitAmount: partial.limitAmount ?? null,
    isoCurrencyCode: "USD",
    apy: partial.apy ?? null,
    hidden: false,
    updatedAt: Date.now(),
  };
}

describe("Batch 2 — Financial Accuracy & Math Fixes", () => {
  it("classifies 401(k), 403(b), and rollover accounts as tax_deferred and excludes rollovers from Roth contributions", () => {
    expect(classifyTaxBucket({ name: "Fidelity 401(k)", subtype: null })).toBe("tax_deferred");
    expect(classifyTaxBucket({ name: "Employer 403(b) Plan", subtype: null })).toBe("tax_deferred");
    expect(classifyTaxBucket({ name: "Vanguard Rollover", subtype: null })).toBe("tax_deferred");
    expect(classifyTaxBucket({ name: "Fidelity Roth IRA", subtype: "roth" })).toBe("tax_free");
    expect(classifyTaxBucket({ name: "Individual Brokerage", subtype: "brokerage" })).toBe("taxable");

    const rothAcc = makeAcc({ id: "acc_roth", name: "Roth IRA", type: "investment", subtype: "roth", currentBalance: 20000 });
    const chkAcc = makeAcc({ id: "acc_chk", name: "Checking", type: "depository", subtype: "checking", currentBalance: 5000 });
    const invTxs: InvestmentTransactionRecord[] = [
      {
        id: "itx_roll",
        accountId: "acc_roth",
        accountName: "Roth IRA",
        accountSubtype: "roth",
        plaidInvestmentTransactionId: null,
        securityId: null,
        ticker: null,
        name: "Direct Rollover Conversion from 401k",
        date: "2026-05-10",
        type: "transfer",
        subtype: "transfer",
        quantity: 0,
        price: 0,
        amount: -10000,
        fees: null,
        isoCurrencyCode: "USD",
        taxYear: 2026,
        source: "plaid",
      },
      {
        id: "itx_contrib",
        accountId: "acc_roth",
        accountName: "Roth IRA",
        accountSubtype: "roth",
        plaidInvestmentTransactionId: null,
        securityId: null,
        ticker: null,
        name: "Cash Contribution",
        date: "2026-06-10",
        type: "cash",
        subtype: "contribution",
        quantity: 0,
        price: 0,
        amount: -1000,
        fees: null,
        isoCurrencyCode: "USD",
        taxYear: 2026,
        source: "plaid",
      },
    ];
    // Bank ACH initiated 7 days earlier should deduplicate cleanly
    const bankTx = makeTx({
      id: "tx_ach",
      accountId: "acc_chk",
      name: "Fidelity Roth Contribution",
      date: "2026-06-03",
      amount: 1000,
      isTransfer: true,
      category: "Transfer",
    });

    const events = extractDeduplicatedContributions({
      accounts: [rothAcc, chkAcc],
      transactions: [bankTx],
      investmentTransactions: invTxs,
    });
    expect(events.length).toBe(1);
    expect(events[0].amount).toBe(1000);
  });

  it("nets refunds and IOUs across merchants, tags, annual reports, and Safe to Spend", () => {
    const txs: TransactionRecord[] = [
      makeTx({
        id: "t1",
        date: "2026-11-05",
        name: "Nordstrom",
        merchantName: "Nordstrom",
        amount: 200,
        category: "Shopping",
        tags: ["wardrobe"],
      }),
      makeTx({
        id: "t2",
        date: "2026-11-12",
        name: "Nordstrom",
        merchantName: "Nordstrom",
        amount: -80,
        category: "Income",
        offsetCategory: "Shopping",
        tags: ["wardrobe"],
      }),
      makeTx({
        id: "t3",
        date: "2026-11-15",
        name: "Nobu",
        merchantName: "Nobu",
        amount: 300,
        category: "Dining",
        tags: ["trip"],
        iou: {
          id: "iou_1",
          owedAmount: 150,
          personName: "Alex",
          status: "open",
          settledTxId: null,
          notes: null,
        },
      }),
    ];

    const merchants = computeMerchantInsights(txs);
    expect(merchants.find((m) => m.merchantKey === "nordstrom")?.totalSpent).toBe(120);
    expect(merchants.find((m) => m.merchantKey === "nobu")?.totalSpent).toBe(150);

    const tags = computeTagSummaries(txs);
    expect(tags.find((t) => t.tag === "trip")?.totalSpent).toBe(150);
    expect(tags.find((t) => t.tag === "wardrobe")?.totalSpent).toBe(120);

    const reports = computeAnnualReports(txs);
    expect(reports[0].topMerchants.find((m) => m.merchantKey === "nordstrom")?.spent).toBe(120);

    const chk = makeAcc({ id: "acc_chk", name: "Checking", type: "depository", currentBalance: 5000 });
    const cc = makeAcc({ id: "acc_cc", name: "Sapphire", type: "credit", subtype: "credit card", currentBalance: 500 });
    const sts = computeSafeToSpend({
      netWorth: computeAnalytics({ transactions: txs, accounts: [chk, cc], budgets: [] }).netWorth,
      accounts: [chk, cc],
      upcomingBills: [
        {
          merchantKey: "gym",
          merchantName: "Weekly Trainer",
          category: "Health",
          direction: "expense",
          cadence: "weekly",
          averageAmount: 100,
          lastAmount: 100,
          previousAmount: null,
          monthlyEquivalent: 433,
          annualEquivalent: 5200,
          lastDate: "2026-12-01",
          nextExpectedDate: "2026-12-08",
          daysUntilNext: 1,
          occurrences: 4,
          priceChangeAmount: 0,
          priceChangePct: 0,
          status: "active",
          accountName: "Checking",
        },
      ],
      categoryBreakdown: [],
      goals: [
        {
          id: "g_cc",
          name: "Pay off Sapphire",
          type: "debt_payoff",
          targetAmount: 500,
          currentAmount: 0,
          effectiveCurrentAmount: 0,
          monthlyContribution: 200,
          targetDate: null,
          linkedAccountId: "acc_cc",
          linkedAccountName: "Sapphire",
          color: "#ef4444",
          notes: null,
          remainingAmount: 500,
          progressPct: 0,
          monthsToGoal: 3,
          projectedDate: "2027-03",
          onTrack: true,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
    });
    // Weekly bill hits days 1, 8, 15, 22, 29 => 5 * 100 = 500; CC payoff goal not double-counted
    expect(sts.upcomingBills30d).toBe(500);
    expect(sts.monthlyGoalSavings).toBe(0);
    expect(sts.safeToSpend).toBe(4000);
  });

  it("prioritizes danger alerts before info, catches cross-month duplicates, and picks largest discretionary tx", () => {
    const txs: TransactionRecord[] = [
      makeTx({ id: "d1", date: "2026-10-31", name: "Coffee Co", amount: 9.5, category: "Dining" }),
      makeTx({ id: "d2", date: "2026-11-01", name: "Coffee Co", amount: 9.5, category: "Dining" }),
      makeTx({ id: "d3", date: "2026-11-10", name: "Coffee Co", amount: 14.0, category: "Dining" }),
      makeTx({ id: "d4", date: "2026-11-11", name: "Coffee Co", amount: 14.0, category: "Dining" }),
      makeTx({ id: "l1", date: "2026-11-02", name: "Best Buy", amount: 600, category: "Shopping" }),
      makeTx({ id: "l2", date: "2026-11-18", name: "Apple Store", amount: 1800, category: "Shopping" }),
    ];

    const alerts = computeSmartAlerts({
      transactions: txs,
      selectedMonth: "2026-11",
      categoryBreakdown: [
        {
          category: "Dining",
          spent: 500,
          previousSpent: 200,
          pctOfSpending: 20,
          budgetLimit: 300,
          transactionCount: 5,
          color: "#f97316",
        },
      ],
      upcomingBills: [
        {
          merchantKey: "b1",
          merchantName: "Bill",
          category: "Utilities",
          direction: "expense",
          cadence: "monthly",
          averageAmount: 100,
          lastAmount: 100,
          previousAmount: null,
          monthlyEquivalent: 100,
          annualEquivalent: 1200,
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
      priceHikes: [],
      safeToSpend: {
        liquidCash: 100,
        checkingCash: 100,
        savingsCash: 0,
        creditCardDebt: 500,
        upcomingBills30d: 100,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: -500,
        checkingSafeToSpend: -500,
      },
      hasAccounts: true,
    });

    expect(alerts[0].severity).toBe("danger");
    expect(alerts.filter((a) => a.kind === "duplicate").length).toBe(2);
    expect(alerts.find((a) => a.kind === "large_tx")?.title).toContain("Apple Store");
  });

  it("fixes Boston Market / World Market / Zelle categorizer rules", () => {
    expect(categorizeTransaction({ name: "Boston Market #42", amount: 18 }).category).toBe("Dining");
    expect(categorizeTransaction({ name: "World Market", amount: 65 }).category).toBe("Shopping");
    const zelle = categorizeTransaction({ name: "Zelle to Chase Smith", amount: 40 });
    expect(zelle.isTransfer).toBe(false);
    expect(zelle.category).not.toBe("Transfer");
  });

  it("keeps month-end recurring dates anchored to Jan 31, skips Zelle, and avoids override direction collisions", () => {
    const txs = [
      makeTx({ id: "r1", date: "2025-12-31", name: "Rent Portal", amount: 2000, category: "Housing" }),
      makeTx({ id: "r2", date: "2026-01-31", name: "Rent Portal", amount: 2000, category: "Housing" }),
      makeTx({ id: "r3", date: "2026-02-28", name: "Rent Portal", amount: 2000, category: "Housing" }),
      makeTx({ id: "z1", date: "2026-01-10", name: "Zelle", amount: 50, category: "P2P & Sent" }),
      makeTx({ id: "z2", date: "2026-02-10", name: "Zelle", amount: 50, category: "P2P & Sent" }),
      makeTx({ id: "z3", date: "2026-03-10", name: "Zelle", amount: 50, category: "P2P & Sent" }),
      makeTx({ id: "c1", date: "2026-01-15", name: "Acme", amount: 100, category: "Other" }),
      makeTx({ id: "c2", date: "2026-02-15", name: "Acme", amount: 100, category: "Other" }),
      makeTx({ id: "c3", date: "2026-01-15", name: "Acme", amount: -1000, category: "Income" }),
      makeTx({ id: "c4", date: "2026-02-15", name: "Acme", amount: -1000, category: "Income" }),
    ];

    const overrides = new Map([
      ["acme", { merchantKey: "acme", status: "canceled" as const, customName: "Acme Expense", updatedAt: 1 }],
    ]);
    const rec = detectRecurringStreams(txs, overrides, "2026-03-01");
    expect(rec.expenses.find((e) => e.merchantKey === "rent portal")?.nextExpectedDate).toBe("2026-03-31");
    expect(rec.expenses.some((e) => e.merchantKey === "zelle")).toBe(false);
    expect(rec.income.find((i) => i.merchantKey === "acme")?.status).toBe("active");
    expect(rec.income.find((i) => i.merchantKey === "acme")?.merchantName).not.toBe("Acme Expense");
  });

  it("flags negative amortization in debt payoff and models negative deltas in What-If runway", () => {
    const plan = computeDebtPayoffPlan({
      accounts: [makeAcc({ id: "cc_bad", name: "High APR Card", type: "credit", currentBalance: 5000 })],
      liabilities: [{ accountId: "cc_bad", kind: "credit", apr: 30, minimumPayment: 50, nextDueDate: null, lastStatementBalance: 5000, originationPrincipal: null, updatedAt: 1 }],
      strategy: "avalanche",
      extraMonthly: 0,
    });
    expect(plan?.neverPaidOff).toBe(true);

    const chk = makeAcc({ id: "acc_chk", name: "Checking", type: "depository", subtype: "checking", currentBalance: 2000 });
    const mm = makeAcc({ id: "acc_mm", name: "Money Market", type: "depository", subtype: "money market", currentBalance: 10000, apy: 5.0 });
    const sim = simulateWhatIfScenario({
      oneTimeExpense: 1000,
      monthlyIncomeDelta: -500,
      monthlySpendDelta: 0,
      monthlySpendBucket: "wants",
      paymentMethod: "savings",
      todayIso: "2026-12-01",
      accounts: [chk, mm],
      safeToSpend: {
        liquidCash: 12000,
        checkingCash: 2000,
        savingsCash: 10000,
        creditCardDebt: 0,
        upcomingBills30d: 0,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: 12000,
        checkingSafeToSpend: 2000,
      },
      recurringExpenses: [],
      recurringIncome: [],
      monthlyHistory: [],
      transactions: [],
    });
    expect(sim.lostAnnualInterest).toBeCloseTo(50, 1);
    const lastPt = sim.comparisonPoints[sim.comparisonPoints.length - 1];
    expect(lastPt.afterChecking).toBeLessThan(lastPt.beforeChecking);
  });

  it("handles CSV metadata 'Credit Type' headers, multiline quoted memos, and 50/50 checking ties", () => {
    const withMeta = [
      "Date,Description,Credit Type,Amount",
      '11/01/2026,"Coffee Shop\nOrder #4",Card,-12.50',
      "11/02/2026,Direct Deposit Payroll,ACH,2500.00",
    ].join("\n");

    const parsed = parseBankCsv(withMeta);
    expect(parsed.transactions.length).toBe(2);
    expect(parsed.skipped).toBe(0);
    // Inverted: payroll is negative (-2500), coffee expense is positive (+12.50)
    expect(parsed.transactions[0].amount).toBe(12.5);
    expect(parsed.transactions[1].amount).toBe(-2500);
  });

  it("fixes Ask Cently range rollover, scoped compare_months, split merchant totals, budget rollover, and copy", () => {
    const txs = [
      makeTx({
        id: "a1",
        date: "2026-11-10",
        name: "Target",
        amount: 100,
        category: "Shopping",
        splits: [
          { id: "s1", transactionId: "a1", category: "Groceries", amount: 70, notes: null },
          { id: "s2", transactionId: "a1", category: "Shopping", amount: 30, notes: null },
        ],
      }),
      makeTx({ id: "a2", date: "2026-10-10", name: "Chipotle", amount: 25, category: "Dining" }),
      makeTx({ id: "a3", date: "2026-11-12", name: "Chipotle", amount: 60, category: "Dining" }),
      makeTx({ id: "a4", date: "2026-11-15", name: "Rent", amount: 2000, category: "Housing" }),
    ];
    const ctx = {
      todayIso: "2026-11-20",
      transactions: txs,
      recurringExpenses: [],
      priceHikes: [],
      safeToSpend: {
        liquidCash: 5000,
        checkingCash: 5000,
        savingsCash: 0,
        creditCardDebt: 0,
        upcomingBills30d: 0,
        monthlyGoalSavings: 0,
        remainingBudgets: 500,
        safeToSpend: 5000,
        checkingSafeToSpend: 5000,
      },
      netWorth: {
        liquidCash: 5000,
        investments: 0,
        manualAssets: 0,
        creditDebt: 0,
        loans: 0,
        manualLiabilities: 0,
        totalAssets: 5000,
        totalLiabilities: 0,
        netWorth: 5000,
      },
      netWorthHistory: [
        { date: "2026-11-15", liquidCash: 4500, investments: 0, manualAssets: 0, creditDebt: 0, loans: 0, manualLiabilities: 0, totalAssets: 4500, totalLiabilities: 0, netWorth: 4500 },
      ],
      budgets: [{ category: "Dining", monthlyLimit: 100, rollover: true, updatedAt: 1 }],
      allCategories: ["Dining", "Groceries", "Shopping", "Housing", "Income", "Transfer", "Other"],
    };

    const splitAns = askCently("groceries this month", ctx);
    expect(splitAns.rows[0].amount).toBe(70);

    const cmpAns = askCently("why was dining higher in november?", ctx);
    expect(cmpAns.intent).toBe("compare_months");
    expect(cmpAns.title).toContain("Dining");

    const rangeAns = askCently("spending from november to february", ctx);
    expect(rangeAns.periodLabel).toContain("November 2025");
    expect(rangeAns.jump?.dateFrom).toBe("2025-11-01");

    const budAns = askCently("dining budget", ctx);
    // Oct dining spent $25 of $100 => $75 rollover => $175 effective limit, $60 spent => $115 left
    expect(budAns.summary).toContain("$115");

    const stsAns = askCently("how much is safe to spend?", ctx);
    expect(stsAns.summary).not.toContain("budgets");

    const nwAns = askCently("net worth", ctx);
    expect(nwAns.stats.some((s) => s.label === "Since Nov 15")).toBe(true);
  });

  it("handles atomic API routes (notes-only PATCH, rule refund backfill, IOU reopen/delete, category delete, budget rollover, bulk tag cap)", async () => {
    const now = Date.now();
    const db = createClient({ url: ":memory:" });
    resetDbForTests(db);
    await getDb();

    await db.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_1', 'pi_1', 'Bank', 'enc', 'active', 0, ?)",
      args: [now],
    });
    await db.execute({
      sql: "INSERT INTO accounts (id, item_id, name, type, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_1', 'item_1', 'Checking', 'depository', 1000, 'USD', 0, ?)",
      args: [now],
    });
    await db.execute({
      sql: "INSERT INTO custom_categories (name, color, created_at) VALUES ('Pets', '#14b8a6', ?)",
      args: [now],
    });
    await db.execute({
      sql: "INSERT INTO transactions (id, account_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, user_category, source, created_at, updated_at) VALUES ('tx_auto', 'acc_1', '2026-11-01', 'Zara Shirt', 'zara', 60, 'USD', 'Shopping', 0, 0, 0, NULL, 'plaid', ?, ?)",
      args: [now, now],
    });
    await db.execute({
      sql: "INSERT INTO transactions (id, account_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, user_category, source, created_at, updated_at) VALUES ('tx_ref', 'acc_1', '2026-11-02', 'Zara Return', 'zara', -20, 'USD', 'Income', 0, 0, 0, NULL, 'plaid', ?, ?)",
      args: [now, now],
    });
    await db.execute({
      sql: "INSERT INTO transactions (id, account_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, user_category, source, created_at, updated_at) VALUES ('tx_manual_keep', 'acc_1', '2026-11-03', 'Zara Gift', 'zara', 30, 'USD', 'Gifts', 0, 0, 0, 'Gifts', 'plaid', ?, ?)",
      args: [now, now],
    });
    await db.execute({
      sql: "INSERT INTO transactions (id, account_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, user_category, source, created_at, updated_at) VALUES ('tx_payback', 'acc_1', '2026-11-04', 'Venmo from Sam', 'venmo sam', -30, 'USD', 'Income', 0, 0, 0, NULL, 'plaid', ?, ?)",
      args: [now, now],
    });

    // Notes-only PATCH does NOT lock user_category
    const patchRes = await patchTx(
      new Request("http://localhost/api/transactions/tx_auto", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ notes: "Birthday" }),
      }),
      { params: Promise.resolve({ id: "tx_auto" }) }
    );
    expect(patchRes.status).toBe(200);
    const autoRow = await db.execute("SELECT user_category, notes FROM transactions WHERE id = 'tx_auto'");
    expect(autoRow.rows[0].user_category).toBeNull();
    expect(String(autoRow.rows[0].notes)).toBe("Birthday");

    // Rule backfill skips manual user_category and sets refund offset instead of inflating expense category
    await postRule(
      new Request("http://localhost/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pattern: "zara", category: "Pets", applyToExisting: true }),
      })
    );
    const zaraRows = await db.execute("SELECT id, category, user_category, offset_category FROM transactions WHERE id IN ('tx_auto', 'tx_ref', 'tx_manual_keep') ORDER BY id");
    expect(String(zaraRows.rows[0].category)).toBe("Pets");
    expect(String(zaraRows.rows[1].user_category)).toBe("Gifts");
    expect(String(zaraRows.rows[2].category)).toBe("Income");
    expect(String(zaraRows.rows[2].offset_category)).toBe("Pets");

    // Delete custom category case-insensitively clears offset_category too
    const delCatRes = await deleteCategory(new Request("http://localhost/api/categories?name=pets", { method: "DELETE" }));
    expect(delCatRes.status).toBe(200);
    const refAfterDel = await db.execute("SELECT offset_category FROM transactions WHERE id = 'tx_ref'");
    expect(refAfterDel.rows[0].offset_category).toBeNull();

    // POST /api/budgets upserts rollover
    await postBudgets(
      new Request("http://localhost/api/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ budgets: [{ category: "Dining", monthlyLimit: 300, rollover: false }] }),
      })
    );
    await postBudgets(
      new Request("http://localhost/api/budgets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ budgets: [{ category: "Dining", monthlyLimit: 400, rollover: true }] }),
      })
    );
    const budRow = await db.execute("SELECT rollover, monthly_limit FROM budgets WHERE category = 'Dining'");
    expect(Number(budRow.rows[0].rollover)).toBe(1);
    expect(Number(budRow.rows[0].monthly_limit)).toBe(400);

    // IOU settle + reopen reverts settlement deposit
    await putIou(
      new Request("http://localhost/api/ious", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ transactionId: "tx_auto", owedAmount: 30, personName: "Sam" }),
      })
    );
    const iouRow = await db.execute("SELECT id FROM shared_ious WHERE transaction_id = 'tx_auto'");
    const iouId = String(iouRow.rows[0].id);
    await patchIou(
      new Request("http://localhost/api/ious", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: iouId, action: "settle", settledTxId: "tx_payback" }),
      })
    );
    const settledTx = await db.execute("SELECT is_transfer, user_category FROM transactions WHERE id = 'tx_payback'");
    expect(Number(settledTx.rows[0].is_transfer)).toBe(1);

    await patchIou(
      new Request("http://localhost/api/ious", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: iouId, action: "reopen" }),
      })
    );
    const reopenedTx = await db.execute("SELECT is_transfer, user_category, notes FROM transactions WHERE id = 'tx_payback'");
    expect(Number(reopenedTx.rows[0].is_transfer)).toBe(0);
    expect(reopenedTx.rows[0].user_category).toBeNull();
    expect(reopenedTx.rows[0].notes).toBeNull();

    // Delete IOU cleanly
    const delIouRes = await deleteIou(new Request(`http://localhost/api/ious?id=${iouId}`, { method: "DELETE" }));
    expect(delIouRes.status).toBe(200);

    // Bulk update rejects >200 IDs and deduplicates updated count
    const tooMany = await postBulk(
      new Request("http://localhost/api/transactions/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: Array.from({ length: 201 }, (_, i) => `tx_${i}`), isExcluded: true }),
      })
    );
    expect(tooMany.status).toBe(400);

    const bulkRes = await postBulk(
      new Request("http://localhost/api/transactions/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: ["tx_auto"], category: "Dining", addTag: "work" }),
      })
    );
    const bulkBody = (await bulkRes.json()) as { updated: number };
    expect(bulkBody.updated).toBe(1);
  });
});
