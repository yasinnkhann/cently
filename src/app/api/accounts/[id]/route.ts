import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as { hidden?: boolean };

    if (typeof body.hidden !== "boolean") {
      return NextResponse.json({ error: "Provide boolean hidden flag" }, { status: 400 });
    }

    const db = await getDb();
    const res = await db.execute({
      sql: "UPDATE accounts SET hidden = ?, updated_at = ? WHERE id = ?",
      args: [body.hidden ? 1 : 0, Date.now(), id],
    });

    if (res.rowsAffected === 0) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    return NextResponse.json({ ok: true, hidden: body.hidden });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update account" },
      { status: 500 }
    );
  }
}
