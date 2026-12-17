import crypto from "node:crypto";

import { GUEST_OFFERS, RESTAURANT, publicOffers } from "./guest-offers.mjs";
import {
  createRewardCode,
  dueDrafts,
  helpBody,
  needsDelivery,
  rewardExpiry,
  rewardStatus,
} from "./guest-messages.mjs";

const QUO_API = "https://api.quo.com";
const QUO_VERSION = "2026-03-30";

export function problem(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export function normalizePhone(value) {
  const digits = String(value || "").replace(/\D/g, "");
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(national)) {
    problem(400, "Enter a 10-digit US mobile number.");
  }
  return { e164: `+1${national}`, digits: national, display: `(${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}` };
}

export function normalizeEmail(value) {
  const email = String(value || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) {
    problem(400, "Enter a valid email address.");
  }
  return email;
}

export function normalizeName(value) {
  const name = String(value || "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) problem(400, "Enter a name between 2 and 60 characters.");
  if (!/^[\p{L}\p{M}'. -]+$/u.test(name)) problem(400, "Use letters, spaces, apostrophes, or hyphens in the name.");
  return name;
}

export function normalizeBirthday(month, day) {
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(d) || d < 1 || d > 31) {
    problem(400, "Enter a birthday month and day.");
  }
  const probe = new Date(Date.UTC(2024, m - 1, d));
  if (probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) problem(400, "That birthday date is not on the calendar.");
  return { month: m, day: d };
}

export function consentGiven(value) {
  return value === true || value === "true" || value === "yes" || value === "on";
}

export function cleanTable(value) {
  const table = String(value || "").trim().replace(/[^A-Za-z0-9-]/g, "").slice(0, 8);
  return table || null;
}

export function cleanCode(value) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 24);
}

function guestKey(id) { return `guest/${id}`; }
function phoneKey(digits) { return `phone/${digits}`; }
function codeKey(code) { return `code/${code}`; }
function referralKey(code) { return `ref/${code}`; }

async function listKeys(store, prefix) {
  const listed = await store.list(prefix);
  if (Array.isArray(listed)) return listed;
  return (listed?.blobs || []).map((blob) => blob.key);
}

export async function getGuest(store, id) {
  if (!id) return null;
  return store.get(guestKey(id));
}

export async function findGuestByPhone(store, digits) {
  const id = await store.get(phoneKey(digits));
  return getGuest(store, id);
}

export async function findGuestByCode(store, code) {
  const id = await store.get(codeKey(cleanCode(code)));
  return getGuest(store, id);
}

export async function findGuestByReferral(store, code) {
  const id = await store.get(referralKey(cleanCode(code)));
  return getGuest(store, id);
}

async function saveGuest(store, guest) {
  guest.updatedAt = guest.updatedAt || new Date().toISOString();
  await store.set(guestKey(guest.id), guest);
  return guest;
}

async function uniqueCode(store, rng, taken) {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const code = createRewardCode(rng);
    if (taken.has(code)) continue;
    const existing = await store.get(codeKey(code));
    const referral = await store.get(referralKey(code));
    if (!existing && !referral) return code;
  }
  problem(500, "A reward code could not be created. Try again.");
}

export function quoIsLive(env = {}) {
  return Boolean(String(env.QUO_API_KEY || "").trim() && String(env.QUO_FROM_NUMBER || "").trim());
}

export async function deliverDraft(guest, draft, { env = {}, send, now = new Date() } = {}) {
  const message = {
    id: `m_${crypto.randomBytes(4).toString("hex")}`,
    type: draft.type,
    year: draft.year || null,
    to: guest.phoneE164,
    body: draft.body,
    at: now.toISOString(),
    quoId: null,
    error: "",
  };
  const live = quoIsLive(env);
  if (!live) {
    message.status = "dry-run";
    console.log(JSON.stringify({ quo: "dry-run", to: message.to, type: message.type, body: message.body }));
  } else {
    try {
      const result = await send({ to: guest.phoneE164, body: draft.body });
      message.status = "sent";
      message.quoId = result?.id || null;
    } catch (error) {
      message.status = "failed";
      message.error = String(error?.message || "Text failed").slice(0, 180);
      console.error("Guest text failed", message.type, message.error);
    }
  }
  guest.messages = [...(guest.messages || []), message].slice(-40);
  return message;
}

export function guestPublic(guest, now = new Date()) {
  return {
    id: guest.id,
    name: guest.name,
    rewardCode: guest.reward.code,
    expiresAt: guest.reward.expiresAt,
    status: rewardStatus(guest.reward, now),
    referralCode: guest.referralCode,
    loyaltyPoints: guest.loyaltyPoints || 0,
    smsOptedOut: Boolean(guest.smsOptedOut),
  };
}

export function staffGuest(guest, now = new Date()) {
  return {
    id: guest.id,
    name: guest.name,
    phone: guest.phoneDisplay,
    phoneE164: guest.phoneE164,
    email: guest.email,
    birthday: guest.birthday,
    smsConsent: Boolean(guest.smsConsent),
    smsOptedOut: Boolean(guest.smsOptedOut),
    table: guest.table,
    createdAt: guest.createdAt,
    loyaltyPoints: guest.loyaltyPoints || 0,
    referralCode: guest.referralCode,
    referralSignups: guest.referralSignups || 0,
    referredById: guest.referredById || null,
    reward: {
      ...guest.reward,
      status: rewardStatus(guest.reward, now),
    },
  };
}

export async function signupGuest(store, input, { now = new Date(), env = {}, send, rng, origin } = {}) {
  if (input?.company) problem(400, "That signup could not be saved.");
  const name = normalizeName(input?.name);
  const phone = normalizePhone(input?.phone);
  const email = normalizeEmail(input?.email);
  const birthday = normalizeBirthday(input?.birthdayMonth ?? input?.birthday?.month, input?.birthdayDay ?? input?.birthday?.day);
  const smsConsent = consentGiven(input?.smsConsent);
  const table = cleanTable(input?.table);
  const random = typeof rng === "function" ? rng : () => crypto.randomBytes(4).readUInt32BE(0) / 4294967296;
  const existing = await findGuestByPhone(store, phone.digits);
  if (existing) return updateExisting(store, existing, { name, email, birthday, smsConsent, table, now, env, send, origin });

  const id = `g_${crypto.randomBytes(6).toString("hex")}`;
  const rewardCode = await uniqueCode(store, random, new Set());
  const referralCode = await uniqueCode(store, random, new Set([rewardCode]));
  const issuedAt = now.toISOString();
  const guest = {
    id,
    name,
    phoneE164: phone.e164,
    phoneDigits: phone.digits,
    phoneDisplay: phone.display,
    email,
    birthday,
    smsConsent: smsConsent,
    smsConsentAt: smsConsent ? issuedAt : null,
    smsOptedOut: false,
    smsOptedOutAt: null,
    table,
    referredById: null,
    referralCode,
    referralSignups: 0,
    loyaltyPoints: 0,
    createdAt: issuedAt,
    updatedAt: issuedAt,
    reward: {
      code: rewardCode,
      issuedAt,
      expiresAt: rewardExpiry(now).toISOString(),
      redeemedAt: null,
      redeemedBy: null,
    },
    messages: [],
  };

  const reserved = await store.compareAndSet(phoneKey(phone.digits), id, null);
  if (!reserved.modified) {
    const winner = await findGuestByPhone(store, phone.digits);
    if (winner) return updateExisting(store, winner, { name, email, birthday, smsConsent, table, now, env, send, origin });
    await store.set(phoneKey(phone.digits), id);
  }
  await store.set(codeKey(rewardCode), id);
  await store.set(referralKey(referralCode), id);
  await attributeReferral(store, guest, input?.referral, now);
  await saveGuest(store, guest);
  const text = await maybeSendDue(store, guest, { now, env, send, origin, only: "welcome" });
  return { created: true, guest, text };
}

async function updateExisting(store, guest, { name, email, birthday, smsConsent, table, now, env, send, origin }) {
  guest.name = name;
  guest.email = email;
  guest.birthday = birthday;
  if (table) guest.table = table;
  if (smsConsent && !guest.smsOptedOut) {
    guest.smsConsent = true;
    guest.smsConsentAt = guest.smsConsentAt || now.toISOString();
  }
  guest.updatedAt = now.toISOString();
  await saveGuest(store, guest);
  const text = await maybeSendDue(store, guest, { now, env, send, origin, only: "welcome" });
  return { created: false, guest, text };
}

async function attributeReferral(store, guest, rawCode, now) {
  const code = cleanCode(rawCode);
  if (!code) return;
  const referrer = await findGuestByReferral(store, code);
  if (!referrer || referrer.id === guest.id) return;
  guest.referredById = referrer.id;
  referrer.referralSignups = (referrer.referralSignups || 0) + 1;
  referrer.updatedAt = now.toISOString();
  await saveGuest(store, referrer);
}

async function maybeSendDue(store, guest, { now, env, send, origin, only }) {
  const drafts = dueDrafts(guest, now, { live: quoIsLive(env), origin, offers: GUEST_OFFERS })
    .filter((draft) => !only || draft.type === only);
  let last = null;
  for (const draft of drafts) {
    if (!needsDelivery(guest.messages, draft.type, { live: quoIsLive(env), year: draft.year })) continue;
    last = await deliverDraft(guest, draft, { env, send, now });
  }
  if (last) await saveGuest(store, guest);
  return last;
}

export async function listGuests(store) {
  const keys = await listKeys(store, "guest/");
  const guests = [];
  for (const key of keys) {
    const guest = await store.get(key);
    if (guest?.id) guests.push(guest);
  }
  guests.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return guests;
}

export async function lookupGuest(store, query, now = new Date()) {
  const raw = String(query || "").trim();
  if (!raw) problem(400, "Enter a reward code or mobile number.");
  const digits = raw.replace(/\D/g, "");
  let guest = null;
  if (digits.length >= 10) {
    try {
      guest = await findGuestByPhone(store, normalizePhone(raw).digits);
    } catch {
      guest = null;
    }
  }
  if (!guest) guest = await findGuestByCode(store, raw);
  if (!guest) problem(404, "No guest matched that code or mobile number.");
  return staffGuest(guest, now);
}

export async function redeemGuest(store, { code, staffName, now = new Date(), env = {}, send, origin }) {
  const guest = await findGuestByCode(store, code);
  if (!guest) problem(404, "That code was not found.");
  const status = rewardStatus(guest.reward, now);
  if (status === "redeemed") problem(409, "That code is already redeemed.");
  if (status === "expired") problem(409, `That code expired on ${guest.reward.expiresAt.slice(0, 10)}.`);
  guest.reward.redeemedAt = now.toISOString();
  guest.reward.redeemedBy = String(staffName || "Staff").slice(0, 60);
  guest.loyaltyPoints = (guest.loyaltyPoints || 0) + GUEST_OFFERS.pointsPerVisit;
  guest.updatedAt = now.toISOString();
  await saveGuest(store, guest);
  const text = await maybeSendDue(store, guest, { now, env, send, origin, only: "referral" });
  return { guest: staffGuest(guest, now), pointsAwarded: GUEST_OFFERS.pointsPerVisit, text, referralLink: `${String(origin || "https://urbankitchen-pg.com").replace(/\/$/, "")}/table?ref=${encodeURIComponent(guest.referralCode)}` };
}

export async function runScheduler(store, { now = new Date(), env = {}, send, origin } = {}) {
  const guests = await listGuests(store);
  const summary = { checked: guests.length, dryRun: 0, sent: 0, failed: 0, skipped: 0 };
  for (const guest of guests) {
    const drafts = dueDrafts(guest, now, { live: quoIsLive(env), origin });
    if (!drafts.length) {
      summary.skipped += 1;
      continue;
    }
    for (const draft of drafts) {
      const message = await deliverDraft(guest, draft, { env, send, now });
      summary[message.status === "dry-run" ? "dryRun" : message.status] += 1;
    }
    await saveGuest(store, guest);
  }
  return summary;
}

export function guestsToCsv(guests, now = new Date()) {
  const header = ["name", "phone", "email", "birthday", "smsConsent", "smsOptedOut", "code", "codeStatus", "expiresAt", "redeemedAt", "points", "referralCode", "referredById", "createdAt", "table"];
  const lines = [header.join(",")];
  for (const guest of guests) {
    const view = staffGuest(guest, now);
    const row = [
      view.name,
      view.phoneE164,
      view.email,
      `${view.birthday.month}/${view.birthday.day}`,
      view.smsConsent,
      view.smsOptedOut,
      view.reward.code,
      view.reward.status,
      view.reward.expiresAt,
      view.reward.redeemedAt || "",
      view.loyaltyPoints,
      view.referralCode,
      view.referredById || "",
      view.createdAt,
      view.table || "",
    ];
    lines.push(row.map(csvCell).join(","));
  }
  return lines.join("\n");
}

function csvCell(value) {
  const text = String(value ?? "");
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export function messageLog(guests) {
  const rows = [];
  for (const guest of guests) {
    for (const message of guest.messages || []) {
      rows.push({
        at: message.at,
        type: message.type,
        status: message.status,
        to: message.to,
        name: guest.name,
        body: message.body,
        error: message.error || "",
      });
    }
  }
  rows.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return rows.slice(0, 200);
}

const STOP_WORDS = new Set(["STOP", "STOPALL", "UNSUBSCRIBE", "CANCEL", "END", "QUIT"]);
const HELP_WORDS = new Set(["HELP", "INFO"]);
const START_WORDS = new Set(["START", "UNSTOP"]);

export function inboundIntent(text) {
  const first = String(text || "").trim().toUpperCase().split(/\s+/)[0] || "";
  if (STOP_WORDS.has(first)) return "stop";
  if (HELP_WORDS.has(first)) return "help";
  if (START_WORDS.has(first)) return "start";
  return "other";
}

export async function applyInbound(store, { from, text, now = new Date(), env = {}, send }) {
  let phone;
  try {
    phone = normalizePhone(from);
  } catch {
    return { ignored: true };
  }
  const guest = await findGuestByPhone(store, phone.digits);
  if (!guest) return { ignored: true };
  const intent = inboundIntent(text);
  if (intent === "stop") {
    guest.smsOptedOut = true;
    guest.smsOptedOutAt = now.toISOString();
    guest.updatedAt = now.toISOString();
    await saveGuest(store, guest);
    return { intent, guestId: guest.id };
  }
  if (intent === "start") {
    guest.smsOptedOut = false;
    guest.smsOptedOutAt = null;
    guest.smsConsent = true;
    guest.smsConsentAt = now.toISOString();
    guest.updatedAt = now.toISOString();
    await saveGuest(store, guest);
    await deliverDraft(guest, {
      type: "help",
      body: "You're opted back in to Urban Kitchen texts. Reply STOP to opt out. — Urban Kitchen",
    }, { env, send, now });
    await saveGuest(store, guest);
    return { intent, guestId: guest.id };
  }
  if (intent === "help") {
    await deliverDraft(guest, { type: "help", body: helpBody() }, { env, send, now });
    await saveGuest(store, guest);
    return { intent, guestId: guest.id };
  }
  return { intent, guestId: guest.id };
}

export async function saveFeedback(store, input, { now = new Date(), env = {} } = {}) {
  const rating = Number(input?.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) problem(400, "Choose a rating from 1 to 5.");
  const note = String(input?.note || "").trim().slice(0, 1000);
  let guestId = null;
  if (input?.code) {
    const guest = await findGuestByCode(store, input.code);
    if (guest) guestId = guest.id;
  }
  const id = `f_${crypto.randomBytes(5).toString("hex")}`;
  const record = {
    id,
    rating,
    note: rating <= 3 ? note : "",
    guestId,
    table: cleanTable(input?.table),
    createdAt: now.toISOString(),
  };
  await store.set(`feedback/${id}`, record);
  return {
    ok: true,
    rating,
    privateNote: rating <= 3,
    googleReviewUrl: publicOffers(env).googleReviewUrl,
  };
}

export function offerPayload(env) {
  return publicOffers(env);
}

export { RESTAURANT };
