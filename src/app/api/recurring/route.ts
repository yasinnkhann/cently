import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isValidIsoDate } from "@/lib/format";
import type { RecurringCadence } from "@/types/finance";

export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set(["active", "canceled", "dismissed"]);
const VALID_CADENCES = new Set<RecurringCadence>([
  "weekly",
  "biweekly",
  "monthly",
  "quarterly",
  "annual",
]);

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as {
      merchantKey?: string;
      direction?: "expense" | "income";
      status?: "active" | "canceled" | "dismissed";
      customName?: string | null;
      customAmount?: number | null;
      customCadence?: RecurringCadence | null;
      customNextDueDate?: string | null;
      customCategory?: string | null;
      acknowledgedHikeAmount?: number | null;
      endDate?: string | null;
      paymentsRemaining?: number | null;
      resetOverrides?: boolean;
    };

    const rawMerchantKey = body.merchantKey?.trim();
    if (!rawMerchantKey) {
      return NextResponse.json({ error: "Missing merchantKey" }, { status: 400 });
    }
    const directionPrefix =
      body.direction === "income" || body.direction === "expense"
        ? `${body.direction}:`
        : "";
    // Store direction-scoped keys when caller specifies direction so income & expense never collide.
    const merchantKey =
      directionPrefix && !rawMerchantKey.startsWith("expense:") && !rawMerchantKey.startsWith("income:")
        ? `${directionPrefix}${rawMerchantKey}`
        : rawMerchantKey;

    if (body.status !== undefined && !VALID_STATUSES.has(body.status)) {
      return NextResponse.json({ error: "Invalid recurring status update" }, { status: 400 });
    }

    if (
      body.customAmount !== undefined &&
      body.customAmount !== null &&
      (!Number.isFinite(Number(body.customAmount)) || Number(body.customAmount) <= 0)
    ) {
      return NextResponse.json({ error: "Expected amount must be greater than $0." }, { status: 400 });
    }

    if (
      body.customCadence !== undefined &&
      body.customCadence !== null &&
      !VALID_CADENCES.has(body.customCadence)
    ) {
      return NextResponse.json({ error: "Invalid cadence." }, { status: 400 });
    }

    if (
      body.customNextDueDate !== undefined &&
      body.customNextDueDate !== null &&
      body.customNextDueDate.trim() !== "" &&
      !isValidIsoDate(body.customNextDueDate.trim())
    ) {
      return NextResponse.json({ error: "Invalid due date format (YYYY-MM-DD)." }, { status: 400 });
    }

    if (
      body.endDate !== undefined &&
      body.endDate !== null &&
      body.endDate.trim() !== "" &&
      !isValidIsoDate(body.endDate.trim())
    ) {
      return NextResponse.json({ error: "Invalid end date format (YYYY-MM-DD)." }, { status: 400 });
    }

    if (
      body.paymentsRemaining !== undefined &&
      body.paymentsRemaining !== null &&
      (!Number.isFinite(Number(body.paymentsRemaining)) ||
        Math.round(Number(body.paymentsRemaining)) < 1 ||
        Math.round(Number(body.paymentsRemaining)) > 600)
    ) {
      return NextResponse.json(
        { error: "Remaining payments must be between 1 and 600." },
        { status: 400 }
      );
    }

    const db = await getDb();
    let existingRes = await db.execute({
      sql: `
        SELECT status, custom_name, custom_amount, custom_cadence, custom_next_due_date, custom_category, acknowledged_hike_amount, end_date, payments_remaining, updated_at
        FROM recurring_overrides
        WHERE merchant_key = ?
      `,
      args: [merchantKey],
    });
    if (existingRes.rows.length === 0 && merchantKey !== rawMerchantKey && body.direction === "expense") {
      existingRes = await db.execute({
        sql: `
          SELECT status, custom_name, custom_amount, custom_cadence, custom_next_due_date, custom_category, acknowledged_hike_amount, end_date, payments_remaining, updated_at
          FROM recurring_overrides
          WHERE merchant_key = ?
        `,
        args: [rawMerchantKey],
      });
    }
    const existing = existingRes.rows[0];

    const nextStatus =
      body.status ?? (existing ? String(existing.status) : "active");

    if (body.resetOverrides) {
      if (nextStatus === "active") {
        await db.execute({
          sql: "DELETE FROM recurring_overrides WHERE merchant_key = ?",
          args: [merchantKey],
        });
      } else {
        await db.execute({
          sql: `
            INSERT INTO recurring_overrides (
              merchant_key, status, custom_name, custom_amount, custom_cadence, custom_next_due_date, custom_category, acknowledged_hike_amount, end_date, payments_remaining, updated_at
            )
            VALUES (?, ?, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?)
            ON CONFLICT(merchant_key) DO UPDATE SET
              status = excluded.status,
              custom_name = NULL,
              custom_amount = NULL,
              custom_cadence = NULL,
              custom_next_due_date = NULL,
              custom_category = NULL,
              acknowledged_hike_amount = NULL,
              end_date = NULL,
              payments_remaining = NULL,
              updated_at = excluded.updated_at
          `,
          args: [merchantKey, nextStatus, Date.now()],
        });
      }
      return NextResponse.json({ ok: true });
    }

    const nextCustomName =
      body.customName !== undefined
        ? body.customName?.trim().slice(0, 80) || null
        : existing?.custom_name
          ? String(existing.custom_name)
          : null;

    const nextCustomAmount =
      body.customAmount !== undefined
        ? body.customAmount === null
          ? null
          : Number(Number(body.customAmount).toFixed(2))
        : existing?.custom_amount !== null && existing?.custom_amount !== undefined
          ? Number(existing.custom_amount)
          : null;

    const nextCustomCadence =
      body.customCadence !== undefined
        ? body.customCadence || null
        : existing?.custom_cadence
          ? String(existing.custom_cadence)
          : null;

    const nextCustomDue =
      body.customNextDueDate !== undefined
        ? body.customNextDueDate?.trim() || null
        : existing?.custom_next_due_date
          ? String(existing.custom_next_due_date)
          : null;

    const nextCustomCategory =
      body.customCategory !== undefined
        ? body.customCategory?.trim() || null
        : existing?.custom_category
          ? String(existing.custom_category)
          : null;

    const nextAckHike =
      body.acknowledgedHikeAmount !== undefined
        ? body.acknowledgedHikeAmount === null
          ? null
          : Number(Number(body.acknowledgedHikeAmount).toFixed(2))
        : existing?.acknowledged_hike_amount !== null &&
            existing?.acknowledged_hike_amount !== undefined
          ? Number(existing.acknowledged_hike_amount)
          : null;

    const nextEndDate =
      body.endDate !== undefined
        ? body.endDate?.trim() || null
        : existing?.end_date
          ? String(existing.end_date)
          : null;

    const nextPaymentsRemaining =
      body.paymentsRemaining !== undefined
        ? body.paymentsRemaining === null
          ? null
          : Math.round(Number(body.paymentsRemaining))
        : existing?.payments_remaining !== null &&
            existing?.payments_remaining !== undefined
          ? Number(existing.payments_remaining)
          : null;

    const nextUpdatedAt =
      body.paymentsRemaining === undefined &&
      existing?.payments_remaining !== null &&
      existing?.payments_remaining !== undefined &&
      existing?.updated_at !== null &&
      existing?.updated_at !== undefined
        ? Number(existing.updated_at)
        : Date.now();

    await db.execute({
      sql: `
        INSERT INTO recurring_overrides (
          merchant_key, status, custom_name, custom_amount, custom_cadence, custom_next_due_date, custom_category, acknowledged_hike_amount, end_date, payments_remaining, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(merchant_key) DO UPDATE SET
          status = excluded.status,
          custom_name = excluded.custom_name,
          custom_amount = excluded.custom_amount,
          custom_cadence = excluded.custom_cadence,
          custom_next_due_date = excluded.custom_next_due_date,
          custom_category = excluded.custom_category,
          acknowledged_hike_amount = excluded.acknowledged_hike_amount,
          end_date = excluded.end_date,
          payments_remaining = excluded.payments_remaining,
          updated_at = excluded.updated_at
      `,
      args: [
        merchantKey,
        nextStatus,
        nextCustomName,
        nextCustomAmount,
        nextCustomCadence,
        nextCustomDue,
        nextCustomCategory,
        nextAckHike,
        nextEndDate,
        nextPaymentsRemaining,
        nextUpdatedAt,
      ],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update recurring override" },
      { status: 500 }
    );
  }
}
