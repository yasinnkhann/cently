import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@libsql/client";
import { getDb, resetDbForTests } from "@/lib/db";
import { exportCentlyBackup, restoreCentlyBackup } from "@/lib/backup";
import { loadDashboardPayload } from "@/lib/analytics";
import {
  DELETE as resetLiability,
  PUT as putLiability,
} from "@/app/api/accounts/[id]/liability/route";

describe("Backup gaps & editable liability overrides", () => {
  afterEach(() => {
    resetDbForTests();
  });

  it("exports and restores planned_events, recurring end dates/countdowns, and user_overridden liabilities", async () => {
    const srcDb = createClient({ url: ":memory:" });
    resetDbForTests(srcDb);
    const db1 = await getDb();

    await db1.execute({
      sql: `INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at)
            VALUES ('item_1', 'p_item_1', 'Chase', 'enc', 'active', 0, 1)`,
      args: [],
    });
    await db1.execute({
      sql: `INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at)
            VALUES ('acc_cc', 'item_1', 'p_acc_cc', 'Sapphire', 'credit', 'credit card', 2000, 'USD', 0, 1)`,
      args: [],
    });
    await db1.execute({
      sql: `INSERT INTO manual_recurring (
              id, merchant_key, name, category, direction, amount, cadence, next_due_date,
              end_date, payments_remaining, account_name, status, created_at, updated_at
            ) VALUES (
              'mrec_1', 'isa loan', 'ISA Loan', 'Loans & Debt', 'expense', 687.54, 'monthly', '2027-01-27',
              '2027-10-27', 10, 'Checking', 'active', 1, 2
            )`,
      args: [],
    });
    await db1.execute({
      sql: `INSERT INTO recurring_overrides (
              merchant_key, status, custom_name, end_date, payments_remaining, updated_at
            ) VALUES ('car lease', 'active', 'Honda Lease', '2027-08-15', 8, 3)`,
      args: [],
    });
    await db1.execute({
      sql: `INSERT INTO planned_events (
              id, name, kind, cadence, amount, effective_date, end_date, notes, created_at, updated_at
            ) VALUES (
              'pe_1', 'Annual Bonus', 'income', 'one_time', 5000, '2027-03-15', NULL, 'Est.', 1, 2
            )`,
      args: [],
    });

    const putRes = await putLiability(
      new Request("http://localhost/api/accounts/acc_cc/liability", {
        method: "PUT",
        body: JSON.stringify({
          apr: 19.99,
          minimumPayment: 65,
          nextDueDate: "2027-01-15",
          lastStatementBalance: 1850,
        }),
      }),
      { params: Promise.resolve({ id: "acc_cc" }) }
    );
    expect(putRes.status).toBe(200);

    // Invalid APR rejected
    const badRes = await putLiability(
      new Request("http://localhost/api/accounts/acc_cc/liability", {
        method: "PUT",
        body: JSON.stringify({ apr: 150 }),
      }),
      { params: Promise.resolve({ id: "acc_cc" }) }
    );
    expect(badRes.status).toBe(400);

    const backup = await exportCentlyBackup(db1);
    expect(backup.plannedEvents).toHaveLength(1);
    expect(backup.manualRecurring[0]?.endDate).toBe("2027-10-27");
    expect(backup.manualRecurring[0]?.paymentsRemaining).toBe(10);
    expect(backup.recurringOverrides[0]?.endDate).toBe("2027-08-15");
    expect(backup.recurringOverrides[0]?.paymentsRemaining).toBe(8);
    expect(backup.accountLiabilities?.[0]?.userOverridden).toBe(true);

    // Restore into fresh DB
    const dstDb = createClient({ url: ":memory:" });
    resetDbForTests(dstDb);
    const db2 = await getDb();
    await db2.execute({
      sql: `INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at)
            VALUES ('item_new', 'p_item_new', 'Chase', 'enc', 'active', 0, 1)`,
      args: [],
    });
    await db2.execute({
      sql: `INSERT INTO accounts (id, item_id, plaid_account_id, name, type, subtype, current_balance, iso_currency_code, hidden, updated_at)
            VALUES ('acc_new_cc', 'item_new', 'p_acc_cc', 'Sapphire', 'credit', 'credit card', 2000, 'USD', 0, 1)`,
      args: [],
    });

    const restoreRes = await restoreCentlyBackup(db2, JSON.parse(JSON.stringify(backup)));
    expect(restoreRes.plannedEvents).toBe(1);

    const payload = await loadDashboardPayload(null, { readOnly: true });
    expect(payload.plannedEvents?.[0]?.name).toBe("Annual Bonus");
    const restoredLiab = payload.liabilities.find((l) => l.accountId === "acc_new_cc");
    expect(restoredLiab?.apr).toBe(19.99);
    expect(restoredLiab?.minimumPayment).toBe(65);
    expect(restoredLiab?.userOverridden).toBe(true);

    const mRecRes = await db2.execute("SELECT end_date, payments_remaining FROM manual_recurring WHERE id = 'mrec_1'");
    expect(String(mRecRes.rows[0].end_date)).toBe("2027-10-27");
    expect(Number(mRecRes.rows[0].payments_remaining)).toBe(10);

    const oRecRes = await db2.execute("SELECT end_date, payments_remaining FROM recurring_overrides WHERE merchant_key = 'car lease'");
    expect(String(oRecRes.rows[0].end_date)).toBe("2027-08-15");
    expect(Number(oRecRes.rows[0].payments_remaining)).toBe(8);

    // Simulated Plaid sync upsert respects user_overridden = 1
    await db2.execute({
      sql: `
        INSERT INTO account_liabilities (
          account_id, kind, apr, minimum_payment, next_due_date,
          last_statement_balance, origination_principal, updated_at
        )
        VALUES ('acc_new_cc', 'credit', 29.99, 99, '2027-02-01', 999, NULL, 999)
        ON CONFLICT(account_id) DO UPDATE SET
          apr = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.apr ELSE excluded.apr END,
          minimum_payment = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.minimum_payment ELSE excluded.minimum_payment END,
          next_due_date = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.next_due_date ELSE excluded.next_due_date END,
          last_statement_balance = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.last_statement_balance ELSE excluded.last_statement_balance END,
          updated_at = excluded.updated_at
      `,
      args: [],
    });
    const afterSync = await db2.execute("SELECT apr, minimum_payment, next_due_date, last_statement_balance FROM account_liabilities WHERE account_id = 'acc_new_cc'");
    expect(Number(afterSync.rows[0].apr)).toBe(19.99);
    expect(Number(afterSync.rows[0].minimum_payment)).toBe(65);
    expect(String(afterSync.rows[0].next_due_date)).toBe("2027-01-15");
    expect(Number(afterSync.rows[0].last_statement_balance)).toBe(1850);

    // Resetting clears user_overridden
    const resetRes = await resetLiability(
      new Request("http://localhost/api/accounts/acc_new_cc/liability", { method: "DELETE" }),
      { params: Promise.resolve({ id: "acc_new_cc" }) }
    );
    expect(resetRes.status).toBe(200);
    const afterReset = await db2.execute("SELECT user_overridden FROM account_liabilities WHERE account_id = 'acc_new_cc'");
    expect(Number(afterReset.rows[0].user_overridden)).toBe(0);
  });
});
