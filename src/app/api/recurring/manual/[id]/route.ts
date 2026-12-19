import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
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

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as {
      name?: string;
      category?: string;
      cadence?: RecurringCadence;
      status?: "active" | "canceled" | "dismissed";
      amount?: number;
      nextDueDate?: string;
      endDate?: string | null;
      paymentsRemaining?: number | null;
      cancelUrl?: string | null;
    };

    const db = await getDb();
    const existing = await db.execute({
      sql: "SELECT id, name, category, cadence, status, amount, next_due_date, end_date, payments_remaining, cancel_url FROM manual_recurring WHERE id = ?",
      args: [id],
    });
    if (existing.rows.length === 0) {
      return NextResponse.json({ error: "Manual recurring item not found" }, { status: 404 });
    }

    const row = existing.rows[0];
    const nextName =
      body.name !== undefined && body.name.trim().length >= 2
        ? body.name.trim().slice(0, 80)
        : String(row.name);
    const nextCategory =
      body.category !== undefined && body.category.trim().length > 0
        ? body.category.trim()
        : String(row.category);
    const nextCadence: RecurringCadence =
      body.cadence && VALID_CADENCES.has(body.cadence)
        ? body.cadence
        : (String(row.cadence) as RecurringCadence);
    const nextStatus =
      body.status && ["active", "canceled", "dismissed"].includes(body.status)
        ? body.status
        : String(row.status);
    const nextAmount =
      body.amount !== undefined && Number.isFinite(Number(body.amount)) && Number(body.amount) > 0
        ? Number(Number(body.amount).toFixed(2))
        : Number(row.amount);
    const nextDue =
      body.nextDueDate && isValidIsoDate(body.nextDueDate)
        ? body.nextDueDate
        : String(row.next_due_date);
    const nextEndDate =
      body.endDate !== undefined
        ? body.endDate && body.endDate.trim() !== "" && isValidIsoDate(body.endDate.trim())
          ? body.endDate.trim()
          : null
        : row.end_date
          ? String(row.end_date)
          : null;
    const nextPaymentsRemaining =
      body.paymentsRemaining !== undefined
        ? body.paymentsRemaining === null
          ? null
          : Number.isFinite(Number(body.paymentsRemaining)) &&
              Math.round(Number(body.paymentsRemaining)) >= 1 &&
              Math.round(Number(body.paymentsRemaining)) <= 600
            ? Math.round(Number(body.paymentsRemaining))
            : null
        : row.payments_remaining !== null && row.payments_remaining !== undefined
          ? Number(row.payments_remaining)
          : null;
    const nextUrl =
      body.cancelUrl !== undefined
        ? body.cancelUrl?.trim() || null
        : row.cancel_url
          ? String(row.cancel_url)
          : null;

    await db.execute({
      sql: `
        UPDATE manual_recurring
        SET name = ?, category = ?, cadence = ?, status = ?, amount = ?, next_due_date = ?, end_date = ?, payments_remaining = ?, cancel_url = ?, updated_at = ?
        WHERE id = ?
      `,
      args: [
        nextName,
        nextCategory,
        nextCadence,
        nextStatus,
        nextAmount,
        nextDue,
        nextEndDate,
        nextPaymentsRemaining,
        nextUrl,
        Date.now(),
        id,
      ],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update recurring item" },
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
    await db.execute({ sql: "DELETE FROM manual_recurring WHERE id = ?", args: [id] });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete recurring item" },
      { status: 500 }
    );
  }
}
