import { describe, expect, it } from "vitest";
import { askCently, parseAskQuestion, runAskQuery, type AskContext } from "@/lib/askCently";
import {
  buildGatewayAskTools,
  buildUnavailableFallbackAnswer,
  checkAskRateLimit,
  type AskToolCollector,
} from "@/lib/askAiServer";
import { CATEGORIES, type DashboardPayload, type RecurringStream, type TransactionRecord } from "@/types/finance";

const TODAY = "2026-12-02";

let seq = 0;
function tx(partial: Partial<TransactionRecord> & { date: string; amount: number; name: string }): TransactionRecord {
  seq += 1;
  return {
    id: `t${seq}`,
    accountId: "acc1",
    accountName: "Checking",
    accountMask: "1234",
    institutionName: "Bank",
    plaidTransactionId: null,
    authorizedDate: null,
    merchantName: partial.name,
    normalizedMerchant: partial.name.toLowerCase(),
    isoCurrencyCode: "USD",
    category: "Other",
    plaidPrimaryCategory: null,
    plaidDetailedCategory: null,
    pending: false,
    isTransfer: false,
    isExcluded: false,
    userCategory: null,
    notes: null,
    source: "manual",
    ...partial,
  };
}

function stream(partial: Partial<RecurringStream> & { merchantName: string; lastAmount: number }): RecurringStream {
  return {
    merchantKey: partial.merchantName.toLowerCase(),
    category: "Subscriptions",
    direction: "expense",
    cadence: "monthly",
    averageAmount: partial.lastAmount,
    previousAmount: null,
    monthlyEquivalent: partial.lastAmount,
    annualEquivalent: partial.lastAmount * 12,
    lastDate: "2026-11-10",
    nextExpectedDate: "2026-12-10",
    daysUntilNext: 8,
    occurrences: 6,
    priceChangeAmount: 0,
    priceChangePct: 0,
    status: "active",
    accountName: "Checking",
    ...partial,
  };
}

function makeCtx(): AskContext {
  seq = 0;
  const transactions: TransactionRecord[] = [
    // Uber across months (one refund)
    tx({ date: "2026-08-14", amount: 24.5, name: "Uber", category: "Transportation" }),
    tx({ date: "2026-09-03", amount: 31.0, name: "Uber", category: "Transportation" }),
    tx({ date: "2026-11-20", amount: 18.0, name: "Uber", category: "Transportation" }),
    tx({ date: "2026-11-21", amount: -8.0, name: "Uber", category: "Transportation" }),
    tx({ date: "2026-07-01", amount: 40.0, name: "Uber", category: "Transportation" }),
    // Dining in Oct vs Nov
    tx({ date: "2026-10-05", amount: 60, name: "Chipotle", category: "Dining" }),
    tx({ date: "2026-11-05", amount: 80, name: "Chipotle", category: "Dining" }),
    tx({ date: "2026-11-18", amount: 120, name: "Sushi Bar", category: "Dining" }),
    // Travel spike in Nov
    tx({ date: "2026-11-09", amount: 900, name: "Delta Air Lines", category: "Travel" }),
    // Groceries both months
    tx({ date: "2026-10-12", amount: 200, name: "Trader Joe's", category: "Groceries" }),
    tx({ date: "2026-11-12", amount: 210, name: "Trader Joe's", category: "Groceries" }),
    // Split transaction: $100 Costco = $70 Groceries + $30 Shopping
    tx({
      date: "2026-11-25",
      amount: 100,
      name: "Costco",
      category: "Groceries",
      splits: [
        { id: "s1", transactionId: "x", category: "Groceries", amount: 70, notes: null },
        { id: "s2", transactionId: "x", category: "Shopping", amount: 30, notes: null },
      ],
    }),
    // Dining refund via offset category
    tx({ date: "2026-11-19", amount: -20, name: "Sushi Bar", category: "Dining", offsetCategory: "Dining" }),
    // Income + transfers (ignored for spend)
    tx({ date: "2026-11-01", amount: -2132, name: "ACME Payroll", category: "Income" }),
    tx({ date: "2026-11-15", amount: -2132, name: "ACME Payroll", category: "Income" }),
    tx({ date: "2026-11-16", amount: 500, name: "Transfer to Savings", category: "Transfer", isTransfer: true }),
    // December so far
    tx({ date: "2026-12-01", amount: 45, name: "Chipotle", category: "Dining" }),
    tx({ date: "2026-11-01", amount: 30, name: "Chipotle", category: "Dining" }),
  ];

  return {
    todayIso: TODAY,
    transactions,
    recurringExpenses: [
      stream({ merchantName: "Netflix", lastAmount: 22.99, nextExpectedDate: "2026-12-05" }),
      stream({ merchantName: "Spotify", lastAmount: 11.99, nextExpectedDate: "2026-12-20" }),
      stream({ merchantName: "Gym", lastAmount: 45, category: "Health", nextExpectedDate: "2027-01-15" }),
      stream({ merchantName: "Old App", lastAmount: 5, status: "canceled" }),
    ],
    priceHikes: [
      stream({ merchantName: "Netflix", lastAmount: 22.99, previousAmount: 19.99, priceChangeAmount: 3, priceChangePct: 15 }),
    ],
    safeToSpend: {
      liquidCash: 64000,
      checkingCash: 900,
      savingsCash: 63100,
      creditCardDebt: 1200,
      upcomingBills30d: 1500,
      monthlyGoalSavings: 0,
      remainingBudgets: 300,
      safeToSpend: 59000,
      checkingSafeToSpend: -2000,
    },
    netWorth: {
      liquidCash: 64000,
      investments: 20000,
      manualAssets: 0,
      creditDebt: 1200,
      loans: 0,
      manualLiabilities: 0,
      totalAssets: 84000,
      totalLiabilities: 1200,
      netWorth: 82800,
    },
    netWorthHistory: [
      {
        date: "2026-10-30",
        liquidCash: 60000,
        investments: 19000,
        manualAssets: 0,
        creditDebt: 1000,
        loans: 0,
        manualLiabilities: 0,
        totalAssets: 79000,
        totalLiabilities: 1000,
        netWorth: 78000,
      },
    ],
    budgets: [
      { category: "Dining", monthlyLimit: 200, updatedAt: 0 },
      { category: "Groceries", monthlyLimit: 400, updatedAt: 0 },
    ],
    allCategories: [...CATEGORIES],
  };
}

describe("Ask Cently question parser", () => {
  const ctx = makeCtx();

  it("parses merchant + 'since <month>' periods", () => {
    const p = parseAskQuestion("How much on Uber since August?", ctx);
    expect(p.query?.intent).toBe("spend_total");
    expect(p.query?.merchant).toBe("uber");
    expect(p.query?.from).toBe("2026-08-01");
    expect(p.query?.to).toBe(TODAY);
  });

  it("maps category synonyms and relative months", () => {
    const p = parseAskQuestion("how much did I spend eating out last month", ctx);
    expect(p.query?.category).toBe("Dining");
    expect(p.query?.from).toBe("2026-11-01");
    expect(p.query?.to).toBe("2026-11-30");
  });

  it("keeps merchant phrases that contain a category word as merchants", () => {
    const p = parseAskQuestion("uber trips this year", ctx);
    expect(p.query?.merchant).toBe("uber");
    expect(p.query?.category ?? null).toBeNull();
  });

  it("resolves 'why was november higher' into a month comparison", () => {
    const p = parseAskQuestion("Why was November higher?", ctx);
    expect(p.query).toMatchObject({ intent: "compare_months", monthA: "2026-11", monthB: "2026-10" });
  });

  it("resolves future month names to the previous year", () => {
    const p = parseAskQuestion("dining in december 2025", ctx);
    expect(p.query?.from).toBe("2025-12-01");
    const p2 = parseAskQuestion("dining since march", ctx);
    expect(p2.query?.from).toBe("2026-03-01");
  });

  it("detects affordability, subscriptions, hikes, bills, budgets, net worth", () => {
    expect(parseAskQuestion("Can I afford a $2,500 trip?", ctx).query).toMatchObject({ intent: "afford", amount: 2500 });
    expect(parseAskQuestion("can i afford 1.5k", ctx).query).toMatchObject({ intent: "afford", amount: 1500 });
    expect(parseAskQuestion("list my subscriptions", ctx).query?.intent).toBe("subscriptions");
    expect(parseAskQuestion("Which subscriptions went up?", ctx).query?.intent).toBe("price_hikes");
    expect(parseAskQuestion("bills due this week", ctx).query).toMatchObject({ intent: "upcoming_bills", to: "2026-12-09" });
    expect(parseAskQuestion("am I over budget?", ctx).query?.intent).toBe("budget_status");
    expect(parseAskQuestion("what's my net worth", ctx).query?.intent).toBe("net_worth");
    expect(parseAskQuestion("where does my money go", ctx).query?.intent).toBe("top_categories");
    expect(parseAskQuestion("biggest purchases this year", ctx).query?.intent).toBe("largest_purchases");
  });

  it("returns null for questions the rules can't understand (AI fallback)", () => {
    expect(parseAskQuestion("should I refinance or invest the difference?", ctx).query).toBeNull();
  });

  it("handles common list and comparison phrasings", () => {
    expect(parseAskQuestion("what did I spend the most on", ctx).query?.intent).toBe("top_categories");
    expect(parseAskQuestion("top 5 merchants", ctx).query).toMatchObject({ intent: "top_merchants", limit: 5 });
    expect(parseAskQuestion("what bills are due next week", ctx).query).toMatchObject({ intent: "upcoming_bills", to: "2026-12-16" });
    expect(parseAskQuestion("compare october and november", ctx).query).toMatchObject({ monthA: "2026-11", monthB: "2026-10" });
  });
});

describe("Ask Cently answers", () => {
  const ctx = makeCtx();

  it("nets merchant refunds and reports purchase counts", () => {
    const a = askCently("How much on Uber since August?", ctx);
    expect(a.handled).toBe(true);
    // 24.5 + 31 + 18 - 8 refund = 65.5 (July excluded)
    expect(a.stats.find((s) => s.label === "Total")?.value).toBe(65.5);
    expect(a.stats.find((s) => s.label === "Purchases")?.value).toBe(3);
    expect(a.jump).toMatchObject({ search: "uber", dateFrom: "2026-08-01", dateTo: TODAY });
  });

  it("applies offset refunds and splits to category totals", () => {
    const dining = askCently("dining last month", ctx);
    // 80 + 120 + 30 - 20 offset refund = 210
    expect(dining.stats.find((s) => s.label === "Total")?.value).toBe(210);
    expect(dining.stats.find((s) => s.label === "Budget left")?.value).toBe(-10);

    const groceries = askCently("groceries in november", ctx);
    // 210 + 70 (split share of Costco)
    expect(groceries.stats.find((s) => s.label === "Total")?.value).toBe(280);
  });

  it("explains month-over-month changes by category", () => {
    const a = askCently("why was november higher", ctx);
    // Nov: 18 + 80+120+30-20 + 900 + 210 + 100 = 1438 (un-offset refunds count as income, like the dashboard) ; Oct: 60 + 200 = 260
    expect(a.stats[0].value).toBe(1438);
    expect(a.stats[1].value).toBe(260);
    expect(a.rows[0].label).toBe("Travel");
    expect(a.rows[0].delta).toBe(900);
    expect(a.summary).toContain("more");
  });

  it("compares the in-progress month against the same days of last month", () => {
    const a = askCently("what changed this month?", ctx);
    // Dec 1-2: 45 ; Nov 1-2: 30
    expect(a.stats[0].value).toBe(45);
    expect(a.stats[1].value).toBe(30);
  });

  it("excludes transfers from income and spend", () => {
    const a = askCently("income last month", ctx);
    expect(a.stats.find((s) => s.label === "Income")?.value).toBe(4272);
    expect(a.stats.find((s) => s.label === "Spent")?.value).toBe(1438);
  });

  it("lists active subscriptions, hikes, and upcoming bills", () => {
    const subs = askCently("my subscriptions", ctx);
    expect(subs.stats.find((s) => s.label === "Active")?.value).toBe(3);
    expect(askCently("which subscriptions went up", ctx).rows[0]).toMatchObject({ label: "Netflix", delta: 3 });
    const bills = askCently("upcoming bills", ctx);
    expect(bills.rows.map((r) => r.label)).toEqual(["Netflix", "Spotify"]);
  });

  it("hands affordability questions to the simulator", () => {
    const a = askCently("can I afford $2,500?", ctx);
    expect(a.openWhatIfAmount).toBe(2500);
  });

  it("reports net worth change from history", () => {
    const a = askCently("net worth", ctx);
    expect(a.stats.find((s) => s.label === "30-day change")?.value).toBe(4800);
  });

  it("marks unknown merchants unhandled so AI can try", () => {
    const a = askCently("how much on zzzunknown", ctx);
    expect(a.handled).toBe(false);
  });

  it("runs structured queries directly (AI tool path)", () => {
    const a = runAskQuery({ intent: "top_merchants", from: "2026-11-01", to: "2026-11-30", limit: 2 }, ctx);
    expect(a.rows.map((r) => r.label)).toEqual(["Delta Air Lines", "Trader Joe's"]);
  });

  it("executes Gateway read-only tools cleanly without exposing sensitive fields", async () => {
    const payload = {
      selectedMonth: "2026-12",
      availableMonths: ["2026-12", "2026-11"],
      monthlyHistory: [
        { month: "2026-11", label: "November 2026", shortLabel: "Nov", income: 4272, spending: 1438, net: 2834, savingsRate: 66.3, transactionCount: 8 },
      ],
      safeToSpend: ctx.safeToSpend,
      netWorth: ctx.netWorth,
      netWorthHistory: ctx.netWorthHistory ?? [],
      accounts: [
        {
          id: "acc1",
          itemId: "it1",
          institutionName: "Bank",
          plaidAccountId: "plaid_secret_acc",
          name: "Checking",
          officialName: null,
          mask: "9999",
          type: "depository",
          subtype: "checking",
          currentBalance: 900,
          availableBalance: 900,
          limitAmount: null,
          isoCurrencyCode: "USD",
          hidden: false,
          updatedAt: 0,
        },
      ],
      liabilities: [],
      transactions: ctx.transactions,
      recurringExpenses: ctx.recurringExpenses,
      recurringIncome: [],
      priceHikes: ctx.priceHikes,
      budgets: ctx.budgets,
      allCategories: ctx.allCategories,
      goals: [],
      spendingAnomalies: [{ category: "Travel", selectedMonthSpent: 900, trailing3MoAvg: 100, deltaAmount: 800, pctAboveAvg: 800, transactionCount: 1 }],
      netWorthInsights: {
        inFlightTransferAmount: 5000,
        inFlightKind: "pending_balance_drop",
        inFlightLabel: "Cash drop since 2026-12-30",
        inFlightDetail: "Cash drop pending settlement.",
        addedManualDebtSinceStart: 0,
        addedManualDebtBaselineDate: null,
      },
      taxPrep: [
        {
          taxYear: 2026,
          taxableInterestYtd: 11.79,
          taxableDividendsYtd: 40,
          taxFreeDividendsYtd: 0,
          taxableRealizedProceedsYtd: 0,
          rothContributionsYtd: 7500,
          totalTaggedDeductibles: 0,
          taxTags: [],
        },
      ],
    } as unknown as DashboardPayload;

    const collector: AskToolCollector = { structuredCard: null, searchCard: null };
    const tools = buildGatewayAskTools(payload, TODAY, collector);

    const searchRes = await tools.searchTransactions.execute!(
      { terms: ["chipotle", "sushi"], type: "expense", limit: 8 },
      { toolCallId: "tc1", messages: [], context: {} }
    );
    expect((searchRes as { count: number; total: number }).count).toBe(5);
    expect((searchRes as { total: number }).total).toBe(335);
    expect(collector.searchCard?.jump?.dateFrom).toBe("2026-01-01");

    const snap = await tools.getFinancialSnapshot.execute!(
      { monthsHistory: 3 },
      { toolCallId: "tc2", messages: [], context: {} }
    );
    expect(JSON.stringify(snap)).not.toContain("plaid_secret_acc");
    expect((snap as { spendingAnomalies: Array<{ category: string }> }).spendingAnomalies[0].category).toBe("Travel");
    expect((snap as { netWorthInsights: { inFlightTransferAmount: number } }).netWorthInsights.inFlightTransferAmount).toBe(5000);
    expect((snap as { taxPrep: Array<{ taxableInterestYtd: number }> }).taxPrep[0].taxableInterestYtd).toBe(11.79);

    const sim = await tools.simulateAffordability.execute!(
      {
        oneTimeExpense: 1500,
        monthlySpendDelta: 0,
        monthlyIncomeDelta: 0,
        paymentMethod: "savings",
        installmentMonths: 12,
        installmentApr: 0,
        spendBucket: "wants",
        delayUntilNextPaycheck: false,
      },
      { toolCallId: "tc3", messages: [], context: {} }
    );
    expect((sim as { verdict: string }).verdict).toBe("comfortable");
    expect(collector.structuredCard?.openWhatIfAmount).toBe(1500);
  });

  it("enforces sliding-window rate limits and clean offline fallback", () => {
    const key = "test-rate-limit-key";
    for (let i = 0; i < 12; i += 1) {
      expect(checkAskRateLimit(key, 1_000_000 + i * 100).ok).toBe(true);
    }
    const blocked = checkAskRateLimit(key, 1_002_000);
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);

    const fb = buildUnavailableFallbackAnswer("Offline");
    expect(fb.answer.handled).toBe(false);
    expect(fb.aiNotice).toBe("Offline");
    expect(fb.answer.followUps.length).toBeGreaterThan(0);
  });
});
