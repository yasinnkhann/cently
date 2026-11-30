import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as {
      merchantKey?: string;
      status?: "active" | "canceled" | "dismissed";
      customName?: string | null;
    };

    const merchantKey = body.merchantKey?.trim();
    const status = body.status;

    if (!merchantKey || !status || !["active", "canceled", "dismissed"].includes(status)) {
      return NextResponse.json({ error: "Invalid recurring status update" }, { status: 400 });
    }

    const db = await getDb();
    await db.execute({
      sql: `
        INSERT INTO recurring_overrides (merchant_key, status, custom_name, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(merchant_key) DO UPDATE SET
          status = excluded.status,
          custom_name = COALESCE(excluded.custom_name, recurring_overrides.custom_name),
          updated_at = excluded.updated_at
      `,
      args: [merchantKey, status, body.customName?.trim() || null, Date.now()],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update recurring status" },
      { status: 500 }
    );
  }
}
