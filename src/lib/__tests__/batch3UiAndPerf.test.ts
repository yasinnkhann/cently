import { afterEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@libsql/client";
import { redactDollarText } from "@/components/PrivacyProvider";
import { fetchJson } from "@/lib/http";
import { getDb, resetDbForTests } from "@/lib/db";
import { loadDashboardPayload } from "@/lib/analytics";

describe("Batch 3 — Privacy Mode, fetchJson & Read-Only Loader", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("redacts standard, compact (k/M/B), and high-precision dollar amounts in Privacy Mode", () => {
    expect(redactDollarText("Short -$120.50, buffer $500", true)).toBe("Short -$••••, buffer $••••");
    expect(redactDollarText("Spent $1.2k of $3.5M goal ($12.3456)", true)).toBe(
      "Spent $•••• of $•••• goal ($••••)"
    );
    expect(redactDollarText("Leave untouched when off: $1.2k", false)).toBe(
      "Leave untouched when off: $1.2k"
    );
  });

  it("handles non-JSON error responses and server error payloads cleanly in fetchJson", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response("<html>502 Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } })
      )
    );
    await expect(fetchJson("/api/test", { fallbackError: "Sync failed" })).rejects.toThrow(
      "Sync failed (HTTP 502)"
    );

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Custom validation error" }), { status: 400 })
      )
    );
    await expect(fetchJson("/api/test")).rejects.toThrow("Custom validation error");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ ok: true, count: 3 }), { status: 200 }))
    );
    await expect(fetchJson<{ ok: boolean; count: number }>("/api/test")).resolves.toEqual({
      ok: true,
      count: 3,
    });
  });

  it("skips writing net_worth_snapshots when loadDashboardPayload is called with readOnly: true", async () => {
    const db = createClient({ url: ":memory:" });
    resetDbForTests(db);
    await getDb();

    await db.execute({
      sql: "INSERT INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at) VALUES ('item_ro', 'pi_ro', 'Bank', 'manual', 'active', 0, ?)",
      args: [Date.now()],
    });
    await db.execute({
      sql: "INSERT INTO accounts (id, item_id, name, type, current_balance, iso_currency_code, hidden, updated_at) VALUES ('acc_ro', 'item_ro', 'Checking', 'depository', 2500, 'USD', 0, ?)",
      args: [Date.now()],
    });

    await loadDashboardPayload(null, { readOnly: true });
    const afterReadOnly = await db.execute("SELECT COUNT(*) AS c FROM net_worth_snapshots");
    expect(Number(afterReadOnly.rows[0].c)).toBe(0);

    await loadDashboardPayload(null);
    const afterNormal = await db.execute("SELECT COUNT(*) AS c FROM net_worth_snapshots");
    expect(Number(afterNormal.rows[0].c)).toBe(1);
  });
});
