import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { EXPENSE_CATEGORIES, type CategoryName } from "@/types/finance";

export const dynamic = "force-dynamic";

async function getValidExpenseCategories(): Promise<Set<string>> {
  const db = await getDb();
  const customRes = await db.execute("SELECT name FROM custom_categories");
  return new Set<string>([
    ...EXPENSE_CATEGORIES,
    ...customRes.rows.map((r) => String(r.name)),
  ]);
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      category?: CategoryName;
      monthlyLimit?: number;
      rollover?: boolean;
    };

    const category = body.category?.trim();
    const limit = Number(body.monthlyLimit);
    const validSet = await getValidExpenseCategories();

    if (!category || !validSet.has(category)) {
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

    const rolloverInt = body.rollover ? 1 : 0;

    await db.execute({
      sql: `
        INSERT INTO budgets (category, monthly_limit, rollover, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(category) DO UPDATE SET
          monthly_limit = excluded.monthly_limit,
          rollover = excluded.rollover,
          updated_at = excluded.updated_at
      `,
      args: [category, Number(limit.toFixed(2)), rolloverInt, Date.now()],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save budget" },
      { status: 500 }
    );
  }
}

/**
 * Batch-applies suggested budgets (only for categories passed in `suggestions`).
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      budgets?: Array<{ category: string; monthlyLimit: number; rollover?: boolean }>;
    };
    const items = Array.isArray(body.budgets) ? body.budgets : [];
    if (items.length === 0) {
      return NextResponse.json({ error: "No budget suggestions provided" }, { status: 400 });
    }

    const validSet = await getValidExpenseCategories();
    const db = await getDb();
    const now = Date.now();
    const stmts = [];
    for (const item of items) {
      const cat = item.category?.trim();
      const limit = Number(item.monthlyLimit);
      if (!cat || !validSet.has(cat) || !Number.isFinite(limit) || limit <= 0) continue;

      stmts.push({
        sql: `
          INSERT INTO budgets (category, monthly_limit, rollover, updated_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(category) DO UPDATE SET
            monthly_limit = excluded.monthly_limit,
            rollover = excluded.rollover,
            updated_at = excluded.updated_at
        `,
        args: [cat, Number(limit.toFixed(2)), item.rollover ? 1 : 0, now],
      });
    }
    if (stmts.length > 0) {
      await db.batch(stmts, "write");
    }
    const saved = stmts.length;

    return NextResponse.json({ ok: true, saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save budgets" },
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
