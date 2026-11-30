import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { EXPENSE_CATEGORIES, type CategoryName } from "@/types/finance";

export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      category?: CategoryName;
      monthlyLimit?: number;
    };

    const category = body.category;
    const limit = Number(body.monthlyLimit);

    if (!category || !EXPENSE_CATEGORIES.includes(category)) {
      return NextResponse.json({ error: "Invalid expense category" }, { status: 400 });
    }
    if (!Number.isFinite(limit) || limit < 0) {
      return NextResponse.json({ error: "Monthly limit must be a non-negative number" }, { status: 400 });
    }

    const db = await getDb();
    if (limit === 0) {
      await db.execute({
        sql: "DELETE FROM budgets WHERE category = ?",
        args: [category],
      });
      return NextResponse.json({ ok: true, deleted: true });
    }

    await db.execute({
      sql: `
        INSERT INTO budgets (category, monthly_limit, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(category) DO UPDATE SET
          monthly_limit = excluded.monthly_limit,
          updated_at = excluded.updated_at
      `,
      args: [category, Number(limit.toFixed(2)), Date.now()],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save budget" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const category = searchParams.get("category");
    if (!category) {
      return NextResponse.json({ error: "Missing category" }, { status: 400 });
    }
    const db = await getDb();
    await db.execute({
      sql: "DELETE FROM budgets WHERE category = ?",
      args: [category],
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete budget" },
      { status: 500 }
    );
  }
}
