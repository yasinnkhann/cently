import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { normalizeTagsList, parseTagsJson } from "@/lib/analytics";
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

    const rawIds = Array.isArray(body.ids)
      ? Array.from(new Set(body.ids.map((i) => String(i).trim()).filter(Boolean)))
      : [];

    if (rawIds.length === 0) {
      return NextResponse.json({ error: "Select at least one transaction." }, { status: 400 });
    }
    if (rawIds.length > 200) {
      return NextResponse.json(
        { error: "Select at most 200 transactions per bulk update." },
        { status: 400 }
      );
    }
    const ids = rawIds;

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

    const cleanAddTag = body.addTag ? normalizeTagsList([body.addTag])[0] ?? "" : "";
    const cleanRemoveTag = body.removeTag ? normalizeTagsList([body.removeTag])[0] ?? "" : "";
    if (cleanAddTag || cleanRemoveTag) {
      const placeholders = ids.map(() => "?").join(",");
      const rows = await db.execute({
        sql: `SELECT id, tags FROM transactions WHERE id IN (${placeholders})`,
        args: ids,
      });
      const tagStmts = [];
      for (const row of rows.rows) {
        const curTags = new Set(parseTagsJson(row.tags));
        if (cleanAddTag) curTags.add(cleanAddTag);
        if (cleanRemoveTag) curTags.delete(cleanRemoveTag);
        const nextArr = normalizeTagsList(Array.from(curTags));
        tagStmts.push({
          sql: "UPDATE transactions SET tags = ?, updated_at = ? WHERE id = ?",
          args: [nextArr.length > 0 ? JSON.stringify(nextArr) : null, now, String(row.id)],
        });
      }
      if (tagStmts.length > 0) {
        await db.batch(tagStmts, "write");
        updated = Math.max(updated, tagStmts.length);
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
