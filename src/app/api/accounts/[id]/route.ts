import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as {
      hidden?: boolean;
      customName?: string | null;
      apy?: number | null;
    };

    const hasHidden = typeof body.hidden === "boolean";
    const hasCustomName = body.customName !== undefined;
    const hasApy = body.apy !== undefined;

    if (!hasHidden && !hasCustomName && !hasApy) {
      return NextResponse.json(
        { error: "Provide hidden flag, customName, or apy" },
        { status: 400 }
      );
    }

    const db = await getDb();
    const sets: string[] = [];
    const args: Array<string | number | null> = [];

    if (hasHidden) {
      sets.push("hidden = ?");
      args.push(body.hidden ? 1 : 0);
    }

    let normalizedCustomName: string | null | undefined;
    if (hasCustomName) {
      if (body.customName !== null && typeof body.customName !== "string") {
        return NextResponse.json({ error: "Invalid customName" }, { status: 400 });
      }
      const trimmed = typeof body.customName === "string" ? body.customName.trim().slice(0, 80) : "";
      normalizedCustomName = trimmed.length > 0 ? trimmed : null;
      sets.push("custom_name = ?");
      args.push(normalizedCustomName);
    }

    let normalizedApy: number | null | undefined;
    if (hasApy) {
      if (body.apy === null || String(body.apy).trim() === "") {
        normalizedApy = null;
      } else {
        const parsedApy = Number(body.apy);
        if (!Number.isFinite(parsedApy) || parsedApy < 0 || parsedApy > 50) {
          return NextResponse.json(
            { error: "APY must be between 0% and 50%" },
            { status: 400 }
          );
        }
        normalizedApy = Number(parsedApy.toFixed(3));
      }
      sets.push("apy = ?");
      args.push(normalizedApy);
    }

    sets.push("updated_at = ?");
    args.push(Date.now(), id);

    const res = await db.execute({
      sql: `UPDATE accounts SET ${sets.join(", ")} WHERE id = ?`,
      args,
    });

    if (res.rowsAffected === 0) {
      return NextResponse.json({ error: "Account not found" }, { status: 404 });
    }

    return NextResponse.json({
      ok: true,
      ...(hasHidden ? { hidden: body.hidden } : {}),
      ...(hasCustomName ? { customName: normalizedCustomName ?? null } : {}),
      ...(hasApy ? { apy: normalizedApy ?? null } : {}),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update account" },
      { status: 500 }
    );
  }
}
