import crypto from "node:crypto";
import { after, NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { getPlaidClient, isPlaidConfigured, syncPlaidItem } from "@/lib/plaid";

export const dynamic = "force-dynamic";

interface CachedJwk {
  jwk: crypto.JsonWebKey;
  fetchedAt: number;
}

const jwkCache = new Map<string, CachedJwk>();

function base64UrlToBuffer(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  return Buffer.from(padded, "base64");
}

async function verifyPlaidWebhookJwt(rawBody: string, jwtHeader: string | null): Promise<boolean> {
  if (!isPlaidConfigured()) return false;
  if (!jwtHeader) return false;

  const parts = jwtHeader.split(".");
  if (parts.length !== 3) return false;

  try {
    const [encodedHeader, encodedPayload, encodedSig] = parts;
    const header = JSON.parse(base64UrlToBuffer(encodedHeader).toString("utf8")) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(base64UrlToBuffer(encodedPayload).toString("utf8")) as {
      iat?: number;
      request_body_sha256?: string;
    };

    if (header.alg !== "ES256" || !header.kid) return false;

    // Reject tokens older than 5 minutes (replay protection)
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.iat || Math.abs(nowSec - payload.iat) > 300) return false;

    // Fetch & cache Plaid's public JWK for this key_id
    let cached = jwkCache.get(header.kid);
    if (!cached || Date.now() - cached.fetchedAt > 6 * 60 * 60 * 1000) {
      const client = getPlaidClient();
      const keyRes = await client.webhookVerificationKeyGet({ key_id: header.kid });
      const keyData = keyRes.data.key;
      cached = {
        jwk: {
          kty: keyData.kty,
          crv: keyData.crv,
          x: keyData.x,
          y: keyData.y,
        },
        fetchedAt: Date.now(),
      };
      jwkCache.set(header.kid, cached);
    }

    const publicKey = crypto.createPublicKey({ key: cached.jwk, format: "jwk" });
    const signingInput = Buffer.from(`${encodedHeader}.${encodedPayload}`, "utf8");
    const signature = base64UrlToBuffer(encodedSig);

    const sigValid = crypto.verify(
      "sha256",
      signingInput,
      { key: publicKey, dsaEncoding: "ieee-p1363" },
      signature
    );
    if (!sigValid) return false;

    // Verify exact SHA-256 hash of raw request body
    const expectedHash = crypto.createHash("sha256").update(rawBody, "utf8").digest("hex");
    if (!payload.request_body_sha256) return false;
    const a = Buffer.from(payload.request_body_sha256, "utf8");
    const b = Buffer.from(expectedHash, "utf8");
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Verified Plaid webhook endpoint for automatic background syncs
 * (handles SYNC_UPDATES_AVAILABLE, HISTORICAL_UPDATE, INITIAL_UPDATE, DEFAULT_UPDATE).
 */
export async function POST(request: Request) {
  try {
    const rawBody = await request.text();
    const verificationHeader = request.headers.get("plaid-verification");

    // Always verify Plaid's ES256 JWT signature when Plaid is configured
    const verified = await verifyPlaidWebhookJwt(rawBody, verificationHeader);
    if (!verified) {
      return NextResponse.json({ error: "Invalid Plaid webhook signature" }, { status: 401 });
    }

    const body = JSON.parse(rawBody) as {
      webhook_type?: string;
      webhook_code?: string;
      item_id?: string;
      error?: { error_code?: string; error_message?: string } | null;
    };

    const syncCodes = new Set([
      "SYNC_UPDATES_AVAILABLE",
      "HISTORICAL_UPDATE",
      "INITIAL_UPDATE",
      "DEFAULT_UPDATE",
    ]);

    if (body.webhook_type === "ITEM" && body.item_id) {
      const db = await getDb();
      if (body.webhook_code === "LOGIN_REPAIRED") {
        await db.execute({
          sql: "UPDATE plaid_items SET status = 'active', error_message = NULL WHERE item_id = ? AND is_demo = 0",
          args: [body.item_id],
        });
      } else if (
        body.webhook_code === "ERROR" ||
        body.webhook_code === "PENDING_EXPIRATION" ||
        body.webhook_code === "USER_PERMISSION_REVOKED"
      ) {
        const errCode = body.error?.error_code;
        const needsReauth =
          body.webhook_code === "PENDING_EXPIRATION" ||
          body.webhook_code === "USER_PERMISSION_REVOKED" ||
          errCode === "ITEM_LOGIN_REQUIRED" ||
          errCode === "INVALID_ACCESS_TOKEN" ||
          errCode === "ITEM_LOCKED";
        const errMsg =
          body.error?.error_message ||
          (body.webhook_code === "PENDING_EXPIRATION"
            ? "Bank access consent is expiring soon. Please reconnect."
            : body.webhook_code === "USER_PERMISSION_REVOKED"
              ? "Bank access permission was revoked. Please reconnect."
              : "Bank connection requires attention.");
        await db.execute({
          sql: "UPDATE plaid_items SET status = ?, error_message = ? WHERE item_id = ? AND is_demo = 0",
          args: [needsReauth ? "needs_reauth" : "error", errMsg, body.item_id],
        });
      }
    } else if (
      (body.webhook_type === "TRANSACTIONS" && body.webhook_code && syncCodes.has(body.webhook_code)) ||
      body.webhook_type === "HOLDINGS" ||
      body.webhook_type === "INVESTMENTS_TRANSACTIONS" ||
      body.webhook_type === "LIABILITIES"
    ) {
      if (body.item_id) {
        const db = await getDb();
        const res = await db.execute({
          sql: "SELECT id FROM plaid_items WHERE item_id = ? AND is_demo = 0",
          args: [body.item_id],
        });
        if (res.rows.length > 0) {
          const internalId = String(res.rows[0].id);
          after(async () => {
            try {
              await syncPlaidItem(internalId);
            } catch (syncErr) {
              console.error("Background Plaid webhook sync error:", syncErr);
            }
          });
        }
      }
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("Plaid webhook error:", err);
    return NextResponse.json({ received: false }, { status: 500 });
  }
}
