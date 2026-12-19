import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getLocalIsoDate, isValidIsoDate } from "@/lib/format";

export const dynamic = "force-dynamic";

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as {
      isCatchUp50?: boolean;
      priorContributionsBasis?: number;
      expectedReturnPct?: number;
      yearsToRetirement?: number;
      transactionId?: string;
      taxYear?: number | null;
    };

    const db = await getDb();
    const now = Date.now();

    // Case 1: Reassign IRS tax year on a specific investment transaction (for Jan–Apr prior-year contributions)
    if (body.transactionId !== undefined) {
      const txId = String(body.transactionId).trim();
      if (!txId) {
        return NextResponse.json({ error: "Invalid transactionId" }, { status: 400 });
      }
      let nextTaxYear: number | null = null;
      if (body.taxYear !== null && body.taxYear !== undefined) {
        const parsed = Math.round(Number(body.taxYear));
        if (!Number.isFinite(parsed) || parsed < 2000 || parsed > 2100) {
          return NextResponse.json({ error: "Invalid tax year" }, { status: 400 });
        }
        nextTaxYear = parsed;
      }

      const res = await db.execute({
        sql: "UPDATE investment_transactions SET tax_year = ? WHERE id = ?",
        args: [nextTaxYear, txId],
      });
      if (res.rowsAffected === 0) {
        return NextResponse.json({ error: "Investment transaction not found" }, { status: 404 });
      }
      return NextResponse.json({ ok: true, transactionId: txId, taxYear: nextTaxYear });
    }

    // Case 2: Update Roth IRA planner & basis settings
    const existingRes = await db.execute(
      "SELECT is_catch_up_50, prior_contributions_basis, expected_return_pct, years_to_retirement FROM roth_settings WHERE id = 'default'"
    );
    const existing = existingRes.rows[0];

    const isCatchUp50 =
      body.isCatchUp50 !== undefined
        ? Boolean(body.isCatchUp50)
        : existing
          ? Number(existing.is_catch_up_50) === 1
          : false;

    const priorContributionsBasis =
      body.priorContributionsBasis !== undefined
        ? Math.max(0, Math.min(2_000_000, Number(body.priorContributionsBasis) || 0))
        : existing
          ? Number(existing.prior_contributions_basis) || 0
          : 0;

    const expectedReturnPct =
      body.expectedReturnPct !== undefined
        ? Math.max(0, Math.min(20, Number.isFinite(Number(body.expectedReturnPct)) ? Number(body.expectedReturnPct) : 0))
        : existing &&
            existing.expected_return_pct !== null &&
            existing.expected_return_pct !== undefined &&
            Number.isFinite(Number(existing.expected_return_pct))
          ? Number(existing.expected_return_pct)
          : 8;

    const yearsToRetirement =
      body.yearsToRetirement !== undefined
        ? Math.max(
            1,
            Math.min(
              60,
              Math.round(Number.isFinite(Number(body.yearsToRetirement)) ? Number(body.yearsToRetirement) : 25)
            )
          )
        : existing &&
            existing.years_to_retirement !== null &&
            existing.years_to_retirement !== undefined &&
            Number.isFinite(Number(existing.years_to_retirement)) &&
            Number(existing.years_to_retirement) > 0
          ? Math.round(Number(existing.years_to_retirement))
          : 25;

    await db.execute({
      sql: `
        INSERT INTO roth_settings (
          id, is_catch_up_50, prior_contributions_basis, expected_return_pct, years_to_retirement, updated_at
        )
        VALUES ('default', ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          is_catch_up_50 = excluded.is_catch_up_50,
          prior_contributions_basis = excluded.prior_contributions_basis,
          expected_return_pct = excluded.expected_return_pct,
          years_to_retirement = excluded.years_to_retirement,
          updated_at = excluded.updated_at
      `,
      args: [
        isCatchUp50 ? 1 : 0,
        Number(priorContributionsBasis.toFixed(2)),
        Number(expectedReturnPct.toFixed(2)),
        yearsToRetirement,
        now,
      ],
    });

    return NextResponse.json({
      ok: true,
      settings: {
        isCatchUp50,
        priorContributionsBasis: Number(priorContributionsBasis.toFixed(2)),
        expectedReturnPct: Number(expectedReturnPct.toFixed(2)),
        yearsToRetirement,
        updatedAt: now,
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to update Roth settings" },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      accountId?: string;
      date?: string;
      amount?: number;
      name?: string;
      subtype?: "contribution" | "dividend" | "withdrawal";
      ticker?: string | null;
      taxYear?: number | null;
    };

    const accountId = String(body.accountId ?? "").trim();
    const date = String(body.date ?? getLocalIsoDate()).trim();
    const rawAmount = Number(body.amount);
    const rawSubtype = body.subtype ?? "contribution";
    if (!["contribution", "dividend", "withdrawal"].includes(rawSubtype)) {
      return NextResponse.json({ error: "Invalid transaction subtype" }, { status: 400 });
    }
    const subtype = rawSubtype as "contribution" | "dividend" | "withdrawal";

    if (!accountId) {
      return NextResponse.json({ error: "Select an investment account" }, { status: 400 });
    }
    if (!isValidIsoDate(date)) {
      return NextResponse.json({ error: "Date must be YYYY-MM-DD" }, { status: 400 });
    }
    if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
      return NextResponse.json({ error: "Amount must be greater than zero" }, { status: 400 });
    }

    let taxYear: number | null = null;
    if (body.taxYear !== null && body.taxYear !== undefined) {
      const parsedYear = Math.round(Number(body.taxYear));
      if (!Number.isFinite(parsedYear) || parsedYear < 2000 || parsedYear > 2100) {
        return NextResponse.json({ error: "Invalid tax year" }, { status: 400 });
      }
      taxYear = parsedYear;
    }

    const db = await getDb();
    const accRes = await db.execute({
      sql: "SELECT id, name FROM accounts WHERE id = ?",
      args: [accountId],
    });
    if (accRes.rows.length === 0) {
      return NextResponse.json({ error: "Investment account not found" }, { status: 404 });
    }

    const absAmt = Number(rawAmount.toFixed(2));
    // Plaid investment sign convention: cash inflows (contribution, dividend) are < 0; withdrawals > 0
    const signedAmount = subtype === "withdrawal" ? absAmt : -absAmt;
    const defaultName =
      subtype === "dividend"
        ? "Dividend Payment"
        : subtype === "withdrawal"
          ? "Roth Distribution / Withdrawal"
          : "Roth IRA Contribution";
    const name = body.name?.trim().slice(0, 120) || defaultName;
    const ticker = body.ticker?.trim().toUpperCase().slice(0, 16) || null;

    const id = `itx_man_${crypto.randomBytes(6).toString("hex")}`;
    const now = Date.now();

    await db.execute({
      sql: `
        INSERT INTO investment_transactions (
          id, account_id, plaid_investment_transaction_id, security_id, ticker, name,
          date, type, subtype, quantity, price, amount, fees, iso_currency_code,
          tax_year, source, created_at
        )
        VALUES (?, ?, NULL, NULL, ?, ?, ?, 'cash', ?, 0, 0, ?, NULL, 'USD', ?, 'manual', ?)
      `,
      args: [id, accountId, ticker, name, date, subtype, signedAmount, taxYear, now],
    });

    return NextResponse.json({ ok: true, id }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to log investment transaction" },
      { status: 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const id = searchParams.get("id")?.trim();
    if (!id) {
      return NextResponse.json({ error: "Transaction id is required" }, { status: 400 });
    }
    const db = await getDb();
    const res = await db.execute({
      sql: "DELETE FROM investment_transactions WHERE id = ? AND source = 'manual'",
      args: [id],
    });
    if (res.rowsAffected === 0) {
      return NextResponse.json(
        { error: "Manual investment transaction not found (synced Plaid items cannot be deleted)" },
        { status: 404 }
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to delete entry" },
      { status: 500 }
    );
  }
}
