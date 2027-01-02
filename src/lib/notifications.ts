import { escapeHtml, validateWebhookUrl } from "@/lib/security";
import type { NotificationSettingsRecord, SmartAlertRecord } from "@/types/finance";

export interface DispatchResult {
  sentWebhook: boolean;
  sentEmail: boolean;
  filteredCount: number;
  errors: string[];
}

export function filterAlertsBySettings(
  alerts: SmartAlertRecord[],
  settings: NotificationSettingsRecord
): SmartAlertRecord[] {
  return alerts.filter((a) => {
    if (a.kind === "price_hike") return settings.notifyPriceHikes;
    if (a.kind === "bill_due") return settings.notifyBillsDue;
    if (a.kind === "over_budget") {
      if (!settings.notifyOverBudget) return false;
      const m = a.title.match(/over budget by \$([\d,]+)/i);
      if (m && Number(m[1].replace(/,/g, "")) < 25) return false;
      return true;
    }
    if (a.kind === "budget_warn") return settings.notifyOverBudget;
    if (a.kind === "large_tx") return settings.notifyLargeTx;
    return true;
  });
}

/**
 * Dispatches proactive alert digests to Discord/Slack/generic webhooks and/or Resend email.
 */
export async function dispatchAlertsDigest(
  alerts: SmartAlertRecord[],
  settings: NotificationSettingsRecord,
  options?: { isTest?: boolean }
): Promise<DispatchResult> {
  const activeAlerts = options?.isTest
    ? alerts.length > 0
      ? alerts
      : [
          {
            id: "test-alert",
            severity: "info" as const,
            kind: "bill_due" as const,
            title: "Cently Test Alert Connected",
            detail: "Your proactive alerts channel is wired up and ready for daily sync updates.",
            targetTab: "overview" as const,
          },
        ]
    : filterAlertsBySettings(alerts, settings);

  const result: DispatchResult = {
    sentWebhook: false,
    sentEmail: false,
    filteredCount: activeAlerts.length,
    errors: [],
  };

  if (activeAlerts.length === 0) return result;

  const lines = activeAlerts.map((a) => {
    const icon = a.severity === "danger" ? "🔴" : a.severity === "warning" ? "🟡" : "🔵";
    return `${icon} **${a.title}** — ${a.detail}`;
  });
  const header = options?.isTest
    ? "Cently Alerts Test"
    : `Cently Daily Finance Digest (${activeAlerts.length} alert${activeAlerts.length === 1 ? "" : "s"})`;
  const markdownBody = `${header}\n\n${lines.join("\n")}`;

  // 1. Webhook delivery (compatible with Discord, Slack, and generic JSON receivers)
  const webhookRaw = settings.webhookUrl?.trim();
  if (webhookRaw) {
    const check = validateWebhookUrl(webhookRaw);
    if (!check.ok) {
      result.errors.push(`Blocked webhook URL: ${check.reason}`);
    } else {
      try {
        const res = await fetch(check.url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          body: JSON.stringify({
            content: markdownBody, // Discord
            text: markdownBody.replace(/\*\*/g, "*"), // Slack
            source: "cently",
            alerts: activeAlerts,
          }),
        });
        if (!res.ok) {
          result.errors.push(`Webhook returned HTTP ${res.status}`);
        } else {
          result.sentWebhook = true;
        }
      } catch (err) {
        result.errors.push(err instanceof Error ? err.message : "Webhook delivery failed");
      }
    }
  }

  // 2. Resend Email delivery (when RESEND_API_KEY + emailTo are configured)
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const emailTo = settings.emailTo?.trim();
  if (resendKey && emailTo) {
    try {
      const safeHeader = escapeHtml(header);
      const htmlList = activeAlerts
        .map(
          (a) =>
            `<li style="margin-bottom:8px;"><strong>${escapeHtml(a.title)}</strong><br/><span style="color:#64748b;">${escapeHtml(a.detail)}</span></li>`
        )
        .join("");
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${resendKey}`,
        },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          from: process.env.RESEND_FROM?.trim() || "Cently Alerts <onboarding@resend.dev>",
          to: [emailTo],
          subject: header,
          html: `<div style="font-family:sans-serif;max-width:560px;"><h2>${safeHeader}</h2><ul>${htmlList}</ul></div>`,
        }),
      });
      if (!res.ok) {
        result.errors.push(`Resend returned HTTP ${res.status}`);
      } else {
        result.sentEmail = true;
      }
    } catch (err) {
      result.errors.push(err instanceof Error ? err.message : "Email delivery failed");
    }
  }

  return result;
}
