// Prefer Netlify.env so Edge and Functions read secrets the same way.
// process.env covers local Node, tests, and the vars Netlify still injects.
export function readEnv(name) {
  try {
    if (typeof Netlify !== "undefined" && Netlify.env && typeof Netlify.env.get === "function") {
      const value = Netlify.env.get(name);
      if (value != null && String(value).trim()) return String(value).trim();
    }
  } catch {
    // Outside the Netlify runtime.
  }
  const fallback = process.env[name];
  return fallback && String(fallback).trim() ? String(fallback).trim() : "";
}

export function guestRuntimeEnv() {
  const names = [
    "CONTEXT",
    "URL",
    "DEPLOY_URL",
    "DEPLOY_PRIME_URL",
    "QUO_API_KEY",
    "QUO_FROM_NUMBER",
    "QUO_WEBHOOK_SECRET",
    "QUO_API_VERSION",
    "GOOGLE_PLACE_ID",
    "UK_MENU_CHAT_MODEL",
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "NETLIFY_AI_GATEWAY_KEY",
    "NETLIFY_AI_GATEWAY_URL",
  ];
  return Object.fromEntries(names.map((name) => [name, readEnv(name)]));
}

export function clientIp(request) {
  return request.headers.get("x-nf-client-connection-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "local";
}

export function siteOrigin(env = {}, request) {
  if (String(env.CONTEXT || "") === "production") return "https://urbankitchen-pg.com";
  if (request) {
    const host = request.headers.get("x-forwarded-host") || request.headers.get("host") || "";
    if (host && !/urbankitchen-pg\.com/i.test(host)) {
      const proto = (request.headers.get("x-forwarded-proto") || "http").split(",")[0].trim() || "http";
      return `${proto}://${host}`;
    }
  }
  return "https://urbankitchen-pg.com";
}
