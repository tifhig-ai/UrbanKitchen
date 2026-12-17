import crypto from "node:crypto";

const QUO_API = "https://api.quo.com";
const DEFAULT_VERSION = "2026-03-30";

export function quoVersion(env = {}) {
  return String(env.QUO_API_VERSION || DEFAULT_VERSION).trim() || DEFAULT_VERSION;
}

function digits(value) {
  return String(value || "").replace(/\D/g, "");
}

function recordsFrom(json) {
  if (Array.isArray(json?.data)) return json.data;
  if (Array.isArray(json)) return json;
  return [];
}

export async function resolveQuoFrom(env, fetchImpl = fetch) {
  const from = String(env.QUO_FROM_NUMBER || "").trim();
  if (/^PN[A-Za-z0-9]+$/.test(from)) return from;
  const wanted = digits(from);
  if (!wanted) throw new Error("QUO_FROM_NUMBER is missing.");
  let cursor = "";
  for (let page = 0; page < 5; page += 1) {
    const url = new URL(`${QUO_API}/phone-numbers`);
    url.searchParams.set("maxResults", "50");
    if (cursor) url.searchParams.set("cursor", cursor);
    const response = await fetchImpl(url, {
      headers: {
        Authorization: env.QUO_API_KEY,
        "Quo-Api-Version": quoVersion(env),
      },
    });
    if (!response.ok) throw new Error(`Quo phone numbers failed (${response.status}). Set QUO_FROM_NUMBER to the PN id.`);
    const json = await response.json();
    for (const record of recordsFrom(json)) {
      const id = record.id || record.phoneNumberId || "";
      const number = record.phoneNumber || record.number || record.formattedNumber || "";
      if (id && digits(number).endsWith(wanted.slice(-10))) return id;
    }
    cursor = json.nextCursor || json.meta?.nextCursor || "";
    if (!cursor) break;
  }
  throw new Error("QUO_FROM_NUMBER did not match a Quo phone number. Use the PN id from Quo.");
}

export async function sendQuoMessage({ env, to, body, fetchImpl = fetch }) {
  const from = await resolveQuoFrom(env, fetchImpl);
  const response = await fetchImpl(`${QUO_API}/messages`, {
    method: "POST",
    headers: {
      Authorization: env.QUO_API_KEY,
      "Quo-Api-Version": quoVersion(env),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      content: body,
      from,
      to: [to],
      inboxStatus: "done",
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Quo send failed (${response.status}) ${detail.slice(0, 120)}`);
  }
  const json = await response.json().catch(() => ({}));
  return { id: json.data?.id || null };
}

export function verifyQuoWebhook(rawBody, headers, secret, now = new Date()) {
  const id = headers["webhook-id"] || headers["webhook-id".toLowerCase()];
  const timestamp = headers["webhook-timestamp"];
  const signature = headers["webhook-signature"];
  if (!secret) return;
  if (!id || !timestamp || !signature) {
    const error = new Error("Missing Quo webhook signature.");
    error.status = 401;
    throw error;
  }
  const sent = Number(timestamp);
  const current = Math.floor(now.getTime() / 1000);
  if (!Number.isFinite(sent) || Math.abs(current - sent) > 5 * 60) {
    const error = new Error("Stale Quo webhook.");
    error.status = 401;
    throw error;
  }
  const secretBase64 = String(secret).startsWith("whsec_") ? String(secret).slice("whsec_".length) : String(secret);
  const key = Buffer.from(secretBase64, "base64");
  const expected = crypto.createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  const provided = String(signature).split(" ").map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const [version, value] = entry.split(",");
    return version === "v1" ? value : "";
  }).filter(Boolean);
  const match = provided.some((value) => {
    const left = Buffer.from(value);
    const right = Buffer.from(expected);
    return left.length === right.length && crypto.timingSafeEqual(left, right);
  });
  if (!match) {
    const error = new Error("Invalid Quo webhook signature.");
    error.status = 401;
    throw error;
  }
}

export function parseQuoInbound(event) {
  if (!event || typeof event !== "object") return null;
  if (event.type && event.type !== "message.received") return null;
  const resource = event.data?.resource;
  const context = event.data?.context;
  if (resource) {
    return {
      id: String(event.id || resource.id || ""),
      from: String(context?.senderIdentifier || ""),
      text: String(resource.text || ""),
    };
  }
  if (event.from && (event.text || event.body)) {
    return { id: String(event.id || ""), from: String(event.from), text: String(event.text || event.body) };
  }
  return null;
}

export function signQuoWebhook(rawBody, secret, { id = "msg_test", timestamp = Math.floor(Date.now() / 1000) } = {}) {
  const secretBase64 = String(secret).startsWith("whsec_") ? String(secret).slice("whsec_".length) : String(secret);
  const key = Buffer.from(secretBase64, "base64");
  const signature = crypto.createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64");
  return {
    "webhook-id": id,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": `v1,${signature}`,
  };
}
