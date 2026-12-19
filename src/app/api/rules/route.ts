import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { escapeLikePattern } from "@/lib/security";
import { CATEGORIES } from "@/types/finance";

export const dynamic = "force-dynamic";

async function isValidCategory(category: string): Promise<boolean> {
  if ((CATEGORIES as readonly string[]).includes(category)) return true;
  const db = await getDb();
  const res = await db.execute({
    sql: "SELECT name FROM custom_categories WHERE name = ?",
    args: [category],
  });
  return res.rows.length > 0;
}

export async function GET() {
  try {
    const db = await getDb();
    const res = await db.execute(
      "SELECT id, pattern, category, is_transfer, created_at FROM category_rules ORDER BY created_at DESC"
    );
    return NextResponse.json({
      rules: res.rows.map((r) => ({
        id: String(r.id),
        pattern: String(r.pattern),
        category: String(r.category),
        isTransfer: Number(r.is_transfer) === 1,
        createdAt: Number(r.created_at),
      })),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load rules" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      pattern?: string;
      category?: string;
      isTransfer?: boolean;
      applyToExisting?: boolean;
    };

    const pattern = body.pattern?.trim().toLowerCase();
    const category = body.category?.trim();

    if (!pattern || pattern.length < 2) {
      return NextResponse.json({ error: "Rule pattern must be at least 2 characters." }, { status: 400 });
    }
    if (!category || !(await isValidCategory(category))) {
      return NextResponse.json({ error: "Invalid category." }, { status: 400 });
    }

    const isTransfer = Boolean(body.isTransfer) || category === "Transfer";
    const db = await getDb();
    const now = Date.now();
    const id = `rule_${crypto.randomUUID().slice(0, 10)}`;

    await db.execute({
      sql: `
        INSERT INTO category_rules (id, pattern, category, is_transfer, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(pattern) DO UPDATE SET
          category = excluded.category,
          is_transfer = excluded.is_transfer
      `,
      args: [id, pattern, isTransfer ? "Transfer" : category, isTransfer ? 1 : 0, now],
    });

    let backfilled = 0;
    if (body.applyToExisting !== false) {
      const likePat = `%${escapeLikePattern(pattern)}%`;
      const effectiveCat = isTransfer ? "Transfer" : category;
      const nonRefundSet = new Set(["Income", "Transfer", "Other", "Investments"]);
      if (isTransfer || nonRefundSet.has(effectiveCat)) {
        const res = await db.execute({
          sql: `
            UPDATE transactions
            SET category = ?, user_category = ?, is_transfer = ?, updated_at = ?
            WHERE user_category IS NULL
              AND (lower(name) LIKE ? ESCAPE '\\' OR lower(COALESCE(merchant_name, '')) LIKE ? ESCAPE '\\' OR lower(normalized_merchant) LIKE ? ESCAPE '\\')
          `,
          args: [effectiveCat, effectiveCat, isTransfer ? 1 : 0, now, likePat, likePat, likePat],
        });
        backfilled = res.rowsAffected;
      } else {
        const expRes = await db.execute({
          sql: `
            UPDATE transactions
            SET category = ?, user_category = ?, is_transfer = 0, updated_at = ?
            WHERE user_category IS NULL AND amount >= 0
              AND (lower(name) LIKE ? ESCAPE '\\' OR lower(COALESCE(merchant_name, '')) LIKE ? ESCAPE '\\' OR lower(normalized_merchant) LIKE ? ESCAPE '\\')
          `,
          args: [effectiveCat, effectiveCat, now, likePat, likePat, likePat],
        });
        const refRes = await db.execute({
          sql: `
            UPDATE transactions
            SET category = 'Income', offset_category = ?, is_transfer = 0, updated_at = ?
            WHERE user_category IS NULL AND amount < 0 AND COALESCE(plaid_primary_category, '') != 'INCOME'
              AND (lower(name) LIKE ? ESCAPE '\\' OR lower(COALESCE(merchant_name, '')) LIKE ? ESCAPE '\\' OR lower(normalized_merchant) LIKE ? ESCAPE '\\')
          `,
          args: [effectiveCat, now, likePat, likePat, likePat],
        });
        backfilled = expRes.rowsAffected + refRes.rowsAffected;
      }
    }

    return NextResponse.json({ ok: true, id, backfilled });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save rule" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id")?.trim();
    if (!id) {
      return NextResponse.json({ error: "Missing rule id" }, { status: 400 });
    }
    const db = await getDb();
    await db.execute({ sql: "DELETE FROM category_rules WHERE id = ?", args: [id] });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete rule" },
      { status: 500 }
    );
  }
}
