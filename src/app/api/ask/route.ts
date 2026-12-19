import { NextResponse } from "next/server";
import { loadDashboardPayload } from "@/lib/analytics";
import { askCently } from "@/lib/askCently";
import {
  answerWithGatewayAi,
  buildAskContext,
  checkAskRateLimit,
} from "@/lib/askAiServer";
import { getLocalIsoDate, isValidIsoDate } from "@/lib/format";

export const dynamic = "force-dynamic";

interface AskPostBody {
  question?: unknown;
  history?: unknown;
  todayIso?: unknown;
  forceAi?: unknown;
}

export async function POST(request: Request) {
  try {
    const ipHeader = request.headers.get("x-forwarded-for") || "local";
    const clientKey = ipHeader.split(",")[0]?.trim() || "local";
    const rate = checkAskRateLimit(clientKey);
    if (!rate.ok) {
      return NextResponse.json(
        { error: `Too many questions right now. Try again in ${rate.retryAfterSec ?? 30}s.` },
        {
          status: 429,
          headers: { "Retry-After": String(rate.retryAfterSec ?? 30) },
        }
      );
    }

    const body = (await request.json().catch(() => ({}))) as AskPostBody;
    const rawQuestion = typeof body.question === "string" ? body.question.trim() : "";
    if (!rawQuestion) {
      return NextResponse.json({ error: "Question is required." }, { status: 400 });
    }
    if (rawQuestion.length > 400) {
      return NextResponse.json({ error: "Keep questions under 400 characters." }, { status: 400 });
    }

    const todayIso =
      typeof body.todayIso === "string" && isValidIsoDate(body.todayIso)
        ? body.todayIso
        : getLocalIsoDate();

    const history = Array.isArray(body.history)
      ? body.history
          .filter(
            (item): item is { role: "user" | "assistant"; text: string } =>
              Boolean(item) &&
              typeof item === "object" &&
              (item.role === "user" || item.role === "assistant") &&
              typeof item.text === "string"
          )
          .slice(-4)
      : [];

    const payload = await loadDashboardPayload(null, { readOnly: true });
    const forceAi = body.forceAi === true;

    // Fast path: always answer with exact deterministic code when rules match, saving Gateway credits.
    if (!forceAi) {
      const local = askCently(rawQuestion, buildAskContext(payload, todayIso));
      if (local.handled) {
        return NextResponse.json({ source: "local", answer: local });
      }
    }

    const aiResponse = await answerWithGatewayAi({
      question: rawQuestion,
      history,
      payload,
      todayIso,
    });

    return NextResponse.json(aiResponse);
  } catch (err) {
    console.error("POST /api/ask error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not answer question" },
      { status: 500 }
    );
  }
}
