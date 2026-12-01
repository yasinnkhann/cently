import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { CATEGORIES, type CategoryName } from "@/types/finance";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as {
      category?: CategoryName;
      isTransfer?: boolean;
      isExcluded?: boolean;
      notes?: string | null;
      applyRuleToMerchant?: boolean;
    };

    const db = await getDb();
    const existingRes = await db.execute({
      sql: "SELECT id, normalized_merchant, category, is_transfer, is_excluded, notes FROM transactions WHERE id = ?",
      args: [id],
    });

    if (existingRes.rows.length === 0) {
      return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
    }

    const existing = existingRes.rows[0];
    const merchantKey = String(existing.normalized_merchant);
    const now = Date.now();

    const customRes = await db.execute("SELECT name FROM custom_categories");
    const validCategories = new Set<string>([
      ...CATEGORIES,
      ...customRes.rows.map((r) => String(r.name)),
    ]);

    const nextCategory =
      body.category && validCategories.has(body.category)
        ? body.category
        : (String(existing.category) as CategoryName);

    const nextIsTransfer =
      typeof body.isTransfer === "boolean"
        ? body.isTransfer
        : body.category !== undefined
          ? nextCategory === "Transfer"
          : Number(existing.is_transfer) === 1;

    const nextIsExcluded =
      typeof body.isExcluded === "boolean"
        ? body.isExcluded
        : Number(existing.is_excluded) === 1;

    const nextNotes =
      body.notes !== undefined ? (body.notes?.trim() || null) : (existing.notes ? String(existing.notes) : null);

    await db.execute({
      sql: `
        UPDATE transactions
        SET category = ?, user_category = ?, is_transfer = ?, is_excluded = ?, notes = ?, updated_at = ?
        WHERE id = ?
      `,
      args: [
        nextCategory,
        nextCategory,
        nextIsTransfer ? 1 : 0,
        nextIsExcluded ? 1 : 0,
        nextNotes,
        now,
        id,
      ],
    });

    let backfilled = 0;
    if (body.applyRuleToMerchant && merchantKey && merchantKey !== "unknown") {
      const ruleId = `rule_${crypto.randomUUID().slice(0, 10)}`;
      await db.execute({
        sql: `
          INSERT INTO category_rules (id, pattern, category, is_transfer, created_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(pattern) DO UPDATE SET
            category = excluded.category,
            is_transfer = excluded.is_transfer
        `,
        args: [ruleId, merchantKey, nextCategory, nextIsTransfer ? 1 : 0, now],
      });

      const updateRes = await db.execute({
        sql: `
          UPDATE transactions
          SET category = ?, user_category = ?, is_transfer = ?, updated_at = ?
          WHERE normalized_merchant = ?
        `,
        args: [nextCategory, nextCategory, nextIsTransfer ? 1 : 0, now, merchantKey],
      });
      backfilled = updateRes.rowsAffected;
    }

    return NextResponse.json({ ok: true, backfilled });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update transaction" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = await getDb();
    await db.execute({
      sql: "DELETE FROM transactions WHERE id = ?",
      args: [id],
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete transaction" },
      { status: 500 }
    );
  }
}
