import assert from "node:assert/strict";
import test from "node:test";

import {
  assignItemIds,
  buildCountRows,
  canInventory,
  computeQtyCounted,
  decorateItems,
  connectionStatus,
  COUNTS_HEADERS,
  denverOffsetIso,
  extendedValue,
  conversionFactor,
  computeOpenBottleOnHand,
  countsTabFor,
  extractUnitName,
  inventoryStoreKey,
  inventoryZonesFor,
  isLiveInventoryDeploy,
  mergeCountsHeader,
  mergeInventoryUnits,
  STANDARD_INVENTORY_UNITS,
  normalizeItemQty,
  normalizeUnitLabel,
  parseItemRows,
  parseNewInventoryUnit,
  parseQuantity,
  placementsForItem,
  presentItems,
  presentOrderList,
  totalOnHand,
  upsertCountRows,
  wrapInventoryStore,
  zoneId,
} from "../netlify/functions/lib/inventory.mjs";
import { createMemoryStore, handleStaffRequest } from "../netlify/functions/lib/staff-portal.mjs";

const SUNDAY = new Date("2026-11-22T18:05:00.000Z");

function harness(overrides = {}) {
  const store = overrides.store || createMemoryStore();
  const clock = { time: overrides.now ? new Date(overrides.now) : new Date(SUNDAY) };
  const env = {
    UK_STAFF_SETUP_SECRET: "test-setup-secret",
    UK_STAFF_PIN_PEPPER: "test-pepper-value",
    UK_STAFF_SESSION_SECRET: "test-session-secret",
    CONTEXT: "production",
    UK_INVENTORY_LIVE: "1",
    ...overrides.env,
  };
  const call = (options = {}) => handleStaffRequest({
    store,
    env,
    sheets: Object.prototype.hasOwnProperty.call(overrides, "sheets") ? overrides.sheets : undefined,
    now: () => clock.time,
    method: options.method || "POST",
    headers: options.headers || {},
    query: options.query || {},
    body: options.body || {},
    ip: options.ip || "203.0.113.8",
  });
  return { store, clock, env, call };
}

async function body(response) {
  return { status: response.statusCode, json: JSON.parse(response.body), headers: response.headers };
}

function auth(token) {
  return { authorization: `Bearer ${token}` };
}

async function bootstrap(call) {
  const response = await body(await call({
    body: { action: "bootstrap", setupSecret: "test-setup-secret", name: "Avery Cole", pin: "9753" },
  }));
  assert.equal(response.status, 200);
  return response.json;
}

test("zone names from the master sheet map onto the count tabs", () => {
  assert.equal(zoneId("Walk-in"), "walk-in");
  assert.equal(zoneId("Dry storage"), "dry storage");
  assert.equal(zoneId("Bar/Coffee"), "bar-coffee");
  assert.equal(zoneId("freezer"), "freezer");
  assert.equal(zoneId("Top of Walk-in"), "top of walk-in");
  assert.equal(zoneId("top of the walk-in"), "top of walk-in");
  assert.equal(zoneId("Top of deep freeze"), "top of walk-in");
  assert.equal(zoneId("top of the deep freeze"), "top of walk-in");
  assert.equal(zoneId("Kitchen"), "kitchen");
  assert.equal(zoneId("Kitchen fridge"), "kitchen");
  assert.equal(zoneId("Kitchen freezer"), "kitchen");
  assert.equal(zoneId("line fridge"), "kitchen");
});

test("item rows accept the current Items tab headers and assign stable slugs", () => {
  const parsed = parseItemRows(
    ["Item", "Zone", "Count unit", "Par", "Latest unit cost", "Vendor", "Notes"],
    [
      ["Fusilli 8oz", "Dry storage", "pkg", "", "$2.79", "Amazon", "note"],
      ["Mozz blend", "Walk-in", "CS (4/5 LB)", "", "$40.73", "Sysco", ""],
      ["Mozz blend", "Walk-in", "CS (4/5 LB)", "", "$40.73", "Sysco", "dup"],
    ],
  );
  const first = assignItemIds(parsed.items);
  assert.equal(first.items[0].item_id, "DS-001");
  assert.equal(first.items[0].zone, "dry storage");
  assert.equal(first.items[0].unit, "pkg");
  assert.equal(first.items[0].vendor, "Amazon");
  assert.equal(first.items[0].unit_cost, 2.79);
  assert.equal(first.items[1].item_id, "WI-001");
  assert.equal(first.items[2].item_id, "WI-002");
  const again = assignItemIds(parsed.items, first);
  assert.deepEqual(again.items.map((item) => item.item_id), ["DS-001", "WI-001", "WI-002"]);
  const grown = assignItemIds([
    ...parsed.items,
    { item_name: "Peas", zone: "freezer", unit: "bag", unit_cost: "3.50" },
  ], first);
  assert.equal(grown.items[3].item_id, "FZ-001");
  assert.ok(!grown.usedIds.includes("DS-002"));
});

test("blank quantities stay blank and zero is a real count", () => {
  assert.equal(parseQuantity("").blank, true);
  assert.equal(parseQuantity("").value, null);
  assert.equal(parseQuantity(0).value, 0);
  assert.equal(parseQuantity("1/2").value, 0.5);
  assert.equal(parseQuantity("0.5").value, 0.5);
  assert.equal(parseQuantity("1 1/2").value, 1.5);
  assert.equal(extendedValue(null, 2.5), null);
  assert.equal(extendedValue(0, 2.5), 0);
  assert.equal(extendedValue(2, 1.25), 2.5);
  const rows = buildCountRows({
    countId: "2026-11-22",
    countDate: "2026-11-22",
    items: [
      { item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "gal", par: "2", unit_cost: 4 },
      { item_id: "WI-002", item_name: "Cream", zone: "walk-in", unit: "qt", par: "", unit_cost: 3 },
    ],
    qtys: { "WI-001": "", "WI-002": "0" },
    notes: {},
    countedBy: "Avery Cole",
    submittedAt: "2026-11-22T11:05:00-07:00",
  });
  assert.equal(rows[0].qty_counted, null);
  assert.equal(rows[0].extended_value, null);
  assert.equal(rows[1].qty_counted, 0);
  assert.equal(rows[1].extended_value, 0);
});

test("resubmitting a count replaces sheet rows for the same count and item", () => {
  const first = upsertCountRows([], [
    { count_id: "2026-11-22", count_date: "2026-11-22", zone: "walk-in", item_id: "WI-001", item_name: "Milk", unit: "gal", qty_counted: 1, par: 2, unit_cost: 4, extended_value: 4, counted_by: "Avery Cole", submitted_at: "2026-11-22T11:05:00-07:00", notes: "" },
  ], "2026-11-22");
  const second = upsertCountRows(first.slice(1), [
    { count_id: "2026-11-22", count_date: "2026-11-22", zone: "walk-in", item_id: "WI-001", item_name: "Milk", unit: "gal", qty_counted: 3, par: 2, unit_cost: 4, extended_value: 12, counted_by: "Avery Cole", submitted_at: "2026-11-22T12:00:00-07:00", notes: "" },
  ], "2026-11-22");
  const milk = second.filter((row) => row[0] === "2026-11-22" && row[3] === "WI-001");
  assert.equal(milk.length, 1);
  assert.equal(milk[0][6], 3);
  assert.equal(milk[0][9], 12);
});

test("submitted_at uses a Denver ISO offset", () => {
  const iso = denverOffsetIso(SUNDAY);
  assert.match(iso, /^2026-11-22T11:05:00-07:00$/);
});

test("inventory permission defaults off and can be turned on per person", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  assert.equal(manager.person.inventoryCount, true);
  assert.deepEqual(manager.person.inventoryZones, ["walk-in", "top of walk-in", "freezer", "dry storage", "kitchen", "bar-coffee"]);
  const created = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Luis Ortiz", pin: "2580" },
  }));
  assert.equal(created.status, 200);
  const luis = created.json.employees.find((person) => person.name === "Luis Ortiz");
  assert.equal(luis.inventoryCount, false);
  const login = await body(await call({ body: { action: "login", pin: "2580" } }));
  assert.equal(login.json.person.inventoryCount, false);
  const denied = await body(await call({
    headers: auth(login.json.token),
    body: { action: "inventory-draft", qtys: {} },
  }));
  assert.equal(denied.status, 403);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", id: luis.id, name: "Luis Ortiz", inventoryCount: true, active: true },
  }));
  assert.equal(saved.json.employees.find((person) => person.id === luis.id).inventoryCount, true);
  const again = await body(await call({ body: { action: "login", pin: "2580" } }));
  assert.equal(again.json.person.inventoryCount, true);
  assert.equal(canInventory(again.json.person), true);
});

test("without a service-account key, a count still saves to blobs and can be replaced", async () => {
  const store = createMemoryStore();
  const { call } = harness({
    store,
    env: { INVENTORY_SHEET_ID: "19nMvaHdyp34-rWI6KAm-FgyWtJkxuojWmsTXDGYKjhE" },
  });
  const manager = await bootstrap(call);
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Luis Ortiz", pin: "2580", inventoryCount: true },
  }));
  // Seed a cached item list as if a previous refresh had run.
  await store.set("inventory/items", {
    items: [
      { item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "gal", par: "2", unit_cost: 4 },
      { item_id: "DS-001", item_name: "Flour", zone: "dry storage", unit: "bag", par: "", unit_cost: 8 },
    ],
    slugMap: {},
    usedIds: ["WI-001", "DS-001"],
    nextByPrefix: { WI: 2, DS: 2 },
    refreshedAt: SUNDAY.toISOString(),
  });
  const staff = await body(await call({ body: { action: "login", pin: "2580" } }));
  const headers = auth(staff.json.token);
  const page = await body(await call({ method: "GET", query: { action: "inventory", refresh: "1" }, headers }));
  assert.equal(page.status, 200);
  assert.equal(page.json.connection.connected, false);
  assert.match(page.json.connection.message, /not connected/i);
  assert.equal(page.json.itemCount, 2);

  const draft = await body(await call({ headers, body: { action: "inventory-draft", qtys: { "WI-001": "1.5", "DS-001": "" } } }));
  assert.equal(draft.status, 200);
  assert.deepEqual(draft.json.draft.qtys["WI-001"], { cases: "", units: "1.5" });

  const first = await body(await call({ headers, body: { action: "inventory-submit", qtys: { "WI-001": "1.5", "DS-001": "" } } }));
  assert.equal(first.status, 200);
  assert.equal(first.json.replaced, false);
  assert.equal(first.json.count.sheetSync.status, "pending");
  assert.match(first.json.message, /not connected/i);

  const saved = await store.get("inventory/counts/2026-11-22");
  const milk = saved.rows.find((row) => row.item_id === "WI-001");
  const flour = saved.rows.find((row) => row.item_id === "DS-001");
  assert.equal(milk.qty_counted, 1.5);
  assert.equal(milk.extended_value, 6);
  assert.equal(flour.qty_counted, null);
  assert.equal(flour.extended_value, null);
  assert.equal(flour.counted_by, "Luis Ortiz");
  assert.match(saved.submitted_at, /-07:00$/);

  const second = await body(await call({ headers, body: { action: "inventory-submit", qtys: { "WI-001": "2", "DS-001": "0" } } }));
  assert.equal(second.status, 200);
  assert.equal(second.json.replaced, true);
  const again = await store.get("inventory/counts/2026-11-22");
  assert.equal(again.rows.filter((row) => row.item_id === "WI-001").length, 1);
  assert.equal(again.rows.find((row) => row.item_id === "WI-001").qty_counted, 2);
  assert.equal(again.rows.find((row) => row.item_id === "DS-001").qty_counted, 0);
  assert.equal(again.rows.find((row) => row.item_id === "DS-001").extended_value, 0);
});

test("a manager can sync a saved count through a sheets client without duplicating rows", async () => {
  const store = createMemoryStore();
  const sheet = { counts: [] };
  const sheets = {
    connected: true,
    async readItems() {
      return {
        tab: "Items",
        headers: ["Item", "Zone", "Count unit", "Par", "Latest unit cost"],
        rows: [["Milk", "Walk-in", "gal", "2", "4"]],
      };
    },
    async syncCount(record) {
      const existing = sheet.counts[0]?.[0] === "count_id" ? sheet.counts.slice(1) : sheet.counts;
      sheet.counts = upsertCountRows(existing, record.rows, record.count_id);
    },
  };
  const { call } = harness({
    store,
    sheets,
    env: { INVENTORY_SHEET_ID: "sheet-id", GOOGLE_SA_KEY_B64: "e30=" },
  });
  // e30= is "{}" and is not a valid SA; connection uses the injected sheets client.
  const manager = await bootstrap(call);
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Luis Ortiz", pin: "2580", inventoryCount: true },
  }));
  const staff = await body(await call({ body: { action: "login", pin: "2580" } }));
  const opened = await body(await call({ method: "GET", query: { action: "inventory", refresh: "1" }, headers: auth(staff.json.token) }));
  assert.equal(opened.json.itemCount, 1);
  assert.equal(opened.json.items[0].item_id, "WI-001");
  const first = await body(await call({
    headers: auth(staff.json.token),
    body: { action: "inventory-submit", qtys: { "WI-001": "1" } },
  }));
  assert.equal(first.json.count.sheetSync.status, "synced");
  const second = await body(await call({
    headers: auth(staff.json.token),
    body: { action: "inventory-submit", qtys: { "WI-001": "4" } },
  }));
  assert.equal(second.json.replaced, true);
  const dataRows = sheet.counts.filter((row) => row[0] === "2026-11-22");
  assert.equal(dataRows.length, 1);
  assert.equal(dataRows[0][6], 4);
});

test("connection status stays friendly when the service-account key is missing", () => {
  const status = connectionStatus({ INVENTORY_SHEET_ID: "abc", CONTEXT: "production", UK_INVENTORY_LIVE: "1" });
  assert.equal(status.connected, false);
  assert.equal(status.sheetConfigured, true);
  assert.equal(status.keyConfigured, false);
  assert.match(status.message, /not connected/i);
});


test("Kitchen stays on the tab list even when the sheet has no Kitchen items", () => {
  const presented = presentItems({
    items: [
      { item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "gal" },
    ],
  });
  assert.deepEqual(presented.zones.map((zone) => zone.id), ["walk-in", "top of walk-in", "freezer", "dry storage", "kitchen", "bar-coffee"]);
  const kitchen = presented.zones.find((zone) => zone.id === "kitchen");
  assert.equal(kitchen.items.length, 0);
  assert.equal(presented.count, 1);
});

test("old single quantities map to units and pack math fills qty_counted", () => {
  assert.deepEqual(normalizeItemQty("1.5"), { cases: "", units: "1.5" });
  assert.equal(computeQtyCounted({ cases: "", units: "1.5", packSize: null }).qty, 1.5);
  assert.equal(computeQtyCounted({ cases: "1", units: "7", packSize: 10, unit: "bags" }).qty, 17);
  assert.equal(computeQtyCounted({ cases: "1", units: "7", packSize: 10, unit: "case/unit" }).qty, 1.7);
  assert.equal(computeQtyCounted({ cases: "1/2", units: "", packSize: 10, unit: "batch" }).qty, 5);
  const unknown = computeQtyCounted({ cases: "1", units: "7", packSize: null, unit: "bags" });
  assert.equal(unknown.qty, null);
  assert.equal(unknown.note, "1 cases + 7 units, pack size unknown");
  const rows = buildCountRows({
    countId: "2026-11-23",
    countDate: "2026-11-23",
    items: [
      { item_id: "WI-001", item_name: "Hass Avocados", zone: "walk-in", unit: "case/unit", par: "", unit_cost: 37.85 },
      { item_id: "KT-001", item_name: "Gluten free batter", zone: "kitchen", unit: "batch", par: "", unit_cost: 4 },
    ],
    qtys: {
      "WI-001": { cases: "1", units: "7" },
      "KT-001": { cases: "", units: "1/2" },
    },
    notes: {},
    countedBy: "Avery Cole",
    submittedAt: "2026-11-23T16:00:00-07:00",
    packSizes: { "WI-001": 10 },
  });
  assert.equal(rows[0].qty_counted, 1.7);
  assert.equal(rows[0].cases_counted, 1);
  assert.equal(rows[0].units_counted, 7);
  assert.equal(rows[0].pack_size, 10);
  assert.equal(rows[0].extended_value, 64.35);
  assert.equal(rows[1].qty_counted, 0.5);
  assert.equal(rows[1].cases_counted, "");
  assert.equal(rows[1].units_counted, 0.5);
  assert.equal(rows[1].extended_value, 2);
});

test("portal pack sizes can include a unit name and still accept a bare number", () => {
  const byObject = decorateItems([
    { item_id: "WI-001", item_name: "Hass Avocados", zone: "walk-in", unit: "case/unit" },
  ], { "WI-001": { pack_size: 10, unit: "bags" } });
  assert.equal(byObject[0].pack_size, 10);
  assert.equal(byObject[0].pack_unit, "bags");
  assert.equal(byObject[0].unit_label, "bags");
  assert.equal(byObject[0].pack_label, "1 case = 10 bags");
  assert.equal(byObject[0].show_cases, true);
  const byNumber = decorateItems([
    { item_id: "WI-001", item_name: "Hass Avocados", zone: "walk-in", unit: "case/unit" },
  ], { "WI-001": 10 });
  assert.equal(byNumber[0].pack_size, 10);
  assert.equal(byNumber[0].pack_label, "1 case = 10 units");
});

test("new Counts columns are appended and zone upserts keep other people's rows", () => {
  assert.deepEqual(COUNTS_HEADERS.slice(-12), ["cases_counted", "units_counted", "pack_size", "total_qty", "total_unit", "open_gross_oz", "sealed_bottles", "empty_bottle_oz", "full_bottle_net_oz", "computed_oz", "computed_bottles", "need_to_order"]);
  const header = mergeCountsHeader(["count_id", "count_date", "zone", "item_id", "item_name", "unit", "qty_counted", "par", "unit_cost", "extended_value", "counted_by", "submitted_at", "notes"]);
  assert.deepEqual(header.slice(0, 13), ["count_id", "count_date", "zone", "item_id", "item_name", "unit", "qty_counted", "par", "unit_cost", "extended_value", "counted_by", "submitted_at", "notes"]);
  assert.deepEqual(header.slice(13), ["cases_counted", "units_counted", "pack_size", "total_qty", "total_unit", "open_gross_oz", "sealed_bottles", "empty_bottle_oz", "full_bottle_net_oz", "computed_oz", "computed_bottles", "need_to_order"]);
  const existing = [
    ["TEST-2026-11-23", "2026-11-23", "", "TEST", "TEST ROW - safe to delete", "", "", "", "", "", "UK Ops test", "2026-11-23T14:09:59-07:00", "portal connection test"],
    ["2026-11-23", "2026-11-23", "bar-coffee", "BC-001", "Syrup", "btl", 2, "", 8.84, 17.68, "Madison Millard", "2026-11-23T15:00:00-07:00", ""],
  ];
  const next = upsertCountRows(existing, [
    { count_id: "2026-11-23", count_date: "2026-11-23", zone: "walk-in", item_id: "WI-001", item_name: "Milk", unit: "gal", qty_counted: 1, par: 2, unit_cost: 4, extended_value: 4, counted_by: "Louie Lopez", submitted_at: "2026-11-23T16:00:00-07:00", notes: "", cases_counted: "", units_counted: 1, pack_size: "" },
  ], "2026-11-23", { header, replaceZones: ["walk-in"] });
  assert.equal(next[0].length, 25);
  assert.equal(next.filter((row) => row[0] === "TEST-2026-11-23").length, 1);
  assert.equal(next.find((row) => row[0] === "TEST-2026-11-23")[4], "TEST ROW - safe to delete");
  assert.equal(next.find((row) => row[3] === "BC-001")[10], "Madison Millard");
  assert.equal(next.find((row) => row[3] === "WI-001")[10], "Louie Lopez");
});

test("hidden items stay out of the count list and are not written on submit", () => {
  const presented = presentItems({
    items: [
      { item_id: "BC-001", item_name: "Mt Comfort vanilla", zone: "bar-coffee", unit: "pkg" },
      { item_id: "BC-002", item_name: "House Blend", zone: "bar-coffee", unit: "1 lb bag" },
    ],
  }, { hidden: { "BC-001": { hidden: true } }, includeHidden: true });
  assert.deepEqual(presented.items.map((item) => item.item_id), ["BC-002"]);
  assert.equal(presented.hiddenItems.length, 1);
  assert.equal(presented.hiddenItems[0].item_name, "Mt Comfort vanilla");
});

test("employees only receive their zones and cannot submit someone else's area", async () => {
  const store = createMemoryStore();
  const { call } = harness({ store });
  const manager = await bootstrap(call);
  const created = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Madison Millard", pin: "2580", inventoryZones: ["bar-coffee"] },
  }));
  const madison = created.json.employees.find((person) => person.name === "Madison Millard");
  assert.deepEqual(madison.inventoryZones, ["bar-coffee"]);
  assert.equal(madison.inventoryCount, true);
  await store.set("inventory/items", {
    items: [
      { item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "gal", par: "2", unit_cost: 4 },
      { item_id: "BC-001", item_name: "Syrup", zone: "bar-coffee", unit: "btl", par: "", unit_cost: 8.84 },
    ],
    slugMap: {},
    usedIds: ["WI-001", "BC-001"],
    nextByPrefix: { WI: 2, BC: 2 },
    refreshedAt: SUNDAY.toISOString(),
  });
  const staff = await body(await call({ body: { action: "login", pin: "2580" } }));
  const page = await body(await call({ method: "GET", query: { action: "inventory" }, headers: auth(staff.json.token) }));
  assert.deepEqual(page.json.zones.map((zone) => zone.id), ["bar-coffee"]);
  assert.equal(page.json.itemCount, 1);
  const denied = await body(await call({
    headers: auth(staff.json.token),
    body: { action: "inventory-submit", zones: ["walk-in"], qtys: { "WI-001": { units: "1" } } },
  }));
  assert.equal(denied.status, 403);
  const ok = await body(await call({
    headers: auth(staff.json.token),
    body: { action: "inventory-submit", zones: ["bar-coffee"], qtys: { "BC-001": { units: "2" } } },
  }));
  assert.equal(ok.status, 200);
  const saved = await store.get("inventory/counts/2026-11-22");
  assert.equal(saved.rows.find((row) => row.item_id === "BC-001").counted_by, "Madison Millard");
  assert.equal(saved.rows.some((row) => row.item_id === "WI-001"), false);
});

test("two people can submit different zones under the same count without overwriting each other", async () => {
  const store = createMemoryStore();
  const { call } = harness({ store });
  const manager = await bootstrap(call);
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Louie Lopez", pin: "1111", inventoryZones: ["walk-in", "freezer", "dry storage", "kitchen"] },
  }));
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Madison Millard", pin: "2222", inventoryZones: ["bar-coffee"] },
  }));
  await store.set("inventory/items", {
    items: [
      { item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "gal", unit_cost: 4 },
      { item_id: "BC-001", item_name: "Syrup", zone: "bar-coffee", unit: "btl", unit_cost: 8.84 },
    ],
    slugMap: {},
    usedIds: ["WI-001", "BC-001"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  const louie = await body(await call({ body: { action: "login", pin: "1111" } }));
  const madison = await body(await call({ body: { action: "login", pin: "2222" } }));
  const first = await body(await call({
    headers: auth(louie.json.token),
    body: { action: "inventory-submit", zones: ["walk-in"], qtys: { "WI-001": { units: "3" } } },
  }));
  assert.equal(first.status, 200);
  const second = await body(await call({
    headers: auth(madison.json.token),
    body: { action: "inventory-submit", zones: ["bar-coffee"], qtys: { "BC-001": { units: "2" } } },
  }));
  assert.equal(second.status, 200);
  const saved = await store.get("inventory/counts/2026-11-22");
  assert.equal(saved.rows.find((row) => row.item_id === "WI-001").qty_counted, 3);
  assert.equal(saved.rows.find((row) => row.item_id === "WI-001").counted_by, "Louie Lopez");
  assert.equal(saved.rows.find((row) => row.item_id === "BC-001").qty_counted, 2);
  assert.equal(saved.rows.find((row) => row.item_id === "BC-001").counted_by, "Madison Millard");
});

test("the old inventoryCount flag maps a person to all zones and managers always have every zone", () => {
  assert.deepEqual(inventoryZonesFor({ kind: "employee", inventoryCount: true }), ["walk-in", "top of walk-in", "freezer", "dry storage", "kitchen", "bar-coffee"]);
  assert.deepEqual(inventoryZonesFor({ kind: "employee", inventoryZones: ["bar-coffee"] }), ["bar-coffee"]);
  assert.deepEqual(inventoryZonesFor({ kind: "employee" }), []);
  assert.equal(canInventory({ kind: "employee" }), false);
  assert.equal(canInventory({ kind: "manager" }), true);
  assert.equal(inventoryZonesFor({ kind: "manager", inventoryZones: ["bar-coffee"] }).length, 6);
});

test("managers can hide and unhide an item without changing the item cache", async () => {
  const store = createMemoryStore();
  const { call } = harness({ store });
  const manager = await bootstrap(call);
  await store.set("inventory/items", {
    items: [
      { item_id: "BC-001", item_name: "Mt Comfort vanilla", zone: "bar-coffee", unit: "pkg", unit_cost: 12 },
      { item_id: "BC-002", item_name: "House Blend", zone: "bar-coffee", unit: "1 lb bag", unit_cost: 12.57 },
    ],
    slugMap: {},
    usedIds: ["BC-001", "BC-002"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  const hidden = await body(await call({
    headers: auth(manager.token),
    body: { action: "inventory-hide", item_id: "BC-001", hidden: true },
  }));
  assert.equal(hidden.status, 200);
  assert.deepEqual(hidden.json.items.map((item) => item.item_id), ["BC-002"]);
  assert.equal(hidden.json.hiddenItems[0].item_id, "BC-001");
  const cache = await store.get("inventory/items");
  assert.equal(cache.items.length, 2);
  const hiddenDoc = await store.get("inventory/hidden");
  assert.equal(Boolean(hiddenDoc.items["BC-001"]), true);
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Madison Millard", pin: "2580", inventoryZones: ["bar-coffee"] },
  }));
  const staff = await body(await call({ body: { action: "login", pin: "2580" } }));
  const page = await body(await call({ method: "GET", query: { action: "inventory" }, headers: auth(staff.json.token) }));
  assert.deepEqual(page.json.items.map((item) => item.item_id), ["BC-002"]);
  assert.equal((page.json.hiddenItems || []).length, 0);
  const unhide = await body(await call({
    headers: auth(manager.token),
    body: { action: "inventory-hide", item_id: "BC-001", hidden: false },
  }));
  assert.equal(unhide.json.hiddenItems.length, 0);
  assert.ok(unhide.json.items.some((item) => item.item_id === "BC-001"));
});


test("count unit spellings merge into a short normalized unit list", () => {
  assert.equal(normalizeUnitLabel("Bags"), "bag");
  assert.equal(extractUnitName("Bag"), "bag");
  assert.equal(extractUnitName("1 lb bag"), "bag");
  assert.equal(extractUnitName("64 oz bottle"), "bottle");
  assert.equal(extractUnitName("case/unit"), "unit");
  assert.equal(extractUnitName("CS (6/5 LB)"), "unit");
  assert.equal(extractUnitName("SCS (4/1 GAL)"), "unit");
  assert.equal(extractUnitName("lb (variable weight)"), "lb");
  assert.equal(extractUnitName("invoice unit (ONLY 5 LB)"), "unit");
  assert.equal(extractUnitName("pkg"), "pkg");
  assert.deepEqual(
    mergeInventoryUnits(["bag", "Bag", "bags", "1 lb bag", "64 oz bottle", "pkg", "PKGS", "case/unit", "lb"].map(extractUnitName)),
    ["bag", "bottle", "lb", "pkg", "unit"],
  );
  const duplicate = parseNewInventoryUnit("BAGS", ["bag", "unit"]);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.label, "bag");
  assert.equal(parseNewInventoryUnit("Cans", ["bag", "unit"]).label, "can");
});

test("inventory units are seeded from item count units and managers can add a new one", async () => {
  const store = createMemoryStore();
  const { call } = harness({ store });
  const manager = await bootstrap(call);
  await store.set("inventory/items", {
    items: [
      { item_id: "WI-001", item_name: "Hass Avocados", zone: "walk-in", unit: "case/unit" },
      { item_id: "BC-002", item_name: "House Blend", zone: "bar-coffee", unit: "1 lb bag" },
      { item_id: "BC-001", item_name: "Mt Comfort vanilla", zone: "bar-coffee", unit: "pkg" },
      { item_id: "FZ-001", item_name: "Butter", zone: "freezer", unit: "lb (variable weight)" },
      { item_id: "DS-001", item_name: "Ketchup", zone: "dry storage", unit: "64 oz bottle" },
    ],
    slugMap: {},
    usedIds: ["WI-001", "BC-002", "BC-001", "FZ-001", "DS-001"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  await store.set("inventory/packsizes", { sizes: { "WI-001": { pack_size: 10, unit: "Bags" } } });
  const page = await body(await call({ method: "GET", query: { action: "inventory" }, headers: auth(manager.token) }));
  assert.equal(page.status, 200);
  const expectedUnits = mergeInventoryUnits([
    ...STANDARD_INVENTORY_UNITS,
    "bag", "bottle", "lb", "pkg", "unit",
  ]);
  assert.deepEqual(page.json.units, expectedUnits);
  for (const unit of ["lb", "oz", "bottle", "carton", "can", "bag", "case", "container", "gal", "box", "each", "pkg", "batch"]) {
    assert.ok(page.json.units.includes(unit), unit);
  }
  const seeded = await store.get("inventory/units");
  assert.deepEqual(seeded.units, expectedUnits);

  const added = await body(await call({
    headers: auth(manager.token),
    body: { action: "inventory-unit", unit: "Pouch" },
  }));
  assert.equal(added.status, 200);
  assert.equal(added.json.unit, "pouch");
  assert.ok(added.json.units.includes("pouch"));
  assert.deepEqual(added.json.units, mergeInventoryUnits([...expectedUnits, "pouch"]));

  const duplicate = await body(await call({
    headers: auth(manager.token),
    body: { action: "inventory-unit", unit: "BAGS" },
  }));
  assert.equal(duplicate.status, 400);
  assert.match(duplicate.json.error, /already on the list/i);

  const listed = await body(await call({ method: "GET", query: { action: "inventory-units" }, headers: auth(manager.token) }));
  assert.deepEqual(listed.json.units, mergeInventoryUnits([...expectedUnits, "pouch"]));

  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Madison Millard", pin: "2580", inventoryZones: ["bar-coffee"] },
  }));
  const staff = await body(await call({ body: { action: "login", pin: "2580" } }));
  const forbidden = await body(await call({
    headers: auth(staff.json.token),
    body: { action: "inventory-unit", unit: "tub" },
  }));
  assert.equal(forbidden.status, 403);
  const staffList = await body(await call({ method: "GET", query: { action: "inventory-units" }, headers: auth(staff.json.token) }));
  assert.equal(staffList.status, 200);
  assert.ok(staffList.json.units.includes("bag"));
  const after = await store.get("inventory/units");
  assert.ok(!after.units.includes("tub"));
  assert.ok(after.units.includes("pouch"));
});


test("preview deploys write counts to the Counts TEST tab and keep inventory blobs off the live keys", async () => {
  assert.equal(isLiveInventoryDeploy({ CONTEXT: "production", UK_INVENTORY_LIVE: "1", URL: "https://urbankitchen-pg.com" }), true);
  assert.equal(isLiveInventoryDeploy({ CONTEXT: "production" }), true);
  assert.equal(countsTabFor({ CONTEXT: "production", UK_INVENTORY_LIVE: "1" }), "Counts");
  assert.equal(countsTabFor({ CONTEXT: "production" }), "Counts");
  assert.equal(isLiveInventoryDeploy({ CONTEXT: "deploy-preview" }), false);
  assert.equal(isLiveInventoryDeploy({ CONTEXT: "production", DEPLOY_PRIME_URL: "https://test--iridescent-chaja-3ff4f3.netlify.app" }), false);
  assert.equal(countsTabFor({ CONTEXT: "branch-deploy" }), "Counts TEST");
  assert.equal(countsTabFor({ DEPLOY_PRIME_URL: "https://test--iridescent-chaja-3ff4f3.netlify.app" }), "Counts TEST");
  assert.equal(inventoryStoreKey("inventory/drafts/2026-11-23", { live: false }), "inventory-preview/drafts/2026-11-23");
  assert.equal(inventoryStoreKey("config/people", { live: false }), "config/people");

  const store = createMemoryStore();
  const { call } = harness({ store, env: { CONTEXT: "deploy-preview" } });
  const manager = await bootstrap(call);
  await store.set("inventory/items", {
    items: [{ item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "gal", unit_cost: 4, par: 2 }],
    slugMap: {},
    usedIds: ["WI-001"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  const headers = auth(manager.token);
  const page = await body(await call({ method: "GET", query: { action: "inventory" }, headers }));
  assert.equal(page.status, 200);
  assert.equal(page.json.preview, true);
  assert.equal(page.json.countsTab, "Counts TEST");
  assert.equal(page.json.items[0].item_id, "WI-001");
  const draft = await body(await call({
    headers,
    body: { action: "inventory-draft", qtys: { "WI-001": { units: "2" } } },
  }));
  assert.equal(draft.status, 200);
  assert.equal(await store.get("inventory/drafts/2026-11-22"), null);
  const previewDraft = await store.get("inventory-preview/drafts/2026-11-22");
  assert.equal(previewDraft.qtys["WI-001"].units, "2");
  const submitted = await body(await call({
    headers,
    body: { action: "inventory-submit", qtys: { "WI-001": { units: "2" } }, zones: ["walk-in"] },
  }));
  assert.equal(submitted.status, 200);
  assert.equal(await store.get("inventory/counts/2026-11-22"), null);
  assert.ok(await store.get("inventory-preview/counts/2026-11-22"));
  const added = await body(await call({
    headers,
    body: { action: "inventory-unit", unit: "pouch" },
  }));
  assert.equal(added.status, 200);
  assert.equal(await store.get("inventory/units"), null);
  assert.ok((await store.get("inventory-preview/units")).units.includes("pouch"));
});


test("also-count items appear in each zone with their own unit and keep separate quantities", () => {
  const item = { item_id: "BC-010", item_name: "Vanilla syrup", zone: "bar-coffee", unit: "lb", unit_cost: 8 };
  const itemZones = {
    "BC-010": {
      also_in: ["dry storage"],
      base_unit: "lb",
      zone_units: {
        "bar-coffee": { unit: "lb" },
        "dry storage": { unit: "bottle", pack_size: 6 },
      },
      conversions: [{ from: "bottle", to: "lb", factor: 5 }],
    },
  };
  const presented = presentItems({ items: [item] }, { itemZones });
  const bar = presented.zones.find((zone) => zone.id === "bar-coffee").items[0];
  const dry = presented.zones.find((zone) => zone.id === "dry storage").items[0];
  assert.equal(bar.unit, "lb");
  assert.equal(bar.also_count, false);
  assert.equal(dry.unit, "bottle");
  assert.equal(dry.also_count, true);
  assert.equal(dry.home_zone, "bar-coffee");
  assert.equal(dry.pack_size, 6);
  assert.equal(presented.count, 2);

  const rows = buildCountRows({
    countId: "2026-11-29",
    countDate: "2026-11-29",
    items: placementsForItem(item, itemZones),
    qtys: {
      "BC-010::bar-coffee": { units: "3" },
      "BC-010::dry storage": { units: "2" },
    },
    notes: {},
    countedBy: "Tiffani Howell",
    submittedAt: "2026-11-29T16:00:00-07:00",
    itemZones,
  });
  const barRow = rows.find((row) => row.zone === "bar-coffee");
  const dryRow = rows.find((row) => row.zone === "dry storage");
  assert.equal(barRow.unit, "lb");
  assert.equal(barRow.qty_counted, 3);
  assert.equal(dryRow.unit, "bottle");
  assert.equal(dryRow.qty_counted, 2);
  assert.equal(barRow.total_qty, 13);
  assert.equal(barRow.total_unit, "lb");
  assert.equal(dryRow.total_qty, 13);
  assert.equal(barRow.extended_value, 104);
  assert.equal(dryRow.extended_value, "");
});

test("item totals stay blank when a zone conversion is missing, without guessing", () => {
  assert.equal(conversionFactor("oz", "lb").factor, 1 / 16);
  const item = { item_id: "BC-010", item_name: "Vanilla syrup", zone: "bar-coffee", unit: "lb" };
  const itemZones = {
    "BC-010": {
      also_in: ["dry storage"],
      base_unit: "lb",
      zone_units: { "bar-coffee": { unit: "lb" }, "dry storage": { unit: "bottle" } },
      conversions: [],
    },
  };
  const total = totalOnHand({
    item,
    placements: placementsForItem(item, itemZones),
    qtys: { "BC-010::bar-coffee": { units: "3" }, "BC-010::dry storage": { units: "2" } },
    itemZones,
  });
  assert.equal(total.qty, null);
  assert.match(total.note, /conversion missing/i);
  const rows = buildCountRows({
    countId: "2026-11-29",
    countDate: "2026-11-29",
    items: placementsForItem(item, itemZones),
    qtys: { "BC-010::bar-coffee": { units: "3" }, "BC-010::dry storage": { units: "2" } },
    notes: {},
    countedBy: "Tiffani Howell",
    submittedAt: "2026-11-29T16:00:00-07:00",
    itemZones,
  });
  assert.equal(rows[0].qty_counted, 3);
  assert.equal(rows[1].qty_counted, 2);
  assert.equal(rows[0].total_qty, "");
  assert.match(rows[0].notes, /conversion missing/i);
  assert.equal(rows[0].extended_value, "");
});

test("managers can set also-count zones and a conversion, and employees only count their area", async () => {
  const store = createMemoryStore();
  const { call } = harness({ store });
  const manager = await bootstrap(call);
  await store.set("inventory/items", {
    items: [{ item_id: "BC-010", item_name: "Vanilla syrup", zone: "bar-coffee", unit: "lb", unit_cost: 8 }],
    slugMap: {},
    usedIds: ["BC-010"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  const saved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "inventory-item-zone",
      item_id: "BC-010",
      also_in: ["dry storage"],
      zone_units: { "bar-coffee": { unit: "lb" }, "dry storage": { unit: "bottle" } },
      conversions: [{ from: "bottle", to: "lb", factor: 5 }],
      base_unit: "lb",
    },
  }));
  assert.equal(saved.status, 200);
  const dry = saved.json.zones.find((zone) => zone.id === "dry storage").items.find((item) => item.item_id === "BC-010");
  assert.equal(dry.unit, "bottle");
  assert.equal(dry.also_count, true);
  const blob = await store.get("inventory/itemzones");
  assert.deepEqual(blob.items["BC-010"].also_in, ["dry storage"]);

  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Madison Millard", pin: "2580", inventoryZones: ["bar-coffee"] },
  }));
  const staff = await body(await call({ body: { action: "login", pin: "2580" } }));
  const page = await body(await call({ method: "GET", query: { action: "inventory" }, headers: auth(staff.json.token) }));
  assert.ok(page.json.zones.find((zone) => zone.id === "bar-coffee").items.some((item) => item.item_id === "BC-010"));
  assert.equal((page.json.zones.find((zone) => zone.id === "dry storage")?.items || []).length, 0);
  const draft = await body(await call({
    headers: auth(staff.json.token),
    body: { action: "inventory-draft", qtys: { "BC-010::bar-coffee": { units: "3" } } },
  }));
  assert.equal(draft.status, 200);
  const forbidden = await body(await call({
    headers: auth(staff.json.token),
    body: { action: "inventory-item-zone", item_id: "BC-010", also_in: ["walk-in"] },
  }));
  assert.equal(forbidden.status, 403);
});

test("managers can move an item to a new home zone without changing the master sheet", async () => {
  const item = { item_id: "BC-011", item_name: "Log Cabin syrup", zone: "bar-coffee", unit: "bottle" };
  const presented = presentItems({ items: [item] }, { itemZones: { "BC-011": { home_zone: "dry storage" } } });
  assert.equal((presented.zones.find((zone) => zone.id === "bar-coffee").items || []).some((row) => row.item_id === "BC-011"), false);
  const dry = presented.zones.find((zone) => zone.id === "dry storage").items.find((row) => row.item_id === "BC-011");
  assert.equal(dry.home_zone, "dry storage");
  assert.equal(dry.also_count, false);
  assert.equal(dry.sheet_zone, "bar-coffee");

  const store = createMemoryStore();
  const { call } = harness({ store });
  const manager = await bootstrap(call);
  await store.set("inventory/items", {
    items: [item],
    slugMap: {},
    usedIds: ["BC-011"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  const moved = await body(await call({
    headers: auth(manager.token),
    body: { action: "inventory-item-zone", item_id: "BC-011", home_zone: "dry storage" },
  }));
  assert.equal(moved.status, 200);
  assert.match(moved.json.message, /Moved to Dry storage/i);
  assert.ok(moved.json.zones.find((zone) => zone.id === "dry storage").items.some((row) => row.item_id === "BC-011"));
  assert.equal((moved.json.zones.find((zone) => zone.id === "bar-coffee").items || []).filter((row) => row.item_id === "BC-011").length, 0);
  const sheetItems = await store.get("inventory/items");
  assert.equal(sheetItems.items[0].zone, "bar-coffee");
  const blob = await store.get("inventory/itemzones");
  assert.equal(blob.items["BC-011"].home_zone, "dry storage");

  const copied = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "inventory-item-zone",
      item_id: "BC-011",
      home_zone: "dry storage",
      also_in: ["bar-coffee"],
      zone_units: { "dry storage": { unit: "bottle" }, "bar-coffee": { unit: "lb" } },
    },
  }));
  assert.equal(copied.status, 200);
  const bar = copied.json.zones.find((zone) => zone.id === "bar-coffee").items.find((row) => row.item_id === "BC-011");
  assert.equal(bar.also_count, true);
  assert.equal(bar.unit, "lb");
  assert.equal(bar.home_zone, "dry storage");
});

test("open-bottle count mode computes oz and bottles without guessing missing settings", () => {
  const counted = computeOpenBottleOnHand({
    openGrossOz: "24.5",
    fullBottles: "2",
    emptyBottleOz: "8.5",
    fullBottleNetOz: "64",
  });
  assert.equal(counted.oz, 144);
  assert.equal(counted.qty, 144);
  assert.equal(counted.bottles, 2.25);
  assert.equal(counted.unit, "oz");
  assert.equal(counted.missing, false);

  const missingTare = computeOpenBottleOnHand({
    openGrossOz: "24.5",
    fullBottles: "2",
    emptyBottleOz: "",
    fullBottleNetOz: "64",
  });
  assert.equal(missingTare.qty, null);
  assert.equal(missingTare.open_gross_oz, 24.5);
  assert.equal(missingTare.full_bottles, 2);
  assert.match(missingTare.note, /empty bottle weight/i);

  const missingNet = computeOpenBottleOnHand({
    openGrossOz: "24.5",
    fullBottles: "2",
    emptyBottleOz: "17.5",
    fullBottleNetOz: "",
  });
  assert.equal(missingNet.qty, null);
  assert.match(missingNet.note, /full bottle contents/i);

  const blank = computeOpenBottleOnHand({
    openGrossOz: "",
    fullBottles: "",
    emptyBottleOz: "",
    fullBottleNetOz: "",
  });
  assert.equal(blank.blank, true);
  assert.equal(blank.qty, null);
});

test("managers can turn on per-zone bottle count and the Counts tab stores the inputs plus the computed value", async () => {
  const store = createMemoryStore();
  const { call } = harness({ store });
  const manager = await bootstrap(call);
  await store.set("inventory/items", {
    items: [{ item_id: "BC-044", item_name: "Torani White Chocolate Sauce", zone: "bar-coffee", unit: "64 oz bottle", unit_cost: 10 }],
    slugMap: {},
    usedIds: ["BC-044"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  const saved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "inventory-item-zone",
      item_id: "BC-044",
      zone_units: {
        "bar-coffee": {
          unit: "oz",
          count_mode: "open_bottle",
          empty_bottle_oz: 8.5,
          full_bottle_net_oz: 64,
        },
      },
    },
  }));
  assert.equal(saved.status, 200);
  const item = saved.json.zones.find((zone) => zone.id === "bar-coffee").items.find((row) => row.item_id === "BC-044");
  assert.equal(item.count_mode, "open_bottle");
  assert.equal(item.empty_bottle_oz, 8.5);
  assert.equal(item.full_bottle_net_oz, 64);

  const submitted = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "inventory-submit",
      zones: ["bar-coffee"],
      qtys: { "BC-044::bar-coffee": { open_gross_oz: "24.5", full_bottles: "2" } },
    },
  }));
  assert.equal(submitted.status, 200);
  const countDoc = await store.get("inventory/counts/2026-11-22");
  const row = countDoc.rows.find((entry) => entry.item_id === "BC-044");
  assert.equal(row.unit, "oz");
  assert.equal(row.qty_counted, 144);
  assert.equal(row.open_gross_oz, 24.5);
  assert.equal(row.sealed_bottles, 2);
  assert.equal(row.empty_bottle_oz, 8.5);
  assert.equal(row.full_bottle_net_oz, 64);
  assert.equal(row.computed_oz, 144);
  assert.equal(row.computed_bottles, 2.25);
  assert.equal(row.total_qty, 144);
  assert.equal(row.total_unit, "oz");
  assert.equal(row.extended_value, "");
});


test("need-to-order flags are stored, grouped by vendor then zone, and written on submit", async () => {
  const grouped = presentOrderList({
    "WI-001::walk-in": { item_id: "WI-001", zone: "walk-in", item_name: "Milk", vendor: "Sysco", needed: true, flagged_by: { id: "e1", name: "Louie Lopez" }, flagged_at: "2026-11-23T03:20:00.000Z" },
    "BC-001::bar-coffee": { item_id: "BC-001", zone: "bar-coffee", item_name: "Vanilla", vendor: "Amazon", needed: true, flagged_by: { id: "e2", name: "Madison Millard" }, flagged_at: "2026-11-24T03:20:00.000Z" },
    "DS-001::dry storage": { item_id: "DS-001", zone: "dry storage", item_name: "Pasta", vendor: "", needed: true, flagged_by: { name: "Avery Cole" }, flagged_at: "2026-11-24T03:15:00.000Z" },
  }, {
    items: [
      { item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "gal", vendor: "Sysco" },
      { item_id: "BC-001", item_name: "Vanilla", zone: "bar-coffee", unit: "oz", vendor: "Amazon" },
      { item_id: "DS-001", item_name: "Pasta", zone: "dry storage", unit: "pkg", vendor: "" },
    ],
  });
  assert.deepEqual(grouped.vendors.map((row) => row.vendor), ["Amazon", "Sysco", "No vendor"]);
  assert.equal(grouped.vendors[1].zones[0].zone, "walk-in");
  assert.equal(grouped.vendors[0].zones[0].items[0].flagged_by, "Madison Millard");
  assert.match(grouped.vendors[0].zones[0].items[0].flagged_at_label, /Nov 23/);

  const { store: mem, call } = harness();
  const manager = await bootstrap(call);
  await mem.set("inventory/items", {
    items: [
      { item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "gal", unit_cost: 4, par: 2, vendor: "Sysco" },
      { item_id: "BC-001", item_name: "Vanilla", zone: "bar-coffee", unit: "oz", vendor: "Amazon" },
    ],
    slugMap: {},
    usedIds: ["WI-001", "BC-001"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  const headers = auth(manager.token);
  await body(await call({
    headers,
    body: { action: "save-employee", name: "Madison Millard", pin: "2580", inventoryZones: ["bar-coffee"] },
  }));
  const staff = await body(await call({ body: { action: "login", pin: "2580" } }));
  const staffHeaders = auth(staff.json.token);

  const denied = await body(await call({
    headers: staffHeaders,
    body: { action: "inventory-need-to-order", item_id: "WI-001", zone: "walk-in", needed: true },
  }));
  assert.equal(denied.status, 403);

  const flagged = await body(await call({
    headers: staffHeaders,
    body: { action: "inventory-need-to-order", item_id: "BC-001", zone: "bar-coffee", needed: true },
  }));
  assert.equal(flagged.status, 200);
  assert.equal(flagged.json.orderList.count, 1);
  assert.equal(flagged.json.orderList.vendors[0].vendor, "Amazon");
  assert.equal(flagged.json.needToOrder["BC-001::bar-coffee"].flagged_by, "Madison Millard");
  const liveFlags = await mem.get("inventory/orders");
  assert.equal(liveFlags.items["BC-001::bar-coffee"].needed, true);

  const staffClear = await body(await call({
    headers: staffHeaders,
    body: { action: "inventory-order-clear", keys: ["BC-001::bar-coffee"] },
  }));
  assert.equal(staffClear.status, 403);

  const submitted = await body(await call({
    headers,
    body: { action: "inventory-submit", zones: ["bar-coffee"], qtys: { "BC-001": { units: "1" } } },
  }));
  assert.equal(submitted.status, 200);
  const countDoc = await mem.get("inventory/counts/2026-11-22");
  const row = countDoc.rows.find((entry) => entry.item_id === "BC-001");
  assert.equal(row.need_to_order, "yes");
  const cleared = await body(await call({
    headers,
    body: { action: "inventory-order-clear", keys: ["BC-001::bar-coffee"] },
  }));
  assert.equal(cleared.status, 200);
  assert.equal(cleared.json.orderList.count, 0);
  assert.equal((await mem.get("inventory/orders")).items["BC-001::bar-coffee"], undefined);
});

test("preview deploys keep need-to-order flags off the live inventory keys", async () => {
  const store = createMemoryStore();
  const { call } = harness({ store, env: { CONTEXT: "deploy-preview" } });
  const manager = await bootstrap(call);
  await store.set("inventory/items", {
    items: [{ item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "gal", vendor: "Sysco" }],
    slugMap: {},
    usedIds: ["WI-001"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  const headers = auth(manager.token);
  const flagged = await body(await call({
    headers,
    body: { action: "inventory-need-to-order", item_id: "WI-001", zone: "walk-in", needed: true },
  }));
  assert.equal(flagged.status, 200);
  assert.equal(await store.get("inventory/orders"), null);
  const preview = await store.get("inventory-preview/orders");
  assert.equal(preview.items["WI-001::walk-in"].needed, true);
  const page = await body(await call({ method: "GET", query: { action: "inventory" }, headers }));
  assert.equal(page.json.orderList.count, 1);
  assert.equal(page.json.needToOrder["WI-001::walk-in"].flagged_by, "Avery Cole");
});


test("a quantity unit picked on the count is written to the Counts tab", async () => {
  const { store, call } = harness();
  const manager = await bootstrap(call);
  await store.set("inventory/items", {
    items: [{ item_id: "WI-001", item_name: "Milk", zone: "walk-in", unit: "pkg", unit_cost: 4, par: 2 }],
    slugMap: {},
    usedIds: ["WI-001"],
    nextByPrefix: {},
    refreshedAt: SUNDAY.toISOString(),
  });
  const submitted = await body(await call({
    headers: auth(manager.token),
    body: { action: "inventory-submit", zones: ["walk-in"], qtys: { "WI-001": { units: "2", unit: "gallon" } } },
  }));
  assert.equal(submitted.status, 200);
  const countDoc = await store.get("inventory/counts/2026-11-22");
  const row = countDoc.rows.find((entry) => entry.item_id === "WI-001");
  assert.equal(row.qty_counted, 2);
  assert.equal(row.unit, "gal");
});
