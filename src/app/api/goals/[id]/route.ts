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
      targetAmount?: number;
      currentAmount?: number;
      addContribution?: number;
      monthlyContribution?: number;
      targetDate?: string | null;
      linkedAccountId?: string | null;
      linkedManualAssetId?: string | null;
      color?: string;
      notes?: string | null;
    };

    const db = await getDb();
    const existingRes = await db.execute({
      sql: `
        SELECT id, name, target_amount, current_amount, monthly_contribution,
               target_date, linked_account_id, linked_manual_asset_id, color, notes
        FROM financial_goals WHERE id = ?
      `,
      args: [id],
    });
    if (existingRes.rows.length === 0) {
      return NextResponse.json({ error: "Goal not found" }, { status: 404 });
    }

    const row = existingRes.rows[0];
    const nextName = body.name?.trim() || String(row.name);
    const nextTarget =
      body.targetAmount !== undefined && Number(body.targetAmount) > 0
        ? Number(Number(body.targetAmount).toFixed(2))
        : Number(row.target_amount);

    let nextCurrent = Number(row.current_amount);
    if (body.addContribution !== undefined && Number.isFinite(Number(body.addContribution))) {
      nextCurrent = Number(Math.max(0, nextCurrent + Number(body.addContribution)).toFixed(2));
    } else if (body.currentAmount !== undefined && Number(body.currentAmount) >= 0) {
      nextCurrent = Number(Number(body.currentAmount).toFixed(2));
    }

    const nextMonthly =
      body.monthlyContribution !== undefined && Number(body.monthlyContribution) >= 0
        ? Number(Number(body.monthlyContribution).toFixed(2))
        : Number(row.monthly_contribution);

    const nextTargetDate =
      body.targetDate !== undefined
        ? body.targetDate && isValidIsoDate(body.targetDate.trim())
          ? body.targetDate.trim()
          : null
        : row.target_date
          ? String(row.target_date)
          : null;

    let nextLinked =
      body.linkedAccountId !== undefined
        ? body.linkedAccountId?.trim() || null
        : row.linked_account_id
          ? String(row.linked_account_id)
          : null;
    if (nextLinked) {
      const check = await db.execute({
        sql: "SELECT id FROM accounts WHERE id = ?",
        args: [nextLinked],
      });
      if (check.rows.length === 0) nextLinked = null;
    }

    let nextLinkedManual =
      body.linkedManualAssetId !== undefined
        ? body.linkedManualAssetId?.trim() || null
        : row.linked_manual_asset_id
          ? String(row.linked_manual_asset_id)
          : null;
    if (nextLinked) nextLinkedManual = null;
    if (nextLinkedManual) {
      const check = await db.execute({
        sql: "SELECT id FROM manual_assets WHERE id = ?",
        args: [nextLinkedManual],
      });
      if (check.rows.length === 0) nextLinkedManual = null;
    }

    const nextColor =
      body.color && /^#[0-9a-fA-F]{6}$/.test(body.color.trim())
        ? body.color.trim()
        : String(row.color);

    const nextNotes =
      body.notes !== undefined
        ? body.notes?.trim() || null
        : row.notes
          ? String(row.notes)
          : null;

    await db.execute({
      sql: `
        UPDATE financial_goals
        SET name = ?, target_amount = ?, current_amount = ?, monthly_contribution = ?,
            target_date = ?, linked_account_id = ?, linked_manual_asset_id = ?, color = ?, notes = ?, updated_at = ?
        WHERE id = ?
      `,
      args: [
        nextName,
        nextTarget,
        nextCurrent,
        nextMonthly,
        nextTargetDate,
        nextLinked,
        nextLinkedManual,
        nextColor,
        nextNotes,
        Date.now(),
        id,
      ],
    });

    return NextResponse.json({ ok: true, currentAmount: nextCurrent });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update goal" },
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
    await db.execute({ sql: "DELETE FROM financial_goals WHERE id = ?", args: [id] });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete goal" },
      { status: 500 }
    );
  }
}
