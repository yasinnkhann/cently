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
        SELECT s.id, s.transaction_id, s.settled_tx_id, t.name AS tx_name, t.merchant_name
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
      const prevSettledTxId = existing.settled_tx_id ? String(existing.settled_tx_id) : null;
      const stmts = [
        {
          sql: "UPDATE shared_ious SET status = 'open', settled_tx_id = NULL, updated_at = ? WHERE id = ?",
          args: [now, id],
        },
        ...(prevSettledTxId
          ? [
              {
                sql: `
                  UPDATE transactions
                  SET category = 'Income',
                      user_category = NULL,
                      is_transfer = 0,
                      notes = CASE WHEN notes LIKE 'Settled IOU:%' THEN NULL ELSE notes END,
                      updated_at = ?
                  WHERE id = ? AND user_category = 'Transfer' AND is_transfer = 1
                `,
                args: [now, prevSettledTxId],
              },
            ]
          : []),
      ];
      await db.batch(stmts, "write");
      return NextResponse.json({ ok: true, status: "open" });
    }

    let settledTxId: string | null = null;
    if (body.settledTxId) {
      const candidateId = String(body.settledTxId);
      const reuseCheck = await db.execute({
        sql: "SELECT id FROM shared_ious WHERE settled_tx_id = ? AND id != ?",
        args: [candidateId, id],
      });
      if (reuseCheck.rows.length > 0) {
        return NextResponse.json(
          { error: "That deposit is already linked to another settled IOU." },
          { status: 409 }
        );
      }

      const sRes = await db.execute({
        sql: "SELECT id, amount, notes FROM transactions WHERE id = ?",
        args: [candidateId],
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
    const lookupRes = id
      ? await db.execute({ sql: "SELECT id, settled_tx_id FROM shared_ious WHERE id = ?", args: [id] })
      : await db.execute({
          sql: "SELECT id, settled_tx_id FROM shared_ious WHERE transaction_id = ?",
          args: [transactionId!],
        });

    if (lookupRes.rows.length === 0) {
      return NextResponse.json({ error: "Shared IOU not found" }, { status: 404 });
    }

    const targetIouId = String(lookupRes.rows[0].id);
    const prevSettledTxId = lookupRes.rows[0].settled_tx_id
      ? String(lookupRes.rows[0].settled_tx_id)
      : null;
    const now = Date.now();

    await db.batch(
      [
        { sql: "DELETE FROM shared_ious WHERE id = ?", args: [targetIouId] },
        ...(prevSettledTxId
          ? [
              {
                sql: `
                  UPDATE transactions
                  SET category = 'Income',
                      user_category = NULL,
                      is_transfer = 0,
                      notes = CASE WHEN notes LIKE 'Settled IOU:%' THEN NULL ELSE notes END,
                      updated_at = ?
                  WHERE id = ? AND user_category = 'Transfer' AND is_transfer = 1
                `,
                args: [now, prevSettledTxId],
              },
            ]
          : []),
      ],
      "write"
    );
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete shared IOU" },
      { status: 500 }
    );
  }
}
