import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isValidIsoDate } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      kind?: "income" | "expense";
      cadence?: "one_time" | "monthly";
      amount?: number;
      effectiveDate?: string;
      endDate?: string | null;
      notes?: string | null;
    };

    const name = body.name?.trim().slice(0, 80);
    const kind = body.kind === "income" ? "income" : "expense";
    const cadence = body.cadence === "monthly" ? "monthly" : "one_time";
    const amount = Number(body.amount);
    const effectiveDate = body.effectiveDate?.trim() ?? "";
    const endDate =
      body.endDate && body.endDate.trim() !== "" ? body.endDate.trim() : null;

    if (!name || name.length < 2) {
      return NextResponse.json({ error: "Enter a short event name." }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: "Amount must be greater than $0." }, { status: 400 });
    }
    if (!isValidIsoDate(effectiveDate)) {
      return NextResponse.json({ error: "Provide a valid start/event date (YYYY-MM-DD)." }, { status: 400 });
    }
    if (endDate && !isValidIsoDate(endDate)) {
      return NextResponse.json({ error: "Provide a valid end date (YYYY-MM-DD)." }, { status: 400 });
    }
    if (endDate && endDate < effectiveDate) {
      return NextResponse.json({ error: "End date must be on or after the start date." }, { status: 400 });
    }

    const id = `pevt_${crypto.randomUUID().slice(0, 12)}`;
    const now = Date.now();
    const db = await getDb();

    await db.execute({
      sql: `
        INSERT INTO planned_events (
          id, name, kind, cadence, amount, effective_date, end_date, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        id,
        name,
        kind,
        cadence,
        Number(amount.toFixed(2)),
        effectiveDate,
        cadence === "monthly" ? endDate : null,
        body.notes?.trim().slice(0, 200) || null,
        now,
        now,
      ],
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save planned event" },
      { status: 500 }
    );
  }
}
