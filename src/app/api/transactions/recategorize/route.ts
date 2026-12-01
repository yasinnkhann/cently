import { NextResponse } from "next/server";
import { recategorizeAutoTransactions } from "@/lib/recategorize";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    const summary = await recategorizeAutoTransactions();
    return NextResponse.json({ ok: true, ...summary });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to re-categorize transactions" },
      { status: 500 }
    );
  }
}
