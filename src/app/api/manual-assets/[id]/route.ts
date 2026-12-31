import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isValidIsoDate } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as {
      name?: string;
      balance?: number;
      subtype?: string;
      paymentMatch?: string | null;
      balanceAsOfDate?: string | null;
      notes?: string | null;
    };

    const db = await getDb();
    const existing = await db.execute({
      sql: "SELECT id, name, subtype, balance, payment_match, balance_as_of_date, notes FROM manual_assets WHERE id = ?",
      args: [id],
    });
    if (existing.rows.length === 0) {
      return NextResponse.json({ error: "Manual asset not found" }, { status: 404 });
    }

    const row = existing.rows[0];
    const nextName = body.name?.trim() || String(row.name);
    const nextSubtype = body.subtype?.trim() || String(row.subtype);
    const nextBalance =
      body.balance !== undefined && Number.isFinite(Number(body.balance)) && Number(body.balance) >= 0
        ? Number(Number(body.balance).toFixed(2))
        : Number(row.balance);
    const nextPaymentMatch =
      body.paymentMatch !== undefined
        ? body.paymentMatch?.trim().slice(0, 80) || null
        : row.payment_match
          ? String(row.payment_match)
          : null;
    const nextAsOfDate =
      body.balanceAsOfDate !== undefined
        ? body.balanceAsOfDate && isValidIsoDate(body.balanceAsOfDate.trim())
          ? body.balanceAsOfDate.trim()
          : null
        : row.balance_as_of_date
          ? String(row.balance_as_of_date)
          : null;
    const nextNotes =
      body.notes !== undefined ? body.notes?.trim() || null : row.notes ? String(row.notes) : null;

    await db.execute({
      sql: `
        UPDATE manual_assets
        SET name = ?, subtype = ?, balance = ?, payment_match = ?, balance_as_of_date = ?, notes = ?, updated_at = ?
        WHERE id = ?
      `,
      args: [nextName, nextSubtype, nextBalance, nextPaymentMatch, nextAsOfDate, nextNotes, Date.now(), id],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update manual asset" },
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
    await db.execute({ sql: "DELETE FROM manual_assets WHERE id = ?", args: [id] });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete manual asset" },
      { status: 500 }
    );
  }
}
