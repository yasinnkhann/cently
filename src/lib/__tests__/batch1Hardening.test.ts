import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@libsql/client";
import { getDb, resetDbForTests } from "@/lib/db";
import { exportCentlyBackup, restoreCentlyBackup } from "@/lib/backup";
import { escapeCsvCell } from "@/lib/format";
import { dispatchAlertsDigest } from "@/lib/notifications";
import { encryptSecret } from "@/lib/crypto";
import { PlaidApi } from "plaid";
import * as plaidMod from "@/lib/plaid";
import {
  checkRateLimit,
  escapeHtml,
  escapeLikePattern,
  isSameOriginMutationRequest,
  resetRateLimitsForTests,
  validateWebhookUrl,
} from "@/lib/security";

describe("Batch 1 Hardening — Security, Backup, Notifications & Plaid Sync", () => {
  beforeEach(() => {
    resetRateLimitsForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("refuses ephemeral encryption keys on Vercel when TOKEN_ENCRYPTION_KEY is missing", async () => {
    vi.resetModules();
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("TOKEN_ENCRYPTION_KEY", "");
    const freshCrypto = await import("@/lib/crypto");
    expect(() => freshCrypto.encryptSecret("access-prod-secret")).toThrow(/TOKEN_ENCRYPTION_KEY/);
  });

  it("validates outbound webhook URLs against SSRF targets", () => {
    expect(validateWebhookUrl("https://discord.com/api/webhooks/123/abc").ok).toBe(true);
    expect(validateWebhookUrl("http://discord.com/api/webhooks/123/abc").ok).toBe(false);
    expect(validateWebhookUrl("https://localhost:3000/hook").ok).toBe(false);
    expect(validateWebhookUrl("https://127.0.0.1/hook").ok).toBe(false);
    expect(validateWebhookUrl("https://169.254.169.254/latest/meta-data/").ok).toBe(false);
    expect(validateWebhookUrl("https://10.0.0.5/hook").ok).toBe(false);
    expect(validateWebhookUrl("https://192.168.1.20/hook").ok).toBe(false);
    expect(validateWebhookUrl("https://172.16.0.1/hook").ok).toBe(false);
    expect(validateWebhookUrl("https://[::1]/hook").ok).toBe(false);
    expect(validateWebhookUrl("https://2130706433/hook").ok).toBe(false);
    expect(validateWebhookUrl("https://user:pass@example.com/hook").ok).toBe(false);
  });

  it("escapes SQL LIKE wildcards, HTML, CSV formulas, and enforces rate limits & same-origin", () => {
    expect(escapeLikePattern("100%_test\\path")).toBe("100\\%\\_test\\\\path");
    expect(escapeHtml(`<img src=x onerror="alert('1')">&`)).toBe(
      "&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;"
    );
    expect(escapeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(escapeCsvCell("+123")).toBe("'+123");
    expect(escapeCsvCell("Normal, text")).toBe('"Normal, text"');

    expect(
      isSameOriginMutationRequest({
        method: "POST",
        hostHeader: "cently.vercel.app",
        secFetchSiteHeader: "same-site",
      }).ok
    ).toBe(false);
    expect(
      isSameOriginMutationRequest({
        method: "POST",
        hostHeader: "cently.vercel.app",
        secFetchSiteHeader: "same-origin",
        originHeader: "https://cently.vercel.app",
      }).ok
    ).toBe(true);

    expect(checkRateLimit({ key: "login:1.2.3.4", max: 2, windowMs: 60_000, nowMs: 1000 }).ok).toBe(true);
    expect(checkRateLimit({ key: "login:1.2.3.4", max: 2, windowMs: 60_000, nowMs: 2000 }).ok).toBe(true);
    const blocked = checkRateLimit({ key: "login:1.2.3.4", max: 2, windowMs: 60_000, nowMs: 3000 });
    expect(blocked.ok).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    expect(checkRateLimit({ key: "login:1.2.3.4", max: 2, windowMs: 60_000, nowMs: 65_000 }).ok).toBe(true);
  });

  it("blocks private webhook URLs and escapes HTML in alert emails", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test_123");
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ id: "mail_1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await dispatchAlertsDigest(
      [
        {
          id: "a1",
          severity: "danger",
          kind: "large_tx",
          title: `<script>alert("x")</script>`,
          detail: `Merchant <b>Evil & Co</b>`,
          targetTab: "transactions",
        },
      ],
      {
        webhookUrl: "http://127.0.0.1:9999/steal",
        emailTo: "owner@example.com",
        notifyPriceHikes: true,
        notifyBillsDue: true,
        notifyOverBudget: true,
        notifyLargeTx: true,
        largeTxThreshold: 500,
        updatedAt: Date.now(),
      }
    );

    expect(res.sentWebhook).toBe(false);
    expect(res.errors.some((e) => e.includes("Blocked webhook URL"))).toBe(true);
    expect(res.sentEmail).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(String(init.body)) as { html: string };
    expect(body.html).not.toContain("<script>");
    expect(body.html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(body.html).toContain("&lt;b&gt;Evil &amp; Co&lt;/b&gt;");
  });

  it("preserves manual items, customizations, liabilities, duplicate overrides, 0% Roth return, and rolls back on invalid backup", async () => {
    const now = Date.now();
    const db1 = createClient({ url: ":memory:" });
    resetDbForTests(db1);
    await getDb();

    await db1.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_manual_default', 'manual_item', 'Manual & CSV Imports', 'manual', 'active', 0, ?)",
      args: [now],
    });
    await db1.execute({
      sql: "INSERT INTO accounts (id, item_id, name, custom_name, apy, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_manual_default', 'item_manual_default', 'Cash Box', 'My Cash Stash', 3.5, 'depository', 'checking', 500, 'USD', 0, ?)",
      args: [now],
    });
    await db1.execute({
      sql: "INSERT INTO transactions (id, account_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, user_category, notes, source, created_at, updated_at) VALUES ('tx_m1', 'acc_manual_default', '2026-11-05', 'Corner Shop', 'corner shop', 12, 'USD', 'Shopping', 0, 0, 0, 'Groceries', 'Note A', 'manual', ?, ?)",
      args: [now, now],
    });
    await db1.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_bank_1', 'plaid_item_1', 'Chase', 'enc', 'active', 0, ?)",
      args: [now],
    });
    await db1.execute({
      sql: "INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_cc_1', 'item_bank_1', 'pa_cc_1', 'Sapphire', 'credit', 'credit card', 1000, 'USD', 0, ?)",
      args: [now],
    });
    await db1.execute({
      sql: "INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_roth_1', 'item_bank_1', 'pa_roth_1', 'Roth IRA', 'investment', 'roth', 5000, 'USD', 0, ?)",
      args: [now],
    });
    await db1.execute({
      sql: "INSERT INTO account_liabilities (account_id, kind, apr, minimum_payment, next_due_date, last_statement_balance, updated_at) VALUES ('acc_cc_1', 'credit', 24.99, 35, '2026-12-20', 800, ?)",
      args: [now],
    });
    await db1.execute({
      sql: "INSERT INTO investment_transactions (id, account_id, name, date, type, subtype, quantity, price, amount, tax_year, source, created_at) VALUES ('itx_man_roth', 'acc_roth_1', 'Manual Roth', '2026-04-01', 'cash', 'contribution', 0, 0, -500, 2025, 'manual', ?)",
      args: [now],
    });
    await db1.execute({
      sql: "INSERT INTO roth_settings (id, is_catch_up_50, prior_contributions_basis, expected_return_pct, years_to_retirement, updated_at) VALUES ('default', 0, 1000, 0, 20, ?)",
      args: [now],
    });
    await db1.execute({
      sql: "INSERT INTO financial_goals (id, name, type, target_amount, current_amount, monthly_contribution, linked_account_id, color, created_at, updated_at) VALUES ('goal_1', 'Cash Goal', 'savings', 1000, 200, 100, NULL, '#10b981', ?, ?)",
      args: [now, now],
    });
    // Two identical same-day charges with distinct overrides
    await db1.execute({
      sql: "INSERT INTO transactions (id, account_id, plaid_transaction_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, user_category, notes, source, created_at, updated_at) VALUES ('tx_dup_1', 'acc_cc_1', 'p_dup_1', '2026-11-10', 'Blue Bottle', 'blue bottle', 6.5, 'USD', 'Dining', 0, 0, 0, 'Coffee', 'Morning', 'plaid', ?, ?)",
      args: [now, now],
    });
    await db1.execute({
      sql: "INSERT INTO transactions (id, account_id, plaid_transaction_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, notes, source, created_at, updated_at) VALUES ('tx_dup_2', 'acc_cc_1', 'p_dup_2', '2026-11-10', 'Blue Bottle', 'blue bottle', 6.5, 'USD', 'Dining', 0, 0, 0, 'Afternoon', 'plaid', ?, ?)",
      args: [now, now],
    });
    await db1.execute({
      sql: "INSERT INTO transactions (id, account_id, plaid_transaction_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, source, created_at, updated_at) VALUES ('tx_settle_1', 'acc_cc_1', 'p_settle_1', '2026-11-11', 'Venmo from Alex', 'venmo alex', -20, 'USD', 'Transfer', 0, 1, 0, 'plaid', ?, ?)",
      args: [now, now],
    });
    await db1.execute({
      sql: "INSERT INTO shared_ious (id, transaction_id, owed_amount, person_name, status, settled_tx_id, created_at, updated_at) VALUES ('iou_1', 'tx_dup_1', 20, 'Alex', 'settled', 'tx_settle_1', ?, ?)",
      args: [now, now],
    });

    const backup = await exportCentlyBackup(db1);
    expect(backup.rothSettings?.expectedReturnPct).toBe(0);
    expect(backup.accountLiabilities?.length).toBe(1);

    // Restore into a second DB that already has item_manual_default AND relinked Plaid accounts with new IDs
    const db2 = createClient({ url: ":memory:" });
    resetDbForTests(db2);
    await getDb();

    await db2.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_manual_default', 'manual_item', 'Manual & CSV Imports', 'manual', 'active', 0, ?)",
      args: [now],
    });
    await db2.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_bank_new', 'plaid_item_new', 'Chase', 'enc', 'active', 0, ?)",
      args: [now],
    });
    await db2.execute({
      sql: "INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_cc_new', 'item_bank_new', 'pa_cc_1', 'Sapphire', 'credit', 'credit card', 1000, 'USD', 0, ?)",
      args: [now],
    });
    await db2.execute({
      sql: "INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_roth_new', 'item_bank_new', 'pa_roth_1', 'Roth IRA', 'investment', 'roth', 5000, 'USD', 0, ?)",
      args: [now],
    });
    await db2.execute({
      sql: "INSERT INTO financial_goals (id, name, type, target_amount, current_amount, monthly_contribution, linked_account_id, color, created_at, updated_at) VALUES ('goal_1', 'Cash Goal', 'savings', 1000, 200, 100, 'acc_cc_new', '#10b981', ?, ?)",
      args: [now, now],
    });
    // Relinked tx rows with brand-new IDs AND no plaid_transaction_id match on duplicates
    await db2.execute({
      sql: "INSERT INTO transactions (id, account_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, source, created_at, updated_at) VALUES ('tx_d_a', 'acc_cc_new', '2026-11-10', 'Blue Bottle', 'blue bottle', 6.5, 'USD', 'Dining', 0, 0, 0, 'plaid', ?, ?)",
      args: [now, now],
    });
    await db2.execute({
      sql: "INSERT INTO transactions (id, account_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, user_category, source, created_at, updated_at) VALUES ('tx_d_b', 'acc_cc_new', '2026-11-10', 'Blue Bottle', 'blue bottle', 6.5, 'USD', 'Dining', 0, 0, 0, 'ExistingCat', 'plaid', ?, ?)",
      args: [now, now],
    });
    await db2.execute({
      sql: "INSERT INTO transactions (id, account_id, plaid_transaction_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, source, created_at, updated_at) VALUES ('tx_settle_new', 'acc_cc_new', 'p_settle_1', '2026-11-11', 'Venmo from Alex', 'venmo alex', -20, 'USD', 'Transfer', 0, 1, 0, 'plaid', ?, ?)",
      args: [now, now],
    });

    // Mutate backup override plaidTransactionIds so signature matching is exercised
    const mutatedBackup = structuredClone(backup);
    mutatedBackup.transactionOverrides = mutatedBackup.transactionOverrides.map((ov) => ({
      ...ov,
      plaidTransactionId: null,
    }));

    await restoreCentlyBackup(db2, mutatedBackup);

    const manualItem = await db2.execute("SELECT access_token_enc FROM plaid_items WHERE item_id = 'manual_item'");
    expect(String(manualItem.rows[0].access_token_enc)).toBe("manual");

    const manualAcc = await db2.execute("SELECT custom_name, apy FROM accounts WHERE id = 'acc_manual_default'");
    expect(String(manualAcc.rows[0].custom_name)).toBe("My Cash Stash");
    expect(Number(manualAcc.rows[0].apy)).toBe(3.5);

    const liab = await db2.execute("SELECT apr FROM account_liabilities WHERE account_id = 'acc_cc_new'");
    expect(Number(liab.rows[0].apr)).toBe(24.99);

    const roth = await db2.execute("SELECT expected_return_pct FROM roth_settings WHERE id = 'default'");
    expect(Number(roth.rows[0].expected_return_pct)).toBe(0);

    const manInv = await db2.execute("SELECT account_id FROM investment_transactions WHERE id = 'itx_man_roth'");
    expect(String(manInv.rows[0].account_id)).toBe("acc_roth_new");

    const goal = await db2.execute("SELECT linked_account_id FROM financial_goals WHERE id = 'goal_1'");
    expect(goal.rows[0].linked_account_id).toBeNull();

    const dupNotes = await db2.execute("SELECT notes, user_category FROM transactions WHERE id IN ('tx_d_a', 'tx_d_b') ORDER BY id");
    const notesSet = new Set(dupNotes.rows.map((r) => String(r.notes)));
    expect(notesSet.has("Morning")).toBe(true);
    expect(notesSet.has("Afternoon")).toBe(true);
    expect(dupNotes.rows.some((r) => String(r.user_category) === "ExistingCat")).toBe(true);

    const iouRow = await db2.execute("SELECT settled_tx_id FROM shared_ious WHERE id = 'iou_1'");
    expect(String(iouRow.rows[0].settled_tx_id)).toBe("tx_settle_new");

    // Verify transaction rollback on invalid webhookUrl inside backup
    const badBackup = {
      version: 1,
      budgets: [{ category: "RollbackTestCat", monthlyLimit: 123, rollover: false, updatedAt: now }],
      notificationSettings: {
        webhookUrl: "http://127.0.0.1/evil",
        emailTo: null,
        notifyPriceHikes: true,
        notifyBillsDue: true,
        notifyOverBudget: true,
        notifyLargeTx: true,
        largeTxThreshold: 500,
        updatedAt: now,
      },
    };
    await expect(restoreCentlyBackup(db2, badBackup)).rejects.toThrow(/webhookUrl/);
    const rolledBack = await db2.execute("SELECT * FROM budgets WHERE category = 'RollbackTestCat'");
    expect(rolledBack.rows.length).toBe(0);
  });

  it("preserves metadata across pending→posted Plaid transitions, retries pagination mutations, matches out-of-order refunds, and prunes removed investment tx", async () => {
    const now = Date.now();
    const db = createClient({ url: ":memory:" });
    resetDbForTests(db);
    await getDb();

    const encToken = encryptSecret("access-sandbox-batch1-test");
    await db.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, cursor, status, is_demo, created_at) VALUES ('item_live_1', 'pi_live_1', 'Fidelity', ?, 'cur_0', 'active', 0, ?)",
      args: [encToken, now],
    });
    await db.execute({
      sql: "INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_chk_1', 'item_live_1', 'pa_chk_1', 'Checking', 'depository', 'checking', 2000, 'USD', 0, ?)",
      args: [now],
    });
    await db.execute({
      sql: "INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_inv_1', 'item_live_1', 'pa_inv_1', 'Brokerage', 'investment', 'brokerage', 10000, 'USD', 0, ?)",
      args: [now],
    });
    // Existing pending transaction with user override, tag, note, split, and IOU
    await db.execute({
      sql: "INSERT INTO transactions (id, account_id, plaid_transaction_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, user_category, tags, notes, source, created_at, updated_at) VALUES ('tx_pend_1', 'acc_chk_1', 'plaid_pend_1', '2026-12-10', 'Target Store', 'target', 100, 'USD', 'Shopping', 1, 0, 0, 'Household', '[\"shared\"]', 'Keep me', 'plaid', ?, ?)",
      args: [now, now],
    });
    await db.execute({
      sql: "INSERT INTO transaction_splits (id, transaction_id, category, amount, notes, created_at) VALUES ('sp_1', 'tx_pend_1', 'Groceries', 60, NULL, ?), ('sp_2', 'tx_pend_1', 'Household', 40, NULL, ?)",
      args: [now, now],
    });
    await db.execute({
      sql: "INSERT INTO shared_ious (id, transaction_id, owed_amount, person_name, status, created_at, updated_at) VALUES ('iou_p1', 'tx_pend_1', 25, 'Sam', 'open', ?, ?)",
      args: [now, now],
    });
    // Existing Plaid and manual investment transactions
    await db.execute({
      sql: "INSERT INTO investment_transactions (id, account_id, plaid_investment_transaction_id, name, date, type, amount, source, created_at) VALUES ('itx_stale', 'acc_inv_1', 'pitx_stale', 'Canceled Buy', '2026-12-01', 'buy', 100, 'plaid', ?), ('itx_keep_man', 'acc_inv_1', NULL, 'Manual Note', '2026-12-01', 'cash', -50, 'manual', ?)",
      args: [now, now],
    });

    vi.stubEnv("PLAID_ENV", "sandbox");
    vi.stubEnv("PLAID_CLIENT_ID", "test-client-id");
    vi.stubEnv("PLAID_SANDBOX_SECRET", "test-sandbox-secret");

    let syncCall = 0;
    const accountsGetSpy = vi.spyOn(PlaidApi.prototype, "accountsGet").mockResolvedValue({
      data: {
        accounts: [
          { account_id: "pa_chk_1", name: "Checking", type: "depository", subtype: "checking", balances: { current: 2000, available: 2000, limit: null, iso_currency_code: "USD" } },
          { account_id: "pa_inv_1", name: "Brokerage", type: "investment", subtype: "brokerage", balances: { current: 10000, available: null, limit: null, iso_currency_code: "USD" } },
        ],
      },
    } as never);
    vi.spyOn(PlaidApi.prototype, "transactionsSync").mockImplementation((async () => {
      syncCall += 1;
      if (syncCall === 1) {
        throw { response: { data: { error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION", error_message: "Mutated" } } };
      }
      return {
        data: {
          added: [
            // Refund appears BEFORE purchase in same batch
            {
              transaction_id: "plaid_ref_1",
              account_id: "pa_chk_1",
              date: "2026-12-12",
              name: "Nordstrom",
              merchant_name: "Nordstrom",
              amount: -80,
              iso_currency_code: "USD",
              pending: false,
              personal_finance_category: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES" },
            },
            {
              transaction_id: "plaid_buy_1",
              account_id: "pa_chk_1",
              date: "2026-12-11",
              name: "Nordstrom",
              merchant_name: "Nordstrom",
              amount: 80,
              iso_currency_code: "USD",
              pending: false,
              personal_finance_category: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES" },
            },
            // Posted replacement for pending tx
            {
              transaction_id: "plaid_post_1",
              pending_transaction_id: "plaid_pend_1",
              account_id: "pa_chk_1",
              date: "2026-12-11",
              name: "TARGET T-1234",
              merchant_name: "Target",
              amount: 100,
              iso_currency_code: "USD",
              pending: false,
              personal_finance_category: { primary: "GENERAL_MERCHANDISE", detailed: "GENERAL_MERCHANDISE_SUPERSTORES" },
            },
          ],
          modified: [],
          removed: [{ transaction_id: "plaid_pend_1" }],
          next_cursor: "cur_1",
          has_more: false,
        },
      };
    }) as never);
    vi.spyOn(PlaidApi.prototype, "investmentsHoldingsGet").mockResolvedValue({
      data: { accounts: [], securities: [], holdings: [] },
    } as never);
    vi.spyOn(PlaidApi.prototype, "investmentsTransactionsGet").mockResolvedValue({
      data: {
        total_investment_transactions: 1,
        securities: [],
        investment_transactions: [
          {
            investment_transaction_id: "pitx_active",
            account_id: "pa_inv_1",
            security_id: null,
            name: "FXAIX Buy",
            date: "2026-12-10",
            type: "buy",
            subtype: "buy",
            quantity: 1,
            price: 200,
            amount: 200,
            fees: 0,
            iso_currency_code: "USD",
          },
        ],
      },
    } as never);

    const result = await plaidMod.syncPlaidItem("item_live_1");
    expect(result.added).toBe(3);
    expect(syncCall).toBe(2);

    const posted = await db.execute("SELECT id, user_category, tags, notes FROM transactions WHERE plaid_transaction_id = 'plaid_post_1'");
    expect(posted.rows.length).toBe(1);
    expect(String(posted.rows[0].user_category)).toBe("Household");
    expect(String(posted.rows[0].tags)).toBe('["shared"]');
    expect(String(posted.rows[0].notes)).toBe("Keep me");

    const postedId = String(posted.rows[0].id);
    const splits = await db.execute({ sql: "SELECT COUNT(*) AS c FROM transaction_splits WHERE transaction_id = ?", args: [postedId] });
    expect(Number(splits.rows[0].c)).toBe(2);
    const iou = await db.execute({ sql: "SELECT owed_amount FROM shared_ious WHERE transaction_id = ?", args: [postedId] });
    expect(Number(iou.rows[0].owed_amount)).toBe(25);

    const refund = await db.execute("SELECT offset_category FROM transactions WHERE plaid_transaction_id = 'plaid_ref_1'");
    expect(String(refund.rows[0].offset_category)).toBe("Shopping");

    const invTx = await db.execute("SELECT id FROM investment_transactions ORDER BY id");
    const invIds = invTx.rows.map((r) => String(r.id));
    expect(invIds).toContain("itx_keep_man");
    expect(invIds).not.toContain("itx_stale");
    expect(invIds.length).toBe(2);

    // Virtual/local items skip decryptSecret cleanly
    await db.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_local_legacy', 'manual_item', 'Manual', 'local', 'active', 0, ?)",
      args: [now],
    });
    const skipped = await plaidMod.syncPlaidItem("item_local_legacy");
    expect(skipped.added).toBe(0);

    // PENDING_EXPIRATION marks item needs_reauth
    accountsGetSpy.mockRejectedValueOnce({
      response: { data: { error_code: "PENDING_EXPIRATION", error_message: "Consent expiring" } },
    });
    await expect(plaidMod.syncPlaidItem("item_live_1")).rejects.toThrow(/Consent expiring/);
    const itemStatus = await db.execute("SELECT status FROM plaid_items WHERE id = 'item_live_1'");
    expect(String(itemStatus.rows[0].status)).toBe("needs_reauth");
  });
});
