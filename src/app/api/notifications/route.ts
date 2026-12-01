import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { loadDashboardPayload } from "@/lib/analytics";
import { dispatchAlertsDigest } from "@/lib/notifications";

export const dynamic = "force-dynamic";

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

    const webhookUrl = body.webhookUrl?.trim() || null;
    if (webhookUrl && !/^https?:\/\//i.test(webhookUrl)) {
      return NextResponse.json({ error: "Webhook URL must start with http:// or https://" }, { status: 400 });
    }
    const emailTo = body.emailTo?.trim() || null;
    const threshold = Math.max(50, Number(body.largeTxThreshold ?? 500));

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
    const payload = await loadDashboardPayload();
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
