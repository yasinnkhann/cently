import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { CATEGORIES } from "@/types/finance";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const res = await db.execute("SELECT name, color, created_at FROM custom_categories ORDER BY name ASC");
    return NextResponse.json({
      categories: res.rows.map((r) => ({
        name: String(r.name),
        color: String(r.color),
        createdAt: Number(r.created_at),
      })),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load categories" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { name?: string; color?: string };
    const name = body.name?.trim();
    const color = body.color?.trim() || "#14b8a6";

    if (!name || name.length < 2 || name.length > 32) {
      return NextResponse.json(
        { error: "Category name must be between 2 and 32 characters." },
        { status: 400 }
      );
    }

    if (!/^#[0-9a-fA-F]{6}$/.test(color)) {
      return NextResponse.json({ error: "Color must be a valid hex code (e.g. #14b8a6)." }, { status: 400 });
    }

    if (CATEGORIES.some((c) => c.toLowerCase() === name.toLowerCase())) {
      return NextResponse.json({ error: `"${name}" is already a built-in category.` }, { status: 409 });
    }

    const db = await getDb();
    const existing = await db.execute({
      sql: "SELECT name FROM custom_categories WHERE lower(name) = lower(?)",
      args: [name],
    });
    if (existing.rows.length > 0) {
      return NextResponse.json({ error: `Category "${name}" already exists.` }, { status: 409 });
    }

    await db.execute({
      sql: "INSERT INTO custom_categories (name, color, created_at) VALUES (?, ?, ?)",
      args: [name, color, Date.now()],
    });

    return NextResponse.json({ ok: true, name, color });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create category" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const name = searchParams.get("name")?.trim();
    if (!name) {
      return NextResponse.json({ error: "Missing category name" }, { status: 400 });
    }

    if (CATEGORIES.some((c) => c.toLowerCase() === name.toLowerCase())) {
      return NextResponse.json({ error: "Built-in categories cannot be deleted." }, { status: 400 });
    }

    const db = await getDb();
    const now = Date.now();
    // Atomically reassign existing references (case-insensitive) before deleting the custom category
    await db.batch(
      [
        {
          sql: `
            UPDATE transactions
            SET category = CASE WHEN lower(category) = lower(?) THEN 'Other' ELSE category END,
                user_category = CASE WHEN lower(COALESCE(user_category, '')) = lower(?) THEN 'Other' ELSE user_category END,
                offset_category = CASE WHEN lower(COALESCE(offset_category, '')) = lower(?) THEN NULL ELSE offset_category END,
                updated_at = ?
            WHERE lower(category) = lower(?)
               OR lower(COALESCE(user_category, '')) = lower(?)
               OR lower(COALESCE(offset_category, '')) = lower(?)
          `,
          args: [name, name, name, now, name, name, name],
        },
        {
          sql: "UPDATE transaction_splits SET category = 'Other' WHERE lower(category) = lower(?)",
          args: [name],
        },
        {
          sql: "UPDATE manual_recurring SET category = 'Other', updated_at = ? WHERE lower(category) = lower(?)",
          args: [now, name],
        },
        {
          sql: "UPDATE recurring_overrides SET custom_category = NULL, updated_at = ? WHERE lower(COALESCE(custom_category, '')) = lower(?)",
          args: [now, name],
        },
        { sql: "DELETE FROM budgets WHERE lower(category) = lower(?)", args: [name] },
        {
          sql: "DELETE FROM allocation_overrides WHERE scope = 'category' AND lower(target_key) = lower(?)",
          args: [name],
        },
        { sql: "DELETE FROM category_rules WHERE lower(category) = lower(?)", args: [name] },
        { sql: "DELETE FROM custom_categories WHERE lower(name) = lower(?)", args: [name] },
      ],
      "write"
    );

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete category" },
      { status: 500 }
    );
  }
}
