import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import {
  computeCardTrackerInsights,
  computeSmartAlerts,
  findPriorMatchingCards,
  getCardPerkPeriodKey,
} from "@/lib/analyticsCore";
import { loadDashboardPayload } from "@/lib/analytics";
import { exportCentlyBackup, restoreCentlyBackup } from "@/lib/backup";
import { getDb, resetDbForTests } from "@/lib/db";
import {
  GET as getCardTrackers,
  POST as postCardTracker,
} from "@/app/api/card-trackers/route";
import {
  DELETE as deleteCardTracker,
  PATCH as patchCardTracker,
} from "@/app/api/card-trackers/[id]/route";
import type { CardTrackerRecord, TransactionRecord } from "@/types/finance";

function makeTx(overrides: Partial<TransactionRecord>): TransactionRecord {
  return {
    id: "tx_1",
    accountId: "acc_sapphire",
    accountName: "Sapphire Preferred",
    accountMask: "4821",
    institutionName: "Chase",
    plaidTransactionId: null,
    date: "2026-11-10",
    authorizedDate: null,
    name: "Airlines",
    merchantName: "Airlines",
    normalizedMerchant: "airlines",
    amount: 500,
    isoCurrencyCode: "USD",
    category: "Travel",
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

describe("Card Perks & Tracker", () => {
  afterEach(() => {
    resetDbForTests();
  });

  it("tracks welcome bonus spend (excluding fees/transfers, netting refunds), perks periods, renewals, and inactivity alerts", () => {
    const cards: CardTrackerRecord[] = [
      {
        id: "c_active",
        accountId: "acc_sapphire",
        cardName: "Chase Sapphire Preferred",
        issuer: "Chase",
        mask: "4821",
        status: "active",
        openedDate: "2026-10-01",
        canceledDate: null,
        bonusReceivedDate: null,
        renewalDate: null, // defaults to 2027-10-01
        annualFee: 95,
        bonusSpendTarget: 4000,
        bonusWindowMonths: 3, // deadline 2027-01-01
        bonusDeadline: null,
        bonusManualSpend: 500,
        bonusLabel: "75,000 pts",
        bonusValue: 750,
        bonusEarned: false,
        inactivityThresholdDays: 90,
        muteInactivityAlert: false,
        perks: [
          { id: "p1", label: "Hotel Credit", value: 50, cadence: "annual", usedPeriods: ["2026"] },
          { id: "p2", label: "DoorDash Credit", value: 10, cadence: "monthly", usedPeriods: ["2026-11", "2026-12"] },
        ],
        notes: null,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "c_idle",
        accountId: "acc_freedom",
        cardName: "Chase Freedom Flex",
        issuer: "Chase",
        mask: "9911",
        status: "keep",
        openedDate: "2025-12-28",
        canceledDate: null,
        bonusReceivedDate: "2026-02-15",
        renewalDate: "2027-01-10",
        annualFee: 95,
        bonusSpendTarget: null,
        bonusWindowMonths: null,
        bonusDeadline: null,
        bonusManualSpend: 0,
        bonusLabel: "$200 Bonus",
        bonusValue: 200,
        bonusEarned: true,
        inactivityThresholdDays: 90,
        muteInactivityAlert: false,
        perks: [],
        notes: null,
        createdAt: 1,
        updatedAt: 1,
      },
      {
        id: "c_past",
        accountId: null,
        cardName: "Amex Platinum",
        issuer: "American Express",
        mask: "1001",
        status: "canceled",
        openedDate: "2024-01-10",
        canceledDate: "2025-02-01",
        bonusReceivedDate: "2024-04-01",
        renewalDate: null,
        annualFee: 695,
        bonusSpendTarget: 8000,
        bonusWindowMonths: 6,
        bonusDeadline: null,
        bonusManualSpend: 8000,
        bonusLabel: "150,000 pts",
        bonusValue: 1500,
        bonusEarned: true,
        inactivityThresholdDays: 90,
        muteInactivityAlert: false,
        perks: [
          { id: "pp1", label: "Airline Credit", value: 200, cadence: "annual", usedPeriods: ["2024", "2025"] },
        ],
        notes: "Canceled after 13 months",
        createdAt: 1,
        updatedAt: 1,
      },
    ];

    const txs: TransactionRecord[] = [
      // Eligible SUB spend
      makeTx({ id: "t1", accountId: "acc_sapphire", date: "2026-10-15", amount: 2000 }),
      // Annual fee ignored for SUB spend & inactivity
      makeTx({ id: "t2", accountId: "acc_sapphire", date: "2026-10-20", name: "ANNUAL MEMBERSHIP FEE", category: "Fees & Interest", amount: 95 }),
      // Refund netted out
      makeTx({ id: "t3", accountId: "acc_sapphire", date: "2026-11-01", name: "Airline Refund", amount: -300, offsetCategory: "Travel" }),
      // Transfer ignored
      makeTx({ id: "t4", accountId: "acc_sapphire", date: "2026-11-02", name: "Payment Thank You", isTransfer: true, amount: 1500 }),
      // Old charge on Freedom (>90d ago from 2026-12-23)
      makeTx({ id: "t5", accountId: "acc_freedom", date: "2026-08-01", name: "Coffee", category: "Dining", amount: 6 }),
      // Annual fee alone on Freedom must NOT reset inactivity clock
      makeTx({ id: "t6", accountId: "acc_freedom", date: "2026-12-20", name: "ANNUAL FEE", category: "Fees & Interest", amount: 95 }),
    ];

    const summary = computeCardTrackerInsights({
      cards,
      transactions: txs,
      todayIso: "2026-12-23",
    });

    expect(summary.activeCount).toBe(2);
    expect(summary.canceledCount).toBe(1);
    expect(summary.openedLast24MoCount).toBe(2);
    expect(summary.inactiveCount).toBe(1);
    expect(summary.renewalsSoonCount).toBe(1);
    expect(getCardPerkPeriodKey("quarterly", "2026-12-23")).toBe("2026-Q4");

    const sapphire = summary.cards.find((c) => c.id === "c_active")!;
    // $2000 - $300 refund = $1700 synced + $500 manual = $2200 total; $1800 left of $4000
    expect(sapphire.syncedBonusSpend).toBe(1700);
    expect(sapphire.totalBonusSpend).toBe(2200);
    expect(sapphire.bonusRemaining).toBe(1800);
    expect(sapphire.effectiveBonusDeadline).toBe("2027-01-01");
    expect(sapphire.daysLeftForBonus).toBe(9);
    expect(sapphire.perksValueEarned).toBe(70); // $50 + $10*2
    expect(sapphire.netValue).toBe(-25); // $0 bonus (not earned yet) + $70 perks - $95 AF

    const freedom = summary.cards.find((c) => c.id === "c_idle")!;
    expect(freedom.isInactive).toBe(true);
    expect(freedom.daysSinceLastActivity).toBe(144);
    expect(freedom.isRenewalSoon).toBe(true);
    expect(freedom.netValue).toBe(105); // $200 - $95

    const plat = summary.cards.find((c) => c.id === "c_past")!;
    expect(plat.perksValueEarned).toBe(400);
    expect(plat.netValue).toBe(1205); // $1500 + $400 - $695
    expect(plat.monthsSinceBonus).toBeGreaterThanOrEqual(32);
    expect(plat.monthsSinceCanceled).toBeGreaterThanOrEqual(22);

    // Past-card duplicate check warns before re-applying
    const matches = findPriorMatchingCards("Amex Platinum", cards);
    expect(matches.map((m) => m.id)).toContain("c_past");

    const alerts = computeSmartAlerts({
      transactions: txs,
      selectedMonth: "2026-12",
      categoryBreakdown: [],
      upcomingBills: [],
      priceHikes: [],
      safeToSpend: {
        liquidCash: 5000,
        checkingCash: 5000,
        savingsCash: 0,
        creditCardDebt: 0,
        upcomingBills30d: 0,
        monthlyGoalSavings: 0,
        remainingBudgets: 0,
        safeToSpend: 5000,
        checkingSafeToSpend: 5000,
      },
      cardTrackers: summary,
      hasAccounts: true,
    });
    expect(alerts.some((a) => a.kind === "card_bonus_deadline")).toBe(true);
    expect(alerts.some((a) => a.kind === "card_renewal")).toBe(true);
    expect(alerts.some((a) => a.kind === "card_inactive")).toBe(true);
  });

  it("persists card trackers via API, survives Plaid item disconnect (ON DELETE SET NULL), and round-trips backups", async () => {
    const srcDb = createClient({ url: ":memory:" });
    resetDbForTests(srcDb);
    const db1 = await getDb();

    await db1.execute({
      sql: `INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at)
            VALUES ('item_c', 'p_item_c', 'Chase', 'enc', 'active', 0, 1)`,
      args: [],
    });
    await db1.execute({
      sql: `INSERT INTO accounts (id, item_id, plaid_account_id, name, mask, type, subtype, current_balance, iso_currency_code, hidden, updated_at)
            VALUES ('acc_csp', 'item_c', 'p_acc_csp', 'Sapphire Preferred', '4821', 'credit', 'credit card', 500, 'USD', 0, 1)`,
      args: [],
    });

    const createRes = await postCardTracker(
      new Request("http://localhost/api/card-trackers", {
        method: "POST",
        body: JSON.stringify({
          accountId: "acc_csp",
          cardName: "Chase Sapphire Preferred",
          issuer: "Chase",
          mask: "4821",
          openedDate: "2025-01-05",
          annualFee: 95,
          bonusSpendTarget: 4000,
          bonusWindowMonths: 3,
          bonusLabel: "75,000 pts",
          bonusValue: 750,
          bonusEarned: true,
          bonusReceivedDate: "2025-03-10",
          perks: [{ id: "hp1", label: "Hotel Credit", value: 50, cadence: "annual", usedPeriods: ["2025"] }],
        }),
      })
    );
    expect(createRes.status).toBe(200);
    const { id } = (await createRes.json()) as { id: string };

    // Archive as canceled
    const patchRes = await patchCardTracker(
      new Request(`http://localhost/api/card-trackers/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "canceled", canceledDate: "2026-02-01" }),
      }),
      { params: Promise.resolve({ id }) }
    );
    expect(patchRes.status).toBe(200);

    // Backup before disconnect to verify plaid_account_id round-trip too
    const backup = await exportCentlyBackup(db1);
    expect(backup.cardTrackers).toHaveLength(1);
    expect(backup.cardTrackers?.[0]?.plaidAccountId).toBe("p_acc_csp");

    // Disconnect Plaid item — card_trackers row MUST remain intact with account_id = NULL!
    await db1.execute({ sql: "DELETE FROM plaid_items WHERE id = 'item_c'", args: [] });
    const afterDisconnect = (await (await getCardTrackers()).json()) as { cards: CardTrackerRecord[] };
    expect(afterDisconnect.cards).toHaveLength(1);
    expect(afterDisconnect.cards[0]?.accountId).toBeNull();
    expect(afterDisconnect.cards[0]?.status).toBe("canceled");
    expect(afterDisconnect.cards[0]?.bonusReceivedDate).toBe("2025-03-10");

    // Restore backup into fresh DB with no accounts linked
    const dstDb = createClient({ url: ":memory:" });
    resetDbForTests(dstDb);
    const db2 = await getDb();
    const restored = await restoreCentlyBackup(db2, JSON.parse(JSON.stringify(backup)));
    expect(restored.cardTrackers).toBe(1);

    const payload = await loadDashboardPayload(null, { readOnly: true });
    expect(payload.cardTrackers?.canceledCount).toBe(1);
    expect(payload.cardTrackers?.cards[0]?.cardName).toBe("Chase Sapphire Preferred");
    expect(payload.cardTrackers?.cards[0]?.bonusValue).toBe(750);

    const delRes = await deleteCardTracker(
      new Request(`http://localhost/api/card-trackers/${id}`, { method: "DELETE" }),
      { params: Promise.resolve({ id }) }
    );
    expect(delRes.status).toBe(200);
    expect(((await (await getCardTrackers()).json()) as { cards: CardTrackerRecord[] }).cards).toHaveLength(0);
  });
});
