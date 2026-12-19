import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { CATEGORIES } from "@/types/finance";

export const dynamic = "force-dynamic";

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as {
      splits?: Array<{ category: string; amount: number; notes?: string | null }>;
    };

    const db = await getDb();
    const txRes = await db.execute({
      sql: "SELECT id, amount FROM transactions WHERE id = ?",
      args: [id],
    });
    if (txRes.rows.length === 0) {
      return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
    }

    const txAmount = Math.abs(Number(txRes.rows[0].amount));
    const splits = Array.isArray(body.splits) ? body.splits : [];

    // Clearing splits if empty array passed
    if (splits.length === 0) {
      await db.execute({
        sql: "DELETE FROM transaction_splits WHERE transaction_id = ?",
        args: [id],
      });
      return NextResponse.json({ ok: true, count: 0 });
    }

    if (splits.length < 2) {
      return NextResponse.json(
        { error: "Provide at least 2 split lines (or clear splits to use a single category)." },
        { status: 400 }
      );
    }

    const customRes = await db.execute("SELECT name FROM custom_categories");
    const validCategories = new Set<string>([
      ...CATEGORIES,
      ...customRes.rows.map((r) => String(r.name)),
    ]);

    let sum = 0;
    for (const s of splits) {
      const amt = Number(s.amount);
      if (!s.category || !validCategories.has(s.category)) {
        return NextResponse.json({ error: `Invalid category: ${s.category}` }, { status: 400 });
      }
      if (!Number.isFinite(amt) || amt <= 0) {
        return NextResponse.json({ error: "Each split amount must be greater than $0." }, { status: 400 });
      }
      sum += amt;
    }

    if (Math.abs(sum - txAmount) > 0.02) {
      return NextResponse.json(
        {
          error: `Splits must sum to $${txAmount.toFixed(2)} (currently $${sum.toFixed(2)}).`,
        },
        { status: 400 }
      );
    }

    const now = Date.now();
    await db.batch(
      [
        {
          sql: "DELETE FROM transaction_splits WHERE transaction_id = ?",
          args: [id],
        },
        ...splits.map((s) => ({
          sql: `
            INSERT INTO transaction_splits (id, transaction_id, category, amount, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `,
          args: [
            `spl_${crypto.randomUUID().slice(0, 12)}`,
            id,
            s.category,
            Number(Number(s.amount).toFixed(2)),
            s.notes?.trim() || null,
            now,
          ],
        })),
      ],
      "write"
    );

    return NextResponse.json({ ok: true, count: splits.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save splits" },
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
      sql: "DELETE FROM transaction_splits WHERE transaction_id = ?",
      args: [id],
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to remove splits" },
      { status: 500 }
    );
  }
}
