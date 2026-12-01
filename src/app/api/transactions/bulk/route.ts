import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { parseTagsJson } from "@/lib/analytics";
import { CATEGORIES } from "@/types/finance";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      ids?: string[];
      category?: string;
      addTag?: string;
      removeTag?: string;
      isExcluded?: boolean;
      isTransfer?: boolean;
    };

    const ids = Array.isArray(body.ids)
      ? body.ids.map((i) => String(i).trim()).filter(Boolean).slice(0, 200)
      : [];

    if (ids.length === 0) {
      return NextResponse.json({ error: "Select at least one transaction." }, { status: 400 });
    }

    const db = await getDb();
    const now = Date.now();
    let updated = 0;

    if (body.category) {
      const customRes = await db.execute("SELECT name FROM custom_categories");
      const validCategories = new Set<string>([
        ...CATEGORIES,
        ...customRes.rows.map((r) => String(r.name)),
      ]);
      if (!validCategories.has(body.category)) {
        return NextResponse.json({ error: "Invalid category." }, { status: 400 });
      }
      const isTransfer = body.category === "Transfer" ? 1 : 0;
      const placeholders = ids.map(() => "?").join(",");
      const res = await db.execute({
        sql: `
          UPDATE transactions
          SET category = ?, user_category = ?, is_transfer = ?, updated_at = ?
          WHERE id IN (${placeholders})
        `,
        args: [body.category, body.category, isTransfer, now, ...ids],
      });
      updated = Math.max(updated, res.rowsAffected);
    }

    if (typeof body.isExcluded === "boolean") {
      const placeholders = ids.map(() => "?").join(",");
      const res = await db.execute({
        sql: `UPDATE transactions SET is_excluded = ?, updated_at = ? WHERE id IN (${placeholders})`,
        args: [body.isExcluded ? 1 : 0, now, ...ids],
      });
      updated = Math.max(updated, res.rowsAffected);
    }

    if (typeof body.isTransfer === "boolean") {
      const placeholders = ids.map(() => "?").join(",");
      const res = await db.execute({
        sql: `UPDATE transactions SET is_transfer = ?, updated_at = ? WHERE id IN (${placeholders})`,
        args: [body.isTransfer ? 1 : 0, now, ...ids],
      });
      updated = Math.max(updated, res.rowsAffected);
    }

    const cleanAddTag = body.addTag?.replace(/^#/, "").trim().toLowerCase();
    const cleanRemoveTag = body.removeTag?.replace(/^#/, "").trim().toLowerCase();
    if (cleanAddTag || cleanRemoveTag) {
      const placeholders = ids.map(() => "?").join(",");
      const rows = await db.execute({
        sql: `SELECT id, tags FROM transactions WHERE id IN (${placeholders})`,
        args: ids,
      });
      for (const row of rows.rows) {
        const curTags = new Set(parseTagsJson(row.tags));
        if (cleanAddTag) curTags.add(cleanAddTag);
        if (cleanRemoveTag) curTags.delete(cleanRemoveTag);
        const nextArr = Array.from(curTags).slice(0, 12);
        await db.execute({
          sql: "UPDATE transactions SET tags = ?, updated_at = ? WHERE id = ?",
          args: [nextArr.length > 0 ? JSON.stringify(nextArr) : null, now, String(row.id)],
        });
        updated += 1;
      }
    }

    return NextResponse.json({ ok: true, updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Bulk update failed" },
      { status: 500 }
    );
  }
}
