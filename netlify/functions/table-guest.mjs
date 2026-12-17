import { createNetlifyGuestStore } from "./lib/guest-store.mjs";
import { offerPayload, problem, saveFeedback, signupGuest } from "./lib/guest-journey.mjs";
import { sendQuoMessage } from "./lib/quo.mjs";
import { clientIp, guestRuntimeEnv, siteOrigin } from "./lib/read-env.mjs";
import { takeRateLimit } from "./lib/menu-chat.mjs";
import QRCode from "qrcode";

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

const signupBuckets = new Map();

export default async function handler(request) {
  const url = new URL(request.url);
  const env = guestRuntimeEnv();
  const origin = siteOrigin(env, request);
  try {
    if (url.pathname === "/api/table/qr.svg") return qrResponse(url, origin);
    if (url.pathname === "/api/table/config") return json(200, offerPayload(env));
    if (request.method !== "POST") return json(405, { error: "That action is not available." });
    const store = createNetlifyGuestStore(env);
    const body = await readJson(request);
    if (url.pathname === "/api/table/signup") {
      const limit = takeRateLimit(`signup:${clientIp(request)}`, Date.now(), { limit: 8, windowMs: 60 * 60 * 1000, store: signupBuckets });
      if (!limit.ok) return json(429, { error: "Too many signups from this network. Try again shortly." }, { "Retry-After": String(limit.retryAfter) });
      const result = await signupGuest(store, body, {
        now: new Date(),
        env,
        origin,
        send: (payload) => sendQuoMessage({ env, fetchImpl: fetch, ...payload }),
      });
      const status = result.guest.smsOptedOut ? "opted-out" : (result.text?.status || "skipped");
      return json(200, {
        ok: true,
        created: result.created,
        sms: status,
        guest: {
          id: result.guest.id,
          name: result.guest.name,
          rewardCode: result.guest.reward.code,
          expiresAt: result.guest.reward.expiresAt,
          referralCode: result.guest.referralCode,
        },
      });
    }
    if (url.pathname === "/api/table/feedback") {
      const limit = takeRateLimit(`feedback:${clientIp(request)}`, Date.now(), { limit: 10, windowMs: 60 * 60 * 1000, store: signupBuckets });
      if (!limit.ok) return json(429, { error: "Too many notes from this network. Try again shortly." });
      return json(200, await saveFeedback(store, body, { now: new Date(), env }));
    }
    return json(404, { error: "That action is not available." });
  } catch (error) {
    const status = error.status || 500;
    if (status === 500) console.error("Table guest error", error);
    return json(status, { error: status === 500 ? "Something went wrong. Try again." : error.message });
  }
}

async function readJson(request) {
  const text = await request.text();
  if (!text) return {};
  if (text.length > 20000) problem(413, "That note is too long.");
  try {
    return JSON.parse(text);
  } catch {
    problem(400, "The request could not be read.");
  }
}

async function qrResponse(url, origin) {
  const table = String(url.searchParams.get("t") || "").replace(/[^A-Za-z0-9-]/g, "").slice(0, 8);
  const target = `${origin}/table${table ? `?t=${encodeURIComponent(table)}` : ""}`;
  const svg = await QRCode.toString(target, {
    type: "svg",
    margin: 1,
    width: 280,
    color: { dark: "#12110f", light: "#faf7f0" },
  });
  return new Response(svg, {
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}

export const config = {
  path: ["/api/table/config", "/api/table/signup", "/api/table/feedback", "/api/table/qr.svg"],
};
