import { answerMenuQuestion, guardMenuReply, menuCatalog, systemPrompt, takeRateLimit } from "./lib/menu-chat.mjs";
import { clientIp, guestRuntimeEnv } from "./lib/read-env.mjs";

function json(status, payload, extra = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extra,
    },
  });
}

async function modelReply(env, question, history) {
  const gateway = env.OPENAI_BASE_URL || env.NETLIFY_AI_GATEWAY_URL || process.env.OPENAI_BASE_URL || process.env.NETLIFY_AI_GATEWAY_URL;
  if (!gateway) return null;
  try {
    const { default: OpenAI } = await import("openai");
    const client = new OpenAI();
    const completion = await client.chat.completions.create({
      model: env.UK_MENU_CHAT_MODEL || "gpt-6-luna",
      temperature: 0.2,
      max_tokens: 350,
      messages: [
        { role: "system", content: systemPrompt() },
        ...history,
        { role: "user", content: question },
      ],
    });
    return completion.choices?.[0]?.message?.content?.trim() || null;
  } catch (error) {
    console.error("Menu chat model failed", error?.message || error);
    return null;
  }
}

function cleanHistory(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(-6).map((turn) => ({
    role: turn?.role === "assistant" ? "assistant" : "user",
    content: String(turn?.content || "").trim().slice(0, 500),
  })).filter((turn) => turn.content);
}

export default async function handler(request) {
  if (request.method !== "POST") return json(405, { error: "That action is not available." });
  const env = guestRuntimeEnv();
  const limit = takeRateLimit(`chat:${clientIp(request)}`, Date.now());
  if (!limit.ok) {
    return json(429, { error: "Too many menu questions. Look at the full menu, or try again in a few minutes." }, { "Retry-After": String(limit.retryAfter) });
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "The question could not be read." });
  }
  const question = String(body.message || body.question || "").trim().slice(0, 500);
  if (!question) return json(400, { error: "Ask a question about the menu." });
  const items = menuCatalog();
  const local = answerMenuQuestion(question, items);
  let reply = local.reply;
  let suggestions = local.suggestions;
  let source = "menu";
  if (!local.restricted) {
    const drafted = await modelReply(env, question, cleanHistory(body.history));
    if (drafted) {
      const guarded = guardMenuReply(drafted, items);
      reply = guarded.reply;
      source = guarded.ok ? "assistant" : "menu";
      if (!guarded.ok) suggestions = [];
    }
  }
  const guarded = guardMenuReply(reply, items);
  return json(200, {
    reply: guarded.ok ? reply : guarded.reply,
    suggestions: guarded.ok ? suggestions : [],
    menuUrl: "/menu",
    source,
  });
}

export const config = {
  path: "/api/table/chat",
  method: "POST",
  rateLimit: {
    action: "rate_limit",
    aggregateBy: ["ip"],
    windowSize: 60,
    windowLimit: 20,
  },
};
