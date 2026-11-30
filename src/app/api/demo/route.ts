import { NextResponse } from "next/server";
import { clearDemoData, seedDemoData } from "@/lib/demoData";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const result = await seedDemoData();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load demo data" },
      { status: 500 }
    );
  }
}

export async function DELETE() {
  try {
    await clearDemoData();
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to clear demo data" },
      { status: 500 }
    );
  }
}
