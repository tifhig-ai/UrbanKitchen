import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createMemoryGuestStore } from "../netlify/functions/lib/guest-store.mjs";
import {
  createRewardCode,
  daysUntilBirthday,
  dueDrafts,
  rewardExpiry,
  rewardStatus,
} from "../netlify/functions/lib/guest-messages.mjs";
import {
  applyInbound,
  consentGiven,
  lookupGuest,
  redeemGuest,
  runScheduler,
  signupGuest,
} from "../netlify/functions/lib/guest-journey.mjs";
import { resolveQuoFrom, sendQuoMessage, signQuoWebhook, verifyQuoWebhook } from "../netlify/functions/lib/quo.mjs";
import { createMemoryStore, handleStaffRequest } from "../netlify/functions/lib/staff-portal.mjs";

const PHONE = "(801) 555-0199";
const SAME_PHONE = "+1 801-555-0199";

function sample(extra = {}) {
  return {
    name: "Maya Chen",
    phone: PHONE,
    email: "maya@example.com",
    birthdayMonth: 6,
    birthdayDay: 14,
    smsConsent: false,
    ...extra,
  };
}

test("reward codes are human readable and expire 14 days later", () => {
  let cursor = 0;
  const sequence = [0.04, 0.1, 0.5, 0.2, 0.3, 0.4];
  const rng = () => sequence[cursor++ % sequence.length];
  const code = createRewardCode(rng);
  assert.match(code, /^[A-Z]+-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{2}$/);
  assert.doesNotMatch(code, /[01IO]/);
  const issued = new Date("2026-06-01T18:00:00.000Z");
  const expires = rewardExpiry(issued, 14);
  assert.equal(expires.toISOString(), "2026-06-15T18:00:00.000Z");
  assert.equal(rewardStatus({ expiresAt: expires.toISOString(), redeemedAt: null }, new Date("2026-06-15T17:59:59.000Z")), "active");
  assert.equal(rewardStatus({ expiresAt: expires.toISOString(), redeemedAt: null }, expires), "expired");
  assert.equal(rewardStatus({ expiresAt: expires.toISOString(), redeemedAt: issued.toISOString() }, issued), "redeemed");
});

test("signup dedupes by phone and only texts guests who consent", async () => {
  const store = createMemoryGuestStore();
  const send = async () => { throw new Error("dry-run must not send"); };
  const now = new Date("2026-06-01T18:00:00.000Z");
  const first = await signupGuest(store, sample(), { now, send, origin: "https://urbankitchen-pg.com" });
  assert.equal(first.created, true);
  assert.equal(first.guest.messages.length, 0);
  assert.equal(consentGiven(false), false);

  const consented = await signupGuest(store, sample({ smsConsent: true, phone: SAME_PHONE, email: "maya.chen@example.com" }), {
    now,
    send,
    origin: "https://urbankitchen-pg.com",
  });
  assert.equal(consented.created, false);
  assert.equal(consented.guest.id, first.guest.id);
  assert.equal(consented.guest.reward.code, first.guest.reward.code);
  assert.equal(consented.guest.messages.length, 1);
  assert.equal(consented.guest.messages[0].status, "dry-run");
  assert.match(consented.guest.messages[0].body, new RegExp(first.guest.reward.code));
  assert.match(consented.guest.messages[0].body, /STOP/);
  assert.match(consented.guest.messages[0].body, /Urban Kitchen/);

  const again = await signupGuest(store, sample({ smsConsent: true, phone: "8015550199" }), { now, send, origin: "https://urbankitchen-pg.com" });
  assert.equal(again.guest.messages.filter((message) => message.type === "welcome").length, 1);
  const guests = await store.list("guest/");
  assert.equal(guests.length, 1);
});

test("a referral signup is attributed once", async () => {
  const store = createMemoryGuestStore();
  const now = new Date("2026-06-01T18:00:00.000Z");
  const host = await signupGuest(store, sample({ smsConsent: true }), { now, origin: "https://urbankitchen-pg.com" });
  const friend = await signupGuest(store, sample({
    name: "Luis Ortiz",
    phone: "8015550177",
    email: "luis@example.com",
    referral: host.guest.referralCode,
  }), { now, origin: "https://urbankitchen-pg.com" });
  assert.equal(friend.guest.referredById, host.guest.id);
  const hostAfter = await store.get(`guest/${host.guest.id}`);
  assert.equal(hostAfter.referralSignups, 1);
  await signupGuest(store, sample({
    name: "Luis Ortiz",
    phone: "8015550177",
    email: "luis@example.com",
    referral: host.guest.referralCode,
  }), { now, origin: "https://urbankitchen-pg.com" });
  const hostStill = await store.get(`guest/${host.guest.id}`);
  assert.equal(hostStill.referralSignups, 1);
});

test("scheduler sends the expiry reminder and the birthday note only with consent", async () => {
  const store = createMemoryGuestStore();
  const send = async () => { throw new Error("dry-run must not send"); };
  const issued = new Date("2026-06-01T18:00:00.000Z");
  const quiet = await signupGuest(store, sample({ birthdayMonth: 6, birthdayDay: 14 }), { now: issued, send, origin: "https://urbankitchen-pg.com" });
  const birthdayNow = new Date("2026-06-07T18:00:00.000Z");
  assert.equal(daysUntilBirthday(quiet.guest.birthday, birthdayNow).days, 7);
  let summary = await runScheduler(store, { now: birthdayNow, env: {}, send, origin: "https://urbankitchen-pg.com" });
  assert.equal(summary.dryRun, 0);

  const guest = await store.get(`guest/${quiet.guest.id}`);
  guest.smsConsent = true;
  guest.reward.expiresAt = new Date(birthdayNow.getTime() + 6 * 24 * 60 * 60 * 1000).toISOString();
  await store.set(`guest/${guest.id}`, guest);
  const tooEarly = new Date(birthdayNow.getTime() - 2 * 24 * 60 * 60 * 1000);
  const earlyDrafts = dueDrafts({ ...guest, reward: { ...guest.reward, expiresAt: new Date(tooEarly.getTime() + 8 * 24 * 60 * 60 * 1000).toISOString() } }, tooEarly, { live: false, origin: "https://urbankitchen-pg.com" });
  assert.equal(earlyDrafts.some((draft) => draft.type === "reward-expiring"), false);

  summary = await runScheduler(store, { now: birthdayNow, env: {}, send, origin: "https://urbankitchen-pg.com" });
  assert.ok(summary.dryRun >= 2);
  const logged = await store.get(`guest/${guest.id}`);
  assert.ok(logged.messages.some((message) => message.type === "birthday" && message.status === "dry-run"));
  assert.ok(logged.messages.some((message) => message.type === "reward-expiring" && message.status === "dry-run"));

  let calls = 0;
  const liveSend = async () => {
    calls += 1;
    return { id: "AC123" };
  };
  await runScheduler(store, {
    now: birthdayNow,
    env: { QUO_API_KEY: "key", QUO_FROM_NUMBER: "PN123" },
    send: liveSend,
    origin: "https://urbankitchen-pg.com",
  });
  const sentOnce = calls;
  assert.ok(sentOnce >= 2);
  await runScheduler(store, {
    now: birthdayNow,
    env: { QUO_API_KEY: "key", QUO_FROM_NUMBER: "PN123" },
    send: liveSend,
    origin: "https://urbankitchen-pg.com",
  });
  assert.equal(calls, sentOnce);
});

test("STOP blocks later texts and a redeemed code awards points once", async () => {
  const store = createMemoryGuestStore();
  const now = new Date("2026-06-01T18:00:00.000Z");
  const created = await signupGuest(store, sample({ smsConsent: true }), { now, origin: "https://urbankitchen-pg.com" });
  await applyInbound(store, { from: SAME_PHONE, text: "STOP", now });
  const stopped = await store.get(`guest/${created.guest.id}`);
  assert.equal(stopped.smsOptedOut, true);
  const birthdayNow = new Date("2026-06-07T18:00:00.000Z");
  assert.equal(dueDrafts(stopped, birthdayNow, { live: false, origin: "https://urbankitchen-pg.com" }).length, 0);

  const active = await signupGuest(store, sample({ name: "Priya Shah", phone: "8015550166", email: "priya@example.com", smsConsent: true }), { now, origin: "https://urbankitchen-pg.com" });
  const redeemed = await redeemGuest(store, { code: active.guest.reward.code.toLowerCase(), staffName: "Avery", now, origin: "https://urbankitchen-pg.com" });
  assert.equal(redeemed.pointsAwarded, 25);
  assert.equal(redeemed.guest.loyaltyPoints, 25);
  assert.equal(redeemed.guest.reward.status, "redeemed");
  assert.equal(redeemed.text.status, "dry-run");
  assert.match(redeemed.text.body, /table\?ref=/);
  await assert.rejects(
    () => redeemGuest(store, { code: active.guest.reward.code, staffName: "Avery", now, origin: "https://urbankitchen-pg.com" }),
    /already redeemed/,
  );
  const expired = await signupGuest(store, sample({ name: "Jonah Blake", phone: "8015550155", email: "jonah@example.com" }), { now, origin: "https://urbankitchen-pg.com" });
  await assert.rejects(
    () => redeemGuest(store, { code: expired.guest.reward.code, staffName: "Avery", now: rewardExpiry(now, 14), origin: "https://urbankitchen-pg.com" }),
    /expired/,
  );
});

test("staff can redeem a code and only managers export the list", async () => {
  const store = createMemoryGuestStore();
  const staff = createMemoryStore();
  const now = new Date("2026-06-01T18:00:00.000Z");
  const created = await signupGuest(store, sample({ smsConsent: true }), { now, origin: "https://urbankitchen-pg.com" });
  const env = {
    UK_STAFF_SETUP_SECRET: "test-setup-secret",
    UK_STAFF_PIN_PEPPER: "test-pepper-value",
    UK_STAFF_SESSION_SECRET: "test-session-secret",
    CONTEXT: "production",
  };
  const call = (options = {}) => handleStaffRequest({
    store: staff,
    guestStore: store,
    env,
    now: () => now,
    method: options.method || "POST",
    headers: options.headers || {},
    query: options.query || {},
    body: options.body || {},
    ip: "203.0.113.8",
  });
  const locked = await call({ method: "GET", query: { action: "guest-lookup", q: created.guest.reward.code } });
  assert.equal(locked.statusCode, 401);
  const manager = JSON.parse((await call({
    body: { action: "bootstrap", setupSecret: "test-setup-secret", name: "Avery Cole", pin: "9753" },
  })).body);
  const auth = { authorization: `Bearer ${manager.token}` };
  const found = JSON.parse((await call({
    method: "GET",
    headers: auth,
    query: { action: "guest-lookup", q: "8015550199" },
  })).body);
  assert.equal(found.guest.reward.code, created.guest.reward.code);
  const redeemed = JSON.parse((await call({
    headers: auth,
    body: { action: "guest-redeem", code: created.guest.reward.code },
  })).body);
  assert.equal(redeemed.guest.loyaltyPoints, 25);
  const csv = await call({ method: "GET", headers: auth, query: { action: "guest-csv" } });
  assert.match(csv.body, /Maya Chen/);
  await call({ headers: auth, body: { action: "save-employee", name: "Elena Vasquez", pin: "2468" } });
  const employee = JSON.parse((await call({ body: { action: "login", pin: "2468" } })).body);
  const denied = await call({
    method: "GET",
    headers: { authorization: `Bearer ${employee.token}` },
    query: { action: "guest-csv" },
  });
  assert.equal(denied.statusCode, 403);
  const messages = JSON.parse((await call({ method: "GET", headers: auth, query: { action: "guest-messages" } })).body);
  assert.equal(messages.live, false);
  assert.ok(messages.messages.some((message) => message.status === "dry-run"));
});

test("the consent box is unchecked and the terms are linked", () => {
  const html = fs.readFileSync(new URL("../table.html", import.meta.url), "utf8");
  const box = html.match(/<input type="checkbox" name="smsConsent"[^>]*>/);
  assert.ok(box);
  assert.doesNotMatch(box[0], /checked/);
  assert.match(html, /STOP/);
  assert.match(html, /HELP/);
  assert.match(html, /href="\/sms-terms"/);
  assert.doesNotMatch(html, /Croatian|Mediterranean/i);
});

test("Quo uses the 2026 API and verifies webhook signatures", async () => {
  const id = await resolveQuoFrom({
    QUO_API_KEY: "key",
    QUO_FROM_NUMBER: "+1 801-406-2010",
  }, async () => ({
    ok: true,
    json: async () => ({ data: [{ id: "PNkitchen", phoneNumber: "+18014062010" }] }),
  }));
  assert.equal(id, "PNkitchen");
  let request;
  const sent = await sendQuoMessage({
    env: { QUO_API_KEY: "key", QUO_FROM_NUMBER: "PNkitchen" },
    to: "+18015550199",
    body: "Hello from Urban Kitchen",
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => ({ data: { id: "AC1" } }) };
    },
  });
  assert.equal(sent.id, "AC1");
  assert.equal(request.url, "https://api.quo.com/messages");
  assert.equal(request.options.headers.Authorization, "key");
  assert.equal(request.options.headers["Quo-Api-Version"], "2026-03-30");
  const payload = JSON.parse(request.options.body);
  assert.equal(payload.from, "PNkitchen");
  assert.deepEqual(payload.to, ["+18015550199"]);

  const secret = `whsec_${Buffer.from("urban-kitchen-test-secret").toString("base64")}`;
  const body = JSON.stringify({ hello: true });
  const headers = signQuoWebhook(body, secret, { timestamp: 1_700_000_000 });
  verifyQuoWebhook(body, headers, secret, new Date(1_700_000_000 * 1000));
  assert.throws(() => verifyQuoWebhook(body, { ...headers, "webhook-signature": "v1,nope" }, secret, new Date(1_700_000_000 * 1000)), /signature/i);
});

test("February 29 and year-end birthdays use the Denver calendar", () => {
  const leapGuest = daysUntilBirthday({ month: 2, day: 29 }, new Date("2027-02-21T19:00:00.000Z"));
  assert.equal(leapGuest.days, 7);
  assert.equal(leapGuest.year, 2027);
  const early = daysUntilBirthday({ month: 2, day: 29 }, new Date("2027-02-20T19:00:00.000Z"));
  assert.equal(early.days, 8);
  const wrapped = daysUntilBirthday({ month: 1, day: 4 }, new Date("2026-12-28T19:00:00.000Z"));
  assert.equal(wrapped.days, 7);
  assert.equal(wrapped.year, 2027);
});

test("lookup finds a guest by code", async () => {
  const store = createMemoryGuestStore();
  const created = await signupGuest(store, sample(), { now: new Date("2026-06-01T18:00:00.000Z"), origin: "https://urbankitchen-pg.com" });
  const found = await lookupGuest(store, created.guest.reward.code, new Date("2026-06-02T18:00:00.000Z"));
  assert.equal(found.reward.status, "active");
});
