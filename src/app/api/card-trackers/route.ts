import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { parseCardPerksJson } from "@/lib/analyticsCore";
import type { CardTrackerRecord, CardTrackerStatus } from "@/types/finance";

export const dynamic = "force-dynamic";

const VALID_STATUSES = new Set<CardTrackerStatus>(["active", "bonus_earned", "keep", "canceled"]);

function cleanIsoDate(val: unknown): string | null {
  if (!val || typeof val !== "string") return null;
  const trimmed = val.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : null;
}

function cleanNum(val: unknown, min = 0, max = 10_000_000): number | null {
  if (val === undefined || val === null || String(val).trim() === "") return null;
  const n = Number(val);
  if (!Number.isFinite(n) || n < min || n > max) return null;
  return Number(n.toFixed(2));
}

export async function GET() {
  try {
    const db = await getDb();
    const res = await db.execute(`
      SELECT id, account_id, card_name, issuer, mask, status, opened_date, canceled_date,
             bonus_received_date, renewal_date, annual_fee, bonus_spend_target,
             bonus_window_months, bonus_deadline, bonus_manual_spend, bonus_label,
             bonus_value, bonus_earned, inactivity_threshold_days, mute_inactivity_alert,
             perks_json, notes, created_at, updated_at
      FROM card_trackers
      ORDER BY created_at DESC
    `);
    const cards: CardTrackerRecord[] = res.rows.map((r) => ({
      id: String(r.id),
      accountId: r.account_id ? String(r.account_id) : null,
      cardName: String(r.card_name),
      issuer: r.issuer ? String(r.issuer) : null,
      mask: r.mask ? String(r.mask) : null,
      status: VALID_STATUSES.has(String(r.status) as CardTrackerStatus)
        ? (String(r.status) as CardTrackerStatus)
        : "active",
      openedDate: r.opened_date ? String(r.opened_date) : null,
      canceledDate: r.canceled_date ? String(r.canceled_date) : null,
      bonusReceivedDate: r.bonus_received_date ? String(r.bonus_received_date) : null,
      renewalDate: r.renewal_date ? String(r.renewal_date) : null,
      annualFee: Number(r.annual_fee) || 0,
      bonusSpendTarget:
        r.bonus_spend_target !== null && r.bonus_spend_target !== undefined
          ? Number(r.bonus_spend_target)
          : null,
      bonusWindowMonths:
        r.bonus_window_months !== null && r.bonus_window_months !== undefined
          ? Number(r.bonus_window_months)
          : null,
      bonusDeadline: r.bonus_deadline ? String(r.bonus_deadline) : null,
      bonusManualSpend: Number(r.bonus_manual_spend) || 0,
      bonusLabel: r.bonus_label ? String(r.bonus_label) : null,
      bonusValue:
        r.bonus_value !== null && r.bonus_value !== undefined ? Number(r.bonus_value) : null,
      bonusEarned: Number(r.bonus_earned) === 1,
      inactivityThresholdDays:
        r.inactivity_threshold_days !== null && r.inactivity_threshold_days !== undefined
          ? Number(r.inactivity_threshold_days)
          : 90,
      muteInactivityAlert: Number(r.mute_inactivity_alert) === 1,
      perks: parseCardPerksJson(r.perks_json),
      notes: r.notes ? String(r.notes) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    }));
    return NextResponse.json({ cards });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load card trackers" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as Record<string, unknown>;
    const cardName = typeof body.cardName === "string" ? body.cardName.trim().slice(0, 100) : "";
    if (!cardName) {
      return NextResponse.json({ error: "Card name is required." }, { status: 400 });
    }

    const rawStatus = typeof body.status === "string" ? body.status.trim() : "active";
    const status: CardTrackerStatus = VALID_STATUSES.has(rawStatus as CardTrackerStatus)
      ? (rawStatus as CardTrackerStatus)
      : "active";

    const db = await getDb();
    let accountId: string | null = null;
    if (typeof body.accountId === "string" && body.accountId.trim()) {
      const check = await db.execute({
        sql: "SELECT id FROM accounts WHERE id = ?",
        args: [body.accountId.trim()],
      });
      if (check.rows.length > 0) accountId = String(check.rows[0].id);
    }

    const id = `card_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    const perks = parseCardPerksJson(body.perks);
    const windowMonthsRaw = cleanNum(body.bonusWindowMonths, 1, 36);
    const thresholdRaw = cleanNum(body.inactivityThresholdDays, 15, 365);

    await db.execute({
      sql: `
        INSERT INTO card_trackers (
          id, account_id, card_name, issuer, mask, status, opened_date, canceled_date,
          bonus_received_date, renewal_date, annual_fee, bonus_spend_target,
          bonus_window_months, bonus_deadline, bonus_manual_spend, bonus_label,
          bonus_value, bonus_earned, inactivity_threshold_days, mute_inactivity_alert,
          perks_json, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        id,
        accountId,
        cardName,
        typeof body.issuer === "string" ? body.issuer.trim().slice(0, 60) || null : null,
        typeof body.mask === "string" ? body.mask.trim().slice(0, 8) || null : null,
        status,
        cleanIsoDate(body.openedDate),
        cleanIsoDate(body.canceledDate),
        cleanIsoDate(body.bonusReceivedDate),
        cleanIsoDate(body.renewalDate),
        cleanNum(body.annualFee, 0, 100_000) ?? 0,
        cleanNum(body.bonusSpendTarget, 0, 1_000_000),
        windowMonthsRaw !== null ? Math.round(windowMonthsRaw) : null,
        cleanIsoDate(body.bonusDeadline),
        cleanNum(body.bonusManualSpend, 0, 1_000_000) ?? 0,
        typeof body.bonusLabel === "string" ? body.bonusLabel.trim().slice(0, 80) || null : null,
        cleanNum(body.bonusValue, 0, 1_000_000),
        body.bonusEarned ? 1 : 0,
        thresholdRaw !== null ? Math.round(thresholdRaw) : 90,
        body.muteInactivityAlert ? 1 : 0,
        perks.length > 0 ? JSON.stringify(perks) : null,
        typeof body.notes === "string" ? body.notes.trim().slice(0, 300) || null : null,
        now,
        now,
      ],
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save card tracker" },
      { status: 500 }
    );
  }
}
