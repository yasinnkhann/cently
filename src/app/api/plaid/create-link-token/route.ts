import { NextResponse } from "next/server";
import { createPlaidLinkToken, isPlaidConfigured } from "@/lib/plaid";
import { getDb } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!isPlaidConfigured()) {
      return NextResponse.json(
        {
          error:
            "Plaid credentials are missing. Add PLAID_CLIENT_ID and PLAID_SECRET to .env.local and restart the dev server.",
        },
        { status: 400 }
      );
    }

    let accessToken: string | undefined;
    try {
      const body = (await request.json()) as { itemId?: string };
      if (body?.itemId) {
        const db = await getDb();
        const res = await db.execute({
          sql: "SELECT access_token_enc FROM plaid_items WHERE id = ? AND is_demo = 0",
          args: [body.itemId],
        });
        if (res.rows.length > 0) {
          accessToken = decryptSecret(String(res.rows[0].access_token_enc));
        }
      }
    } catch {
      // Empty request body is normal for new connections
    }

    const result = await createPlaidLinkToken({ accessToken });
    return NextResponse.json(result);
  } catch (err: unknown) {
    const plaidErr = err as { response?: { data?: { error_message?: string } }; message?: string };
    const message =
      plaidErr.response?.data?.error_message ||
      plaidErr.message ||
      "Failed to create Plaid Link token";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
