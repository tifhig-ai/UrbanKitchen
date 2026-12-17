import menuData from "../../../data/current-menu.json" with { type: "json" };

const CLAIM = [
  /\ballergen[-\s]?free\b/i,
  /\ballergy[-\s]?free\b/i,
  /\bnut[-\s]?free\b/i,
  /\bpeanut[-\s]?free\b/i,
  /\bdairy[-\s]?free\b/i,
  /\blactose[-\s]?free\b/i,
  /\bgluten[-\s]?free\b/i,
  /\bvegan\b/i,
  /\bvegetarian\b/i,
  /\bshellfish[-\s]?free\b/i,
  /\bsoy[-\s]?free\b/i,
  /\begg[-\s]?free\b/i,
  /\bsafe for (your |any )?(allerg|celiac|coeliac)/i,
  /\bno (nuts|dairy|gluten|allergens)\b/i,
  /\bfree of (nuts|dairy|gluten|allergens)\b/i,
];

const HARD_DIET = /\b(allerg|anaphyl|vegan|vegetarian|dairy|lactose|nut|peanut|shellfish|soy)\b/i;
const GLUTEN = /\b(gluten|celiac|coeliac)\b/i;

export const ALLERGEN_REFUSAL = "I can't say whether a dish meets an allergy or a special diet. Please tell your server about any allergy or dietary need before you order. I can still help you look through the menu.";

export function flattenMenu(menu = menuData) {
  const items = [];
  for (const panel of menu.panels || []) {
    const rawNote = String(panel.note || "");
    const panelNote = /croatian|mediterranean/i.test(rawNote) ? "" : rawNote;
    for (const group of panel.groups || []) {
      for (const item of group.items || []) {
        if (!item?.name) continue;
        items.push({
          name: item.name,
          description: item.description || "",
          options: item.options || "",
          price: item.price ?? null,
          gf: Boolean(item.gf),
          raw: Boolean(item.raw),
          panel: panel.label || panel.title || "",
          group: group.title || "",
          panelNote,
        });
      }
    }
  }
  return items;
}

export function menuCatalog() {
  return flattenMenu(menuData);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function guardMenuReply(text, items = menuCatalog()) {
  let scrubbed = String(text || "");
  const names = [...items].map((item) => item.name).sort((a, b) => b.length - a.length);
  for (const name of names) {
    scrubbed = scrubbed.replace(new RegExp(escapeRegExp(name), "gi"), " ");
  }
  if (CLAIM.some((pattern) => pattern.test(scrubbed))) {
    return { ok: false, reply: ALLERGEN_REFUSAL };
  }
  return { ok: true, reply: String(text || "").trim() };
}

function tokens(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter((word) => word.length > 2 && !STOP.has(word));
}

const STOP = new Set(["the", "and", "for", "with", "what", "whats", "have", "you", "your", "can", "menu", "dish", "food", "something", "about", "from", "that", "this", "please"]);

function scoreItem(item, words) {
  const hay = `${item.name} ${item.description} ${item.group} ${item.panel}`.toLowerCase();
  return words.reduce((score, word) => score + (hay.includes(word) ? (item.name.toLowerCase().includes(word) ? 3 : 1) : 0), 0);
}

function describe(item) {
  const bits = [`${item.name}${item.price != null ? ` ($${item.price})` : ""}`];
  if (item.description) bits.push(item.description);
  if (item.gf) bits.push("The kitchen can make this gluten-friendly on request.");
  if (item.raw) bits.push("It may be served undercooked.");
  return bits.join(" ");
}

export function answerMenuQuestion(question, items = menuCatalog()) {
  const asked = String(question || "").trim();
  if (HARD_DIET.test(asked)) {
    return { reply: ALLERGEN_REFUSAL, suggestions: [], restricted: true, source: "menu" };
  }
  if (GLUTEN.test(asked)) {
    const friendly = items.filter((item) => item.gf).slice(0, 4);
    const named = items.find((item) => /gluten-free/i.test(item.name));
    const names = friendly.map((item) => item.name).join(", ");
    const printed = named ? ` The menu also lists an item named ${named.name}. I can't confirm it meets an allergy need.` : "";
    return {
      reply: `A mark on the menu means the kitchen can make that dish gluten-friendly on request. Please tell your server before you order.${printed} A few dishes marked that way: ${names}.`,
      suggestions: friendly.map(publicItem),
      restricted: true,
      source: "menu",
    };
  }
  const words = tokens(asked);
  const ranked = items
    .map((item) => ({ item, score: scoreItem(item, words) }))
    .filter((row) => row.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map((row) => row.item);
  const picks = ranked.length ? ranked : items.filter((item) => item.panel === "Breakfast").slice(0, 3);
  const reply = picks.length
    ? `From today's menu: ${picks.map(describe).join(" ")} Add anything you like to your list and show it to your server. This chat does not place an order.`
    : "I can help with dishes that are on today's menu. Tell your server what you'd like. This chat does not place an order.";
  return { reply, suggestions: picks.map(publicItem), restricted: false, source: "menu" };
}

function publicItem(item) {
  return {
    name: item.name,
    price: item.price,
    panel: item.panel,
    gf: item.gf,
    raw: item.raw,
    note: item.gf ? "gluten-friendly on request" : "",
  };
}

export function systemPrompt(items = menuCatalog()) {
  const lines = items.map((item) => {
    const flags = [
      item.gf ? "gluten-friendly on request" : "",
      item.raw ? "may be served undercooked" : "",
    ].filter(Boolean).join("; ");
    return `${item.panel} | ${item.group} | ${item.name} | ${item.price ?? ""} | ${flags} | ${item.description} ${item.options}`.replace(/\s+/g, " ").trim();
  });
  return [
    "You are the table assistant for Urban Kitchen in Pleasant Grove, Utah. Pleasant Grove's newest elevated go-to.",
    "Use only the menu lines below. If a dish is not listed, say you don't see it on today's menu.",
    "Never say a dish is allergen-free, allergy-free, vegan, vegetarian, dairy-free, nut-free, peanut-free, or gluten-free.",
    "Never say a dish is safe for an allergy. For any allergy or diet question, tell the guest to talk to their server.",
    "You may say a listed dish can be made gluten-friendly on request when the line says so.",
    "Do not take orders or mention a POS. Suggest dishes and invite the guest to show a list to their server.",
    "Do not describe the food as Croatian or Mediterranean.",
    "Keep replies under 90 words.",
    "",
    "MENU",
    ...lines,
  ].join("\n");
}

const buckets = new Map();

export function takeRateLimit(key, nowMs, { limit = 12, windowMs = 10 * 60 * 1000, store = buckets } = {}) {
  const prev = (store.get(key) || []).filter((stamp) => nowMs - stamp < windowMs);
  if (prev.length >= limit) {
    const retryAfter = Math.max(1, Math.ceil((windowMs - (nowMs - prev[0])) / 1000));
    store.set(key, prev);
    return { ok: false, retryAfter };
  }
  prev.push(nowMs);
  store.set(key, prev);
  return { ok: true, retryAfter: 0 };
}

export function resetRateLimits() {
  buckets.clear();
}
