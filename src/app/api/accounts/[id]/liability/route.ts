import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PUT(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = (await request.json()) as {
      apr?: number | string | null;
      minimumPayment?: number | string | null;
      nextDueDate?: string | null;
      lastStatementBalance?: number | string | null;
    };

    const parseOptNum = (
      val: number | string | null | undefined,
      min: number,
      max: number,
      label: string
    ): { ok: true; value: number | null } | { ok: false; error: string } => {
      if (val === undefined || val === null || String(val).trim() === "") {
        return { ok: true, value: null };
      }
      const n = Number(val);
      if (!Number.isFinite(n) || n < min || n > max) {
        return { ok: false, error: `${label} must be between ${min} and ${max}.` };
      }
      return { ok: true, value: Number(n.toFixed(2)) };
    };

    const aprRes = parseOptNum(body.apr, 0, 100, "APR");
    if (!aprRes.ok) return NextResponse.json({ error: aprRes.error }, { status: 400 });

    const minPayRes = parseOptNum(body.minimumPayment, 0, 1_000_000, "Minimum payment");
    if (!minPayRes.ok) return NextResponse.json({ error: minPayRes.error }, { status: 400 });

    const stmtRes = parseOptNum(body.lastStatementBalance, 0, 10_000_000, "Statement balance");
    if (!stmtRes.ok) return NextResponse.json({ error: stmtRes.error }, { status: 400 });

    let nextDueDate: string | null = null;
    if (body.nextDueDate && String(body.nextDueDate).trim() !== "") {
      const trimmed = String(body.nextDueDate).trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        return NextResponse.json({ error: "Due date must be YYYY-MM-DD." }, { status: 400 });
      }
      nextDueDate = trimmed;
    }

    const db = await getDb();
    const accRes = await db.execute({
      sql: "SELECT id, type, subtype FROM accounts WHERE id = ?",
      args: [id],
    });
    if (accRes.rows.length === 0) {
      return NextResponse.json({ error: "Account not found." }, { status: 404 });
    }
    const accType = String(accRes.rows[0].type);
    const accSubtype = String(accRes.rows[0].subtype ?? "").toLowerCase();
    const kind =
      accType === "credit"
        ? "credit"
        : accSubtype.includes("mortgage")
          ? "mortgage"
          : accSubtype.includes("student")
            ? "student"
            : "loan";

    const updatedAt = Date.now();
    await db.execute({
      sql: `
        INSERT INTO account_liabilities (
          account_id, kind, apr, minimum_payment, next_due_date,
          last_statement_balance, origination_principal, user_overridden, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?)
        ON CONFLICT(account_id) DO UPDATE SET
          apr = excluded.apr,
          minimum_payment = excluded.minimum_payment,
          next_due_date = excluded.next_due_date,
          last_statement_balance = excluded.last_statement_balance,
          user_overridden = 1,
          updated_at = excluded.updated_at
      `,
      args: [
        id,
        kind,
        aprRes.value,
        minPayRes.value,
        nextDueDate,
        stmtRes.value,
        updatedAt,
      ],
    });

    return NextResponse.json({
      ok: true,
      liability: {
        accountId: id,
        kind,
        apr: aprRes.value,
        minimumPayment: minPayRes.value,
        nextDueDate,
        lastStatementBalance: stmtRes.value,
        userOverridden: true,
        updatedAt,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save liability details" },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = await getDb();
    await db.execute({
      sql: "UPDATE account_liabilities SET user_overridden = 0, updated_at = ? WHERE account_id = ?",
      args: [Date.now(), id],
    });
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to reset liability override" },
      { status: 500 }
    );
  }
}
