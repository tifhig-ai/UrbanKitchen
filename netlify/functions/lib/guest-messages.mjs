import crypto from "node:crypto";

import { GUEST_OFFERS } from "./guest-offers.mjs";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const WORDS = [
  "AMBER", "BIRCH", "CEDAR", "CLOVE", "CORAL", "DAISY", "FERN", "HONEY",
  "IVORY", "JUNIPER", "LARK", "MAPLE", "MOSS", "OLIVE", "PEARL", "PINE",
  "PLUM", "POPPY", "REED", "SAGE", "WILLOW", "BASIL", "CIDER", "HAZEL",
];

export const CODE_ALPHABET = ALPHABET;

export function defaultRng() {
  return crypto.randomBytes(4).readUInt32BE(0) / 4294967296;
}

export function createRewardCode(rng = defaultRng) {
  const word = WORDS[Math.min(WORDS.length - 1, Math.floor(rng() * WORDS.length))];
  const a = ALPHABET[Math.min(ALPHABET.length - 1, Math.floor(rng() * ALPHABET.length))];
  const b = ALPHABET[Math.min(ALPHABET.length - 1, Math.floor(rng() * ALPHABET.length))];
  return `${word}-${a}${b}`;
}

export function rewardExpiry(issuedAt, days = GUEST_OFFERS.rewardValidDays) {
  return new Date(issuedAt.getTime() + days * 24 * 60 * 60 * 1000);
}

export function rewardStatus(reward, now = new Date()) {
  if (!reward) return "missing";
  if (reward.redeemedAt) return "redeemed";
  if (new Date(reward.expiresAt).getTime() <= now.getTime()) return "expired";
  return "active";
}

export function denverParts(date) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const pick = (type) => Number(parts.find((part) => part.type === type)?.value);
  return { year: pick("year"), month: pick("month"), day: pick("day") };
}

export function formatDenverDate(iso) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Denver",
    month: "short",
    day: "numeric",
  }).format(new Date(iso));
}

function utcDayNumber(year, month, day) {
  return Math.floor(Date.UTC(year, month - 1, day) / 86400000);
}

function isLeap(year) {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function birthdayOn(month, day, year) {
  if (month === 2 && day === 29 && !isLeap(year)) return { year, month: 2, day: 28 };
  return { year, month, day };
}

export function daysUntilBirthday(birthday, now = new Date()) {
  if (!birthday?.month || !birthday?.day) return null;
  const today = denverParts(now);
  let occurrence = birthdayOn(birthday.month, birthday.day, today.year);
  let days = utcDayNumber(occurrence.year, occurrence.month, occurrence.day) - utcDayNumber(today.year, today.month, today.day);
  if (days < 0) {
    occurrence = birthdayOn(birthday.month, birthday.day, today.year + 1);
    days = utcDayNumber(occurrence.year, occurrence.month, occurrence.day) - utcDayNumber(today.year, today.month, today.day);
  }
  return { days, year: occurrence.year };
}

export function canText(guest) {
  return Boolean(guest?.smsConsent) && !guest?.smsOptedOut && Boolean(guest?.phoneE164);
}

export function needsDelivery(messages, type, { live, year } = {}) {
  const related = (messages || []).filter((message) => message.type === type && (year == null || message.year === year));
  if (related.some((message) => message.status === "sent")) return false;
  const failures = related.filter((message) => message.status === "failed").length;
  if (live) return failures < 3;
  return !related.some((message) => message.status === "dry-run" || message.status === "failed");
}

function firstName(name) {
  return String(name || "there").trim().split(/\s+/)[0] || "there";
}

export function welcomeBody(guest, offers = GUEST_OFFERS) {
  return `Hi ${firstName(guest.name)} — welcome to Urban Kitchen. Your code ${guest.reward.code} is ${offers.welcomeAppetizerName} on your next visit, good through ${formatDenverDate(guest.reward.expiresAt)}. Show it to your server. Reply STOP to opt out, HELP for help. — Urban Kitchen`;
}

export function expiryBody(guest, offers = GUEST_OFFERS) {
  return `Hi ${firstName(guest.name)} — your Urban Kitchen code ${guest.reward.code} for ${offers.welcomeAppetizerName} expires ${formatDenverDate(guest.reward.expiresAt)}. We would love to see you. Reply STOP to opt out. — Urban Kitchen`;
}

export function birthdayBody(guest, offers = GUEST_OFFERS) {
  return `Hi ${firstName(guest.name)} — your birthday is coming up. Urban Kitchen has ${offers.birthdayOffer} waiting for you. Reply STOP to opt out. — Urban Kitchen`;
}

export function referralBody(guest, link, offers = GUEST_OFFERS) {
  return `Thanks for visiting, ${firstName(guest.name)}. You have ${guest.loyaltyPoints} loyalty points. Bring a friend with ${link} — they get ${offers.referralFriendOffer}. Reply STOP to opt out. — Urban Kitchen`;
}

export function helpBody() {
  return "Urban Kitchen texts: a reward code, a reminder before it expires, a birthday note, and a bring-a-friend link. Message frequency varies. Message and data rates may apply. Reply STOP to opt out. Call 801-406-2010 for help. — Urban Kitchen";
}

export function referralLink(origin, code) {
  return `${String(origin || "https://urbankitchen-pg.com").replace(/\/$/, "")}/table?ref=${encodeURIComponent(code)}`;
}

export function dueDrafts(guest, now, { live, origin, offers = GUEST_OFFERS } = {}) {
  if (!canText(guest)) return [];
  const drafts = [];
  if (needsDelivery(guest.messages, "welcome", { live })) {
    drafts.push({ type: "welcome", body: welcomeBody(guest, offers) });
  }
  const expires = new Date(guest.reward.expiresAt);
  const remindAt = new Date(expires.getTime() - offers.expiryReminderDaysBefore * 24 * 60 * 60 * 1000);
  if (!guest.reward.redeemedAt && now >= remindAt && now < expires && needsDelivery(guest.messages, "reward-expiring", { live })) {
    drafts.push({ type: "reward-expiring", body: expiryBody(guest, offers) });
  }
  const birthday = daysUntilBirthday(guest.birthday, now);
  if (birthday && birthday.days >= 0 && birthday.days <= offers.birthdayLeadDays && needsDelivery(guest.messages, "birthday", { live, year: birthday.year })) {
    drafts.push({ type: "birthday", year: birthday.year, body: birthdayBody(guest, offers) });
  }
  if (guest.reward.redeemedAt && needsDelivery(guest.messages, "referral", { live })) {
    drafts.push({
      type: "referral",
      body: referralBody(guest, referralLink(origin, guest.referralCode), offers),
    });
  }
  return drafts;
}
