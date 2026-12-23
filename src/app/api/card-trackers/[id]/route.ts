import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { parseCardPerksJson } from "@/lib/analyticsCore";
import type { CardTrackerStatus } from "@/types/finance";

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

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as Record<string, unknown>;
    const db = await getDb();

    const sets: string[] = [];
    const args: Array<string | number | null> = [];

    if ("cardName" in body) {
      const name = typeof body.cardName === "string" ? body.cardName.trim().slice(0, 100) : "";
      if (!name) return NextResponse.json({ error: "Card name cannot be empty." }, { status: 400 });
      sets.push("card_name = ?");
      args.push(name);
    }
    if ("accountId" in body) {
      let accId: string | null = null;
      if (typeof body.accountId === "string" && body.accountId.trim()) {
        const check = await db.execute({
          sql: "SELECT id FROM accounts WHERE id = ?",
          args: [body.accountId.trim()],
        });
        if (check.rows.length > 0) accId = String(check.rows[0].id);
      }
      sets.push("account_id = ?");
      args.push(accId);
    }
    if ("issuer" in body) {
      sets.push("issuer = ?");
      args.push(typeof body.issuer === "string" ? body.issuer.trim().slice(0, 60) || null : null);
    }
    if ("mask" in body) {
      sets.push("mask = ?");
      args.push(typeof body.mask === "string" ? body.mask.trim().slice(0, 8) || null : null);
    }
    if ("status" in body) {
      const s = String(body.status ?? "").trim() as CardTrackerStatus;
      if (!VALID_STATUSES.has(s)) {
        return NextResponse.json({ error: "Invalid card status." }, { status: 400 });
      }
      sets.push("status = ?");
      args.push(s);
    }
    if ("openedDate" in body) {
      sets.push("opened_date = ?");
      args.push(cleanIsoDate(body.openedDate));
    }
    if ("canceledDate" in body) {
      sets.push("canceled_date = ?");
      args.push(cleanIsoDate(body.canceledDate));
    }
    if ("bonusReceivedDate" in body) {
      sets.push("bonus_received_date = ?");
      args.push(cleanIsoDate(body.bonusReceivedDate));
    }
    if ("renewalDate" in body) {
      sets.push("renewal_date = ?");
      args.push(cleanIsoDate(body.renewalDate));
    }
    if ("annualFee" in body) {
      sets.push("annual_fee = ?");
      args.push(cleanNum(body.annualFee, 0, 100_000) ?? 0);
    }
    if ("bonusSpendTarget" in body) {
      sets.push("bonus_spend_target = ?");
      args.push(cleanNum(body.bonusSpendTarget, 0, 1_000_000));
    }
    if ("bonusWindowMonths" in body) {
      const w = cleanNum(body.bonusWindowMonths, 1, 36);
      sets.push("bonus_window_months = ?");
      args.push(w !== null ? Math.round(w) : null);
    }
    if ("bonusDeadline" in body) {
      sets.push("bonus_deadline = ?");
      args.push(cleanIsoDate(body.bonusDeadline));
    }
    if ("bonusManualSpend" in body) {
      sets.push("bonus_manual_spend = ?");
      args.push(cleanNum(body.bonusManualSpend, 0, 1_000_000) ?? 0);
    }
    if ("bonusLabel" in body) {
      sets.push("bonus_label = ?");
      args.push(typeof body.bonusLabel === "string" ? body.bonusLabel.trim().slice(0, 80) || null : null);
    }
    if ("bonusValue" in body) {
      sets.push("bonus_value = ?");
      args.push(cleanNum(body.bonusValue, 0, 1_000_000));
    }
    if ("bonusEarned" in body) {
      sets.push("bonus_earned = ?");
      args.push(body.bonusEarned ? 1 : 0);
    }
    if ("inactivityThresholdDays" in body) {
      const t = cleanNum(body.inactivityThresholdDays, 15, 365);
      sets.push("inactivity_threshold_days = ?");
      args.push(t !== null ? Math.round(t) : 90);
    }
    if ("muteInactivityAlert" in body) {
      sets.push("mute_inactivity_alert = ?");
      args.push(body.muteInactivityAlert ? 1 : 0);
    }
    if ("perks" in body) {
      const perks = parseCardPerksJson(body.perks);
      sets.push("perks_json = ?");
      args.push(perks.length > 0 ? JSON.stringify(perks) : null);
    }
    if ("notes" in body) {
      sets.push("notes = ?");
      args.push(typeof body.notes === "string" ? body.notes.trim().slice(0, 300) || null : null);
    }

    if (sets.length === 0) {
      return NextResponse.json({ error: "No valid fields to update." }, { status: 400 });
    }

    sets.push("updated_at = ?");
    args.push(Date.now(), id);

    const res = await db.execute({
      sql: `UPDATE card_trackers SET ${sets.join(", ")} WHERE id = ?`,
      args,
    });
    if (res.rowsAffected === 0) {
      return NextResponse.json({ error: "Card tracker not found." }, { status: 404 });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update card tracker" },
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
    const res = await db.execute({
      sql: "DELETE FROM card_trackers WHERE id = ?",
      args: [id],
    });
    if (res.rowsAffected === 0) {
      return NextResponse.json({ error: "Card tracker not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete card tracker" },
      { status: 500 }
    );
  }
}
