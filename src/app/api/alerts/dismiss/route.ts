import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as { alertId?: string };
    const alertId = body.alertId?.trim();
    if (!alertId || alertId.length > 160) {
      return NextResponse.json({ error: "Missing or invalid alertId" }, { status: 400 });
    }

    const db = await getDb();
    await db.execute({
      sql: `
        INSERT INTO dismissed_alerts (alert_id, dismissed_at)
        VALUES (?, ?)
        ON CONFLICT(alert_id) DO UPDATE SET dismissed_at = excluded.dismissed_at
      `,
      args: [alertId, Date.now()],
    });
    return NextResponse.json({ ok: true, alertId });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to dismiss alert" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const alertId = searchParams.get("alertId")?.trim();
    const db = await getDb();
    if (alertId) {
      await db.execute({
        sql: "DELETE FROM dismissed_alerts WHERE alert_id = ?",
        args: [alertId],
      });
    } else {
      await db.execute("DELETE FROM dismissed_alerts");
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to restore dismissed alerts" },
      { status: 500 }
    );
  }
}
