/** Local queue for inventory count drafts so unsaved entries survive offline. */
const INVENTORY_DRAFT_QUEUE_KEY = "uk-inventory-draft-queue";

function emptyDraftQueue() {
  return { drafts: {} };
}

function readInventoryDraftQueue(storage) {
  if (!storage) return emptyDraftQueue();
  try {
    const raw = JSON.parse(storage.getItem(INVENTORY_DRAFT_QUEUE_KEY) || "null");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyDraftQueue();
    const drafts = raw.drafts && typeof raw.drafts === "object" && !Array.isArray(raw.drafts) ? raw.drafts : {};
    return { drafts };
  } catch {
    return emptyDraftQueue();
  }
}

function writeInventoryDraftQueue(storage, queue) {
  if (!storage) return emptyDraftQueue();
  const next = queue && typeof queue === "object" ? queue : emptyDraftQueue();
  try {
    storage.setItem(INVENTORY_DRAFT_QUEUE_KEY, JSON.stringify({ drafts: next.drafts || {} }));
  } catch {
    // Private mode or a full store should not block typing.
  }
  return next;
}

function stashInventoryDraft(storage, { countId, qtys, notes, now } = {}) {
  const id = String(countId || "").trim();
  if (!id) return null;
  const queue = readInventoryDraftQueue(storage);
  const stamp = now instanceof Date ? now.toISOString() : String(now || new Date().toISOString());
  const entry = {
    count_id: id,
    qtys: qtys && typeof qtys === "object" ? qtys : {},
    notes: notes && typeof notes === "object" ? notes : {},
    updatedAt: stamp,
    pending: true,
  };
  queue.drafts[id] = entry;
  writeInventoryDraftQueue(storage, queue);
  return entry;
}

function markInventoryDraftSynced(storage, { countId, updatedAt } = {}) {
  const id = String(countId || "").trim();
  if (!id) return null;
  const queue = readInventoryDraftQueue(storage);
  const entry = queue.drafts[id];
  if (!entry) return null;
  if (updatedAt && entry.updatedAt !== updatedAt) return entry;
  entry.pending = false;
  queue.drafts[id] = entry;
  writeInventoryDraftQueue(storage, queue);
  return entry;
}

function pendingInventoryDraft(storage, countId) {
  const id = String(countId || "").trim();
  const entry = readInventoryDraftQueue(storage).drafts[id];
  if (!entry || entry.pending !== true) return null;
  return entry;
}

function mergeServerAndLocalDraft(server, local) {
  if (!local || local.pending !== true) return server || local || null;
  if (!server) return local;
  return {
    count_id: local.count_id || server.count_id,
    qtys: { ...(server.qtys || {}), ...(local.qtys || {}) },
    notes: { ...(server.notes || {}), ...(local.notes || {}) },
    updatedAt: local.updatedAt || server.updatedAt,
    pending: true,
  };
}

if (typeof window !== "undefined") {
  window.stashInventoryDraft = stashInventoryDraft;
  window.markInventoryDraftSynced = markInventoryDraftSynced;
  window.pendingInventoryDraft = pendingInventoryDraft;
  window.mergeServerAndLocalDraft = mergeServerAndLocalDraft;
  window.readInventoryDraftQueue = readInventoryDraftQueue;
}
