import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const helperPath = path.join(root, "staff/inventory-draft-queue.js");

function loadHelper() {
  const context = { window: {}, console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(helperPath, "utf8"), context);
  return context.window;
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
    removeItem(key) {
      data.delete(key);
    },
  };
}

test("pending inventory drafts stay in localStorage until a newer local edit is synced", () => {
  const {
    stashInventoryDraft,
    markInventoryDraftSynced,
    pendingInventoryDraft,
    mergeServerAndLocalDraft,
  } = loadHelper();
  const storage = memoryStorage();
  const first = stashInventoryDraft(storage, {
    countId: "2026-11-23",
    qtys: { "WI-001": { cases: "", units: "2" } },
    notes: {},
    now: "2026-11-23T16:00:00-07:00",
  });
  assert.equal(first.pending, true);
  const newer = stashInventoryDraft(storage, {
    countId: "2026-11-23",
    qtys: { "WI-001": { cases: "1", units: "2" } },
    notes: { "WI-001": "walk-in door" },
    now: "2026-11-23T16:01:00-07:00",
  });
  markInventoryDraftSynced(storage, { countId: "2026-11-23", updatedAt: first.updatedAt });
  const stillPending = pendingInventoryDraft(storage, "2026-11-23");
  assert.ok(stillPending);
  assert.equal(stillPending.qtys["WI-001"].cases, "1");
  markInventoryDraftSynced(storage, { countId: "2026-11-23", updatedAt: newer.updatedAt });
  assert.equal(pendingInventoryDraft(storage, "2026-11-23"), null);
  const merged = mergeServerAndLocalDraft(
    { count_id: "2026-11-23", qtys: { "WI-001": { cases: "", units: "1" } }, notes: {}, updatedAt: "2026-11-23T15:00:00-07:00" },
    { count_id: "2026-11-23", qtys: { "WI-001": { cases: "1", units: "2" } }, notes: { "WI-001": "walk-in door" }, updatedAt: newer.updatedAt, pending: true },
  );
  assert.equal(merged.pending, true);
  assert.equal(merged.qtys["WI-001"].cases, "1");
  assert.equal(merged.notes["WI-001"], "walk-in door");
});
