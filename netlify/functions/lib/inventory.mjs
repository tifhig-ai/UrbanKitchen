/**
 * Inventory counts: item cache, drafts, submitted counts, and optional
 * Google Sheets sync via a service-account JWT. Without GOOGLE_SA_KEY_B64
 * counts still save to Blobs and can be synced later.
 */
import { DEPLOY_INVENTORY_LIVE } from "./deploy-mode.mjs";

const TIME_ZONE = "America/Denver";
const COUNTS_TAB = "Counts";
export const COUNTS_LIVE_TAB = "Counts";
export const COUNTS_TEST_TAB = "Counts TEST";

const PREVIEW_INVENTORY_PREFIX = "inventory-preview/";
const PREVIEW_FALLBACK_KEYS = new Set([
  "inventory/items",
  "inventory/packsizes",
  "inventory/units",
  "inventory/hidden",
  "inventory/itemzones",
]);

export function isLiveInventoryDeploy(env = {}) {
  if (String(env.UK_INVENTORY_LIVE || "").trim() === "0") return false;
  if (DEPLOY_INVENTORY_LIVE === false && String(env.UK_INVENTORY_LIVE || "").trim() !== "1") return false;
  const context = String(env.CONTEXT || env.UK_DEPLOY_CONTEXT || "").trim();
  const urls = [env.DEPLOY_PRIME_URL, env.DEPLOY_URL, env.URL, env.DEPLOY_ALIAS]
    .map((value) => String(value || "").toLowerCase())
    .join(" ");
  if (urls.includes("://test--")) return false;
  if (context && context !== "production") return false;
  if (context === "production") return true;
  if (/https?:\/\/(www\.)?urbankitchen-pg\.com\b/.test(urls)) return true;
  return false;
}

export function countsTabFor(env = {}) {
  return isLiveInventoryDeploy(env) ? COUNTS_LIVE_TAB : COUNTS_TEST_TAB;
}

export function inventoryStoreKey(key, { live } = {}) {
  if (live || typeof key !== "string" || !key.startsWith("inventory/")) return key;
  return `${PREVIEW_INVENTORY_PREFIX}${key.slice("inventory/".length)}`;
}

export function wrapInventoryStore(store, { live } = {}) {
  if (live || !store) return store;
  const mapped = (key) => inventoryStoreKey(key, { live: false });
  return {
    async get(key) {
      const value = await store.get(mapped(key));
      if (value != null || !PREVIEW_FALLBACK_KEYS.has(key)) return value;
      return store.get(key);
    },
    async getWithEtag(key) {
      const found = await store.getWithEtag(mapped(key));
      if (found) return found;
      if (!PREVIEW_FALLBACK_KEYS.has(key)) return null;
      const liveDoc = await store.getWithEtag(key);
      if (!liveDoc) return null;
      return { data: liveDoc.data, etag: undefined };
    },
    async set(key, data) {
      return store.set(mapped(key), data);
    },
    async compareAndSet(key, data, etag) {
      return store.compareAndSet(mapped(key), data, etag);
    },
  };
}
const COUNTS_BASE_HEADERS = [
  "count_id",
  "count_date",
  "zone",
  "item_id",
  "item_name",
  "unit",
  "qty_counted",
  "par",
  "unit_cost",
  "extended_value",
  "counted_by",
  "submitted_at",
  "notes",
];

const COUNTS_EXTRA_HEADERS = ["cases_counted", "units_counted", "pack_size", "total_qty", "total_unit", "open_gross_oz", "sealed_bottles", "empty_bottle_oz", "full_bottle_net_oz", "computed_oz", "computed_bottles", "need_to_order"];

export const COUNTS_HEADERS = [...COUNTS_BASE_HEADERS, ...COUNTS_EXTRA_HEADERS];

export const INVENTORY_ZONES = [
  { id: "walk-in", label: "Walk-in", prefix: "WI" },
  { id: "top of walk-in", label: "Top of Walk-in", prefix: "TF" },
  { id: "freezer", label: "Freezer", prefix: "FZ" },
  { id: "dry storage", label: "Dry storage", prefix: "DS" },
  { id: "kitchen", label: "Kitchen", prefix: "KT" },
  { id: "bar-coffee", label: "Bar / Coffee", prefix: "BC" },
];

export const INVENTORY_ZONE_IDS = INVENTORY_ZONES.map((zone) => zone.id);

export const ZONE_PRESETS = [
  { id: "all", label: "All zones", zones: [...INVENTORY_ZONE_IDS] },
  { id: "kitchen-areas", label: "Kitchen (all but Bar/Coffee)", zones: INVENTORY_ZONE_IDS.filter((id) => id !== "bar-coffee") },
  { id: "bar", label: "Bar/Coffee only", zones: ["bar-coffee"] },
];

const ZONE_ALIASES = {
  "walk-in": "walk-in",
  "walk in": "walk-in",
  walkin: "walk-in",
  "walk-in cooler": "walk-in",
  freezer: "freezer",
  "walk-in freezer": "freezer",
  "top of walk-in": "top of walk-in",
  "top-of-walk-in": "top of walk-in",
  "top of the walk-in": "top of walk-in",
  "top of walk in": "top of walk-in",
  "top of deep freeze": "top of walk-in",
  "top-of-deep-freeze": "top of walk-in",
  "top of the deep freeze": "top of walk-in",
  "top of deep-freeze": "top of walk-in",
  "deep freeze top": "top of walk-in",
  "dry storage": "dry storage",
  "dry-storage": "dry storage",
  dry: "dry storage",
  "dry store": "dry storage",
  "bar-coffee": "bar-coffee",
  "bar/coffee": "bar-coffee",
  "bar / coffee": "bar-coffee",
  "bar coffee": "bar-coffee",
  bar: "bar-coffee",
  coffee: "bar-coffee",
  kitchen: "kitchen",
  "kitchen fridge": "kitchen",
  "kitchen freezer": "kitchen",
  "kitchen cooler": "kitchen",
  "kitchen coolers": "kitchen",
  "line fridge": "kitchen",
  "line freezer": "kitchen",
  "line cooler": "kitchen",
  "line coolers": "kitchen",
};

const HEADER_ALIASES = {
  item_id: ["item_id", "item id", "itemid", "sku", "id"],
  item_name: ["item_name", "item name", "item", "name", "description"],
  zone: ["zone", "area", "location", "storeroom"],
  unit: ["unit", "count unit", "uom", "count uom"],
  par: ["par", "par qty", "par quantity", "par_qty"],
  unit_cost: ["unit_cost", "unit cost", "latest unit cost", "cost", "price"],
  pack_size: ["pack size", "pack_size", "units per case", "units/case", "units per cs", "case pack", "pack qty"],
  vendor: ["vendor", "supplier", "vendor name"],
};

export const INVENTORY_KEYS = {
  items: "inventory/items",
  index: "inventory/index",
  packsizes: "inventory/packsizes",
  hidden: "inventory/hidden",
  units: "inventory/units",
  itemzones: "inventory/itemzones",
  orders: "inventory/orders",
  draft: (countId) => `inventory/drafts/${countId}`,
  count: (countId) => `inventory/counts/${countId}`,
};

export function normalizeZoneList(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const list = [];
  for (const raw of value) {
    const id = zoneId(raw) || String(raw || "").trim();
    if (INVENTORY_ZONE_IDS.includes(id) && !seen.has(id)) {
      seen.add(id);
      list.push(id);
    }
  }
  return list;
}

export function inventoryZonesFor(person) {
  if (!person) return [];
  if (person.kind === "manager") return INVENTORY_ZONE_IDS.slice();
  const listed = normalizeZoneList(person.inventoryZones);
  if (listed.length) return listed;
  if (person.inventoryCount === true) return INVENTORY_ZONE_IDS.slice();
  return [];
}

export function canInventory(person) {
  return inventoryZonesFor(person).length > 0;
}

export function canAccessZone(person, zone) {
  const id = zoneId(zone) || String(zone || "").trim();
  return inventoryZonesFor(person).includes(id);
}

export function readInventoryZones(input, person) {
  if (input && Object.prototype.hasOwnProperty.call(input, "inventoryZones")) {
    return normalizeZoneList(input.inventoryZones);
  }
  if (input && Object.prototype.hasOwnProperty.call(input, "inventoryCount")) {
    return input.inventoryCount === true ? INVENTORY_ZONE_IDS.slice() : [];
  }
  if (person) {
    const listed = normalizeZoneList(person.inventoryZones);
    if (listed.length) return listed;
    if (person.inventoryCount === true) return INVENTORY_ZONE_IDS.slice();
  }
  return [];
}

export function zoneId(value) {
  const key = String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
  return ZONE_ALIASES[key] || ZONE_ALIASES[key.replace(/\//g, "-")] || "";
}

export function zoneLabel(id) {
  return INVENTORY_ZONES.find((zone) => zone.id === id)?.label || id || "Other";
}

export function zonePrefix(id) {
  return INVENTORY_ZONES.find((zone) => zone.id === id)?.prefix || "XX";
}

export function parseMoney(value) {
  if (value == null || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return roundMoney(value);
  const text = String(value).trim();
  if (!text) return null;
  const negative = /^\(.*\)$/.test(text) || text.startsWith("-");
  const raw = text.replace(/[^0-9.]/g, "");
  if (!raw) return null;
  const number = Number(raw);
  if (!Number.isFinite(number)) return null;
  return roundMoney(negative ? -number : number);
}

export function formatQuantity(value) {
  if (value == null || !Number.isFinite(Number(value))) return "";
  return String(Number(Number(value).toFixed(6)));
}

export function parseQuantity(value) {
  if (value == null) return { blank: true, value: null, text: "" };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { error: "Enter a number." };
    return { blank: false, value, text: formatQuantity(value) };
  }
  const text = String(value).trim().replace(/\u2212/g, "-");
  if (!text) return { blank: true, value: null, text: "" };
  const sign = text.startsWith("-") ? -1 : 1;
  const raw = text.replace(/^[+-]/, "").trim();
  let number;
  const mixed = raw.match(/^(\d+(?:\.\d+)?)\s+(\d+)\s*\/\s*(\d+)$/);
  const fraction = raw.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (mixed) {
    const denominator = Number(mixed[3]);
    if (!denominator) return { error: "Enter a number." };
    number = Number(mixed[1]) + Number(mixed[2]) / denominator;
  } else if (fraction) {
    const denominator = Number(fraction[2]);
    if (!denominator) return { error: "Enter a number." };
    number = Number(fraction[1]) / denominator;
  } else {
    number = Number(raw);
  }
  if (!Number.isFinite(number)) return { error: "Enter a number." };
  return { blank: false, value: sign * number, text };
}

export function parsePackSize(value) {
  const parsed = parseQuantity(value);
  if (parsed.blank) return { blank: true, value: null, text: "" };
  if (parsed.error) return parsed;
  if (parsed.value <= 0) return { error: "Pack size has to be greater than zero." };
  return parsed;
}

export const BOTTLE_COUNT_MODE = "open_bottle";

export function isBottleCountMode(value) {
  const text = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return text === "open_bottle" || text === "bottle" || text === "bottle_weight" || text === "partial_weight";
}

function bottleSettingsMissingNote(missing) {
  if (!missing?.length) return "";
  const labels = [...new Set(missing)];
  const list = labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
  return `Bottle count settings are missing: ${list}. The weight and bottle counts were saved, but the total was left blank.`;
}

export function computeOpenBottleOnHand({
  openGrossOz,
  fullBottles,
  emptyBottleOz,
  fullBottleNetOz,
} = {}) {
  const gross = parseQuantity(openGrossOz);
  const sealed = parseQuantity(fullBottles);
  const tare = parseQuantity(emptyBottleOz);
  const net = parseQuantity(fullBottleNetOz);
  if (gross.error) return { error: gross.error };
  if (sealed.error) return { error: sealed.error };
  if (!tare.blank && tare.error) return { error: tare.error };
  if (!net.blank && net.error) return { error: net.error };
  const recorded = {
    open_gross_oz: gross.blank ? "" : gross.value,
    full_bottles: sealed.blank ? "" : sealed.value,
    empty_bottle_oz: tare.blank ? "" : tare.value,
    full_bottle_net_oz: net.blank ? "" : net.value,
  };
  if (gross.blank && sealed.blank) {
    return { blank: true, qty: null, oz: null, bottles: null, unit: "oz", note: "", missing: false, ...recorded };
  }
  const missing = [];
  if (!gross.blank && tare.blank) missing.push("empty bottle weight");
  if (!sealed.blank && (net.blank || net.value <= 0)) missing.push("full bottle contents");
  if (missing.length) {
    return {
      blank: false,
      qty: null,
      oz: null,
      bottles: null,
      unit: "oz",
      note: bottleSettingsMissingNote(missing),
      missing: true,
      ...recorded,
    };
  }
  if (!gross.blank && !tare.blank && tare.value < 0) {
    return { error: "Empty bottle weight can't be negative.", ...recorded };
  }
  let oz = 0;
  if (!gross.blank) {
    const openNet = gross.value - tare.value;
    if (openNet < 0) {
      return {
        blank: false,
        qty: null,
        oz: null,
        bottles: null,
        unit: "oz",
        note: "Open bottle weight is less than the empty bottle weight.",
        missing: true,
        ...recorded,
      };
    }
    oz += openNet;
  }
  if (!sealed.blank) oz += sealed.value * net.value;
  const bottles = !net.blank && net.value > 0 ? Number((oz / net.value).toFixed(6)) : null;
  return {
    blank: false,
    qty: Number(oz.toFixed(6)),
    oz: Number(oz.toFixed(6)),
    bottles,
    unit: "oz",
    note: "",
    missing: false,
    ...recorded,
  };
}

export function computePlacementQty(item, entry, packSizes = {}, itemZones = {}) {
  if (isBottleCountMode(item?.count_mode)) {
    const cfg = itemZoneConfig(itemZones, item.item_id);
    const zone = item.zone;
    const override = cfg.zone_units?.[zone] || {};
    return computeOpenBottleOnHand({
      openGrossOz: entry?.open_gross_oz,
      fullBottles: entry?.full_bottles,
      emptyBottleOz: item.empty_bottle_oz ?? override.empty_bottle_oz,
      fullBottleNetOz: item.full_bottle_net_oz ?? override.full_bottle_net_oz,
    });
  }
  return computeQtyCounted({
    cases: entry?.cases,
    units: entry?.units,
    packSize: item?.pack_size ?? resolveZonePackSize(item, item?.zone, packSizes, itemZones),
    unit: item?.unit,
  });
}

export function isCaseCountUnit(unit) {
  const text = String(unit || "").trim().toLowerCase();
  return /^(case\/unit|cs\b|scs\b|case\b)/.test(text);
}

export function unitBoxLabel(unit) {
  const text = String(unit || "").trim();
  if (!text || isCaseCountUnit(text)) return "units";
  return text;
}

export function packSizeLabel(packSize, unit) {
  if (packSize == null || packSize === "") return "";
  const name = formatUnitName(unitBoxLabel(unit), packSize);
  return `1 case = ${formatQuantity(packSize)} ${name}`;
}

export function resolvePackUnit(item = {}, packSizes = {}) {
  const raw = packSizes?.[item.item_id];
  const stored = raw && typeof raw === "object" ? String(raw.unit || "").trim() : "";
  if (stored) return stored.slice(0, 32);
  return unitBoxLabel(item.unit);
}

const UNIT_ALIASES = {
  bag: "bag",
  bags: "bag",
  bottle: "bottle",
  bottles: "bottle",
  box: "box",
  boxes: "box",
  bunch: "bunch",
  bunches: "bunch",
  can: "can",
  cans: "can",
  case: "case",
  cases: "case",
  count: "count",
  counts: "count",
  ct: "count",
  cup: "cup",
  cups: "cup",
  dozen: "dozen",
  dozens: "dozen",
  dz: "dozen",
  ea: "each",
  each: "each",
  gal: "gal",
  gallon: "gal",
  gallons: "gal",
  jar: "jar",
  jars: "jar",
  lb: "lb",
  lbs: "lb",
  loaf: "loaf",
  loaves: "loaf",
  ml: "ml",
  oz: "oz",
  ounce: "oz",
  ounces: "oz",
  pack: "pack",
  packs: "pack",
  package: "pack",
  packages: "pack",
  pkg: "pkg",
  pkgs: "pkg",
  pint: "pt",
  pints: "pt",
  pouch: "pouch",
  pouches: "pouch",
  pound: "lb",
  pounds: "lb",
  pt: "pt",
  qt: "qt",
  quart: "qt",
  quarts: "qt",
  sleeve: "sleeve",
  sleeves: "sleeve",
  tub: "tub",
  tubs: "tub",
  tube: "tube",
  tubes: "tube",
  unit: "unit",
  units: "unit",
  carton: "carton",
  cartons: "carton",
  container: "container",
  containers: "container",
  batch: "batch",
  batches: "batch",
};

const UNIT_PLURALS = {
  bag: "bags",
  bottle: "bottles",
  box: "boxes",
  bunch: "bunches",
  can: "cans",
  case: "cases",
  count: "counts",
  cup: "cups",
  dozen: "dozen",
  each: "each",
  gal: "gal",
  jar: "jars",
  lb: "lbs",
  loaf: "loaves",
  ml: "ml",
  oz: "oz",
  pack: "packs",
  pkg: "pkgs",
  pouch: "pouches",
  pt: "pt",
  qt: "qt",
  sleeve: "sleeves",
  tub: "tubs",
  tube: "tubes",
  unit: "units",
  carton: "cartons",
  container: "containers",
  batch: "batches",
};

const UNIT_MAX_LENGTH = 32;

export const STANDARD_INVENTORY_UNITS = [
  "lb", "oz", "bottle", "carton", "can", "bag", "case", "container", "gallon", "box", "each", "pkg", "batch",
];

function collapseUnitText(value) {
  return String(value || "").trim().replace(/\s+/g, " ");
}

function singularizeToken(token) {
  const word = String(token || "").toLowerCase();
  if (!word) return "";
  if (UNIT_ALIASES[word]) return UNIT_ALIASES[word];
  if (word.length <= 3) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (/(?:sses|shes|ches|xes|zes)$/.test(word) && word.length > 4) return word.slice(0, -2);
  if (word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us") && !word.endsWith("is")) {
    return word.slice(0, -1);
  }
  return word;
}

export function unitKey(value) {
  const text = collapseUnitText(value).toLowerCase();
  if (!text) return "";
  const parts = text.split(" ");
  parts[parts.length - 1] = singularizeToken(parts[parts.length - 1]);
  return parts.join(" ").trim();
}

export function normalizeUnitLabel(value) {
  const text = collapseUnitText(value);
  if (!text) return "";
  const lower = text.toLowerCase();
  if (UNIT_ALIASES[lower]) return UNIT_ALIASES[lower];
  const parts = lower.split(" ");
  parts[parts.length - 1] = singularizeToken(parts[parts.length - 1]);
  return parts.join(" ").trim().slice(0, UNIT_MAX_LENGTH);
}

export function extractUnitName(value) {
  const text = collapseUnitText(value);
  if (!text) return "";
  if (isCaseCountUnit(text)) return "unit";
  const core = collapseUnitText(text.replace(/\([^)]*\)/g, " "));
  if (!core) return "";
  if (isCaseCountUnit(core)) return "unit";
  const withoutMeasure = collapseUnitText(core.replace(/^\d+(?:\.\d+)?\s*(?:fl\.?\s*)?(?:lb|oz|ml|l|g|kg|gal|pt|qt)\s+/i, ""));
  const candidate = withoutMeasure || core;
  if (UNIT_ALIASES[candidate.toLowerCase()]) return UNIT_ALIASES[candidate.toLowerCase()];
  const words = candidate.split(" ");
  const last = singularizeToken(words[words.length - 1]);
  if (UNIT_ALIASES[last] && (words.length <= 3 || last !== "unit")) {
    if (words.length > 1 && last === "unit" && words.slice(0, -1).join(" ") === "invoice") return "unit";
    if (words.length === 1 || UNIT_ALIASES[last]) return UNIT_ALIASES[last] || last;
  }
  return normalizeUnitLabel(candidate);
}

export function formatUnitName(unit, quantity) {
  const label = normalizeUnitLabel(unitBoxLabel(unit)) || "unit";
  const qty = quantity == null || quantity === "" ? null : Number(quantity);
  if (qty === 1) return label;
  if (UNIT_PLURALS[label]) return UNIT_PLURALS[label];
  if (/(?:s|x|z|ch|sh)$/.test(label)) return label;
  return `${label}s`;
}

export function unitsFromItems(items = []) {
  return (items || []).map((item) => extractUnitName(item?.unit)).filter(Boolean);
}

export function unitsFromPackSizes(packSizes = {}) {
  const names = [];
  for (const value of Object.values(packSizes || {})) {
    const raw = value && typeof value === "object" ? value.unit : "";
    const label = normalizeUnitLabel(raw);
    if (label) names.push(label);
  }
  return names;
}

export function mergeInventoryUnits(values = []) {
  const map = new Map();
  map.set("unit", "unit");
  for (const value of values || []) {
    const label = normalizeUnitLabel(value);
    if (!label) continue;
    const key = unitKey(label);
    if (!key || map.has(key)) continue;
    map.set(key, label);
  }
  return [...map.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}

export function findInventoryUnit(value, units = []) {
  const key = unitKey(value);
  if (!key) return "";
  return (units || []).find((unit) => unitKey(unit) === key) || "";
}

export function parseNewInventoryUnit(value, units = []) {
  const text = collapseUnitText(value);
  if (!text) return { error: "Enter a unit name." };
  if (text.length > UNIT_MAX_LENGTH) return { error: `Keep unit names to ${UNIT_MAX_LENGTH} characters or fewer.` };
  const label = normalizeUnitLabel(text);
  if (!label || !/[a-z0-9]/i.test(label)) return { error: "Enter a unit name." };
  const existing = findInventoryUnit(label, units);
  if (existing) {
    return { error: `"${existing}" is already on the list.`, duplicate: true, label: existing };
  }
  return { label };
}

function unitsDocList(doc) {
  if (Array.isArray(doc?.units)) return doc.units.map((unit) => String(unit || "").trim()).filter(Boolean);
  return [];
}

function sameUnitList(left, right) {
  return mergeInventoryUnits(left).join("\n") === mergeInventoryUnits(right).join("\n");
}

export async function loadInventoryUnits(store) {
  const doc = (await store.get(INVENTORY_KEYS.units)) || { units: [] };
  return mergeInventoryUnits(unitsDocList(doc));
}

export async function ensureInventoryUnits(store, { items, packSizes, person, now } = {}) {
  const stamp = now instanceof Date ? now : new Date();
  const merged = mergeInventoryUnits([
    ...STANDARD_INVENTORY_UNITS,
    ...unitsDocList((await store.get(INVENTORY_KEYS.units)) || { units: [] }),
    ...unitsFromItems(items),
    ...unitsFromPackSizes(packSizes),
  ]);
  const saved = await updateInventoryJson(store, INVENTORY_KEYS.units, (draft) => {
    const existing = unitsDocList(draft);
    if (draft && sameUnitList(existing, merged)) return undefined;
    return {
      units: merged,
      updatedAt: stamp.toISOString(),
      updatedBy: person ? { id: person.id, name: person.name } : draft?.updatedBy || null,
    };
  });
  return mergeInventoryUnits(unitsDocList(saved) || merged);
}

export async function addInventoryUnit(store, { unit, items, packSizes, person, now }) {
  const existing = await ensureInventoryUnits(store, { items, packSizes, person, now });
  const parsed = parseNewInventoryUnit(unit, existing);
  if (parsed.error) {
    const error = new Error(parsed.error);
    error.status = 400;
    error.duplicate = Boolean(parsed.duplicate);
    error.unit = parsed.label || "";
    throw error;
  }
  const stamp = now instanceof Date ? now : new Date();
  const saved = await updateInventoryJson(store, INVENTORY_KEYS.units, (draft) => {
    const current = mergeInventoryUnits([...(unitsDocList(draft) || existing), parsed.label]);
    return {
      units: current,
      updatedAt: stamp.toISOString(),
      updatedBy: person ? { id: person.id, name: person.name } : draft?.updatedBy || null,
    };
  });
  return mergeInventoryUnits(unitsDocList(saved));
}


export function qtyKey(itemId, zone) {
  const id = String(itemId || "").trim();
  const z = zoneId(zone) || String(zone || "").trim();
  return z ? `${id}::${z}` : id;
}

export function parseQtyKey(key) {
  const text = String(key || "");
  const at = text.lastIndexOf("::");
  if (at < 0) return { itemId: text, zone: "" };
  return { itemId: text.slice(0, at), zone: text.slice(at + 2) };
}

export function lookupQty(qtys, itemId, zone) {
  if (!qtys || typeof qtys !== "object") return undefined;
  if (zone && qtys[qtyKey(itemId, zone)] != null) return qtys[qtyKey(itemId, zone)];
  return qtys[itemId];
}

export function lookupNote(notes, itemId, zone) {
  if (!notes || typeof notes !== "object") return "";
  if (zone && notes[qtyKey(itemId, zone)] != null) return notes[qtyKey(itemId, zone)];
  return notes[itemId] ?? "";
}

function normalizeConversionList(value) {
  const list = Array.isArray(value)
    ? value
    : value && typeof value === "object"
      ? Object.entries(value).map(([key, factor]) => {
          const [from, to] = String(key).split("->");
          return { from, to, factor };
        })
      : [];
  const out = [];
  const seen = new Set();
  for (const entry of list) {
    const from = normalizeUnitLabel(entry?.from);
    const to = normalizeUnitLabel(entry?.to);
    const factor = Number(entry?.factor);
    if (!from || !to || from === to || !Number.isFinite(factor) || factor <= 0) continue;
    const key = `${unitKey(from)}->${unitKey(to)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ from, to, factor });
  }
  return out;
}

export function itemZoneConfig(itemZones, itemId) {
  const raw = itemZones?.items?.[itemId] || itemZones?.[itemId] || {};
  const home = zoneId(raw.home_zone || raw.homeZone || raw.moved_to || raw.moveTo) || "";
  const also = normalizeZoneList(raw.also_in || raw.alsoIn || raw.zones || []).filter((zone) => zone !== home);
  return {
    home_zone: home,
    also_in: also,
    base_unit: normalizeUnitLabel(raw.base_unit || raw.baseUnit || ""),
    zone_units: raw.zone_units && typeof raw.zone_units === "object" ? raw.zone_units : {},
    conversions: normalizeConversionList(raw.conversions),
  };
}

export function resolveHomeZone(item = {}, itemZones = {}) {
  const cfg = itemZoneConfig(itemZones, item.item_id);
  return cfg.home_zone
    || zoneId(item.home_zone)
    || zoneId(item.sheet_zone)
    || zoneId(item.zone)
    || String(item.home_zone || item.sheet_zone || item.zone || "").trim();
}

const MEASURE_FACTORS = {
  "oz->lb": 1 / 16,
  "lb->oz": 16,
};

export function conversionFactor(from, to, conversions = []) {
  const source = unitKey(from);
  const target = unitKey(to);
  if (!source || !target) return { missing: true, from: source || from, to: target || to };
  if (source === target) return { factor: 1, from: source, to: target };
  const standard = MEASURE_FACTORS[`${source}->${target}`];
  if (standard) return { factor: standard, from: source, to: target, standard: true };
  const list = normalizeConversionList(conversions);
  const direct = list.find((row) => unitKey(row.from) === source && unitKey(row.to) === target);
  if (direct) return { factor: direct.factor, from: source, to: target };
  const inverse = list.find((row) => unitKey(row.from) === target && unitKey(row.to) === source);
  if (inverse) return { factor: 1 / inverse.factor, from: source, to: target };
  return { missing: true, from: source, to: target };
}

export function convertQtyToUnit(qty, from, to, conversions = []) {
  if (qty == null || qty === "") return { blank: true, qty: null };
  const number = Number(qty);
  if (!Number.isFinite(number)) return { missing: true, qty: null, from, to };
  const converted = conversionFactor(from, to, conversions);
  if (converted.missing) return { missing: true, qty: null, from: converted.from, to: converted.to };
  return { qty: Number((number * converted.factor).toFixed(6)), factor: converted.factor, from: converted.from, to: converted.to };
}

export function resolveZoneUnit(item = {}, zone, itemZones = {}) {
  const cfg = itemZoneConfig(itemZones, item.item_id);
  const z = zoneId(zone || item.zone) || String(zone || item.zone || "").trim();
  const override = cfg.zone_units?.[z];
  const raw = override?.unit || override?.count_unit || override;
  const labeled = typeof raw === "string" ? raw : raw?.unit;
  if (labeled) return normalizeUnitLabel(labeled) || String(labeled).trim();
  return String(item.unit || "").trim();
}

export function resolveZonePackSize(item = {}, zone, packSizes = {}, itemZones = {}) {
  const cfg = itemZoneConfig(itemZones, item.item_id);
  const z = zoneId(zone || item.zone) || String(zone || item.zone || "").trim();
  const override = cfg.zone_units?.[z];
  const parsed = parsePackSize(override?.pack_size ?? override?.packSize);
  if (!parsed.blank && !parsed.error) return parsed.value;
  return resolvePackSize(item, packSizes);
}

export function baseCountUnit(item = {}, itemZones = {}) {
  const cfg = itemZoneConfig(itemZones, item.item_id);
  if (cfg.base_unit) return cfg.base_unit;
  const home = resolveHomeZone(item, itemZones);
  const homeOverride = cfg.zone_units?.[home] || {};
  if (isBottleCountMode(homeOverride.count_mode || item.count_mode)) return "oz";
  const homeUnit = resolveZoneUnit(item, home, itemZones);
  return String(homeUnit || item.unit || "").trim() || "unit";
}

export function placementsForItem(item, itemZones = {}, packSizes = {}) {
  if (!item) return [];
  const cfg = itemZoneConfig(itemZones, item.item_id);
  const sheetZone = zoneId(item.sheet_zone) || String(item.sheet_zone || "").trim();
  const home = resolveHomeZone({ ...item, sheet_zone: sheetZone || item.zone }, itemZones);
  const zones = [home, ...cfg.also_in.filter((zone) => zone !== home)];
  return zones.filter(Boolean).map((zone) => {
    const unit = resolveZoneUnit({ ...item, zone: home, home_zone: home }, zone, itemZones);
    const packSize = resolveZonePackSize(item, zone, packSizes, itemZones);
    const override = cfg.zone_units?.[zone] || {};
    const packUnit = normalizeUnitLabel(override.pack_unit || override.unit) || resolvePackUnit(item, packSizes);
    return {
      ...item,
      sheet_zone: sheetZone || item.sheet_zone || item.zone,
      zone,
      home_zone: home,
      also_count: zone !== home,
      also_in: cfg.also_in,
      unit,
      base_unit: baseCountUnit({ ...item, zone: home, home_zone: home }, itemZones),
      pack_size: packSize,
      pack_unit: packUnit,
      pack_label: packSizeLabel(packSize, packUnit),
      unit_label: packUnit || unitBoxLabel(unit),
      show_cases: packSize != null && !isBottleCountMode(override.count_mode),
      count_mode: isBottleCountMode(override.count_mode) ? BOTTLE_COUNT_MODE : "standard",
      empty_bottle_oz: override.empty_bottle_oz ?? "",
      full_bottle_net_oz: override.full_bottle_net_oz ?? "",
      conversions: cfg.conversions,
      zone_units: cfg.zone_units,
    };
  });
}

function conversionMissingNote(missing) {
  if (!missing?.length) return "";
  const parts = [...new Set(missing.map((row) => `${row.from || "unit"} to ${row.to || "unit"}`))];
  return `Conversion missing: ${parts.join(", ")}. Zone counts were saved, but the total was left blank.`;
}

export function totalOnHand({ item, placements = [], qtys = {}, packSizes = {}, itemZones = {}, previousRows = [] } = {}) {
  const rows = placements.length ? placements : placementsForItem(item, itemZones, packSizes);
  if (!rows.length) return { qty: null, unit: "", note: "", missing: true };
  const base = baseCountUnit(rows[0], itemZones);
  const conversions = itemZoneConfig(itemZones, rows[0].item_id).conversions;
  const byZone = new Map();
  const missingSettings = [];
  for (const row of previousRows || []) {
    if (row?.item_id !== rows[0].item_id) continue;
    const zone = zoneId(row.zone) || String(row.zone || "").trim();
    if (!zone || zone === "total") continue;
    if (row.qty_counted == null || row.qty_counted === "") continue;
    byZone.set(zone, { qty: Number(row.qty_counted), unit: row.unit || resolveZoneUnit(rows[0], zone, itemZones) });
  }
  for (const place of rows) {
    const entry = normalizeItemQty(lookupQty(qtys, place.item_id, place.zone));
    const computed = computePlacementQty(place, entry, packSizes, itemZones);
    if (computed.blank) continue;
    if (computed.qty == null) {
      // pack unknown or bottle settings missing — don't invent a total
      if (computed.missing) missingSettings.push(computed.note || "Bottle count settings are missing.");
      continue;
    }
    byZone.set(place.zone, { qty: computed.qty, unit: computed.unit || place.unit });
  }
  if (missingSettings.length) {
    return { qty: null, unit: base, note: missingSettings[0], missing: true };
  }
  if (!byZone.size) return { qty: null, unit: base, note: "", blank: true };
  let sum = 0;
  const missing = [];
  for (const entry of byZone.values()) {
    const converted = convertQtyToUnit(entry.qty, entry.unit, base, conversions);
    if (converted.missing) missing.push({ from: converted.from || entry.unit, to: converted.to || base });
    else sum += converted.qty;
  }
  if (missing.length) return { qty: null, unit: base, note: conversionMissingNote(missing), missing: true };
  return { qty: Number(sum.toFixed(6)), unit: base, note: "", missing: false };
}

export async function loadItemZones(store) {
  const doc = (await store.get(INVENTORY_KEYS.itemzones)) || { items: {} };
  return doc.items && typeof doc.items === "object" ? doc.items : {};
}

function parseZoneUnitMap(zoneUnits) {
  const units = {};
  for (const [zone, value] of Object.entries(zoneUnits && typeof zoneUnits === "object" ? zoneUnits : {})) {
    const z = zoneId(zone) || String(zone || "").trim();
    if (!z) continue;
    const raw = typeof value === "string" ? { unit: value } : (value || {});
    const unit = normalizeUnitLabel(raw.unit || raw.count_unit || "");
    const pack = parsePackSize(raw.pack_size ?? raw.packSize);
    const entry = {};
    if (unit) entry.unit = unit;
    if (!pack.blank && !pack.error) entry.pack_size = pack.value;
    if (isBottleCountMode(raw.count_mode || raw.countMode)) entry.count_mode = BOTTLE_COUNT_MODE;
    else if (raw.count_mode || raw.countMode) entry.count_mode = "standard";
    const tare = parseQuantity(raw.empty_bottle_oz ?? raw.emptyBottleOz ?? raw.tare_oz ?? raw.tareOz);
    if (!tare.blank && !tare.error && tare.value >= 0) entry.empty_bottle_oz = tare.value;
    const net = parseQuantity(raw.full_bottle_net_oz ?? raw.fullBottleNetOz ?? raw.full_net_oz ?? raw.fullNetOz);
    if (!net.blank && !net.error && net.value > 0) entry.full_bottle_net_oz = net.value;
    if (Object.keys(entry).length) units[z] = entry;
  }
  return units;
}

export async function saveItemZone(store, { itemId, homeZone, alsoIn, zoneUnits, conversions, baseUnit, person, now }) {
  const id = String(itemId || "").trim();
  if (!id) {
    const error = new Error("Choose an item to move or count in another area.");
    error.status = 400;
    throw error;
  }
  let requestedHome = undefined;
  if (homeZone !== undefined && homeZone !== null && String(homeZone).trim() !== "") {
    requestedHome = zoneId(homeZone) || String(homeZone).trim();
    if (!INVENTORY_ZONE_IDS.includes(requestedHome)) {
      const error = new Error("Choose a valid area to move this item to.");
      error.status = 400;
      throw error;
    }
  }
  const stamp = now instanceof Date ? now : new Date();
  return updateInventoryJson(store, INVENTORY_KEYS.itemzones, (draft) => {
    const items = { ...(draft?.items || {}) };
    const previous = items[id] || {};
    const home = requestedHome !== undefined ? requestedHome : (previous.home_zone || "");
    const also = alsoIn !== undefined
      ? normalizeZoneList(alsoIn).filter((zone) => zone !== home)
      : normalizeZoneList(previous.also_in).filter((zone) => zone !== home);
    const units = zoneUnits !== undefined ? parseZoneUnitMap(zoneUnits) : (previous.zone_units && typeof previous.zone_units === "object" ? previous.zone_units : {});
    const list = conversions !== undefined ? normalizeConversionList(conversions) : normalizeConversionList(previous.conversions);
    const base = baseUnit !== undefined ? normalizeUnitLabel(baseUnit) : normalizeUnitLabel(previous.base_unit);
    items[id] = {
      home_zone: home || undefined,
      also_in: also,
      zone_units: units,
      conversions: list,
      base_unit: base || undefined,
      updatedAt: stamp.toISOString(),
      updatedBy: person ? { id: person.id, name: person.name } : draft?.updatedBy || null,
    };
    if (!home && !also.length && !Object.keys(units).length && !list.length && !base) delete items[id];
    return {
      items,
      updatedAt: stamp.toISOString(),
      updatedBy: person ? { id: person.id, name: person.name } : draft?.updatedBy || null,
    };
  });
}

export function normalizeItemQty(value) {
  const empty = { cases: "", units: "", open_gross_oz: "", full_bottles: "" };
  if (value == null || value === "") return empty;
  if (typeof value === "object" && !Array.isArray(value)) {
    const out = { ...empty };
    if (value.cases != null) out.cases = String(value.cases);
    if (value.units != null) out.units = String(value.units);
    else if (value.qty != null && value.qty !== "" && value.open_gross_oz == null && value.full_bottles == null) {
      out.units = String(value.qty);
    }
    const gross = value.open_gross_oz ?? value.openGrossOz ?? value.gross_oz ?? value.grossOz;
    const sealed = value.full_bottles ?? value.fullBottles ?? value.sealed_bottles ?? value.sealedBottles;
    if (gross != null) out.open_gross_oz = String(gross);
    if (sealed != null) out.full_bottles = String(sealed);
    if (!out.open_gross_oz && !out.full_bottles) {
      delete out.open_gross_oz;
      delete out.full_bottles;
    }
    const unit = String(value.unit || value.count_unit || value.countUnit || "").trim();
    if (unit) out.unit = unit;
    return out;
  }
  return { cases: "", units: String(value) };
}

export function resolvePackSize(item = {}, packSizes = {}) {
  const fromSheet = parsePackSize(item.pack_size);
  if (!fromSheet.blank && !fromSheet.error) return fromSheet.value;
  const raw = packSizes?.[item.item_id];
  const fromPortal = parsePackSize(raw && typeof raw === "object" ? raw.pack_size ?? raw : raw);
  if (!fromPortal.blank && !fromPortal.error) return fromPortal.value;
  return null;
}

export function computeQtyCounted({ cases, units, packSize, unit } = {}) {
  const parsedCases = parseQuantity(cases);
  const parsedUnits = parseQuantity(units);
  if (parsedCases.error) return { error: parsedCases.error };
  if (parsedUnits.error) return { error: parsedUnits.error };
  const casesEntered = !parsedCases.blank;
  const unitsEntered = !parsedUnits.blank;
  if (!casesEntered && !unitsEntered) {
    return { blank: true, qty: null, cases: null, units: null, packSize: packSize ?? null, note: "" };
  }
  const caseVal = casesEntered ? parsedCases.value : 0;
  const unitVal = unitsEntered ? parsedUnits.value : 0;
  if (packSize == null) {
    if (casesEntered) {
      return {
        blank: false,
        qty: null,
        cases: caseVal,
        units: unitsEntered ? unitVal : 0,
        packSize: null,
        note: `${formatQuantity(caseVal)} cases + ${formatQuantity(unitsEntered ? unitVal : 0)} units, pack size unknown`,
        unknownPack: true,
      };
    }
    return { blank: false, qty: unitVal, cases: null, units: unitVal, packSize: null, note: "" };
  }
  const qty = isCaseCountUnit(unit)
    ? caseVal + unitVal / packSize
    : caseVal * packSize + unitVal;
  return {
    blank: false,
    qty: Number(Number(qty.toFixed(6))),
    cases: caseVal,
    units: unitVal,
    packSize,
    note: "",
  };
}

export function extendedValue(qty, unitCost) {
  if (qty == null || unitCost == null) return null;
  if (!Number.isFinite(qty) || !Number.isFinite(unitCost)) return null;
  return roundMoney(qty * unitCost);
}

export function denverOffsetIso(date = new Date(), timeZone = TIME_ZONE) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  }).formatToParts(date);
  const pick = (type) => parts.find((part) => part.type === type)?.value;
  const offsetRaw = pick("timeZoneName") || "GMT-07:00";
  const offset = offsetRaw.replace(/^GMT/, "").replace(/^UTC/, "") || "-07:00";
  const signed = offset.startsWith("+") || offset.startsWith("-") ? offset : `-${offset}`;
  return `${pick("year")}-${pick("month")}-${pick("day")}T${pick("hour")}:${pick("minute")}:${pick("second")}${signed}`;
}

export function hasInventorySheetConfig(env = {}) {
  return Boolean(String(env.INVENTORY_SHEET_ID || "").trim());
}

export function parseServiceAccount(env = {}) {
  const raw = String(env.GOOGLE_SA_KEY_B64 || "").trim();
  if (!raw) return null;
  try {
    const json = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    if (!json?.client_email || !json?.private_key) return null;
    return {
      client_email: String(json.client_email),
      private_key: String(json.private_key).replace(/\\n/g, "\n"),
    };
  } catch {
    return null;
  }
}

export function isSheetConnected(env = {}) {
  return Boolean(hasInventorySheetConfig(env) && parseServiceAccount(env));
}

export function connectionStatus(env = {}) {
  const sheetId = String(env.INVENTORY_SHEET_ID || "").trim();
  const hasKey = Boolean(parseServiceAccount(env));
  const connected = Boolean(sheetId && hasKey);
  return {
    connected,
    sheetConfigured: Boolean(sheetId),
    keyConfigured: hasKey,
    preview: !isLiveInventoryDeploy(env),
    countsTab: countsTabFor(env),
    message: !isLiveInventoryDeploy(env)
      ? (connected
        ? `Test page: submitted counts are written to the ${COUNTS_TEST_TAB} tab, not the live Counts tab.`
        : "Test page: inventory is not connected to the Google Sheet yet. Counts stay here and will not be written to the live Counts tab.")
      : connected
        ? "Counts will be written to the Google Sheet."
        : "Inventory is not connected to the Google Sheet yet. Counts are saved here and can be synced later.",
  };
}

function roundMoney(value) {
  return Math.round(value * 100) / 100;
}

function normHeader(value) {
  return String(value || "").trim().toLowerCase().replace(/[_]+/g, " ").replace(/\s+/g, " ");
}

function headerMap(headers) {
  const map = {};
  const used = new Set();
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const index = headers.findIndex((header, i) => !used.has(i) && aliases.includes(normHeader(header)));
    if (index >= 0) {
      map[field] = index;
      used.add(index);
    }
  }
  return map;
}

function cell(row, index) {
  if (index == null || index < 0) return "";
  const value = row[index];
  return value == null ? "" : String(value).trim();
}

function itemFingerprint(item, occurrence) {
  const cost = item.unit_cost == null ? "" : String(item.unit_cost);
  const base = [item.zone, String(item.item_name || "").trim().toLowerCase(), String(item.unit || "").trim().toLowerCase(), cost].join("|");
  return occurrence > 1 ? `${base}#${occurrence}` : base;
}

function nextSlug(prefix, used, startAt = 1) {
  let n = startAt;
  const taken = new Set(used);
  while (taken.has(`${prefix}-${String(n).padStart(3, "0")}`)) n += 1;
  return { id: `${prefix}-${String(n).padStart(3, "0")}`, next: n + 1 };
}

export function assignItemIds(rawItems, previous = {}) {
  const slugMap = { ...(previous.slugMap || {}) };
  const used = new Set(previous.usedIds || Object.values(slugMap));
  const nextByPrefix = { ...(previous.nextByPrefix || {}) };
  const seen = new Map();
  const items = [];
  for (const raw of rawItems) {
    const zone = zoneId(raw.zone) || String(raw.zone || "").trim().toLowerCase();
    const pack = parsePackSize(raw.pack_size);
    const item = {
      item_id: String(raw.item_id || "").trim(),
      item_name: String(raw.item_name || "").trim(),
      zone,
      unit: String(raw.unit || "").trim(),
      vendor: String(raw.vendor || "").trim(),
      par: raw.par === "" || raw.par == null ? "" : raw.par,
      unit_cost: parseMoney(raw.unit_cost),
      pack_size: pack.blank || pack.error ? "" : pack.value,
    };
    if (!item.item_name) continue;
    const count = (seen.get(itemFingerprint(item, 1).replace(/#\d+$/, "")) || 0) + 1;
    seen.set(itemFingerprint(item, 1).replace(/#\d+$/, ""), count);
    const fp = itemFingerprint(item, count);
    if (!item.item_id) {
      if (slugMap[fp] && !items.some((row) => row.item_id === slugMap[fp])) {
        item.item_id = slugMap[fp];
      } else {
        const prefix = zonePrefix(item.zone);
        const start = nextByPrefix[prefix] || 1;
        const minted = nextSlug(prefix, used, start);
        item.item_id = minted.id;
        nextByPrefix[prefix] = minted.next;
      }
    }
    if (used.has(item.item_id) && !slugMap[fp]) {
      const prefix = zonePrefix(item.zone);
      const minted = nextSlug(prefix, used, nextByPrefix[prefix] || 1);
      item.item_id = minted.id;
      nextByPrefix[prefix] = minted.next;
    }
    used.add(item.item_id);
    slugMap[fp] = item.item_id;
    items.push({ ...item, fingerprint: fp });
  }
  return {
    items: items.map(({ fingerprint, ...item }) => item),
    slugMap,
    usedIds: [...used],
    nextByPrefix,
  };
}

export function parseItemRows(headers, rows) {
  const map = headerMap(headers);
  if (map.item_name == null) return { items: [], error: "The item sheet needs an item name column." };
  const items = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.every((value) => String(value ?? "").trim() === "")) continue;
    items.push({
      item_id: cell(row, map.item_id),
      item_name: cell(row, map.item_name),
      zone: cell(row, map.zone),
      unit: cell(row, map.unit),
      vendor: cell(row, map.vendor),
      par: cell(row, map.par),
      unit_cost: cell(row, map.unit_cost),
      pack_size: cell(row, map.pack_size),
    });
  }
  return { items };
}

export function buildCountRows({ countId, countDate, items, qtys, notes, countedBy, submittedAt, packSizes = {}, itemZones = {}, previousRows = [], needToOrder = {} }) {
  const rows = (items || []).map((item) => {
    const entry = normalizeItemQty(lookupQty(qtys, item.item_id, item.zone));
    const packSize = item.pack_size != null && item.pack_size !== ""
      ? resolveZonePackSize(item, item.zone, packSizes, itemZones)
      : resolveZonePackSize(item, item.zone, packSizes, itemZones);
    const bottleMode = isBottleCountMode(item.count_mode);
    const unit = bottleMode ? "oz" : (String(entry.unit || "").trim() || item.unit || resolveZoneUnit(item, item.zone, itemZones));
    const computed = computePlacementQty({ ...item, pack_size: packSize, unit: item.unit || unit }, entry, packSizes, itemZones);
    const qty = computed.blank || computed.error ? null : computed.qty;
    const note = joinNotes(lookupNote(notes, item.item_id, item.zone), computed.note);
    const home = item.home_zone || item.zone;
    return {
      count_id: countId,
      count_date: countDate,
      zone: item.zone,
      item_id: item.item_id,
      item_name: item.item_name,
      unit,
      qty_counted: qty,
      par: item.par,
      unit_cost: item.unit_cost,
      counted_by: countedBy,
      submitted_at: submittedAt,
      notes: note,
      cases_counted: bottleMode || computed.blank || computed.cases == null ? "" : computed.cases,
      units_counted: bottleMode || computed.blank || computed.units == null ? "" : computed.units,
      pack_size: packSize == null ? "" : packSize,
      home_zone: home,
      open_gross_oz: computed.open_gross_oz ?? "",
      sealed_bottles: computed.full_bottles ?? "",
      empty_bottle_oz: computed.empty_bottle_oz ?? "",
      full_bottle_net_oz: computed.full_bottle_net_oz ?? "",
      computed_oz: computed.blank || computed.oz == null ? "" : computed.oz,
      computed_bottles: computed.blank || computed.bottles == null ? "" : computed.bottles,
      need_to_order: orderFlagValue(needToOrder, item.item_id, item.zone),
    };
  });
  const byItem = new Map();
  for (const row of rows) {
    if (!byItem.has(row.item_id)) byItem.set(row.item_id, []);
    byItem.get(row.item_id).push(row);
  }
  return rows.map((row) => {
    const item = items.find((entry) => entry.item_id === row.item_id && entry.zone === row.zone) || items.find((entry) => entry.item_id === row.item_id);
    const placements = placementsForItem(item || row, itemZones, packSizes);
    const total = totalOnHand({
      item: item || row,
      placements,
      qtys,
      packSizes,
      itemZones,
      previousRows,
    });
    const conversionNote = total.note && total.missing ? total.note : "";
    const isHome = (row.home_zone || row.zone) === row.zone;
    return {
      ...row,
      total_qty: total.blank || total.missing || total.qty == null ? "" : total.qty,
      total_unit: total.unit || "",
      notes: joinNotes(row.notes, conversionNote),
      extended_value: isHome && !isBottleCountMode(item?.count_mode)
        ? (total.missing ? "" : extendedValue(total.blank ? null : total.qty, row.unit_cost))
        : "",
    };
  });
}

function joinNotes(userNote, systemNote) {
  const user = userNote == null ? "" : String(userNote).trim();
  const system = systemNote == null ? "" : String(systemNote).trim();
  if (user && system) return `${user}; ${system}`;
  return user || system;
}

export function columnLetter(index) {
  let n = Number(index);
  if (!Number.isInteger(n) || n < 1) return "A";
  let text = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    text = String.fromCharCode(65 + rem) + text;
    n = Math.floor((n - 1) / 26);
  }
  return text;
}

export function mergeCountsHeader(existingHeader) {
  const header = Array.isArray(existingHeader) && String(existingHeader[0] || "") === "count_id"
    ? existingHeader.map((value) => String(value == null ? "" : value).trim())
    : COUNTS_BASE_HEADERS.slice();
  while (header.length && header[header.length - 1] === "") header.pop();
  const have = new Set(header.map((value) => value.toLowerCase()));
  const next = header.slice();
  for (const col of COUNTS_EXTRA_HEADERS) {
    if (!have.has(col.toLowerCase())) next.push(col);
  }
  return next;
}

function padRow(row, width) {
  const next = Array.isArray(row) ? row.slice() : [];
  while (next.length < width) next.push("");
  return next.slice(0, width);
}

export function upsertCountRows(existingRows, nextRows, countId, options = {}) {
  const header = mergeCountsHeader(options.header);
  const replaceZones = normalizeZoneList(options.replaceZones || []);
  const zoneIndex = header.findIndex((col) => String(col).toLowerCase() === "zone");
  const itemIndex = header.findIndex((col) => String(col).toLowerCase() === "item_id" || String(col).toLowerCase() === "item id");
  const incoming = new Set((nextRows || []).map((row) => `${row.zone || ""}|${row.item_id || ""}`));
  const kept = (existingRows || []).filter((row) => {
    if (String(row?.[0] || "") !== String(countId)) return true;
    const zone = zoneId(row[zoneIndex >= 0 ? zoneIndex : 2]) || String(row[zoneIndex >= 0 ? zoneIndex : 2] || "").trim();
    const itemId = String(row[itemIndex >= 0 ? itemIndex : 3] || "").trim();
    if (incoming.has(`${zone}|${itemId}`)) return false;
    if (!replaceZones.length) return false;
    return !replaceZones.includes(zone);
  }).map((row) => padRow(row, header.length));
  const body = nextRows.map((row) => countRowToSheet(row, header));
  return [header, ...kept, ...body];
}

export function countRowToSheet(row, header = COUNTS_HEADERS) {
  return header.map((key) => {
    const value = row[key];
    if (value == null || value === "") return "";
    return value;
  });
}

function b64url(input) {
  return Buffer.from(input).toString("base64url");
}

let nodeCryptoPromise;
async function loadCrypto() {
  if (globalThis.__ukInventoryCrypto) return globalThis.__ukInventoryCrypto;
  if (!nodeCryptoPromise) {
    nodeCryptoPromise = import("node:crypto").then((mod) => {
      globalThis.__ukInventoryCrypto = mod;
      return mod;
    });
  }
  return nodeCryptoPromise;
}

export async function signServiceAccountJwtAsync(sa, now = new Date()) {
  const crypto = await loadCrypto();
  const iat = Math.floor(now.getTime() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token",
    iat,
    exp: iat + 3600,
  }));
  const signer = crypto.createSign("RSA-SHA256");
  signer.update(`${header}.${claim}`);
  const signature = signer.sign(sa.private_key, "base64url");
  return `${header}.${claim}.${signature}`;
}

async function sheetsFetch(url, { token, method = "GET", body, fetchImpl = fetch }) {
  const response = await fetchImpl(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: { message: "The Google Sheet could not be read." } }; }
  if (!response.ok) {
    const message = data?.error?.message || "The Google Sheet could not be updated.";
    const error = new Error(message);
    error.status = response.status >= 500 ? 502 : 400;
    throw error;
  }
  return data;
}

export function createSheetsClient(env = {}, hooks = {}) {
  const sheetId = String(env.INVENTORY_SHEET_ID || "").trim();
  const sa = parseServiceAccount(env);
  const fetchImpl = hooks.fetchImpl || globalThis.fetch;
  const now = hooks.now || (() => new Date());
  const countsTab = hooks.countsTab || countsTabFor(env);
  const connected = Boolean(sheetId && sa);
  if (!connected) {
    return { connected: false, sheetId: sheetId || "", countsTab, readItems: async () => { throw notConnected(); }, syncCount: async () => { throw notConnected(); } };
  }

  let tokenCache = null;
  async function token() {
    if (hooks.accessToken) return hooks.accessToken;
    if (tokenCache && tokenCache.exp > Date.now() + 30000) return tokenCache.token;
    const jwt = await signServiceAccountJwtAsync(sa, now());
    const response = await fetchImpl("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwt,
      }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.access_token) {
      const error = new Error("Could not connect to the Google Sheet.");
      error.status = 502;
      throw error;
    }
    tokenCache = { token: data.access_token, exp: Date.now() + Math.max(30, Number(data.expires_in) || 3600) * 1000 };
    return tokenCache.token;
  }

  async function api(path, options = {}) {
    const access = await token();
    return sheetsFetch(`https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}${path}`, { token: access, fetchImpl, ...options });
  }

  return {
    connected: true,
    sheetId,
    countsTab,
    async readItems() {
      const meta = await api("?fields=sheets.properties");
      const tabs = (meta.sheets || []).map((sheet) => sheet.properties?.title).filter(Boolean);
      const preferred = tabs.find((title) => /^items$/i.test(title))
        || tabs.find((title) => /item/i.test(title) && !/^counts/i.test(title))
        || tabs[0];
      if (!preferred) return { tab: "", headers: [], rows: [] };
      const values = await api(`/values/${encodeURIComponent(preferred)}?valueRenderOption=UNFORMATTED_VALUE`);
      const table = values.values || [];
      return { tab: preferred, headers: table[0] || [], rows: table.slice(1), tabs };
    },
    async ensureCountsHeaders() {
      const meta = await api("?fields=sheets.properties");
      const tabs = (meta.sheets || []).map((sheet) => sheet.properties?.title).filter(Boolean);
      if (!tabs.some((title) => title === countsTab)) {
        await api(":batchUpdate", {
          method: "POST",
          body: { requests: [{ addSheet: { properties: { title: countsTab } } }] },
        });
        await api(`/values/${encodeURIComponent(`${countsTab}!A1`)}?valueInputOption=RAW`, {
          method: "PUT",
          body: { range: `${countsTab}!A1`, majorDimension: "ROWS", values: [COUNTS_HEADERS] },
        });
        return { ok: true, tab: countsTab, header: COUNTS_HEADERS.slice(), created: true, added: COUNTS_HEADERS.slice() };
      }
      const existing = await api(`/values/${encodeURIComponent(`${countsTab}!1:1`)}?valueRenderOption=UNFORMATTED_VALUE`);
      const current = existing.values?.[0] || [];
      const header = mergeCountsHeader(current);
      const added = header.filter((col, index) => index >= current.length || String(current[index] || "").trim() !== col);
      if (added.length && header.length > current.length) {
        const start = current.length + 1;
        const range = `${countsTab}!${columnLetter(start)}1:${columnLetter(header.length)}1`;
        await api(`/values/${encodeURIComponent(range)}?valueInputOption=RAW`, {
          method: "PUT",
          body: { range, majorDimension: "ROWS", values: [header.slice(current.length)] },
        });
      }
      return { ok: true, tab: countsTab, header, created: false, added: header.slice(current.length) };
    },
    async syncCount(count) {
      const ensured = await this.ensureCountsHeaders();
      const lastCol = columnLetter(Math.max(ensured.header.length, 26));
      const existing = await api(`/values/${encodeURIComponent(`${countsTab}!A:${lastCol}`)}?valueRenderOption=UNFORMATTED_VALUE`);
      const table = existing.values || [];
      const header = mergeCountsHeader(table[0] && table[0][0] === "count_id" ? table[0] : ensured.header);
      const data = table[0] && table[0][0] === "count_id" ? table.slice(1) : table.filter((row) => row.some((cell) => String(cell ?? "").trim()));
      const next = upsertCountRows(data, count.rows, count.count_id, {
        header,
        replaceZones: count.replaceZones,
      });
      const width = header.length;
      const col = columnLetter(width);
      const range = `${countsTab}!A1:${col}${Math.max(next.length, table.length, 1)}`;
      const blank = Array.from({ length: width }, () => "");
      const padded = next.length < table.length
        ? [...next, ...Array.from({ length: table.length - next.length }, () => blank)]
        : next;
      await api(`/values/${encodeURIComponent(range)}?valueInputOption=RAW`, {
        method: "PUT",
        body: { range, majorDimension: "ROWS", values: padded },
      });
      return { ok: true, tab: countsTab, header };
    },
  };
}

function notConnected() {
  const error = new Error("Inventory is not connected to the Google Sheet yet.");
  error.status = 409;
  error.code = "sheet_not_connected";
  return error;
}

export function sheetRowBlank(value) {
  return value == null ? "" : value;
}

async function updateInventoryJson(store, key, mutator) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const current = await store.getWithEtag(key);
    const draft = current ? structuredClone(current.data) : null;
    const next = await mutator(draft);
    if (next === undefined) return draft;
    const result = await store.compareAndSet(key, next, current ? current.etag : undefined);
    if (result.modified) return next;
  }
  const error = new Error("Someone else saved at the same time. Try again.");
  error.status = 409;
  throw error;
}

function clone(value) {
  return value == null ? value : structuredClone(value);
}

export async function loadItemCache(store) {
  return (await store.get(INVENTORY_KEYS.items)) || { items: [], slugMap: {}, usedIds: [], nextByPrefix: {}, refreshedAt: null };
}

export async function refreshItemsFromSheet(store, sheets, now = new Date()) {
  if (!sheets?.connected) {
    const error = new Error("Inventory is not connected to the Google Sheet yet.");
    error.status = 409;
    error.code = "sheet_not_connected";
    throw error;
  }
  const table = await sheets.readItems();
  const parsed = parseItemRows(table.headers || [], table.rows || []);
  if (parsed.error) {
    const error = new Error(parsed.error);
    error.status = 400;
    throw error;
  }
  const previous = await loadItemCache(store);
  const assigned = assignItemIds(parsed.items, previous);
  const next = {
    ...assigned,
    refreshedAt: now.toISOString(),
    sourceTab: table.tab || "",
  };
  await store.set(INVENTORY_KEYS.items, next);
  return next;
}

export async function loadPackSizes(store) {
  const doc = (await store.get(INVENTORY_KEYS.packsizes)) || { sizes: {} };
  if (doc.sizes && typeof doc.sizes === "object") return doc.sizes;
  if (doc && typeof doc === "object" && !Array.isArray(doc)) {
    const { updatedAt, updatedBy, sizes, ...rest } = doc;
    return sizes && typeof sizes === "object" ? sizes : rest;
  }
  return {};
}

export async function savePackSize(store, { itemId, packSize, unit, person, now }) {
  const id = String(itemId || "").trim();
  if (!id) {
    const error = new Error("Choose an item to set a pack size.");
    error.status = 400;
    throw error;
  }
  const parsed = parsePackSize(packSize);
  if (parsed.error) {
    const error = new Error(parsed.error);
    error.status = 400;
    throw error;
  }
  const packUnit = normalizeUnitLabel(String(unit || "").trim().slice(0, UNIT_MAX_LENGTH));
  return updateInventoryJson(store, INVENTORY_KEYS.packsizes, (draft) => {
    const sizes = { ...(draft?.sizes || {}) };
    if (parsed.blank) delete sizes[id];
    else sizes[id] = packUnit ? { pack_size: parsed.value, unit: packUnit } : parsed.value;
    return {
      sizes,
      updatedAt: now.toISOString(),
      updatedBy: { id: person.id, name: person.name },
    };
  });
}

export async function loadHiddenItems(store) {
  const doc = (await store.get(INVENTORY_KEYS.hidden)) || { items: {} };
  return doc.items && typeof doc.items === "object" ? doc.items : {};
}

export function isItemHidden(hidden, itemId) {
  const entry = hidden?.[itemId];
  if (!entry) return false;
  if (entry === true) return true;
  return entry.hidden !== false;
}

export async function setItemHidden(store, { itemId, hidden, person, now }) {
  const id = String(itemId || "").trim();
  if (!id) {
    const error = new Error("Choose an item to hide or unhide.");
    error.status = 400;
    throw error;
  }
  return updateInventoryJson(store, INVENTORY_KEYS.hidden, (draft) => {
    const items = { ...(draft?.items || {}) };
    if (hidden) {
      items[id] = {
        hidden: true,
        hiddenAt: now.toISOString(),
        hiddenBy: { id: person.id, name: person.name },
      };
    } else {
      delete items[id];
    }
    return {
      items,
      updatedAt: now.toISOString(),
      updatedBy: { id: person.id, name: person.name },
    };
  });
}

export async function loadDraft(store, countId) {
  return (await store.get(INVENTORY_KEYS.draft(countId))) || null;
}

export async function saveDraft(store, { countId, countDate, qtys, notes, person, now, allowedItemIds }) {
  const existing = (await loadDraft(store, countId)) || { qtys: {}, notes: {} };
  const cleanQtys = validateQtys(qtys);
  const cleanNotes = notes && typeof notes === "object" ? notes : {};
  const allowed = allowedItemIds ? new Set(allowedItemIds) : null;
  if (allowed) {
    for (const key of [...Object.keys(cleanQtys), ...Object.keys(cleanNotes)]) {
      const parsed = parseQtyKey(key);
      const ok = allowed.has(key) || allowed.has(parsed.itemId) || (parsed.zone && allowed.has(qtyKey(parsed.itemId, parsed.zone)));
      if (!ok) {
        const error = new Error("That count includes an area this person cannot access.");
        error.status = 403;
        throw error;
      }
    }
  }
  const next = {
    count_id: countId,
    count_date: countDate || countId,
    qtys: { ...(existing.qtys || {}), ...cleanQtys },
    notes: { ...(existing.notes || {}), ...cleanNotes },
    updatedAt: now.toISOString(),
    updatedBy: { id: person.id, name: person.name },
  };
  await store.set(INVENTORY_KEYS.draft(countId), next);
  return next;
}

export async function loadCount(store, countId) {
  return (await store.get(INVENTORY_KEYS.count(countId))) || null;
}

export async function loadIndex(store) {
  return (await store.get(INVENTORY_KEYS.index)) || { counts: [] };
}

async function writeIndexEntry(store, entry) {
  return updateInventoryJson(store, INVENTORY_KEYS.index, (draft) => {
    const counts = draft?.counts ? draft.counts.slice() : [];
    const index = counts.findIndex((row) => row.count_id === entry.count_id);
    if (index >= 0) counts[index] = { ...counts[index], ...entry };
    else counts.push(entry);
    counts.sort((a, b) => String(b.count_id).localeCompare(String(a.count_id)));
    return { counts };
  });
}

function validateQtys(qtys = {}) {
  const clean = {};
  for (const [itemId, value] of Object.entries(qtys || {})) {
    const entry = normalizeItemQty(value);
    const parsedCases = parseQuantity(entry.cases);
    const parsedUnits = parseQuantity(entry.units);
    const parsedGross = parseQuantity(entry.open_gross_oz);
    const parsedSealed = parseQuantity(entry.full_bottles);
    const qtyError = parsedCases.error || parsedUnits.error || parsedGross.error || parsedSealed.error;
    if (qtyError) {
      const error = new Error(`Check the quantity for ${itemId}. ${qtyError}`);
      error.status = 400;
      throw error;
    }
    const cleanEntry = {
      cases: parsedCases.blank ? "" : parsedCases.text,
      units: parsedUnits.blank ? "" : parsedUnits.text,
    };
    if (!parsedGross.blank || !parsedSealed.blank) {
      cleanEntry.open_gross_oz = parsedGross.blank ? "" : parsedGross.text;
      cleanEntry.full_bottles = parsedSealed.blank ? "" : parsedSealed.text;
    }
    const unit = String(entry.unit || "").trim();
    if (unit) cleanEntry.unit = normalizeUnitLabel(unit) || unit;
    clean[itemId] = cleanEntry;
  }
  return clean;
}

function denyZoneAccess() {
  const error = new Error("That count includes an area this person cannot access.");
  error.status = 403;
  throw error;
}

export async function submitInventoryCount(store, sheets, {
  countId,
  countDate,
  items,
  qtys,
  notes,
  person,
  now,
  env,
  zones,
  packSizes = {},
  hidden = {},
  itemZones = {},
}) {
  const allowedZones = inventoryZonesFor(person);
  const submitZones = normalizeZoneList(zones?.length ? zones : allowedZones);
  if (!submitZones.length || submitZones.some((zone) => !allowedZones.includes(zone))) denyZoneAccess();
  const visibleItems = items.filter((item) => !isItemHidden(hidden, item.item_id));
  const placements = visibleItems.flatMap((item) => placementsForItem(item, itemZones, packSizes));
  const zoneItems = placements.filter((item) => submitZones.includes(item.zone));
  const cleanQtys = validateQtys(qtys);
  const cleanNotes = notes && typeof notes === "object" ? notes : {};
  for (const key of [...Object.keys(cleanQtys), ...Object.keys(cleanNotes)]) {
    const parsed = parseQtyKey(key);
    const entry = cleanQtys[key];
    const note = cleanNotes[key];
    const emptyQty = !entry || (entry.cases === "" && entry.units === "");
    const emptyNote = note == null || String(note).trim() === "";
    if (emptyQty && emptyNote) continue;
    const zone = parsed.zone || visibleItems.find((row) => row.item_id === parsed.itemId)?.zone;
    const place = placements.find((row) => row.item_id === parsed.itemId && row.zone === zone);
    if (!place || !submitZones.includes(place.zone) || isItemHidden(hidden, parsed.itemId)) denyZoneAccess();
  }
  const submittedAt = denverOffsetIso(now);
  const previous = await loadCount(store, countId);
  const replaced = (previous?.rows || []).some((row) => submitZones.includes(row.zone));
  const previousRows = (previous?.rows || []).filter((row) => !submitZones.includes(row.zone) && !isItemHidden(hidden, row.item_id));
  const orderFlags = await loadOrderFlags(store);
  const nextRows = buildCountRows({
    countId,
    countDate: countDate || countId,
    items: zoneItems,
    qtys: cleanQtys,
    notes: cleanNotes,
    countedBy: person.name,
    submittedAt,
    packSizes,
    itemZones,
    previousRows,
    needToOrder: orderFlags,
  });
  const submittedIds = new Set(nextRows.map((row) => row.item_id));
  const kept = previousRows.map((row) => {
    if (!submittedIds.has(row.item_id)) return row;
    const item = visibleItems.find((entry) => entry.item_id === row.item_id);
    const total = totalOnHand({
      item,
      placements: placementsForItem(item || row, itemZones, packSizes),
      qtys: cleanQtys,
      packSizes,
      itemZones,
      previousRows,
    });
    const isHome = (row.home_zone || item?.home_zone || item?.zone) === row.zone;
    return {
      ...row,
      total_qty: total.blank || total.missing || total.qty == null ? "" : total.qty,
      total_unit: total.unit || row.total_unit || "",
      notes: joinNotes(String(row.notes || "").replace(/\s*Conversion missing:[^.]+\.\s*Zone counts were saved, but the total was left blank\./g, "").trim(), total.missing ? total.note : ""),
      extended_value: isHome ? (total.missing ? "" : extendedValue(total.blank ? null : total.qty, row.unit_cost)) : "",
    };
  });
  const rows = [...kept, ...nextRows];
  const record = {
    count_id: countId,
    count_date: countDate || countId,
    rows,
    replaceZones: submitZones,
    counted_by: person.name,
    counted_by_id: person.id,
    submitted_at: submittedAt,
    sheetSync: { status: "pending", syncedAt: null, error: null },
  };
  if (sheets?.connected) {
    try {
      await sheets.syncCount(record);
      record.sheetSync = { status: "synced", syncedAt: now.toISOString(), error: null };
    } catch (error) {
      record.sheetSync = {
        status: "error",
        syncedAt: null,
        error: error.code === "sheet_not_connected"
          ? "Inventory is not connected to the Google Sheet yet."
          : "The count was saved here, but it could not be written to the Google Sheet yet.",
      };
    }
  } else {
    record.sheetSync = {
      status: "pending",
      syncedAt: null,
      error: null,
    };
  }
  await store.set(INVENTORY_KEYS.count(countId), record);
  const existingDraft = (await loadDraft(store, countId)) || { qtys: {}, notes: {} };
  await store.set(INVENTORY_KEYS.draft(countId), {
    count_id: countId,
    count_date: countDate || countId,
    qtys: { ...(existingDraft.qtys || {}), ...cleanQtys },
    notes: { ...(existingDraft.notes || {}), ...cleanNotes },
    updatedAt: now.toISOString(),
    updatedBy: { id: person.id, name: person.name },
    submittedAt,
  });
  await writeIndexEntry(store, {
    count_id: countId,
    count_date: record.count_date,
    counted_by: person.name,
    submitted_at: submittedAt,
    sheetSync: record.sheetSync,
  });
  return { record, replaced, connection: connectionStatus(env) };
}

export async function syncInventoryCount(store, sheets, countId) {
  if (!sheets?.connected) {
    const error = new Error("Inventory is not connected to the Google Sheet yet.");
    error.status = 409;
    error.code = "sheet_not_connected";
    throw error;
  }
  const record = await loadCount(store, countId);
  if (!record) {
    const error = new Error("That count was not found.");
    error.status = 404;
    throw error;
  }
  await sheets.syncCount(record);
  const sheetSync = { status: "synced", syncedAt: new Date().toISOString(), error: null };
  const next = { ...record, sheetSync };
  await store.set(INVENTORY_KEYS.count(countId), next);
  await writeIndexEntry(store, {
    count_id: countId,
    count_date: next.count_date,
    counted_by: next.counted_by,
    submitted_at: next.submitted_at,
    sheetSync,
  });
  return next;
}

export async function syncPendingCounts(store, sheets) {
  const index = await loadIndex(store);
  const pending = (index.counts || []).filter((row) => row.sheetSync?.status !== "synced");
  const results = [];
  for (const entry of pending) {
    try {
      const record = await syncInventoryCount(store, sheets, entry.count_id);
      results.push({ count_id: entry.count_id, ok: true, sheetSync: record.sheetSync });
    } catch (error) {
      results.push({ count_id: entry.count_id, ok: false, error: error.message });
    }
  }
  return { attempted: pending.length, results };
}

export function decorateItems(items, packSizes = {}, itemZones = {}) {
  return (items || []).flatMap((item) => {
    const sheetZone = item.sheet_zone || item.zone;
    const placements = placementsForItem({ ...item, sheet_zone: sheetZone, zone: sheetZone }, itemZones, packSizes);
    return (placements.length ? placements : [{
      ...item,
      home_zone: item.zone,
      also_count: false,
      also_in: [],
      pack_size: resolvePackSize(item, packSizes),
      pack_unit: resolvePackUnit(item, packSizes),
    }]).map((place) => ({
      ...place,
      pack_label: packSizeLabel(place.pack_size, place.pack_unit),
      unit_label: place.unit_label || place.pack_unit || unitBoxLabel(place.unit),
      show_cases: place.pack_size != null,
    }));
  });
}

export function presentItems(cache, options = {}) {
  const packSizes = options.packSizes || {};
  const itemZones = options.itemZones || {};
  const hiddenMap = options.hidden || {};
  const allowedZones = options.allowedZones ? normalizeZoneList(options.allowedZones) : null;
  const includeHidden = options.includeHidden === true;
  const decorated = decorateItems(cache?.items || [], packSizes, itemZones);
  const visible = [];
  const hiddenItems = [];
  for (const item of decorated) {
    if (isItemHidden(hiddenMap, item.item_id)) hiddenItems.push({ ...item, hidden: true });
    else visible.push({ ...item, hidden: false });
  }
  const listed = includeHidden ? [...visible, ...hiddenItems] : visible;
  const byZone = {};
  for (const zone of INVENTORY_ZONES) byZone[zone.id] = [];
  const other = [];
  for (const item of listed) {
    if (byZone[item.zone]) {
      if (!allowedZones || allowedZones.includes(item.zone)) byZone[item.zone].push(item);
    } else if (!allowedZones) {
      other.push(item);
    }
  }
  const zoneList = allowedZones
    ? INVENTORY_ZONES.filter((zone) => allowedZones.includes(zone.id))
    : INVENTORY_ZONES;
  const zones = zoneList.map((zone) => ({
    id: zone.id,
    label: zone.label,
    items: (byZone[zone.id] || []).filter((item) => !item.hidden),
  }));
  if (!allowedZones && other.length) {
    zones.push({
      id: "other",
      label: "Other",
      items: other.filter((item) => !item.hidden),
    });
  }
  const shown = zones.flatMap((zone) => zone.items);
  const hiddenForView = includeHidden
    ? hiddenItems.filter((item) => !allowedZones || allowedZones.includes(item.zone) || !INVENTORY_ZONE_IDS.includes(item.zone))
    : [];
  return {
    items: shown,
    zones,
    hiddenItems: hiddenForView,
    refreshedAt: cache?.refreshedAt || null,
    count: shown.length,
  };
}


export function denverDateTimeLabel(iso, timeZone = TIME_ZONE) {
  if (!iso) return "";
  const date = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function vendorLabel(value) {
  const text = String(value || "").trim();
  return text || "No vendor";
}

export function orderFlagKey(itemId, zone) {
  return qtyKey(itemId, zone);
}

export function orderFlagValue(needToOrder, itemId, zone) {
  if (!needToOrder) return "";
  const key = qtyKey(itemId, zone);
  const entry = needToOrder instanceof Set
    ? (needToOrder.has(key) || needToOrder.has(itemId))
    : (needToOrder[key] ?? needToOrder[itemId]);
  if (!entry) return "";
  if (entry === true || entry === "yes" || entry === "true") return "yes";
  if (typeof entry === "object" && entry.needed === false) return "";
  return "yes";
}

export async function loadOrderFlags(store) {
  const doc = (await store.get(INVENTORY_KEYS.orders)) || { items: {} };
  return doc.items && typeof doc.items === "object" ? doc.items : {};
}

export function presentOrderList(flags, options = {}) {
  const allowedZones = options.allowedZones ? normalizeZoneList(options.allowedZones) : null;
  const itemsById = new Map((options.items || []).map((item) => [item.item_id, item]));
  const rows = [];
  for (const [key, flag] of Object.entries(flags || {})) {
    if (!flag || flag.needed === false) continue;
    const parsed = parseQtyKey(key);
    const itemId = flag.item_id || parsed.itemId;
    const zone = zoneId(flag.zone || parsed.zone) || String(flag.zone || parsed.zone || "").trim();
    if (!itemId || !zone) continue;
    if (allowedZones && !allowedZones.includes(zone)) continue;
    const item = itemsById.get(itemId);
    const flaggedAt = flag.flagged_at || "";
    rows.push({
      key: qtyKey(itemId, zone),
      item_id: itemId,
      item_name: item?.item_name || flag.item_name || itemId,
      vendor: String(item?.vendor || flag.vendor || "").trim(),
      vendor_label: vendorLabel(item?.vendor || flag.vendor),
      zone,
      zone_label: zoneLabel(zone) || zone,
      unit: item?.unit || flag.unit || "",
      flagged_by: flag.flagged_by?.name || (typeof flag.flagged_by === "string" ? flag.flagged_by : "") || "",
      flagged_by_id: flag.flagged_by?.id || "",
      flagged_at: flaggedAt,
      flagged_at_label: flaggedAt ? denverDateTimeLabel(flaggedAt) : "",
    });
  }
  const vendorMap = new Map();
  for (const row of rows) {
    const vendor = row.vendor_label;
    if (!vendorMap.has(vendor)) vendorMap.set(vendor, []);
    vendorMap.get(vendor).push(row);
  }
  const vendors = [...vendorMap.keys()].sort((a, b) => {
    if (a === "No vendor") return 1;
    if (b === "No vendor") return -1;
    return a.localeCompare(b);
  });
  const zoneRank = (id) => {
    const index = INVENTORY_ZONE_IDS.indexOf(id);
    return index === -1 ? 99 : index;
  };
  return {
    count: rows.length,
    vendors: vendors.map((vendor) => {
      const list = vendorMap.get(vendor) || [];
      const zones = [...new Set(list.map((row) => row.zone))].sort((a, b) => zoneRank(a) - zoneRank(b) || a.localeCompare(b));
      return {
        vendor,
        zones: zones.map((zone) => ({
          zone,
          zone_label: list.find((row) => row.zone === zone)?.zone_label || zone,
          items: list.filter((row) => row.zone === zone).sort((a, b) => a.item_name.localeCompare(b.item_name) || a.item_id.localeCompare(b.item_id)),
        })),
      };
    }),
  };
}

export function needToOrderMap(flags, allowedZones = null) {
  const allowed = allowedZones ? new Set(normalizeZoneList(allowedZones)) : null;
  const map = {};
  for (const [key, flag] of Object.entries(flags || {})) {
    if (!flag || flag.needed === false) continue;
    const parsed = parseQtyKey(key);
    const zone = zoneId(flag.zone || parsed.zone) || String(flag.zone || parsed.zone || "").trim();
    if (allowed && !allowed.has(zone)) continue;
    map[key] = {
      flagged_by: flag.flagged_by?.name || (typeof flag.flagged_by === "string" ? flag.flagged_by : "") || "",
      flagged_at: flag.flagged_at || "",
    };
  }
  return map;
}

export async function setOrderFlag(store, { itemId, zone, needed, person, now, item }) {
  const id = String(itemId || "").trim();
  const z = zoneId(zone) || String(zone || "").trim();
  if (!id || !z) {
    const error = new Error("Choose an item and area to flag.");
    error.status = 400;
    throw error;
  }
  const key = qtyKey(id, z);
  return updateInventoryJson(store, INVENTORY_KEYS.orders, (draft) => {
    const items = { ...(draft?.items || {}) };
    if (!needed) {
      if (!items[key]) return undefined;
      delete items[key];
    } else {
      items[key] = {
        item_id: id,
        zone: z,
        item_name: item?.item_name || items[key]?.item_name || "",
        vendor: item?.vendor || items[key]?.vendor || "",
        unit: item?.unit || items[key]?.unit || "",
        needed: true,
        flagged_by: { id: person.id, name: person.name },
        flagged_at: now.toISOString(),
      };
    }
    return {
      items,
      updatedAt: now.toISOString(),
      updatedBy: { id: person.id, name: person.name },
    };
  });
}

export async function clearOrderFlags(store, { keys, person, now }) {
  const list = Array.isArray(keys) ? [...new Set(keys.map((key) => String(key || "").trim()).filter(Boolean))] : [];
  if (!list.length) {
    const error = new Error("Choose an item to mark ordered.");
    error.status = 400;
    throw error;
  }
  return updateInventoryJson(store, INVENTORY_KEYS.orders, (draft) => {
    const items = { ...(draft?.items || {}) };
    let changed = false;
    for (const key of list) {
      if (items[key]) {
        delete items[key];
        changed = true;
      }
    }
    if (!changed) return undefined;
    return {
      items,
      updatedAt: now.toISOString(),
      updatedBy: { id: person.id, name: person.name },
    };
  });
}
