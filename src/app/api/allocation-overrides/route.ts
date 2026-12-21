import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import {
  EXPENSE_CATEGORIES,
  type AllocationOverrideRecord,
  type BudgetBucket,
} from "@/types/finance";

export const dynamic = "force-dynamic";

const VALID_SCOPES = new Set(["category", "merchant"]);
const VALID_BUCKETS = new Set<BudgetBucket>(["needs", "wants", "savings"]);

async function getValidExpenseCategoryMap(): Promise<Map<string, string>> {
  const db = await getDb();
  const customRes = await db.execute("SELECT name FROM custom_categories");
  const map = new Map<string, string>();
  for (const cat of EXPENSE_CATEGORIES) {
    map.set(cat.toLowerCase(), cat);
  }
  for (const r of customRes.rows) {
    const name = String(r.name).trim();
    if (name && name.toLowerCase() !== "income" && name.toLowerCase() !== "transfer") {
      map.set(name.toLowerCase(), name);
    }
  }
  return map;
}

export async function GET() {
  try {
    const db = await getDb();
    const res = await db.execute(
      "SELECT scope, target_key, display_label, bucket, updated_at FROM allocation_overrides ORDER BY scope ASC, target_key ASC"
    );
    const overrides: AllocationOverrideRecord[] = res.rows.map((r) => ({
      scope: String(r.scope) === "merchant" ? "merchant" : "category",
      targetKey: String(r.target_key),
      displayLabel: r.display_label ? String(r.display_label) : null,
      bucket: String(r.bucket) as BudgetBucket,
      updatedAt: Number(r.updated_at),
    }));
    return NextResponse.json({ overrides });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load allocation overrides" },
      { status: 500 }
    );
  }
}

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      scope?: string;
      targetKey?: string;
      displayLabel?: string | null;
      bucket?: string;
    };

    const scope = body.scope?.trim().toLowerCase();
    const rawTarget = body.targetKey?.trim();
    const bucket = body.bucket?.trim().toLowerCase() as BudgetBucket | undefined;

    if (!scope || !VALID_SCOPES.has(scope)) {
      return NextResponse.json({ error: "Invalid scope (expected 'category' or 'merchant')." }, { status: 400 });
    }
    if (!rawTarget || rawTarget.length > 120) {
      return NextResponse.json({ error: "Target key must be between 1 and 120 characters." }, { status: 400 });
    }
    if (!bucket || !VALID_BUCKETS.has(bucket)) {
      return NextResponse.json({ error: "Invalid bucket (expected 'needs', 'wants', or 'savings')." }, { status: 400 });
    }

    const targetKey = rawTarget.toLowerCase();
    let displayLabel = body.displayLabel?.trim() || null;
    if (displayLabel && displayLabel.length > 120) {
      displayLabel = displayLabel.slice(0, 120);
    }

    if (scope === "category") {
      const validCats = await getValidExpenseCategoryMap();
      const canonical = validCats.get(targetKey);
      if (!canonical) {
        return NextResponse.json({ error: "Invalid expense category." }, { status: 400 });
      }
      displayLabel = canonical;
    } else if (!displayLabel) {
      displayLabel = rawTarget;
    }

    const db = await getDb();
    const updatedAt = Date.now();
    await db.execute({
      sql: `
        INSERT INTO allocation_overrides (scope, target_key, display_label, bucket, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(scope, target_key) DO UPDATE SET
          display_label = excluded.display_label,
          bucket = excluded.bucket,
          updated_at = excluded.updated_at
      `,
      args: [scope, targetKey, displayLabel, bucket, updatedAt],
    });

    return NextResponse.json({
      ok: true,
      override: {
        scope: scope as "category" | "merchant",
        targetKey,
        displayLabel,
        bucket,
        updatedAt,
      } satisfies AllocationOverrideRecord,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save allocation override" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const scope = searchParams.get("scope")?.trim().toLowerCase();
    const targetKey = searchParams.get("targetKey")?.trim().toLowerCase();

    if (!scope || !VALID_SCOPES.has(scope)) {
      return NextResponse.json({ error: "Invalid scope" }, { status: 400 });
    }
    if (!targetKey) {
      return NextResponse.json({ error: "Missing targetKey" }, { status: 400 });
    }

    const db = await getDb();
    await db.execute({
      sql: "DELETE FROM allocation_overrides WHERE scope = ? AND lower(target_key) = lower(?)",
      args: [scope, targetKey],
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete allocation override" },
      { status: 500 }
    );
  }
}
