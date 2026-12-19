import crypto from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@libsql/client";
import { NextRequest } from "next/server";
import { PlaidApi } from "plaid";
import { getDb, resetDbForTests } from "@/lib/db";
import { resetRateLimitsForTests } from "@/lib/security";
import { middleware } from "@/middleware";
import { POST as postLogin } from "@/app/api/auth/login/route";
import { PUT as putNotifications } from "@/app/api/notifications/route";
import { POST as postBackup } from "@/app/api/backup/route";
import { GET as getTransactions } from "@/app/api/transactions/route";
import { PUT as putSplits } from "@/app/api/transactions/[id]/splits/route";
import { POST as postImportCsv } from "@/app/api/import/csv/route";
import { POST as postPlaidWebhook } from "@/app/api/plaid/webhook/route";

describe("Batch 4 — API Route & Middleware Coverage", () => {
  beforeEach(() => {
    resetRateLimitsForTests();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  it("enforces same-origin CSRF checks in middleware even when auth is disabled and on /api/auth/login", async () => {
    vi.stubEnv("CENTLY_PASSWORD", "");
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    vi.stubEnv("ALLOWED_GOOGLE_EMAILS", "");

    const crossBudgets = new NextRequest("http://localhost:3001/api/budgets", {
      method: "POST",
      headers: {
        host: "localhost:3001",
        origin: "https://evil.example",
      },
    });
    expect((await middleware(crossBudgets)).status).toBe(403);

    const crossLogin = new NextRequest("http://localhost:3001/api/auth/login", {
      method: "POST",
      headers: {
        host: "localhost:3001",
        origin: "https://evil.example",
      },
    });
    expect((await middleware(crossLogin)).status).toBe(403);

    const webhookReq = new NextRequest("http://localhost:3001/api/plaid/webhook", {
      method: "POST",
      headers: {
        host: "localhost:3001",
        origin: "https://plaid.com",
      },
    });
    expect((await middleware(webhookReq)).status).toBe(200);
  });

  it("rate-limits passcode login attempts with 429 and Retry-After", async () => {
    vi.stubEnv("CENTLY_PASSWORD", "super-secret-pass");
    for (let i = 0; i < 10; i++) {
      const res = await postLogin(
        new Request("http://localhost:3001/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9" },
          body: JSON.stringify({ password: "wrong" }),
        })
      );
      expect(res.status).toBe(401);
    }

    const limited = await postLogin(
      new Request("http://localhost:3001/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9" },
        body: JSON.stringify({ password: "wrong" }),
      })
    );
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("validates notifications inputs and malformed backup JSON cleanly", async () => {
    const badHttp = await putNotifications(
      new Request("http://localhost/api/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ webhookUrl: "http://example.com/hook" }),
      })
    );
    expect(badHttp.status).toBe(400);

    const badLocal = await putNotifications(
      new Request("http://localhost/api/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ webhookUrl: "https://127.0.0.1/hook" }),
      })
    );
    expect(badLocal.status).toBe(400);

    const badEmail = await putNotifications(
      new Request("http://localhost/api/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ emailTo: "not-an-email" }),
      })
    );
    expect(badEmail.status).toBe(400);

    const badThresh = await putNotifications(
      new Request("http://localhost/api/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ largeTxThreshold: "abc" }),
      })
    );
    expect(badThresh.status).toBe(400);

    const badJson = await postBackup(
      new Request("http://localhost/api/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{not json",
      })
    );
    expect(badJson.status).toBe(400);
  });

  it("nets IOUs in GET /api/transactions, escapes LIKE wildcards, atomically updates splits, and deduplicates CSV imports", async () => {
    const now = Date.now();
    const db = createClient({ url: ":memory:" });
    resetDbForTests(db);
    await getDb();

    await db.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_t', 'pi_t', 'Chase', 'manual', 'active', 0, ?)",
      args: [now],
    });
    await db.execute({
      sql: "INSERT INTO accounts (id, item_id, name, type, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_t', 'item_t', 'Checking', 'depository', 5000, 'USD', 0, ?)",
      args: [now],
    });
    await db.execute({
      sql: "INSERT INTO transactions (id, account_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, source, created_at, updated_at) VALUES ('tx_iou', 'acc_t', '2026-11-10', 'Dinner 50% Off', 'dinner', 120, 'USD', 'Dining', 0, 0, 0, 'manual', ?, ?)",
      args: [now, now],
    });
    await db.execute({
      sql: "INSERT INTO transactions (id, account_id, date, name, normalized_merchant, amount, iso_currency_code, category, pending, is_transfer, is_excluded, source, created_at, updated_at) VALUES ('tx_other', 'acc_t', '2026-11-11', 'Regular Lunch', 'lunch', 20, 'USD', 'Dining', 0, 0, 0, 'manual', ?, ?)",
      args: [now, now],
    });
    await db.execute({
      sql: "INSERT INTO shared_ious (id, transaction_id, owed_amount, person_name, status, created_at, updated_at) VALUES ('iou_t', 'tx_iou', 60, 'Pat', 'open', ?, ?)",
      args: [now, now],
    });

    // Search with literal '%' matches only 'Dinner 50% Off' (not wildcard all)
    const txRes = await getTransactions(
      new Request("http://localhost/api/transactions?scope=all&search=50%25")
    );
    expect(txRes.status).toBe(200);
    const txBody = (await txRes.json()) as {
      total: number;
      totals: { spending: number };
      transactions: Array<{ iou?: { owedAmount: number } }>;
    };
    expect(txBody.total).toBe(1);
    expect(txBody.totals.spending).toBe(60);
    expect(txBody.transactions[0].iou?.owedAmount).toBe(60);

    // Splits reject mismatched total and atomically replace on valid sum
    const badSplit = await putSplits(
      new Request("http://localhost/api/transactions/tx_other/splits", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          splits: [
            { category: "Dining", amount: 5 },
            { category: "Groceries", amount: 5 },
          ],
        }),
      }),
      { params: Promise.resolve({ id: "tx_other" }) }
    );
    expect(badSplit.status).toBe(400);

    const goodSplit = await putSplits(
      new Request("http://localhost/api/transactions/tx_other/splits", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          splits: [
            { category: "Dining", amount: 12 },
            { category: "Groceries", amount: 8 },
          ],
        }),
      }),
      { params: Promise.resolve({ id: "tx_other" }) }
    );
    expect(goodSplit.status).toBe(200);

    // CSV import deduplicates cleanly on repeat upload
    const csv = "Date,Description,Amount\n11/01/2026,Whole Foods,-45.20\n11/02/2026,Payroll,2000.00";
    const imp1 = (await (
      await postImportCsv(
        new Request("http://localhost/api/import/csv", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ csvText: csv, accountName: "Test CSV" }),
        })
      )
    ).json()) as { imported: number; duplicates: number };
    expect(imp1.imported).toBe(2);
    expect(imp1.duplicates).toBe(0);

    const imp2 = (await (
      await postImportCsv(
        new Request("http://localhost/api/import/csv", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ csvText: csv, accountName: "Test CSV" }),
        })
      )
    ).json()) as { imported: number; duplicates: number };
    expect(imp2.imported).toBe(0);
    expect(imp2.duplicates).toBe(2);
  });

  it("rejects invalid Plaid webhook signatures and handles signed ES256 ITEM PENDING_EXPIRATION webhooks", async () => {
    vi.stubEnv("PLAID_ENV", "sandbox");
    vi.stubEnv("PLAID_CLIENT_ID", "test-cid");
    vi.stubEnv("PLAID_SANDBOX_SECRET", "test-sec");

    const now = Date.now();
    const db = createClient({ url: ":memory:" });
    resetDbForTests(db);
    await getDb();
    await db.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_wh', 'pi_wh_1', 'Chase', 'enc', 'active', 0, ?)",
      args: [now],
    });

    const unauth = await postPlaidWebhook(
      new Request("http://localhost/api/plaid/webhook", {
        method: "POST",
        body: JSON.stringify({ webhook_type: "ITEM" }),
      })
    );
    expect(unauth.status).toBe(401);

    // Generate real P-256 (ES256) keypair and mock Plaid's public key lookup
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "prime256v1" });
    const pubJwk = publicKey.export({ format: "jwk" });
    vi.spyOn(PlaidApi.prototype, "webhookVerificationKeyGet").mockResolvedValue({
      data: {
        key: {
          kty: pubJwk.kty!,
          crv: pubJwk.crv!,
          x: pubJwk.x!,
          y: pubJwk.y!,
        },
      },
    } as never);

    const rawBody = JSON.stringify({
      webhook_type: "ITEM",
      webhook_code: "PENDING_EXPIRATION",
      item_id: "pi_wh_1",
    });
    const sha256 = crypto.createHash("sha256").update(rawBody, "utf8").digest("hex");
    const hdr = Buffer.from(JSON.stringify({ alg: "ES256", kid: "kid_test_1" })).toString("base64url");
    const pld = Buffer.from(
      JSON.stringify({ iat: Math.floor(Date.now() / 1000), request_body_sha256: sha256 })
    ).toString("base64url");
    const sig = crypto
      .sign("sha256", Buffer.from(`${hdr}.${pld}`), { key: privateKey, dsaEncoding: "ieee-p1363" })
      .toString("base64url");

    const okRes = await postPlaidWebhook(
      new Request("http://localhost/api/plaid/webhook", {
        method: "POST",
        headers: { "plaid-verification": `${hdr}.${pld}.${sig}` },
        body: rawBody,
      })
    );
    expect(okRes.status).toBe(200);

    const row = await db.execute("SELECT status FROM plaid_items WHERE id = 'item_wh'");
    expect(String(row.rows[0].status)).toBe("needs_reauth");
  });
});
