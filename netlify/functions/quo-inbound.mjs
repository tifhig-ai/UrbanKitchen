import { createNetlifyGuestStore } from "./lib/guest-store.mjs";
import { applyInbound } from "./lib/guest-journey.mjs";
import { parseQuoInbound, sendQuoMessage, verifyQuoWebhook } from "./lib/quo.mjs";
import { guestRuntimeEnv } from "./lib/read-env.mjs";

function json(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

export default async function handler(request) {
  if (request.method !== "POST") return json(405, { error: "That action is not available." });
  const env = guestRuntimeEnv();
  const raw = await request.text();
  const headers = Object.fromEntries([...request.headers.entries()].map(([key, value]) => [key.toLowerCase(), value]));
  try {
    if (env.QUO_WEBHOOK_SECRET) verifyQuoWebhook(raw, headers, env.QUO_WEBHOOK_SECRET, new Date());
    else console.warn("Quo inbound accepted without QUO_WEBHOOK_SECRET. Set it before going live.");
    const event = raw ? JSON.parse(raw) : {};
    const inbound = parseQuoInbound(event);
    if (!inbound?.from) return json(200, { ok: true, ignored: true });
    if (inbound.id) {
      const store = createNetlifyGuestStore(env);
      const seen = await store.compareAndSet(`webhook/${inbound.id}`, { at: new Date().toISOString() }, null);
      if (!seen.modified) return json(200, { ok: true, duplicate: true });
    }
    const result = await applyInbound(createNetlifyGuestStore(env), {
      from: inbound.from,
      text: inbound.text,
      now: new Date(),
      env,
      send: (payload) => sendQuoMessage({ env, ...payload }),
    });
    return json(200, { ok: true, ...result });
  } catch (error) {
    const status = error.status || 400;
    if (status === 500) console.error("Quo inbound error", error);
    return json(status, { error: status === 500 ? "Something went wrong." : error.message });
  }
}

export const config = {
  path: "/api/quo/inbound",
  method: "POST",
};
