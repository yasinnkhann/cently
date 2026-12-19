import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { loadDashboardPayload } from "@/lib/analytics";
import { dispatchAlertsDigest } from "@/lib/notifications";
import { validateWebhookUrl } from "@/lib/security";

export const dynamic = "force-dynamic";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function PUT(request: Request) {
  try {
    const body = (await request.json()) as {
      webhookUrl?: string | null;
      emailTo?: string | null;
      notifyPriceHikes?: boolean;
      notifyBillsDue?: boolean;
      notifyOverBudget?: boolean;
      notifyLargeTx?: boolean;
      largeTxThreshold?: number;
    };

    let webhookUrl: string | null = null;
    if (body.webhookUrl?.trim()) {
      const check = validateWebhookUrl(body.webhookUrl);
      if (!check.ok) {
        return NextResponse.json({ error: check.reason }, { status: 400 });
      }
      webhookUrl = check.url;
    }

    const emailTo = body.emailTo?.trim() || null;
    if (emailTo && (emailTo.length > 254 || !EMAIL_RE.test(emailTo))) {
      return NextResponse.json({ error: "Enter a valid alert email address." }, { status: 400 });
    }

    const rawThreshold = Number(body.largeTxThreshold ?? 500);
    if (!Number.isFinite(rawThreshold)) {
      return NextResponse.json({ error: "Large transaction threshold must be a valid number." }, { status: 400 });
    }
    const threshold = Math.max(50, rawThreshold);

    const db = await getDb();
    await db.execute({
      sql: `
        INSERT INTO notification_settings (
          id, webhook_url, email_to, notify_price_hikes, notify_bills_due,
          notify_over_budget, notify_large_tx, large_tx_threshold, updated_at
        )
        VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          webhook_url = excluded.webhook_url,
          email_to = excluded.email_to,
          notify_price_hikes = excluded.notify_price_hikes,
          notify_bills_due = excluded.notify_bills_due,
          notify_over_budget = excluded.notify_over_budget,
          notify_large_tx = excluded.notify_large_tx,
          large_tx_threshold = excluded.large_tx_threshold,
          updated_at = excluded.updated_at
      `,
      args: [
        webhookUrl,
        emailTo,
        body.notifyPriceHikes !== false ? 1 : 0,
        body.notifyBillsDue !== false ? 1 : 0,
        body.notifyOverBudget !== false ? 1 : 0,
        body.notifyLargeTx !== false ? 1 : 0,
        Number(threshold.toFixed(2)),
        Date.now(),
      ],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save notification settings" },
      { status: 500 }
    );
  }
}

export async function POST() {
  try {
    const payload = await loadDashboardPayload(null, { readOnly: true });
    if (
      !payload.notificationSettings.webhookUrl &&
      !(process.env.RESEND_API_KEY?.trim() && payload.notificationSettings.emailTo)
    ) {
      return NextResponse.json(
        { error: "Configure a Discord/Slack webhook URL (or RESEND_API_KEY + Email) first." },
        { status: 400 }
      );
    }

    const res = await dispatchAlertsDigest(payload.alerts, payload.notificationSettings, {
      isTest: true,
    });
    if (res.errors.length > 0 && !res.sentWebhook && !res.sentEmail) {
      return NextResponse.json({ error: res.errors.join("; ") }, { status: 502 });
    }
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to send test alert" },
      { status: 500 }
    );
  }
}
