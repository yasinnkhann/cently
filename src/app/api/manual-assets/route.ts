import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isValidIsoDate } from "@/lib/format";
import type { ManualAssetKind, ManualAssetSubtype } from "@/types/finance";

export const dynamic = "force-dynamic";

const VALID_SUBTYPES = new Set<ManualAssetSubtype>([
  "real_estate",
  "vehicle",
  "retirement",
  "crypto",
  "cash",
  "mortgage",
  "student_loan",
  "auto_loan",
  "other",
]);

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      name?: string;
      kind?: ManualAssetKind;
      subtype?: ManualAssetSubtype;
      balance?: number;
      paymentMatch?: string | null;
      balanceAsOfDate?: string | null;
      notes?: string | null;
    };

    const name = body.name?.trim();
    const kind: ManualAssetKind = body.kind === "liability" ? "liability" : "asset";
    const subtype: ManualAssetSubtype =
      body.subtype && VALID_SUBTYPES.has(body.subtype) ? body.subtype : "other";
    const balance = Number(body.balance);
    const paymentMatch = body.paymentMatch?.trim().slice(0, 80) || null;
    const balanceAsOfDate =
      body.balanceAsOfDate && isValidIsoDate(body.balanceAsOfDate.trim())
        ? body.balanceAsOfDate.trim()
        : null;

    if (!name || name.length < 2) {
      return NextResponse.json({ error: "Enter an asset or liability name." }, { status: 400 });
    }
    if (!Number.isFinite(balance) || balance < 0) {
      return NextResponse.json({ error: "Balance must be a non-negative dollar amount." }, { status: 400 });
    }

    const id = `masset_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    const db = await getDb();

    await db.execute({
      sql: `
        INSERT INTO manual_assets (id, name, kind, subtype, balance, payment_match, balance_as_of_date, notes, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        id,
        name,
        kind,
        subtype,
        Number(balance.toFixed(2)),
        paymentMatch,
        balanceAsOfDate,
        body.notes?.trim() || null,
        now,
      ],
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add manual asset" },
      { status: 500 }
    );
  }
}
