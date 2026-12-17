import { getStore } from "@netlify/blobs";

import { isLiveGuestDeploy } from "./guest-offers.mjs";

const localStores = new Map();

export function createMemoryGuestStore() {
  const data = new Map();
  const etags = new Map();
  let serial = 0;
  const write = (key, value) => {
    data.set(key, structuredClone(value));
    const etag = `e${++serial}`;
    etags.set(key, etag);
    return { modified: true, etag };
  };
  return {
    kind: "memory",
    async get(key) {
      return data.has(key) ? structuredClone(data.get(key)) : null;
    },
    async set(key, value) {
      return write(key, value);
    },
    async setJSON(key, value, conditions = {}) {
      if (conditions.onlyIfNew) return this.compareAndSet(key, value, null);
      if (conditions.onlyIfMatch) return this.compareAndSet(key, value, conditions.onlyIfMatch);
      return write(key, value);
    },
    async compareAndSet(key, value, etag) {
      const current = etags.get(key) || null;
      if (etag) {
        if (current !== etag) return { modified: false, etag: current };
      } else if (current) {
        return { modified: false, etag: current };
      }
      return write(key, value);
    },
    async list(prefixOrOptions) {
      const prefix = typeof prefixOrOptions === "string" ? prefixOrOptions : (prefixOrOptions?.prefix || "");
      return [...data.keys()].filter((key) => key.startsWith(prefix));
    },
  };
}

export function guestStoreName(env = {}) {
  return isLiveGuestDeploy(env) ? "uk-guests" : "uk-guests-preview";
}

function blobsUnavailable(error) {
  const name = String(error?.name || "");
  const message = String(error?.message || "");
  return /Blobs|siteID|environment|MissingBlobs/i.test(`${name} ${message}`);
}

export function createNetlifyGuestStore(env = {}) {
  const name = guestStoreName(env);
  let consistency = "strong";
  let store = null;
  const memory = () => {
    if (!localStores.has(name)) localStores.set(name, createMemoryGuestStore());
    return localStores.get(name);
  };
  const open = () => getStore(name, { consistency });
  const run = async (fn) => {
    if (!store) store = open();
    try {
      return await fn(store);
    } catch (error) {
      if (consistency === "strong" && error?.name === "BlobsConsistencyError") {
        consistency = "eventual";
        store = open();
        return fn(store);
      }
      if (!isLiveGuestDeploy(env) && blobsUnavailable(error)) {
        console.warn("Guest storage is using local memory because Netlify Blobs is not available in this dev process.");
        return fn(memory());
      }
      throw error;
    }
  };
  return {
    kind: "blobs",
    name,
    async get(key) {
      return run((current) => current.get(key, { type: "json" }));
    },
    async set(key, value) {
      return run((current) => current.setJSON(key, value));
    },
    async compareAndSet(key, value, etag) {
      return run((current) => (
        etag
          ? current.setJSON(key, value, { onlyIfMatch: etag })
          : current.setJSON(key, value, { onlyIfNew: true })
      ));
    },
    async list(prefix) {
      const listed = await run((current) => (
        current.list ? current.list({ prefix }) : memory().list(prefix)
      ));
      if (Array.isArray(listed)) return listed;
      return (listed?.blobs || []).map((blob) => blob.key);
    },
  };
}
