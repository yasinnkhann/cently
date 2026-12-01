import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      transactionId?: string;
      owedAmount?: number;
      personName?: string | null;
      notes?: string | null;
    };

    const transactionId = String(body.transactionId ?? "").trim();
    const owedAmount = Number(body.owedAmount);
    if (!transactionId) {
      return NextResponse.json({ error: "transactionId is required" }, { status: 400 });
    }
    if (!Number.isFinite(owedAmount) || owedAmount <= 0) {
      return NextResponse.json({ error: "owedAmount must be greater than zero" }, { status: 400 });
    }

    const db = await getDb();
    const txRes = await db.execute({
      sql: "SELECT id, amount, is_transfer, is_excluded FROM transactions WHERE id = ?",
      args: [transactionId],
    });
    if (txRes.rows.length === 0) {
      return NextResponse.json({ error: "Transaction not found" }, { status: 404 });
    }
    const tx = txRes.rows[0];
    const txAmt = Number(tx.amount);
    if (txAmt <= 0 || Number(tx.is_transfer) === 1 || Number(tx.is_excluded) === 1) {
      return NextResponse.json(
        { error: "Shared IOUs can only be attached to active expense charges" },
        { status: 400 }
      );
    }
    if (owedAmount > txAmt + 0.01) {
      return NextResponse.json(
        { error: `Owed amount cannot exceed transaction charge ($${txAmt.toFixed(2)})` },
        { status: 400 }
      );
    }

    const personName = body.personName?.trim().slice(0, 80) || null;
    const notes = body.notes?.trim().slice(0, 200) || null;
    const id = `iou_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();

    await db.execute({
      sql: `
        INSERT INTO shared_ious (
          id, transaction_id, owed_amount, person_name, status, settled_tx_id, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, 'open', NULL, ?, ?, ?)
        ON CONFLICT(transaction_id) DO UPDATE SET
          owed_amount = excluded.owed_amount,
          person_name = excluded.person_name,
          status = 'open',
          settled_tx_id = NULL,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `,
      args: [id, transactionId, Number(owedAmount.toFixed(2)), personName, notes, now, now],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save shared IOU" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as {
      id?: string;
      action?: "settle" | "reopen";
      settledTxId?: string | null;
    };

    const id = String(body.id ?? "").trim();
    const action = body.action;
    if (!id || (action !== "settle" && action !== "reopen")) {
      return NextResponse.json({ error: "Provide id and action ('settle' | 'reopen')" }, { status: 400 });
    }

    const db = await getDb();
    const existingRes = await db.execute({
      sql: `
        SELECT s.id, s.transaction_id, t.name AS tx_name, t.merchant_name
        FROM shared_ious s
        JOIN transactions t ON t.id = s.transaction_id
        WHERE s.id = ?
      `,
      args: [id],
    });
    if (existingRes.rows.length === 0) {
      return NextResponse.json({ error: "IOU not found" }, { status: 404 });
    }

    const existing = existingRes.rows[0];
    const now = Date.now();

    if (action === "reopen") {
      await db.execute({
        sql: "UPDATE shared_ious SET status = 'open', settled_tx_id = NULL, updated_at = ? WHERE id = ?",
        args: [now, id],
      });
      return NextResponse.json({ ok: true, status: "open" });
    }

    let settledTxId: string | null = null;
    if (body.settledTxId) {
      const sRes = await db.execute({
        sql: "SELECT id, amount, notes FROM transactions WHERE id = ?",
        args: [String(body.settledTxId)],
      });
      if (sRes.rows.length === 0) {
        return NextResponse.json({ error: "Settlement deposit not found" }, { status: 404 });
      }
      if (Number(sRes.rows[0].amount) >= 0) {
        return NextResponse.json(
          { error: "Settlement match must be an incoming payment/deposit" },
          { status: 400 }
        );
      }
      settledTxId = String(sRes.rows[0].id);

      const expLabel = String(existing.merchant_name || existing.tx_name || "shared expense").slice(0, 60);
      const nextNote = sRes.rows[0].notes
        ? String(sRes.rows[0].notes)
        : `Settled IOU: ${expLabel}`;

      // Mark incoming payback as Transfer (settlement of receivable) so cash flow neither inflates Income nor double-subtracts the open IOU
      await db.execute({
        sql: `
          UPDATE transactions
          SET category = 'Transfer', user_category = 'Transfer', offset_category = NULL,
              is_transfer = 1, notes = ?, updated_at = ?
          WHERE id = ?
        `,
        args: [nextNote, now, settledTxId],
      });
    }

    await db.execute({
      sql: "UPDATE shared_ious SET status = 'settled', settled_tx_id = ?, updated_at = ? WHERE id = ?",
      args: [settledTxId, now, id],
    });

    return NextResponse.json({ ok: true, status: "settled", settledTxId });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update shared IOU" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id")?.trim();
    const transactionId = searchParams.get("transactionId")?.trim();
    if (!id && !transactionId) {
      return NextResponse.json({ error: "Provide id or transactionId" }, { status: 400 });
    }

    const db = await getDb();
    const res = id
      ? await db.execute({ sql: "DELETE FROM shared_ious WHERE id = ?", args: [id] })
      : await db.execute({
          sql: "DELETE FROM shared_ious WHERE transaction_id = ?",
          args: [transactionId!],
        });

    if (res.rowsAffected === 0) {
      return NextResponse.json({ error: "Shared IOU not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete shared IOU" },
      { status: 500 }
    );
  }
}
