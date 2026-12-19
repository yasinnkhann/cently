import { afterEach, describe, expect, it, vi } from "vitest";
import { getDb, resetDbForTests } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { isValidIsoDate } from "@/lib/format";
import { fetchJson } from "@/lib/http";
import { execBatchChunked, syncPlaidItem } from "@/lib/plaid";
import { PlaidApi } from "plaid";

describe("Polish Pass (#1 Reliability & #2 UX guards)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("validates real calendar ISO dates and rejects impossible dates", () => {
    expect(isValidIsoDate("2024-02-29")).toBe(true); // leap year
    expect(isValidIsoDate("2026-12-31")).toBe(true);
    expect(isValidIsoDate("2026-01-01")).toBe(true);

    expect(isValidIsoDate("2026-02-29")).toBe(false); // non-leap year
    expect(isValidIsoDate("2026-02-31")).toBe(false);
    expect(isValidIsoDate("2026-04-31")).toBe(false);
    expect(isValidIsoDate("2026-13-01")).toBe(false);
    expect(isValidIsoDate("2026-00-10")).toBe(false);
    expect(isValidIsoDate("2026-1-5")).toBe(false);
    expect(isValidIsoDate("not-a-date")).toBe(false);
    expect(isValidIsoDate("")).toBe(false);
  });

  it("execBatchChunked splits writes cleanly into bounded chunks in order", async () => {
    vi.stubEnv("DATABASE_URL", ":memory:");
    await resetDbForTests();
    const db = await getDb();
    const batchSpy = vi.spyOn(db, "batch");

    const now = Date.now();
    const stmts = Array.from({ length: 235 }, (_, i) => ({
      sql: "INSERT INTO category_rules (id, pattern, category, is_transfer, created_at) VALUES (?, ?, 'Dining', 0, ?)",
      args: [`rule_${i}`, `merchant_${i}`, now + i],
    }));

    await execBatchChunked(db, stmts, 100);

    expect(batchSpy).toHaveBeenCalledTimes(3);
    expect(batchSpy.mock.calls[0]?.[0]).toHaveLength(100);
    expect(batchSpy.mock.calls[1]?.[0]).toHaveLength(100);
    expect(batchSpy.mock.calls[2]?.[0]).toHaveLength(35);

    const countRes = await db.execute("SELECT COUNT(*) AS c FROM category_rules");
    expect(Number(countRes.rows[0].c)).toBe(235);
  });

  it("syncPlaidItem batches >100 added transactions and preserves pending-to-posted splits", async () => {
    vi.stubEnv("DATABASE_URL", ":memory:");
    vi.stubEnv("PLAID_ENV", "sandbox");
    vi.stubEnv("PLAID_CLIENT_ID", "test_client");
    vi.stubEnv("PLAID_SANDBOX_SECRET", "test_secret");
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "a".repeat(32));
    await resetDbForTests();
    const db = await getDb();
    const now = Date.now();

    await db.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_p1', 'pi_p1', 'Test Bank', ?, 'active', 0, ?)",
      args: [encryptSecret("access-sandbox-test"), now],
    });
    await db.execute({
      sql: "INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_p1', 'item_p1', 'pa_p1', 'Checking', 'depository', 'checking', 1000, 'USD', 0, ?)",
      args: [now],
    });
    await db.execute({
      sql: `INSERT INTO transactions (
        id, account_id, plaid_transaction_id, date, name, merchant_name, normalized_merchant,
        amount, iso_currency_code, category, user_category, pending, is_transfer, is_excluded,
        tags, notes, source, created_at, updated_at
      ) VALUES ('tx_pend_p1', 'acc_p1', 'plaid_pend_p1', '2026-12-10', 'COFFEE SHOP', 'Coffee Shop', 'coffee shop', 15, 'USD', 'Dining', 'Coffee', 1, 0, 0, '["work"]', 'Team run', 'plaid', ?, ?)`,
      args: [now, now],
    });
    await db.execute({
      sql: "INSERT INTO transaction_splits (id, transaction_id, category, amount, notes, created_at) VALUES ('sp_p1', 'tx_pend_p1', 'Dining', 10, NULL, ?)",
      args: [now],
    });
    await db.execute({
      sql: "INSERT INTO transaction_splits (id, transaction_id, category, amount, notes, created_at) VALUES ('sp_p2', 'tx_pend_p1', 'Shopping', 5, NULL, ?)",
      args: [now],
    });
    await db.execute({
      sql: "INSERT INTO shared_ious (id, transaction_id, person_name, owed_amount, status, created_at, updated_at) VALUES ('iou_p1', 'tx_pend_p1', 'Alex', 5, 'open', ?, ?)",
      args: [now, now],
    });

    vi.spyOn(PlaidApi.prototype, "accountsGet").mockResolvedValue({
      data: {
        accounts: [
          {
            account_id: "pa_p1",
            name: "Checking",
            type: "depository",
            subtype: "checking",
            balances: { current: 1500, available: 1500, limit: null, iso_currency_code: "USD" },
          },
        ],
      },
    } as never);

    const bulkAdded = Array.from({ length: 114 }, (_, i) => ({
      transaction_id: `plaid_bulk_${i}`,
      account_id: "pa_p1",
      date: "2026-12-11",
      name: `Store ${i}`,
      merchant_name: `Store ${i}`,
      amount: 10 + i * 0.1,
      iso_currency_code: "USD",
      pending: false,
      personal_finance_category: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_SUPERSTORES" },
    }));

    vi.spyOn(PlaidApi.prototype, "transactionsSync").mockResolvedValue({
      data: {
        added: [
          ...bulkAdded,
          {
            transaction_id: "plaid_post_p1",
            pending_transaction_id: "plaid_pend_p1",
            account_id: "pa_p1",
            date: "2026-12-11",
            name: "COFFEE SHOP POSTED",
            merchant_name: "Coffee Shop",
            amount: 15,
            iso_currency_code: "USD",
            pending: false,
            personal_finance_category: { primary: "FOOD_AND_DRINK", detailed: "FOOD_AND_DRINK_COFFEE" },
          },
        ],
        modified: [],
        removed: [{ transaction_id: "plaid_pend_p1" }],
        next_cursor: "cur_p1",
        has_more: false,
      },
    } as never);

    const res = await syncPlaidItem("item_p1");
    expect(res.added).toBe(115);

    const totalTx = await db.execute("SELECT COUNT(*) AS c FROM transactions");
    expect(Number(totalTx.rows[0].c)).toBe(115); // 114 bulk + 1 posted (pending removed)

    const posted = await db.execute(
      "SELECT id, user_category, tags, notes FROM transactions WHERE plaid_transaction_id = 'plaid_post_p1'"
    );
    expect(posted.rows).toHaveLength(1);
    const postedId = String(posted.rows[0].id);
    expect(String(posted.rows[0].user_category)).toBe("Coffee");
    expect(String(posted.rows[0].tags)).toBe('["work"]');
    expect(String(posted.rows[0].notes)).toBe("Team run");

    const splits = await db.execute({
      sql: "SELECT COUNT(*) AS c FROM transaction_splits WHERE transaction_id = ?",
      args: [postedId],
    });
    expect(Number(splits.rows[0].c)).toBe(2);

    const iou = await db.execute({
      sql: "SELECT owed_amount FROM shared_ious WHERE transaction_id = ?",
      args: [postedId],
    });
    expect(Number(iou.rows[0].owed_amount)).toBe(5);
  });

  it("fetchJson handles non-JSON error responses gracefully with fallback status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("<html>502 Bad Gateway</html>", {
          status: 502,
          headers: { "Content-Type": "text/html" },
        })
      )
    );
    await expect(
      fetchJson("/api/test", { fallbackError: "Sync failed" })
    ).rejects.toThrow("Sync failed (HTTP 502)");
  });
});
