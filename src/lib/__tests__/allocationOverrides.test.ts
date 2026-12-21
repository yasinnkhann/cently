import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import {
  classifyBudgetBucket,
  computeEmergencyRunway,
  computeFireProgress,
  computeNeedsWantsSavings,
} from "@/lib/analyticsCore";
import { loadDashboardPayload } from "@/lib/analytics";
import { exportCentlyBackup, restoreCentlyBackup } from "@/lib/backup";
import { getDb, resetDbForTests } from "@/lib/db";
import {
  DELETE as deleteOverride,
  GET as getOverrides,
  PUT as putOverride,
} from "@/app/api/allocation-overrides/route";
import { DELETE as deleteCategory } from "@/app/api/categories/route";
import type {
  AllocationOverrideRecord,
  MonthlySummary,
  NetWorthSummary,
  TransactionRecord,
} from "@/types/finance";

function makeTx(overrides: Partial<TransactionRecord>): TransactionRecord {
  return {
    id: "tx_1",
    accountId: "acc_1",
    accountName: "Checking",
    accountMask: "1234",
    institutionName: "Test Bank",
    plaidTransactionId: null,
    date: "2026-11-15",
    authorizedDate: null,
    name: "Sample",
    merchantName: "Sample",
    normalizedMerchant: "sample",
    amount: 100,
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

describe("50/30/20 bucket overrides", () => {
  afterEach(() => {
    resetDbForTests();
  });

  it("keeps default classifications and resolves merchant > category > default precedence", () => {
    expect(classifyBudgetBucket("Housing")).toBe("needs");
    expect(classifyBudgetBucket("Investments")).toBe("savings");
    expect(classifyBudgetBucket("P2P & Sent")).toBe("wants");
    expect(classifyBudgetBucket("Family Support")).toBe("wants");

    const overrides: AllocationOverrideRecord[] = [
      {
        scope: "category",
        targetKey: "family support",
        displayLabel: "Family Support",
        bucket: "needs",
        updatedAt: 1,
      },
      {
        scope: "category",
        targetKey: "p2p & sent",
        displayLabel: "P2P & Sent",
        bucket: "wants",
        updatedAt: 1,
      },
      {
        scope: "merchant",
        targetKey: "zelle to aliya khan",
        displayLabel: "Zelle to Aliya Khan",
        bucket: "needs",
        updatedAt: 1,
      },
      {
        scope: "category",
        targetKey: "index auto",
        displayLabel: "Index Auto",
        bucket: "savings",
        updatedAt: 1,
      },
    ];

    expect(classifyBudgetBucket("Family Support", overrides)).toBe("needs");
    expect(classifyBudgetBucket("P2P & Sent", overrides, "apple cash (sent)")).toBe("wants");
    expect(classifyBudgetBucket("P2P & Sent", overrides, "zelle to aliya khan")).toBe("needs");
    expect(classifyBudgetBucket("Index Auto", overrides)).toBe("savings");
  });

  it("splits recurring Zelle rent into Needs while keeping other P2P & Sent in Wants, respecting IOUs, splits, and refunds", () => {
    const txs: TransactionRecord[] = [
      makeTx({
        id: "t1",
        date: "2026-11-01",
        name: "Zelle to Aliya Khan",
        merchantName: "Zelle to Aliya Khan",
        normalizedMerchant: "zelle to aliya khan",
        amount: 2000,
        category: "P2P & Sent",
      }),
      makeTx({
        id: "t2",
        date: "2026-11-05",
        name: "Apple Cash (Sent)",
        merchantName: "Apple Cash (Sent)",
        normalizedMerchant: "apple cash (sent)",
        amount: 500,
        category: "P2P & Sent",
      }),
      makeTx({
        id: "t3",
        date: "2026-11-10",
        name: "Zelle to Mom",
        merchantName: "Zelle to Mom",
        normalizedMerchant: "zelle to mom",
        amount: 600,
        category: "Family Support",
      }),
      // Shared IOU reduces effective spend from $400 to $200
      makeTx({
        id: "t4",
        date: "2026-11-12",
        name: "Costco",
        merchantName: "Costco",
        normalizedMerchant: "costco",
        amount: 400,
        category: "Groceries",
        iou: {
          id: "iou_1",
          owedAmount: 200,
          personName: "Alex",
          status: "open",
          settledTxId: null,
          notes: null,
        },
        splits: [
          { id: "s1", transactionId: "t4", category: "Groceries", amount: 300, notes: null },
          { id: "s2", transactionId: "t4", category: "Dining", amount: 100, notes: null },
        ],
      }),
      // Refund offsetting Wants (Apple Cash refund)
      makeTx({
        id: "t5",
        date: "2026-11-20",
        name: "Apple Cash Refund",
        merchantName: "Apple Cash (Sent)",
        normalizedMerchant: "apple cash (sent)",
        amount: -100,
        category: "P2P & Sent",
        offsetCategory: "P2P & Sent",
      }),
      // Savings-overridden custom category
      makeTx({
        id: "t6",
        date: "2026-11-22",
        name: "Vanguard Transfer",
        merchantName: "Vanguard",
        normalizedMerchant: "vanguard",
        amount: 800,
        category: "Extra Investing",
      }),
      // Excluded month transaction
      makeTx({
        id: "t7",
        date: "2026-10-01",
        name: "Zelle to Aliya Khan",
        merchantName: "Zelle to Aliya Khan",
        normalizedMerchant: "zelle to aliya khan",
        amount: 2000,
        category: "P2P & Sent",
      }),
    ];

    const overrides: AllocationOverrideRecord[] = [
      {
        scope: "merchant",
        targetKey: "zelle to aliya khan",
        displayLabel: "Zelle to Aliya Khan",
        bucket: "needs",
        updatedAt: 1,
      },
      {
        scope: "category",
        targetKey: "family support",
        displayLabel: "Family Support",
        bucket: "needs",
        updatedAt: 1,
      },
      {
        scope: "category",
        targetKey: "extra investing",
        displayLabel: "Extra Investing",
        bucket: "savings",
        updatedAt: 1,
      },
    ];

    const summary = computeNeedsWantsSavings({
      income: 6000,
      categoryTotals: [
        { category: "P2P & Sent", spent: 2400 },
        { category: "Family Support", spent: 600 },
        { category: "Groceries", spent: 150 },
        { category: "Dining", spent: 50 },
        { category: "Extra Investing", spent: 800 },
      ],
      allocationOverrides: overrides,
      transactions: txs,
      periodPrefix: "2026-11",
    });

    // Needs: Zelle to Aliya Khan ($2,000) + Family Support ($600) + Groceries split scaled ($150) = $2,750
    expect(summary.needsAmount).toBe(2750);
    // Wants: Apple Cash ($500 - $100 refund = $400) + Dining split scaled ($50) = $450
    expect(summary.wantsAmount).toBe(450);
    // Invested: Extra Investing ($800)
    expect(summary.investedAmount).toBe(800);
    // Cash saved: $6,000 - ($2,750 + $450 + $800) = $2,000; Total savings: $2,800
    expect(summary.cashSavedAmount).toBe(2000);
    expect(summary.savingsAmount).toBe(2800);
    expect(summary.needsCategories.map((c) => c.category)).toContain("Zelle to Aliya Khan");
    expect(summary.needsCategories.map((c) => c.category)).toContain("Family Support");
    expect(summary.wantsCategories.map((c) => c.category)).toContain("P2P & Sent");

    // Emergency Runway and FIRE progress stay consistent with overrides
    const history: MonthlySummary[] = [
      {
        month: "2026-11",
        label: "Nov 2026",
        shortLabel: "Nov",
        income: 6000,
        spending: 4000,
        net: 2000,
        savingsRate: 33.3,
        transactionCount: 6,
      },
    ];
    const runwayDefault = computeEmergencyRunway({
      liquidCash: 27500,
      monthlyHistory: history,
      transactions: txs,
      todayYm: "2026-12",
    });
    const runwayOverridden = computeEmergencyRunway({
      liquidCash: 27500,
      monthlyHistory: history,
      transactions: txs,
      todayYm: "2026-12",
      allocationOverrides: overrides,
    });
    expect(runwayDefault.avgMonthlyNeeds).toBe(150);
    expect(runwayOverridden.avgMonthlyNeeds).toBe(2750);
    expect(runwayOverridden.monthsEssentialsRunway).toBe(10);

    const netWorth: NetWorthSummary = {
      liquidCash: 27500,
      investments: 50000,
      manualAssets: 0,
      creditDebt: 0,
      loans: 0,
      manualLiabilities: 0,
      totalAssets: 77500,
      totalLiabilities: 0,
      netWorth: 77500,
    };
    const fire = computeFireProgress({
      netWorth,
      emergencyRunway: runwayOverridden,
      monthlyHistory: history,
      todayYm: "2026-12",
    });
    expect(fire?.avgMonthlyNeeds).toBe(2750);
    expect(fire?.leanFiTarget).toBe(2750 * 12 * 25);
  });

  it("persists overrides via API, cleans up deleted custom categories, loads dashboard payload, and round-trips backups", async () => {
    const srcDb = createClient({ url: ":memory:" });
    resetDbForTests(srcDb);
    const db1 = await getDb();

    await db1.execute({
      sql: "INSERT INTO custom_categories (name, color, created_at) VALUES (?, ?, ?)",
      args: ["Family Support", "#14b8a6", 1],
    });
    await db1.execute({
      sql: "INSERT INTO custom_categories (name, color, created_at) VALUES (?, ?, ?)",
      args: ["Home Repair", "#6366f1", 1],
    });

    // Reject invalid category & bucket
    const badScopeRes = await putOverride(
      new Request("http://localhost/api/allocation-overrides", {
        method: "PUT",
        body: JSON.stringify({ scope: "invalid", targetKey: "Dining", bucket: "needs" }),
      })
    );
    expect(badScopeRes.status).toBe(400);

    const badCatRes = await putOverride(
      new Request("http://localhost/api/allocation-overrides", {
        method: "PUT",
        body: JSON.stringify({ scope: "category", targetKey: "Income", bucket: "needs" }),
      })
    );
    expect(badCatRes.status).toBe(400);

    // Save custom category + merchant override
    const catPut = await putOverride(
      new Request("http://localhost/api/allocation-overrides", {
        method: "PUT",
        body: JSON.stringify({ scope: "category", targetKey: "family support", bucket: "needs" }),
      })
    );
    expect(catPut.status).toBe(200);
    expect((await catPut.json()).override.displayLabel).toBe("Family Support");

    const cat2Put = await putOverride(
      new Request("http://localhost/api/allocation-overrides", {
        method: "PUT",
        body: JSON.stringify({ scope: "category", targetKey: "Home Repair", bucket: "needs" }),
      })
    );
    expect(cat2Put.status).toBe(200);

    const merchPut = await putOverride(
      new Request("http://localhost/api/allocation-overrides", {
        method: "PUT",
        body: JSON.stringify({
          scope: "merchant",
          targetKey: "Zelle to Aliya Khan",
          displayLabel: "Zelle to Aliya Khan",
          bucket: "needs",
        }),
      })
    );
    expect(merchPut.status).toBe(200);

    const listRes = await getOverrides();
    expect((await listRes.json()).overrides).toHaveLength(3);

    // Deleting a custom category cleans up its category override
    const delCatRes = await deleteCategory(
      new Request("http://localhost/api/categories?name=Home+Repair", { method: "DELETE" })
    );
    expect(delCatRes.status).toBe(200);

    const payload = await loadDashboardPayload(null, { readOnly: true });
    expect(payload.allocationOverrides).toHaveLength(2);

    // Backup & restore round-trip onto fresh DB
    const backup = await exportCentlyBackup(db1);
    expect(backup.allocationOverrides).toHaveLength(2);

    const dstDb = createClient({ url: ":memory:" });
    resetDbForTests(dstDb);
    const db2 = await getDb();
    const restoreRes = await restoreCentlyBackup(db2, JSON.parse(JSON.stringify(backup)));
    expect(restoreRes.allocationOverrides).toBe(2);

    const listAfterRestore = await (await getOverrides()).json();
    expect(listAfterRestore.overrides).toHaveLength(2);
    expect(
      listAfterRestore.overrides.some(
        (o: AllocationOverrideRecord) =>
          o.scope === "merchant" &&
          o.targetKey === "zelle to aliya khan" &&
          o.displayLabel === "Zelle to Aliya Khan" &&
          o.bucket === "needs"
      )
    ).toBe(true);

    // Delete merchant override via API
    const delRes = await deleteOverride(
      new Request(
        "http://localhost/api/allocation-overrides?scope=merchant&targetKey=zelle+to+aliya+khan",
        { method: "DELETE" }
      )
    );
    expect(delRes.status).toBe(200);
    expect((await (await getOverrides()).json()).overrides).toHaveLength(1);
  });
});
