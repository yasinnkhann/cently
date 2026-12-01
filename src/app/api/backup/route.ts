import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getLocalIsoDate } from "@/lib/format";
import { exportCentlyBackup, restoreCentlyBackup } from "@/lib/backup";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = await getDb();
    const payload = await exportCentlyBackup(db);
    const filename = `cently-backup-${getLocalIsoDate()}.json`;
    return new NextResponse(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to generate backup" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const db = await getDb();
    const result = await restoreCentlyBackup(db, body);
    return NextResponse.json({ ok: true, restored: result });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to restore backup";
    return NextResponse.json(
      { error: msg },
      { status: msg.includes("Invalid backup") ? 400 : 500 }
    );
  }
}
