import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isValidIsoDate } from "@/lib/format";
import type { GoalType } from "@/types/finance";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      name?: string;
      type?: GoalType;
      targetAmount?: number;
      currentAmount?: number;
      monthlyContribution?: number;
      targetDate?: string | null;
      linkedAccountId?: string | null;
      linkedManualAssetId?: string | null;
      color?: string;
      notes?: string | null;
    };

    const name = body.name?.trim();
    const type: GoalType = body.type === "debt_payoff" ? "debt_payoff" : "savings";
    const targetAmount = Number(body.targetAmount);
    const currentAmount = Number(body.currentAmount ?? 0);
    const monthlyContribution = Number(body.monthlyContribution ?? 0);
    const targetDate =
      body.targetDate && isValidIsoDate(body.targetDate.trim())
        ? body.targetDate.trim()
        : null;
    const color =
      body.color && /^#[0-9a-fA-F]{6}$/.test(body.color.trim())
        ? body.color.trim()
        : type === "debt_payoff"
          ? "#f59e0b"
          : "#10b981";

    if (!name || name.length < 2) {
      return NextResponse.json({ error: "Enter a goal name." }, { status: 400 });
    }
    if (!Number.isFinite(targetAmount) || targetAmount <= 0) {
      return NextResponse.json({ error: "Target amount must be greater than $0." }, { status: 400 });
    }
    if (!Number.isFinite(currentAmount) || currentAmount < 0) {
      return NextResponse.json({ error: "Current amount must be $0 or greater." }, { status: 400 });
    }
    if (!Number.isFinite(monthlyContribution) || monthlyContribution < 0) {
      return NextResponse.json({ error: "Monthly contribution must be $0 or greater." }, { status: 400 });
    }

    const db = await getDb();
    let linkedAccountId: string | null = body.linkedAccountId?.trim() || null;
    if (linkedAccountId) {
      const check = await db.execute({
        sql: "SELECT id FROM accounts WHERE id = ?",
        args: [linkedAccountId],
      });
      if (check.rows.length === 0) linkedAccountId = null;
    }

    let linkedManualAssetId: string | null =
      !linkedAccountId && body.linkedManualAssetId ? body.linkedManualAssetId.trim() || null : null;
    if (linkedManualAssetId) {
      const check = await db.execute({
        sql: "SELECT id FROM manual_assets WHERE id = ?",
        args: [linkedManualAssetId],
      });
      if (check.rows.length === 0) linkedManualAssetId = null;
    }

    const id = `goal_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();

    await db.execute({
      sql: `
        INSERT INTO financial_goals (
          id, name, type, target_amount, current_amount, monthly_contribution,
          target_date, linked_account_id, linked_manual_asset_id, color, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        id,
        name,
        type,
        Number(targetAmount.toFixed(2)),
        Number(currentAmount.toFixed(2)),
        Number(monthlyContribution.toFixed(2)),
        targetDate,
        linkedAccountId,
        linkedManualAssetId,
        color,
        body.notes?.trim() || null,
        now,
        now,
      ],
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to create goal" },
      { status: 500 }
    );
  }
}
