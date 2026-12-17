import { offerPayload, problem, redeemGuest, runScheduler, saveFeedback, signupGuest } from "./guest-journey.mjs";
import { guestsToCsv, lookupGuest, messageLog, staffGuest } from "./guest-journey.mjs";
import { listGuests } from "./guest-journey.mjs";

function json(status, body, extra = {}) {
  return {
    statusCode: status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      ...extra,
    },
    body: JSON.stringify(body),
  };
}

function requireManager(actor) {
  if (actor?.kind !== "manager") {
    const error = new Error("A manager has to do that.");
    error.status = 403;
    throw error;
  }
}

export async function handleGuestStaffAction({ action, method, actor, ctx }) {
  if (!ctx.guestStore) problem(503, "Guest storage is not available on this deploy.");
  const store = ctx.guestStore;
  const now = ctx.now;
  const env = ctx.env || {};
  const origin = "https://urbankitchen-pg.com";
  if (action === "guest-lookup" && method === "GET") {
    return json(200, { ok: true, guest: await lookupGuest(store, ctx.query.q, now) });
  }
  if (action === "guest-redeem" && method === "POST") {
    const result = await redeemGuest(store, {
      code: ctx.body.code,
      staffName: actor.name,
      now,
      env,
      send: ctx.sendText,
      origin,
    });
    return json(200, { ok: true, ...result });
  }
  if (action === "guest-list" && method === "GET") {
    requireManager(actor);
    const guests = await listGuests(store);
    return json(200, { ok: true, guests: guests.map((guest) => staffGuest(guest, now)), offers: offerPayload(env) });
  }
  if (action === "guest-csv" && method === "GET") {
    requireManager(actor);
    const csv = guestsToCsv(await listGuests(store), now);
    return {
      statusCode: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Cache-Control": "no-store",
        "Content-Disposition": "attachment; filename=\"urban-kitchen-guests.csv\"",
      },
      body: `\uFEFF${csv}`,
    };
  }
  if (action === "guest-messages" && method === "GET") {
    requireManager(actor);
    return json(200, { ok: true, messages: messageLog(await listGuests(store)), live: Boolean(env.QUO_API_KEY && env.QUO_FROM_NUMBER) });
  }
  if (action === "guest-run" && method === "POST") {
    requireManager(actor);
    const summary = await runScheduler(store, { now, env, send: ctx.sendText, origin });
    return json(200, { ok: true, summary });
  }
  problem(404, "That action is not available.");
}
