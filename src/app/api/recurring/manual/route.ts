import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { normalizeMerchant } from "@/lib/categorizer";
import { isValidIsoDate } from "@/lib/format";
import type { RecurringCadence } from "@/types/finance";

export const dynamic = "force-dynamic";

const VALID_CADENCES = new Set<RecurringCadence>([
  "weekly",
  "biweekly",
  "monthly",
  "quarterly",
  "annual",
]);

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      name?: string;
      category?: string;
      direction?: "expense" | "income";
      amount?: number;
      cadence?: RecurringCadence;
      nextDueDate?: string;
      endDate?: string | null;
      paymentsRemaining?: number | null;
      accountName?: string;
      cancelUrl?: string | null;
      notes?: string | null;
    };

    const name = body.name?.trim();
    const amount = Number(body.amount);
    const direction = body.direction === "income" ? "income" : "expense";
    const cadence: RecurringCadence =
      body.cadence && VALID_CADENCES.has(body.cadence) ? body.cadence : "monthly";
    const nextDueDate = body.nextDueDate?.trim();
    const category = body.category?.trim() || (direction === "income" ? "Income" : "Subscriptions");

    if (!name || name.length < 2) {
      return NextResponse.json({ error: "Enter a bill or subscription name." }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Amount must be greater than $0." }, { status: 400 });
    }
    if (!nextDueDate || !isValidIsoDate(nextDueDate)) {
      return NextResponse.json({ error: "Provide a valid due date (YYYY-MM-DD)." }, { status: 400 });
    }
    const endDate =
      body.endDate && body.endDate.trim() !== "" ? body.endDate.trim() : null;
    if (endDate && !isValidIsoDate(endDate)) {
      return NextResponse.json({ error: "Provide a valid end date (YYYY-MM-DD)." }, { status: 400 });
    }
    let paymentsRemaining: number | null = null;
    if (body.paymentsRemaining !== undefined && body.paymentsRemaining !== null) {
      const pr = Math.round(Number(body.paymentsRemaining));
      if (!Number.isFinite(pr) || pr < 1 || pr > 600) {
        return NextResponse.json({ error: "Remaining payments must be between 1 and 600." }, { status: 400 });
      }
      paymentsRemaining = pr;
    }

    const norm = normalizeMerchant(name);
    const id = `mrec_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    const db = await getDb();

    await db.execute({
      sql: `
        INSERT INTO manual_recurring (
          id, merchant_key, name, category, direction, amount, cadence,
          next_due_date, end_date, payments_remaining, account_name, cancel_url, status, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)
      `,
      args: [
        id,
        norm.key,
        name,
        category,
        direction,
        Number(amount.toFixed(2)),
        cadence,
        nextDueDate,
        endDate,
        paymentsRemaining,
        body.accountName?.trim() || "Manual",
        body.cancelUrl?.trim() || null,
        body.notes?.trim() || null,
        now,
        now,
      ],
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add recurring item" },
      { status: 500 }
    );
  }
}
