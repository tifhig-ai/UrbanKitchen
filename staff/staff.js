const API = "/.netlify/functions/staff";
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function roleDaysLine(role) {
  if (!role?.daysLabel) return "";
  return role.offSchedule ? `Usually ${role.daysLabel}` : role.daysLabel;
}

function roleHeading(role) {
  return role.subtitle ? `${role.name} · ${role.subtitle}` : role.name;
}

function roleService(role) {
  if (role?.service === "lunch" || role?.service === "dinner" || role?.service === "all") return role.service;
  const dinnerIds = new Set(["dinner-cook", "kitchen-closer", "dish-dinner", "role_06de4442e5f7", "dinner-host"]);
  return dinnerIds.has(role?.id) ? "dinner" : "lunch";
}

function serviceLabel(service) {
  if (service === "dinner") return "Dinner";
  if (service === "all") return "All day";
  return "Brunch";
}

function todayLists(today) {
  if (today?.checklists?.length) return today.checklists;
  return today?.checklist ? [today.checklist] : [];
}

const DEPT_KEY = "uk-staff-department";

function loadDepartmentFilter() {
  try {
    const value = localStorage.getItem(DEPT_KEY);
    if (value === "all" || value === "foh" || value === "boh") return value;
  } catch {
    // Private browsing can block storage.
  }
  return "all";
}

function setDepartmentFilter(value) {
  state.department = value;
  try {
    localStorage.setItem(DEPT_KEY, value);
  } catch {
    // Ignore storage failures and keep the choice for this session.
  }
  draw();
}

function roleDepartment(role) {
  return role?.department === "boh" ? "boh" : "foh";
}

const SIGNOFF_ROLE_IDS = new Set([
  "kitchen-opener",
  "brunch-cook",
  "dinner-cook",
  "kitchen-closer",
  "dish-lunch",
  "dish-dinner",
]);

function roleRequiresSignoff(role) {
  if (!role) return false;
  if (role.requiresManagerSignoff === true) return true;
  if (role.requiresManagerSignoff === false) return false;
  return SIGNOFF_ROLE_IDS.has(role.id);
}

function signoffStatusLine(role) {
  if (!roleRequiresSignoff(role) || !(role.total > 0)) return null;
  if (role.signoff?.managerName) {
    const when = role.signoff.atLabel ? ` at ${role.signoff.atLabel}` : "";
    return h("p", { class: "assignee" }, `Signed off by ${role.signoff.managerName}${when}`);
  }
  return h("p", { class: "missed-flag" }, "Not signed off");
}

function matchesDepartment(role) {
  return state.department === "all" || roleDepartment(role) === state.department;
}

function departmentToggle() {
  return h("div", { class: "segmented", role: "group", "aria-label": "Front or back of house" }, [
    ["all", "All"],
    ["foh", "FOH"],
    ["boh", "BOH"],
  ].map(([value, label]) => h("button", {
    type: "button",
    "aria-pressed": state.department === value ? "true" : "false",
    onClick: () => setDepartmentFilter(value),
  }, label)));
}

const state = {
  status: null,
  person: null,
  tab: "report",
  mode: "pin",
  message: "",
  messageOk: false,
  busy: false,
  reportDate: "",
  shiftDate: "",
  report: null,
  roster: null,
  today: null,
  editing: null,
  showAllRoles: false,
  department: "all",
  signoffOpen: false,
  signingRoleId: "",
  todayRoleId: "",
  guestQuery: "",
  guestLookup: null,
  guestList: null,
  guestMessages: null,
  inventory: null,
  inventoryZone: "",
  inventoryQtys: {},
  inventoryNotes: {},
  inventorySave: "",
  inventoryTimer: null,
  inventorySwipe: "",
  inventoryMenu: "",
  inventoryOptions: "",
  inventoryOptionsZone: "",
  inventoryHiddenOpen: false,
  inventoryUndo: null,
  inventoryPackEdit: "",
  inventoryAlsoEdit: "",
  inventoryBottleEdit: "",
  inventoryBottleZone: "",
  inventoryPane: "count",
  inventoryAddingCountUnit: "",
  inventoryNewCountUnit: "",
  adding: null,
  savedPersonId: "",
};

const INVENTORY_ZONES = [
  { id: "walk-in", label: "Walk-in" },
  { id: "top of walk-in", label: "Top of Walk-in" },
  { id: "freezer", label: "Freezer" },
  { id: "dry storage", label: "Dry storage" },
  { id: "kitchen", label: "Kitchen" },
  { id: "bar-coffee", label: "Bar / Coffee" },
];

const INVENTORY_ZONE_IDS = INVENTORY_ZONES.map((zone) => zone.id);

const ZONE_PRESETS = [
  { id: "all", label: "All zones", zones: [...INVENTORY_ZONE_IDS] },
  { id: "kitchen-areas", label: "Kitchen (all but Bar/Coffee)", zones: INVENTORY_ZONE_IDS.filter((id) => id !== "bar-coffee") },
  { id: "bar", label: "Bar/Coffee only", zones: ["bar-coffee"] },
];

const HIDE_REVEAL = 84;

function h(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (typeof value === "function" && key.startsWith("on")) node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  const add = (child) => {
    if (child == null || child === false) return;
    if (Array.isArray(child)) {
      child.forEach(add);
      return;
    }
    node.append(child.nodeType ? child : document.createTextNode(String(child)));
  };
  children.forEach(add);
  return node;
}

async function api(action, payload = {}, method = "POST") {
  const url = method === "GET"
    ? `${API}?${new URLSearchParams({ action, ...payload })}`
    : API;
  let response;
  try {
    response = await fetch(url, {
      method,
      credentials: "same-origin",
      headers: method === "GET" ? { Accept: "application/json" } : {
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: method === "GET" ? undefined : JSON.stringify({ action, ...payload }),
    });
  } catch {
    throw new Error("The staff page could not reach the kitchen network. Try again.");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "That did not save.");
  return data;
}

function setMessage(error, ok = false) {
  state.message = error ? error.message || String(error) : "";
  state.messageOk = ok;
}

function shell(main, { tabs = false } = {}) {
  const signedIn = Boolean(state.person);
  const inventoryChrome = Boolean(signedIn && state.tab === "inventory" && canCount() && state.inventory);
  return h("div", { class: "staff-app" }, [
    h("header", { class: "topbar" }, [
      h("a", { class: "brand-mark", href: "/" }, "urban."),
      h("div", { class: "topbar-side" }, [
        h("p", { class: "kicker" }, "Staff"),
        signedIn ? h("button", { class: "text-button", type: "button", onClick: signOut }, "Sign out") : null,
      ]),
    ]),
    inventoryChrome ? inventorySaveLine() : null,
    h("main", { class: "staff-main" }, [
      state.message ? h("p", { class: state.messageOk ? "banner is-ok" : "banner", role: "status" }, state.message) : null,
      main,
    ]),
    inventoryChrome ? inventorySubmitBar() : null,
    tabs ? tabbar() : null,
  ]);
}

function isAdmin(person = state.person) {
  return Boolean(person && person.kind === "manager" && person.admin === true);
}

function canCount(person = state.person) {
  if (!person) return false;
  if (person.kind === "manager") return true;
  if (Array.isArray(person.inventoryZones) && person.inventoryZones.length) return true;
  return Boolean(person.inventoryCount);
}

function zoneLabel(id) {
  return INVENTORY_ZONES.find((zone) => zone.id === id)?.label || id || "";
}

function selectedInventoryZones(form) {
  return INVENTORY_ZONE_IDS.filter((id) => form.elements[`inventory-zone-${id}`]?.checked);
}

function inventoryZoneFields(person) {
  const selected = new Set(
    Array.isArray(person?.inventoryZones) && person.inventoryZones.length
      ? person.inventoryZones
      : person?.inventoryCount
        ? INVENTORY_ZONE_IDS
        : [],
  );
  return h("div", { class: "zone-access" }, [
    h("p", { class: "field-label" }, "Inventory Count zones"),
    h("div", { class: "zone-presets" }, ZONE_PRESETS.map((preset) => h("button", {
      type: "button",
      class: "button button-secondary button-compact",
      onClick: (event) => {
        const root = event.currentTarget.closest(".zone-access");
        for (const zone of INVENTORY_ZONES) {
          const input = root?.querySelector(`[name="inventory-zone-${zone.id}"]`);
          if (input) input.checked = preset.zones.includes(zone.id);
        }
      },
    }, preset.label))),
    h("div", { class: "zone-checks" }, INVENTORY_ZONES.map((zone) => h("label", { class: "check-line" }, [
      h("input", {
        type: "checkbox",
        name: `inventory-zone-${zone.id}`,
        checked: selected.has(zone.id) ? true : null,
      }),
      ` ${zone.label}`,
    ]))),
    h("p", { class: "hint" }, person?.kind === "manager"
      ? "Managers automatically see all zones. These checkboxes are used if this person is not a manager."
      : "They only see the count areas you pick. Leave them all off if they should not count inventory."),
  ]);
}

function inventoryZonePill(person) {
  if (person.kind === "manager") return h("span", { class: "pill" }, "Count: all");
  const zones = Array.isArray(person.inventoryZones) ? person.inventoryZones : [];
  const ids = zones.length ? zones : (person.inventoryCount ? INVENTORY_ZONE_IDS : []);
  if (!ids.length) return null;
  if (ids.length === INVENTORY_ZONE_IDS.length) return h("span", { class: "pill" }, "Count: all");
  if (ids.length === 1) return h("span", { class: "pill" }, `Count: ${zoneLabel(ids[0])}`);
  if (ids.length === INVENTORY_ZONE_IDS.length - 1 && !ids.includes("bar-coffee")) {
    return h("span", { class: "pill" }, "Count: Kitchen areas");
  }
  return h("span", { class: "pill" }, `Count: ${ids.length} zones`);
}

function parseCountInput(value) {
  const text = String(value ?? "").trim().replace(/−/g, "-");
  if (!text) return { blank: true, value: null, text: "" };
  const sign = text.startsWith("-") ? -1 : 1;
  const raw = text.replace(/^[+-]/, "").trim();
  const mixed = raw.match(/^(\d+(?:\.\d+)?)\s+(\d+)\s*\/\s*(\d+)$/);
  const fraction = raw.match(/^(\d+)\s*\/\s*(\d+)$/);
  let number;
  if (mixed) {
    const den = Number(mixed[3]);
    if (!den) return { error: true };
    number = Number(mixed[1]) + Number(mixed[2]) / den;
  } else if (fraction) {
    const den = Number(fraction[2]);
    if (!den) return { error: true };
    number = Number(fraction[1]) / den;
  } else {
    number = Number(raw);
  }
  if (!Number.isFinite(number)) return { error: true };
  return { blank: false, value: sign * number, text };
}

function formatCountInput(value) {
  if (value == null || !Number.isFinite(Number(value))) return "";
  return String(Number(Number(value).toFixed(6)));
}

function displayUnitLabel(unit) {
  const text = String(unit || "units").trim() || "units";
  if (/^[a-z]/.test(text)) return text.charAt(0).toUpperCase() + text.slice(1);
  return text;
}

function findInventoryItem(itemId) {
  const data = state.inventory;
  if (!data || !itemId) return null;
  const listed = [
    ...(data.items || []),
    ...(data.hiddenItems || []),
    ...(data.zones || []).flatMap((zone) => zone.items || []),
  ];
  const matches = listed.filter((item) => item.item_id === itemId);
  return matches.find((item) => !item.also_count && (!item.home_zone || item.zone === item.home_zone))
    || matches[0]
    || null;
}

function normalizeDraftQty(value) {
  const empty = { cases: "", units: "", open_gross_oz: "", full_bottles: "", unit: "" };
  if (value == null || value === "") return empty;
  if (typeof value === "object") {
    return {
      cases: value.cases == null ? "" : String(value.cases),
      units: value.units == null ? "" : String(value.units),
      open_gross_oz: value.open_gross_oz == null ? "" : String(value.open_gross_oz),
      full_bottles: value.full_bottles == null ? "" : String(value.full_bottles),
      unit: value.unit == null ? "" : String(value.unit),
    };
  }
  return { ...empty, units: String(value) };
}

function itemCountUnit(item) {
  const picked = String(qtyEntry(item).unit || "").trim();
  if (picked) return picked;
  return String(item?.unit || item?.unit_label || item?.pack_unit || "").trim();
}

function unitSelectLabel(unit) {
  const key = unitOptionKey(unit);
  if (key === "gal" || key === "gallon") return "gallon";
  return unit;
}

function itemUsesBottleCount(item) {
  return String(item?.count_mode || "").trim().toLowerCase() === "open_bottle";
}

function computeBottleOnHand(item, entry) {
  const gross = parseCountInput(entry?.open_gross_oz);
  const sealed = parseCountInput(entry?.full_bottles);
  const tare = parseCountInput(item?.empty_bottle_oz);
  const net = parseCountInput(item?.full_bottle_net_oz);
  if (gross.error || sealed.error) {
    return { text: "Check the bottle count numbers.", missing: true };
  }
  if ((gross.blank || gross.value == null) && (sealed.blank || sealed.value == null)) {
    return { text: "On hand: enter the open bottle weight and/or full sealed bottles.", blank: true };
  }
  const missing = [];
  if (!gross.blank && tare.blank) missing.push("empty bottle weight");
  if (!sealed.blank && (net.blank || net.value <= 0)) missing.push("full bottle contents");
  if (missing.length) {
    const list = missing.length === 1 ? missing[0] : `${missing[0]} and ${missing[1]}`;
    return { text: `On hand: —  ${list} is not set.`, missing: true };
  }
  let oz = 0;
  if (!gross.blank) {
    const openNet = gross.value - tare.value;
    if (openNet < 0) return { text: "On hand: —  Open bottle weight is less than the empty bottle weight.", missing: true };
    oz += openNet;
  }
  if (!sealed.blank) oz += sealed.value * net.value;
  const ozText = formatCountInput(Number(oz.toFixed(6)));
  if (!net.blank && net.value > 0) {
    const bottles = formatCountInput(Number((oz / net.value).toFixed(6)));
    return { text: `On hand: ${ozText} oz (${bottles} bottles)`, oz, bottles };
  }
  return { text: `On hand: ${ozText} oz`, oz };
}

function qtyStateKey(item) {
  if (!item) return "";
  if (typeof item === "string") return item;
  const zone = item.zone || "";
  return zone ? `${item.item_id}::${zone}` : item.item_id;
}

function qtyEntry(item) {
  const key = qtyStateKey(item);
  if (state.inventoryQtys[key] != null) return normalizeDraftQty(state.inventoryQtys[key]);
  if (item && typeof item === "object" && item.item_id && (!item.zone || item.zone === item.home_zone)) {
    return normalizeDraftQty(state.inventoryQtys[item.item_id]);
  }
  return normalizeDraftQty(undefined);
}

function itemIsCounted(item) {
  const entry = qtyEntry(item);
  return String(entry.cases).trim() !== ""
    || String(entry.units).trim() !== ""
    || String(entry.open_gross_oz || "").trim() !== ""
    || String(entry.full_bottles || "").trim() !== "";
}

function tabbar() {
  const tabs = state.person?.kind === "manager"
    ? [["report", "Report"], ["shift", "Shift"], ["team", "Team"], ["lists", "Lists"], ["guests", "Guests"]]
    : [["mine", "Today"], ["guests", "Guests"]];
  if (canCount()) tabs.push(["inventory", "Count"]);
  return h("nav", { class: "tabbar", "data-tabs": String(tabs.length), "aria-label": state.person?.kind === "manager" ? "Manager" : "Staff" }, tabs.map(([id, label]) => h("button", {
    type: "button",
    "data-tab": id,
    "aria-selected": state.tab === id ? "true" : "false",
    onClick: () => openTab(id),
  }, label)));
}

function render(node, { scrollTo, resetScroll } = {}) {
  const current = document.querySelector("#app");
  const prevTab = current?.querySelector(".tabbar button[aria-selected='true']")?.getAttribute("data-tab");
  const prevMain = current?.querySelector(".staff-main");
  const scrollTop = prevMain ? prevMain.scrollTop : 0;
  node.id = "app";
  if (current) current.replaceWith(node);
  else document.body.append(node);
  const nextMain = node.querySelector(".staff-main");
  if (!nextMain) return;
  const nextTab = node.querySelector(".tabbar button[aria-selected='true']")?.getAttribute("data-tab");
  if (resetScroll || (prevTab && nextTab && prevTab !== nextTab)) {
    nextMain.scrollTop = 0;
    return;
  }
  nextMain.scrollTop = scrollTop;
  if (scrollTo) {
    const el = nextMain.querySelector(scrollTo);
    if (el) el.scrollIntoView({ block: "center", inline: "nearest" });
  }
}

function field(label, control) {
  return h("label", { class: "field" }, label, control);
}

function pinForm({ title, lede, submitLabel, onSubmit, allowPassword = false }) {
  const input = h("input", {
    class: "pin-input",
    type: "password",
    inputmode: "numeric",
    autocomplete: "off",
    maxlength: "6",
    name: "pin",
    "aria-label": "PIN",
  });
  const dots = h("p", { class: "pin-dots", "aria-hidden": "true" }, "○○○○");
  input.addEventListener("input", () => {
    input.value = input.value.replace(/\D/g, "").slice(0, 6);
    const filled = input.value.length;
    dots.textContent = "●".repeat(filled) + "○".repeat(Math.max(0, 4 - filled));
  });
  const press = (digit) => {
    if (digit === "back") input.value = input.value.slice(0, -1);
    else if (input.value.length < 6) input.value += digit;
    input.dispatchEvent(new Event("input"));
  };
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "spacer", "0", "back"];
  return h("form", { class: "panel", onSubmit }, [
    h("p", { class: "date-line" }, state.status?.dateLabel || "Urban Kitchen"),
    h("h1", {}, title),
    h("p", { class: "lede" }, lede),
    field("PIN", input),
    dots,
    h("div", { class: "pad" }, keys.map((key) => (key === "spacer" ? h("span", {}) : h("button", {
      type: "button",
      "data-digit": key,
      onClick: () => press(key),
    }, key === "back" ? "⌫" : key)))),
    h("button", { class: "button", type: "submit", "data-action": "sign-in" }, submitLabel),
    allowPassword ? h("button", {
      class: "text-button",
      type: "button",
      onClick: () => {
        state.mode = "password";
        state.message = "";
        draw();
      },
    }, "Use a manager password") : null,
  ]);
}

function draw(options = {}) {
  if (!state.status) {
    render(shell(h("p", { class: "staff-loading" }, "Loading side work…")), options);
    return;
  }
  if (state.status.needsBootstrap) {
    render(shell(bootstrapView()), options);
    return;
  }
  if (!state.person) {
    render(shell(state.mode === "password" ? passwordView() : loginView()), options);
    return;
  }
  if (state.tab === "inventory") {
    render(shell(inventoryView(), { tabs: state.person.kind === "manager" || canCount() }), options);
    return;
  }
  if (state.tab === "guests") {
    render(shell(guestsView(), { tabs: true }), options);
    return;
  }
  if (state.person.kind === "employee" || state.tab === "mine") {
    render(shell(checklistView(), { tabs: true }), options);
    return;
  }
  const views = { report: reportView, shift: shiftView, team: teamView, lists: listsView };
  render(shell((views[state.tab] || reportView)(), { tabs: true }), options);
  if (state.tab === "team" && state.editing) {
    const sheet = document.querySelector(".person-edit-sheet");
    if (sheet) sheet.focus({ preventScroll: true });
  }
}

function bootstrapView() {
  if (!state.status.setupConfigured) {
    return h("section", {}, [
      h("h1", {}, "Setup is not ready"),
      h("p", { class: "lede" }, "Add the UK_STAFF_SETUP_SECRET environment variable in Netlify, redeploy, then reload this page to create the first manager."),
    ]);
  }
  return h("form", {
    class: "panel",
    onSubmit: async (event) => {
      event.preventDefault();
      const data = new FormData(event.target);
      try {
        const result = await api("bootstrap", {
          setupSecret: data.get("setupSecret"),
          name: data.get("name"),
          pin: data.get("pin") || undefined,
          password: data.get("password") || undefined,
        });
        state.person = result.person;
        state.status.needsBootstrap = false;
        state.message = "";
        await openManager();
      } catch (error) {
        setMessage(error);
        draw();
      }
    },
  }, [
    h("p", { class: "kicker" }, "First manager"),
    h("h1", {}, "Create the manager login"),
    h("p", { class: "lede" }, "Enter the one-time setup secret from Netlify, then choose the PIN or password this manager will use."),
    field("Setup secret", h("input", { type: "password", name: "setupSecret", autocomplete: "off", required: true })),
    field("Name", h("input", { type: "text", name: "name", autocomplete: "name", required: true })),
    field("PIN", h("input", { class: "pin-input", type: "password", name: "pin", inputmode: "numeric", maxlength: "6", autocomplete: "off" })),
    field("Or a password", h("input", { type: "password", name: "password", autocomplete: "new-password", minlength: "8" })),
    h("button", { class: "button", type: "submit" }, "Create manager"),
  ]);
}

function loginView() {
  return pinForm({
    title: "Side work",
    lede: "Enter the same PIN you use on Genius.",
    submitLabel: "Sign in",
    allowPassword: true,
    onSubmit: async (event) => {
      event.preventDefault();
      const pin = new FormData(event.target).get("pin");
      try {
        const result = await api("login", { pin });
        await enter(result.person);
      } catch (error) {
        setMessage(error);
        draw();
      }
    },
  });
}

function passwordView() {
  return h("form", {
    class: "panel",
    onSubmit: async (event) => {
      event.preventDefault();
      try {
        const result = await api("login", { password: new FormData(event.target).get("password") });
        await enter(result.person);
      } catch (error) {
        setMessage(error);
        draw();
      }
    },
  }, [
    h("p", { class: "date-line" }, state.status.dateLabel || ""),
    h("h1", {}, "Manager sign in"),
    h("p", { class: "lede" }, "Use the manager password set during setup."),
    field("Password", h("input", { type: "password", name: "password", autocomplete: "current-password", required: true, minlength: "8" })),
    h("button", { class: "button", type: "submit", "data-action": "sign-in" }, "Sign in"),
    h("button", {
      class: "text-button",
      type: "button",
      onClick: () => {
        state.mode = "pin";
        state.message = "";
        draw();
      },
    }, "Use a PIN"),
  ]);
}

async function enter(person) {
  state.person = person;
  state.message = "";
  state.mode = "pin";
  if (person.kind === "manager") await openManager();
  else await openChecklist();
}

async function openChecklist() {
  state.today = await api("today", {}, "GET");
  state.tab = "mine";
  draw();
}

async function openManager() {
  state.roster = await api("roster", {}, "GET");
  state.reportDate = state.reportDate || state.roster.date;
  state.shiftDate = state.shiftDate || state.roster.date;
  state.report = await api("report", { date: state.reportDate }, "GET");
  state.tab = "report";
  draw();
}

async function openTab(id) {
  if (id === "inventory") {
    await openInventory();
    return;
  }
  if (id === "guests") {
    state.tab = "guests";
    state.message = "";
    try {
      if (state.person?.kind === "manager") {
        state.guestList = await api("guest-list", {}, "GET");
        state.guestMessages = await api("guest-messages", {}, "GET");
      }
    } catch (error) {
      setMessage(error);
    }
    draw();
    return;
  }
  state.tab = id;
  state.message = "";
  try {
    if (id === "report") state.report = await api("report", { date: state.reportDate || state.roster.date }, "GET");
    if (id === "team" || id === "lists" || id === "shift") state.roster = await api("roster", {}, "GET");
    if (id === "shift") state.report = await api("report", { date: state.shiftDate || state.roster.date }, "GET");
    if (id === "team") {
      try { state.inventory = await api("inventory", {}, "GET"); } catch { /* Tools still render if this fails. */ }
    }
  } catch (error) {
    setMessage(error);
  }
  draw();
}

async function signOut() {
  try { await api("logout"); } catch { /* The cookie is cleared when the server accepts it. */ }
  state.person = null;
  state.today = null;
  state.report = null;
  state.tab = "report";
  state.message = "";
  state.signoffOpen = false;
  state.signingRoleId = "";
  state.todayRoleId = "";
  draw();
}

function roleChoiceButton(role) {
  return h("button", {
    class: "choice",
    type: "button",
    onClick: () => chooseRole(role.id),
  }, [
    h("span", {}, [
      role.name,
      role.subtitle ? h("span", { class: "task-meta" }, role.subtitle) : null,
      h("span", { class: "task-meta" }, serviceLabel(roleService(role))),
      roleDaysLine(role) ? h("span", { class: role.offSchedule ? "missed-flag" : "task-meta" }, roleDaysLine(role)) : null,
    ]),
  ]);
}

function rolePicker(today, { title, lede, openRoles }) {
  return [
    title ? h("h2", { class: "section-title" }, title) : null,
    lede ? h("p", { class: "lede" }, lede) : null,
    ...openRoles.map((role) => roleChoiceButton(role)),
  ];
}

function checklistCard(list) {
  const pct = list.total ? Math.round((list.completed / list.total) * 100) : 0;
  const source = list.source === "self" ? "You chose this shift." : list.source === "homebase" ? "Scheduled from Homebase." : "A manager assigned this shift.";
  return h("div", { class: "checklist-card" }, [
    h("h1", {}, list.name),
    h("p", { class: "lede" }, [serviceLabel(roleService(list)), list.subtitle, source].filter(Boolean).join(" · ")),
    h("div", { class: "progress" }, [
      h("span", {}, list.total ? `${list.completed} of ${list.total} done` : "No tasks on this list yet"),
      h("span", {}, state.today.employee.name),
    ]),
    h("div", { class: "meter", "aria-hidden": "true" }, h("span", { style: `width:${pct}%` })),
    ...(list.sections || []).map((section) => h("div", {}, [
      h("h2", { class: "section-title" }, section.title),
      ...section.tasks.map((task) => taskButton(task)),
    ])),
    signoffBlock(list),
  ]);
}

function checklistView() {
  const today = state.today;
  if (!today) return h("p", {}, "Loading today's list…");
  const mineNote = state.person.kind === "manager"
    ? h("button", { class: "text-button", type: "button", onClick: () => openTab("report") }, "Back to the report")
    : null;
  const lists = todayLists(today).filter(matchesDepartment);
  const openRoles = (today.openRoles || []).filter(matchesDepartment);
  if (!lists.length) {
    const lede = openRoles.length
      ? "Which role are you on today?"
      : (today.openRoles || []).length
        ? "No roles in this group right now. Switch to All, FOH, or BOH."
        : "Every role is taken. Ask a manager to assign you.";
    return h("section", {}, [
      h("p", { class: "date-line" }, today.dateLabel),
      h("h1", {}, `Hello, ${today.employee.name}`),
      departmentToggle(),
      h("p", { class: "lede" }, lede),
      mineNote,
      ...openRoles.map((role) => roleChoiceButton(role)),
    ]);
  }
  const selectedId = lists.some((list) => list.roleId === state.todayRoleId)
    ? state.todayRoleId
    : lists[0].roleId;
  const selected = lists.find((list) => list.roleId === selectedId) || lists[0];
  const otherSide = openRoles.length
    ? (lists.some((list) => roleService(list) === "lunch") ? "dinner" : "lunch")
    : "";
  const pickerTitle = otherSide ? `Pick a ${serviceLabel(otherSide).toLowerCase()} role` : "Pick another role";
  return h("section", {}, [
    h("p", { class: "date-line" }, today.dateLabel),
    departmentToggle(),
    mineNote,
    lists.length > 1 ? h("div", { class: "segmented", role: "tablist", "aria-label": "Your roles today" }, lists.map((list) => h("button", {
      type: "button",
      "aria-selected": list.roleId === selected.roleId ? "true" : "false",
      onClick: () => {
        state.todayRoleId = list.roleId;
        state.signoffOpen = false;
        draw();
      },
    }, `${list.name} · ${serviceLabel(roleService(list))}`))) : null,
    checklistCard(selected),
    ...openRoles.length ? rolePicker(today, {
      title: pickerTitle,
      lede: "You can also take one role on the other side of the day.",
      openRoles,
    }) : [],
  ]);
}

function checklistTasks(list) {
  return (list?.sections || []).flatMap((section) => section.tasks || []);
}

function signoffBlock(list) {
  if (!roleRequiresSignoff(list)) return null;
  if (list.signoff?.managerName) {
    const when = list.signoff.atLabel ? ` at ${list.signoff.atLabel}` : "";
    return h("div", { class: "signoff-panel is-done" }, [
      h("p", { class: "signoff-status" }, `Signed off by ${list.signoff.managerName}${when}`),
    ]);
  }
  if (!state.signoffOpen) {
    return h("div", { class: "signoff-panel" }, [
      h("button", {
        class: "button",
        type: "button",
        disabled: state.busy ? true : null,
        onClick: () => {
          state.signoffOpen = true;
          state.message = "";
          draw();
        },
      }, "Done — get manager sign-off"),
    ]);
  }
  const unchecked = checklistTasks(list).filter((task) => !task.done);
  const managers = state.today?.signoffManagers || [];
  const canSelfSign = state.person.kind === "manager";
  return h("div", { class: "signoff-panel" }, [
    h("h2", { class: "section-title" }, "Manager sign-off"),
    unchecked.length
      ? h("p", { class: "missed-flag" }, `${unchecked.length} still open`)
      : h("p", { class: "hint" }, "Every task on this list is checked."),
    ...unchecked.map((task) => h("div", { class: "task is-missed" }, [
      h("span", { class: "box", "aria-hidden": "true" }),
      h("span", { class: "task-copy" }, [
        h("span", { class: "task-text" }, task.text),
        h("span", { class: "missed-flag" }, "Not checked"),
      ]),
    ])),
    h("p", { class: "hint" }, "A manager can sign off even if tasks are still open. Those open tasks are recorded."),
    canSelfSign ? h("button", {
      class: "button",
      type: "button",
      disabled: state.busy ? true : null,
      onClick: () => submitSignoff({ roleId: list.roleId }),
    }, `Sign off as ${state.person.name}`) : null,
    managers.length || !canSelfSign ? signoffPinForm(list, managers) : h("p", { class: "hint" }, "No managers with a PIN are available. A manager can sign off from the report after they sign in."),
    h("button", {
      class: "text-button",
      type: "button",
      onClick: () => {
        state.signoffOpen = false;
        draw();
      },
    }, "Cancel"),
  ]);
}

function signoffPinForm(list, managers) {
  const input = h("input", {
    class: "pin-input",
    type: "password",
    inputmode: "numeric",
    autocomplete: "off",
    maxlength: "6",
    name: "pin",
    "aria-label": "Manager PIN",
  });
  const dots = h("p", { class: "pin-dots", "aria-hidden": "true" }, "○○○○");
  input.addEventListener("input", () => {
    input.value = input.value.replace(/\D/g, "").slice(0, 6);
    const filled = input.value.length;
    dots.textContent = "●".repeat(filled) + "○".repeat(Math.max(0, 4 - filled));
  });
  const press = (digit) => {
    if (digit === "back") input.value = input.value.slice(0, -1);
    else if (input.value.length < 6) input.value += digit;
    input.dispatchEvent(new Event("input"));
  };
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "spacer", "0", "back"];
  return h("form", {
    class: "stack",
    onSubmit: (event) => {
      event.preventDefault();
      const data = new FormData(event.target);
      submitSignoff({
        roleId: list.roleId,
        managerId: data.get("managerId"),
        pin: data.get("pin"),
      });
    },
  }, [
    field("Manager", h("select", { name: "managerId", required: true }, [
      h("option", { value: "" }, "Choose a manager"),
      ...managers.map((person) => h("option", { value: person.id }, person.name)),
    ])),
    field("That manager's PIN", input),
    dots,
    h("div", { class: "pad" }, keys.map((key) => (key === "spacer" ? h("span", {}) : h("button", {
      type: "button",
      onClick: () => press(key),
    }, key === "back" ? "⌫" : key)))),
    h("button", { class: "button", type: "submit", disabled: state.busy ? true : null }, "Sign off"),
  ]);
}

async function submitSignoff({ roleId, managerId, pin, date }) {
  state.busy = true;
  draw();
  try {
    const payload = { roleId };
    if (managerId) payload.managerId = managerId;
    if (pin) payload.pin = pin;
    if (date) payload.date = date;
    const result = await api("sign-off", payload);
    if (result.today) state.today = result.today;
    if (result.report) state.report = result.report;
    state.signoffOpen = false;
    state.signingRoleId = "";
    const signed = (result.report?.roles || []).find((role) => role.id === roleId)?.signoff
      || result.today?.checklist?.signoff;
    state.message = signed?.managerName ? `Signed off by ${signed.managerName}.` : "List signed off.";
    state.messageOk = true;
  } catch (error) {
    setMessage(error);
  } finally {
    state.busy = false;
    draw();
  }
}

function taskButton(task) {
  return h("button", {
    class: task.done ? "task is-done" : "task",
    type: "button",
    "aria-pressed": task.done ? "true" : "false",
    disabled: state.busy,
    onClick: () => toggle(task),
  }, [
    h("span", { class: "box", "aria-hidden": "true" }),
    h("span", { class: "task-copy" }, [
      h("span", { class: "task-text" }, task.text),
      task.frequencyLabel ? h("span", { class: "task-meta" }, task.frequencyLabel) : null,
      task.done ? h("span", { class: "task-meta" }, `${task.employeeName} · ${task.atLabel}`) : null,
    ]),
  ]);
}

async function chooseRole(roleId) {
  state.busy = true;
  try {
    state.today = await api("pick-role", { roleId });
    state.todayRoleId = roleId;
    state.message = "";
  } catch (error) {
    setMessage(error);
  } finally {
    state.busy = false;
    draw();
  }
}

async function toggle(task) {
  state.busy = true;
  draw();
  try {
    state.today = await api("toggle-task", { taskId: task.id, checked: !task.done });
    state.message = "";
  } catch (error) {
    setMessage(error);
  } finally {
    state.busy = false;
    draw();
  }
}

function reportView() {
  const report = state.report;
  if (!report) return h("p", {}, "Loading the report…");
  const roles = (report.roles || []).filter(matchesDepartment);
  const totals = roles.reduce((sum, role) => ({
    completed: sum.completed + (role.completed || 0),
    total: sum.total + (role.total || 0),
    missed: sum.missed + (role.missed || 0),
  }), { completed: 0, total: 0, missed: 0 });
  return h("section", {}, [
    h("p", { class: "date-line" }, "Daily report"),
    h("h1", {}, report.dateLabel),
    departmentToggle(),
    field("Day", h("input", {
      type: "date",
      value: report.date,
      onChange: async (event) => {
        state.reportDate = event.target.value;
        try {
          state.report = await api("report", { date: state.reportDate }, "GET");
          state.message = "";
        } catch (error) {
          setMessage(error);
        }
        draw();
      },
    })),
    h("div", { class: "summary" }, [
      h("strong", {}, totals.missed ? `${totals.missed} still open` : "All caught up"),
      h("span", {}, `${totals.completed} of ${totals.total} checked off`),
    ]),
    h("a", {
      class: "button button-secondary",
      href: `${API}?action=report-csv&date=${encodeURIComponent(report.date)}`,
    }, "Download CSV"),
    ...roles.flatMap((role) => roleBlock(role, { interactive: false })),
    state.person.kind === "manager" ? h("button", {
      class: "button",
      type: "button",
      onClick: async () => {
        try {
          state.today = await api("today", {}, "GET");
          state.tab = "mine";
          state.message = "";
        } catch (error) {
          setMessage(error);
        }
        draw();
      },
    }, "My side work") : null,
  ]);
}

function reportSignoffAction(role, interactive) {
  if (interactive) return null;
  if (state.person?.kind !== "manager") return null;
  if (!roleRequiresSignoff(role) || !(role.total > 0) || role.signoff) return null;
  const unchecked = (role.sections || []).flatMap((section) => section.tasks || []).filter((task) => !task.done);
  if (state.signingRoleId === role.id) {
    return h("div", { class: "signoff-panel" }, [
      unchecked.length
        ? h("p", { class: "missed-flag" }, `${unchecked.length} still open — they will be recorded.`)
        : h("p", { class: "hint" }, "Every task on this list is checked."),
      h("button", {
        class: "button",
        type: "button",
        disabled: state.busy ? true : null,
        onClick: () => submitSignoff({ roleId: role.id, date: state.report?.date }),
      }, `Sign off as ${state.person.name}`),
      h("button", {
        class: "text-button",
        type: "button",
        onClick: () => {
          state.signingRoleId = "";
          draw();
        },
      }, "Cancel"),
    ]);
  }
  return h("button", {
    class: "button button-secondary",
    type: "button",
    disabled: state.busy ? true : null,
    onClick: () => {
      state.signingRoleId = role.id;
      draw();
    },
  }, "Sign off");
}

function roleBlock(role, { interactive }) {
  const who = role.assignee
    ? `${role.assignee.employeeName} · ${role.assignee.source === "self" ? "chose this shift" : "assigned"}`
    : "Nobody assigned";
  return [
    h("div", { class: "role-head" }, [
      h("div", {}, [
        h("h2", {}, role.name),
        role.subtitle ? h("p", {}, role.subtitle) : null,
        roleDaysLine(role) ? h("p", { class: "assignee" }, roleDaysLine(role)) : null,
        h("p", { class: "assignee" }, who),
        role.notCovered ? h("p", { class: "missed-flag" }, "Not covered") : null,
        role.coveredBy ? h("p", { class: "assignee" }, `Covered by ${role.coveredBy.name}`) : null,
        signoffStatusLine(role),
        reportSignoffAction(role, interactive),
      ]),
      h("span", { class: role.missed ? "pill is-off" : "pill" }, `${role.completed}/${role.total}`),
    ]),
    ...role.sections.flatMap((section) => [
      h("h3", { class: "section-title" }, section.title),
      ...section.tasks.map((task) => {
        if (interactive) return taskButton(task);
        return h("div", { class: task.done ? "task is-done" : "task is-missed" }, [
          h("span", { class: "box", "aria-hidden": "true" }),
          h("span", { class: "task-copy" }, [
            h("span", { class: "task-text" }, task.text),
            task.frequencyLabel ? h("span", { class: "task-meta" }, task.frequencyLabel) : null,
            task.done
              ? h("span", { class: "task-meta" }, `${task.employeeName} · ${task.atLabel}`)
              : h("span", { class: "missed-flag" }, "Missed"),
          ]),
        ]);
      }),
    ]),
  ];
}

function shiftView() {
  const report = state.report;
  const roster = state.roster;
  if (!report || !roster) return h("p", {}, "Loading the shift…");
  const people = [...roster.employees, ...roster.managers].filter((person) => person.active);
  const roles = [
    ...report.roles.filter((role) => role.active || role.assignee),
    ...(state.showAllRoles ? (report.unscheduledRoles || []) : []),
  ].filter(matchesDepartment);
  return h("section", {}, [
    h("p", { class: "date-line" }, "Who is on"),
    h("h1", {}, "Shift"),
    departmentToggle(),
    field("Day", h("input", {
      type: "date",
      value: state.shiftDate,
      onChange: async (event) => {
        state.shiftDate = event.target.value;
        try {
          state.report = await api("report", { date: state.shiftDate }, "GET");
          state.message = "";
        } catch (error) {
          setMessage(error);
        }
        draw();
      },
    })),
    h("label", { class: "check-line" }, [
      h("input", {
        type: "checkbox",
        checked: state.showAllRoles ? true : null,
        onChange: (event) => {
          state.showAllRoles = event.currentTarget.checked;
          draw();
        },
      }),
      " Show all roles",
    ]),
    h("p", { class: "hint" }, state.showAllRoles
      ? "Off-day roles are included so you can assign them if needed."
      : "Assign a role, or leave it open and the person can claim it on their phone."),
    ...roles.map((role) => h("label", { class: "field" }, [
      roleHeading(role),
      h("span", { class: "hint" }, [serviceLabel(roleService(role)), roleDaysLine(role)].filter(Boolean).join(" · ")),
      h("select", {
        onChange: (event) => saveAssignment(role.id, event.target.value),
      }, [
        h("option", { value: "", selected: !role.assignee }, "Unassigned"),
        ...people.map((person) => h("option", {
          value: person.id,
          selected: role.assignee?.employeeId === person.id,
        }, person.name)),
      ]),
      role.assignee?.source === "self" ? h("span", { class: "hint" }, `${role.assignee.employeeName} chose this shift.`) : null,
      role.notCovered ? h("span", { class: "missed-flag" }, "Not covered") : null,
      role.coveredBy ? h("span", { class: "hint" }, `Covered by ${role.coveredBy.name}`) : null,
      signoffStatusLine(role),
    ])),
  ]);
}

async function saveAssignment(roleId, employeeId) {
  try {
    state.report = await api("assign", { date: state.shiftDate, roleId, employeeId: employeeId || null });
    state.message = "Shift saved.";
    state.messageOk = true;
  } catch (error) {
    setMessage(error);
  }
  draw();
}

function teamView() {
  const roster = state.roster;
  if (!roster) return h("p", {}, "Loading the team…");
  const editing = [...roster.employees, ...roster.managers].find((person) => person.id === state.editing);
  const editingAction = editing && editing.kind === "manager" ? "save-manager" : "save-employee";
  return h("section", { class: "team-page" }, [
    h("p", { class: "date-line" }, "People"),
    h("h1", {}, "Team"),
    h("p", { class: "hint" }, "PINs should match Genius. They are stored scrambled, and this page never shows them again."),
    inventoryTools(),
    state.adding === "employee"
      ? personForm("Add an employee", "save-employee", false)
      : addPersonToggle("Add employee", "employee"),
    ...roster.employees.map((person) => personCard(person, "save-employee")),
    h("h2", { class: "section-title" }, "Managers"),
    isAdmin() && state.adding === "manager"
      ? personForm("Add a manager", "save-manager", true)
      : isAdmin() ? addPersonToggle("Add manager", "manager") : null,
    ...roster.managers.map((person) => personCard(person, "save-manager")),
    editing ? personEditModal(editing, editingAction) : null,
  ]);
}

function addPersonToggle(label, kind) {
  return h("button", {
    class: "button button-secondary add-person-toggle",
    type: "button",
    onClick: (event) => {
      event.preventDefault();
      state.adding = kind;
      state.editing = null;
      state.message = "";
      draw({ scrollTo: ".person-add" });
    },
  }, label);
}

function personForm(title, action, manager) {
  return h("form", {
    class: "panel person person-add",
    onSubmit: async (event) => {
      event.preventDefault();
      const data = new FormData(event.target);
      if (!manager && data.get("pin") !== data.get("confirm")) {
        setMessage(new Error("Those PINs do not match."));
        draw({ scrollTo: ".person-add" });
        return;
      }
      try {
        const result = await api(action, {
          name: data.get("name"),
          pin: data.get("pin") || undefined,
          password: data.get("password") || undefined,
          manager: manager || data.get("manager") === "on",
          admin: manager && isAdmin() ? data.get("admin") === "on" : undefined,
          inventoryZones: selectedInventoryZones(event.target),
        });
        state.roster.employees = result.employees;
        state.roster.managers = result.managers;
        syncSelfFromRoster();
        state.adding = null;
        state.message = `${data.get("name")} was added.`;
        state.messageOk = true;
      } catch (error) {
        setMessage(error);
      }
      draw({ scrollTo: state.messageOk ? ".banner.is-ok" : ".person-add" });
    },
  }, [
    h("div", { class: "person-row" }, [
      h("h2", {}, title),
      h("button", {
        class: "text-button",
        type: "button",
        onClick: (event) => {
          event.preventDefault();
          state.adding = null;
          state.message = "";
          draw();
        },
      }, "Cancel"),
    ]),
    field("Name", h("input", { type: "text", name: "name", required: true, autocomplete: "off" })),
    field("PIN", h("input", { type: "password", name: "pin", inputmode: "numeric", maxlength: "6", autocomplete: "new-password", required: !manager })),
    manager ? null : field("Confirm PIN", h("input", { type: "password", name: "confirm", inputmode: "numeric", maxlength: "6", autocomplete: "new-password" })),
    manager ? field("Password, if not using a PIN", h("input", { type: "password", name: "password", autocomplete: "new-password", minlength: "8" })) : null,
    manager ? null : (isAdmin() ? h("label", { class: "check-line" }, [
      h("input", { type: "checkbox", name: "manager" }),
      " Manager",
    ]) : null),
    manager && isAdmin() ? h("label", { class: "check-line" }, [
      h("input", { type: "checkbox", name: "admin" }),
      " Admin",
    ]) : null,
    inventoryZoneFields({ kind: manager ? "manager" : "employee", inventoryZones: [] }),
    manager ? null : h("p", { class: "hint" }, "They keep this PIN and see manager tools after they sign in."),
    h("button", { class: "button", type: "submit" }, title),
  ]);
}

function personCard(person, action) {
  const editing = state.editing === person.id;
  const saved = state.savedPersonId === person.id;
  return h("article", {
    class: ["person", editing ? "is-editing" : "", saved ? "is-saved" : ""].filter(Boolean).join(" "),
    "data-person-id": person.id,
  }, [
    h("div", { class: "person-row" }, [
      h("h2", {}, person.name),
      h("div", { class: "person-pills" }, [
        person.kind === "manager" ? h("span", { class: "pill" }, "Manager") : null,
        person.admin ? h("span", { class: "pill" }, "Admin") : null,
        inventoryZonePill(person),
        h("span", { class: person.active ? "pill" : "pill is-off" }, person.active ? "Active" : "Inactive"),
      ]),
    ]),
    saved ? h("p", { class: "save-confirm", role: "status" }, "Saved.") : null,
    personCardAction(person),
  ]);
}

function canEditPerson(person) {
  if (person.kind !== "manager") return true;
  if (isAdmin()) return true;
  return state.person?.id === person.id;
}

function personCardAction(person) {
  if (canEditPerson(person)) {
    return h("button", {
      class: "button button-secondary",
      type: "button",
      onClick: (event) => {
        event.preventDefault();
        state.editing = person.id;
        state.adding = null;
        state.savedPersonId = "";
        state.message = "";
        draw();
      },
    }, "Edit");
  }
  return h("p", { class: "hint" }, "Only an admin can change managers.");
}

function closePersonEdit() {
  state.editing = null;
  state.message = "";
  const stay = state.savedPersonId ? `[data-person-id="${CSS.escape(state.savedPersonId)}"]` : null;
  draw(stay ? { scrollTo: stay } : {});
}

function personEditModal(person, action) {
  const form = h("form", {
    class: "person-edit-sheet",
    tabindex: "-1",
    "aria-labelledby": "person-edit-title",
    onSubmit: async (event) => {
      event.preventDefault();
      const data = new FormData(event.target);
      try {
        const selfPinOnly = person.kind === "manager" && !isAdmin();
        const result = await api(action, selfPinOnly ? {
          id: person.id,
          name: person.name,
          pin: data.get("pin") || undefined,
          password: data.get("password") || undefined,
          active: person.active !== false,
          manager: true,
        } : {
          id: person.id,
          name: data.get("name"),
          pin: data.get("pin") || undefined,
          password: data.get("password") || undefined,
          active: data.get("active") === "on",
          manager: data.get("manager") === "on",
          admin: person.kind === "manager" || data.get("manager") === "on" ? data.get("admin") === "on" : undefined,
          inventoryZones: selectedInventoryZones(event.target),
        });
        state.roster.employees = result.employees;
        state.roster.managers = result.managers;
        syncSelfFromRoster();
        if (result.person) state.person = result.person;
        state.editing = null;
        state.savedPersonId = person.id;
        state.message = "";
        state.messageOk = true;
        draw({ scrollTo: `[data-person-id="${CSS.escape(person.id)}"]` });
      } catch (error) {
        setMessage(error);
        draw();
      }
    },
  }, [
    h("h2", { id: "person-edit-title" }, `Editing ${person.name}`),
    ...(person.kind === "manager" && !isAdmin() ? [
      field("New PIN", h("input", { type: "password", name: "pin", inputmode: "numeric", maxlength: "6", autocomplete: "new-password", placeholder: "Leave blank to keep" })),
      person.hasPassword || person.kind === "manager" ? field("New password", h("input", { type: "password", name: "password", autocomplete: "new-password", placeholder: "Leave blank to keep" })) : null,
      h("p", { class: "hint" }, "You can change your own PIN or password. Only an admin can change managers."),
    ] : [
      field("Name", h("input", { type: "text", name: "name", value: person.name, required: true, autocomplete: "off" })),
      h("div", { class: "checks" }, [
        isAdmin() ? h("label", { class: "check-line" }, [
          h("input", { type: "checkbox", name: "manager", checked: person.kind === "manager" ? true : null }),
          " Manager",
        ]) : h("input", { type: "hidden", name: "manager", value: person.kind === "manager" ? "on" : "" }),
        h("label", { class: "check-line" }, [
          h("input", { type: "checkbox", name: "active", checked: person.active ? true : null }),
          " Active",
        ]),
        isAdmin() && person.kind === "manager" ? h("label", { class: "check-line" }, [
          h("input", { type: "checkbox", name: "admin", checked: person.admin ? true : null }),
          " Admin",
        ]) : null,
      ]),
      inventoryZoneFields(person),
      field("New PIN", h("input", { type: "password", name: "pin", inputmode: "numeric", maxlength: "6", autocomplete: "new-password", placeholder: "Leave blank to keep" })),
      action === "save-manager" || isAdmin() && person.kind === "manager" ? field("New password", h("input", { type: "password", name: "password", autocomplete: "new-password", placeholder: "Leave blank to keep" })) : null,
      isAdmin() && person.kind === "manager" ? h("p", { class: "hint" }, "Admins can create, edit, and remove managers. Keep at least one active admin.") : h("p", { class: "hint" }, "Managers keep the same PIN and see manager tools after they sign in again."),
    ]),
    h("div", { class: "split" }, [
      h("button", { class: "button", type: "submit" }, "Save"),
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: (event) => {
          event.preventDefault();
          closePersonEdit();
        },
      }, "Cancel"),
    ]),
  ]);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePersonEdit();
    }
  });
  return h("div", {
    class: "person-edit-overlay",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "person-edit-title",
  }, form);
}

function syncSelfFromRoster() {
  if (!state.person || !state.roster) return;
  const mine = [...(state.roster.employees || []), ...(state.roster.managers || [])].find((person) => person.id === state.person.id);
  if (mine) {
    state.person = {
      ...state.person,
      admin: mine.admin === true,
      inventoryCount: mine.inventoryCount === true,
      inventoryZones: Array.isArray(mine.inventoryZones) ? mine.inventoryZones : [],
    };
  }
}

function inventoryTools() {
  const data = state.inventory;
  const connection = data?.connection;
  const pending = data?.pending || [];
  return h("section", { class: "panel inventory-tools" }, [
    h("h2", { class: "section-title" }, "Inventory"),
    h("p", { class: connection?.connected ? "hint" : "banner" }, connection?.message || "Open Inventory Count or refresh to check the Google Sheet connection."),
    pending.length ? h("p", { class: "hint" }, `${pending.length} count(s) waiting to sync to the sheet.`) : null,
    h("div", { class: "split" }, [
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: async () => {
          try {
            const result = await api("inventory-refresh");
            if (state.inventory) {
              state.inventory = { ...state.inventory, ...result, connection: result.connection, items: result.items, zones: result.zones, itemCount: result.itemCount, refreshedAt: result.refreshedAt };
            } else {
              state.inventory = result;
            }
            state.message = result.message || "Item list checked.";
            state.messageOk = true;
          } catch (error) {
            setMessage(error);
          }
          draw();
        },
      }, "Refresh items"),
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: async () => {
          try {
            const result = await api("inventory-sync");
            state.message = result.message;
            state.messageOk = true;
            if (canCount()) await refreshInventory({ quiet: true });
            else {
              try { state.inventory = await api("inventory", {}, "GET"); } catch { /* keep tools */ }
            }
          } catch (error) {
            setMessage(error);
          }
          draw();
        },
      }, "Sync to sheet"),
    ]),
  ]);
}

async function refreshInventory({ quiet = false } = {}) {
  const data = await api("inventory", { refresh: "1" }, "GET");
  state.inventory = data;
  const current = data.zones?.find((zone) => zone.id === state.inventoryZone);
  state.inventoryZone = current ? current.id : (data.zones?.find((zone) => zone.items.length)?.id || data.zones?.[0]?.id || "");
  const local = typeof pendingInventoryDraft === "function"
    ? pendingInventoryDraft(window.localStorage, data.count_id)
    : null;
  const merged = typeof mergeServerAndLocalDraft === "function"
    ? mergeServerAndLocalDraft(data.draft, local)
    : (local?.pending ? local : data.draft);
  const qtys = {};
  for (const [itemId, value] of Object.entries(merged?.qtys || data.draft?.qtys || {})) {
    qtys[itemId] = normalizeDraftQty(value);
  }
  state.inventoryQtys = qtys;
  state.inventoryNotes = { ...(merged?.notes || data.draft?.notes || {}) };
  if (local?.pending) {
    state.inventorySave = "saving";
    queueInventoryDraft();
  }
  if (!quiet && data.refreshError) {
    state.message = data.refreshError;
    state.messageOk = false;
  }
  return data;
}

function applyInventoryPresentation(data) {
  if (!state.inventory) state.inventory = {};
  if (data.zones) state.inventory.zones = data.zones;
  if (data.items) state.inventory.items = data.items;
  if ("hiddenItems" in data) state.inventory.hiddenItems = data.hiddenItems;
  if ("itemCount" in data) state.inventory.itemCount = data.itemCount;
  if (data.connection) state.inventory.connection = data.connection;
  if (data.refreshedAt) state.inventory.refreshedAt = data.refreshedAt;
  if (data.units) state.inventory.units = data.units;
  if (data.itemZones) state.inventory.itemZones = data.itemZones;
  if (data.orderList) state.inventory.orderList = data.orderList;
  if (data.needToOrder) state.inventory.needToOrder = data.needToOrder;
  const current = data.zones?.find((zone) => zone.id === state.inventoryZone);
  if (!current) state.inventoryZone = data.zones?.[0]?.id || state.inventoryZone || "";
}

async function openInventory() {
  state.tab = "inventory";
  ensureInventoryDraftListeners();
  draw();
  try {
    await refreshInventory();
  } catch (error) {
    setMessage(error);
  }
  draw();
}

function countedItemCount() {
  const items = (state.inventory?.zones || []).flatMap((zone) => zone.items || []);
  return items.filter((item) => itemIsCounted(item)).length;
}

function currentInventoryCountId() {
  return state.inventory?.count_id || state.inventory?.count_date || "";
}

function stashLocalInventoryDraft() {
  const countId = currentInventoryCountId();
  if (!countId || typeof stashInventoryDraft !== "function") return null;
  try {
    return stashInventoryDraft(window.localStorage, {
      count_id: countId,
      countId,
      qtys: state.inventoryQtys,
      notes: state.inventoryNotes,
      now: new Date(),
    });
  } catch {
    return null;
  }
}

function paintInventorySave() {
  const current = document.querySelector("[data-inventory-save]");
  if (!current) return;
  current.replaceWith(inventorySaveLine());
}

let inventoryFlushPromise = null;
let inventoryFlushAgain = false;

function inventorySaveText() {
  if (state.inventorySave === "saving") return "Saving…";
  if (state.inventorySave === "saved") return "Saved";
  if (state.inventorySave === "offline") return "Offline, will retry";
  return "";
}

async function flushInventoryDraft() {
  if (state.inventoryTimer) {
    clearTimeout(state.inventoryTimer);
    state.inventoryTimer = null;
  }
  const countId = currentInventoryCountId();
  if (!countId || !canCount()) return;
  const stashed = stashLocalInventoryDraft();
  if (inventoryFlushPromise) {
    inventoryFlushAgain = true;
    return inventoryFlushPromise;
  }
  state.inventorySave = "saving";
  paintInventorySave();
  inventoryFlushPromise = (async () => {
    try {
      await api("inventory-draft", {
        date: countId,
        qtys: state.inventoryQtys,
        notes: state.inventoryNotes,
      });
      if (typeof markInventoryDraftSynced === "function") {
        markInventoryDraftSynced(window.localStorage, { countId, updatedAt: stashed?.updatedAt });
      }
      state.inventorySave = "saved";
    } catch {
      state.inventorySave = "offline";
    } finally {
      inventoryFlushPromise = null;
      if (inventoryFlushAgain) {
        inventoryFlushAgain = false;
        await flushInventoryDraft();
        return;
      }
      paintInventorySave();
    }
  })();
  return inventoryFlushPromise;
}

function queueInventoryDraft() {
  stashLocalInventoryDraft();
  state.inventorySave = "saving";
  paintInventorySave();
  if (state.inventoryTimer) clearTimeout(state.inventoryTimer);
  state.inventoryTimer = setTimeout(() => {
    flushInventoryDraft();
  }, 1500);
}

function ensureInventoryDraftListeners() {
  if (window.__ukInventoryDraftBound) return;
  window.__ukInventoryDraftBound = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && state.tab === "inventory") flushInventoryDraft();
  });
  window.addEventListener("pagehide", () => {
    if (state.tab === "inventory") flushInventoryDraft();
  });
  window.addEventListener("online", () => {
    if (state.tab === "inventory" && (state.inventorySave === "offline" || state.inventorySave === "saving")) {
      flushInventoryDraft();
    }
  });
}

function inventorySaveLine() {
  const status = state.inventorySave;
  const text = inventorySaveText();
  return h("p", {
    class: ["count-save-bar", status === "offline" ? "is-offline" : "", status === "saving" ? "is-saving" : "", status === "saved" ? "is-saved" : ""].filter(Boolean).join(" "),
    "data-inventory-save": "1",
    role: "status",
  }, text || " ");
}

function inventorySubmitBar() {
  if (state.inventoryPane === "orders") return null;
  const zone = (state.inventory?.zones || []).find((item) => item.id === state.inventoryZone) || state.inventory?.zones?.[0];
  return h("div", { class: "inventory-submit-bar" }, [
    h("button", {
      class: "button",
      type: "button",
      onClick: submitInventory,
    }, zone ? `Submit ${zone.label} count` : "Submit count"),
  ]);
}

function inventoryView() {
  if (!canCount()) {
    return h("section", {}, [
      h("p", { class: "date-line" }, "Inventory"),
      h("h1", {}, "Inventory Count"),
      h("p", { class: "lede" }, "Inventory Count is not turned on for you. A manager can turn it on in Team."),
    ]);
  }
  const data = state.inventory;
  if (!data) return h("p", { class: "staff-loading" }, "Loading inventory…");
  const zone = (data.zones || []).find((item) => item.id === state.inventoryZone) || data.zones?.[0];
  const items = zone?.items || [];
  const total = data.itemCount || 0;
  const counted = countedItemCount();
  const connected = Boolean(data.connection?.connected);
  const hiddenItems = data.hiddenItems || [];
  const emptyNote = zone?.id === "kitchen"
    ? "No Kitchen items yet. Add them in the master sheet with Zone = Kitchen (for the line fridge, freezer, and coolers)."
    : (total ? "No items in this area." : "No items are cached yet. After the Google Sheet is connected, a manager can refresh the item list.");
  return h("section", { class: "inventory-page" }, [
    h("p", { class: "date-line" }, data.dateLabel || "Today"),
    h("h1", {}, "Inventory Count"),
    data.preview || data.connection?.preview ? h("p", { class: "banner" }, data.connection?.message || `Test page: submitting a zone writes to the ${data.countsTab || "Counts TEST"} tab, not the live Counts tab.`) : (connected ? null : h("p", { class: "banner" }, data.connection?.message || "Inventory is not connected to the Google Sheet yet. Counts are saved here and can be synced later.")),
    data.submitted ? h("p", { class: "hint" }, `Last submitted by ${data.submitted.counted_by}. Submitting this area again replaces today’s rows for ${zone ? zone.label : "this area"} only.`) : null,
    h("p", { class: "progress" }, [h("span", {}, `${counted} of ${total} counted`), h("span", {}, zone ? zone.label : "")]),
    h("div", { class: "meter", "aria-hidden": "true" }, h("span", { style: `width:${total ? Math.round((counted / total) * 100) : 0}%` })),
    h("div", { class: "zone-tabs", role: "tablist", "aria-label": "Storage area" }, (data.zones || []).map((item) => h("button", {
      type: "button",
      role: "tab",
      "aria-selected": state.inventoryPane !== "orders" && item.id === state.inventoryZone ? "true" : "false",
      onClick: () => {
        state.inventoryPane = "count";
        state.inventoryZone = item.id;
        state.inventorySwipe = "";
        state.inventoryMenu = "";
        releasePackSheet();
        state.inventoryPackEdit = "";
        state.inventoryPackSizeDraft = "";
        state.inventoryPackUnit = "";
        state.inventoryAddingUnit = false;
        state.inventoryNewUnit = "";
        state.inventoryAlsoEdit = "";
        state.inventoryBottleEdit = "";
        state.inventoryBottleZone = "";
        state.inventoryOptions = "";
        state.inventoryOptionsZone = "";
        state.inventoryAddingCountUnit = "";
        state.inventoryNewCountUnit = "";
        draw();
      },
    }, `${item.label}${item.items?.length ? ` (${item.items.length})` : ""}`)),
    h("button", {
      type: "button",
      role: "tab",
      class: "order-list-tab",
      "aria-selected": state.inventoryPane === "orders" ? "true" : "false",
      onClick: () => {
        state.inventoryPane = "orders";
        state.inventorySwipe = "";
        state.inventoryMenu = "";
        releasePackSheet();
        state.inventoryPackEdit = "";
        state.inventoryAlsoEdit = "";
        state.inventoryBottleEdit = "";
        state.inventoryOptions = "";
        state.inventoryOptionsZone = "";
        draw();
      },
    }, `Order list${data.orderList?.count ? ` (${data.orderList.count})` : ""}`),
    ),
    state.inventoryPane === "orders"
      ? inventoryOrderListView()
      : (items.length ? items.map((item) => inventoryRow(item)) : h("p", { class: "lede" }, emptyNote)),
    state.person.kind === "manager" ? hiddenItemsSection(hiddenItems) : null,
    inventoryUndoToast(),
    packSizeSheet(),
    alsoCountSheet(),
    bottleCountSheet(),
    itemOptionsSheet(),
    state.person.kind === "manager" ? h("div", { class: "count-actions count-actions-tools" }, [
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: async () => {
          try {
            await refreshInventory();
            state.message = state.inventory?.itemCount ? `Item list updated (${state.inventory.itemCount} items).` : (state.inventory?.connection?.message || "Item list checked.");
            state.messageOk = Boolean(state.inventory?.itemCount);
          } catch (error) {
            setMessage(error);
          }
          draw();
        },
      }, "Refresh items"),
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: async () => {
          try {
            const result = await api("inventory-sync");
            state.message = result.message;
            state.messageOk = true;
            await refreshInventory({ quiet: true });
          } catch (error) {
            setMessage(error);
          }
          draw();
        },
      }, "Sync to sheet"),
    ]) : null,
  ]);
}

function hiddenItemsSection(hiddenItems) {
  if (!hiddenItems.length && !state.inventoryHiddenOpen) return null;
  const open = state.inventoryHiddenOpen;
  return h("section", { class: "hidden-items" }, [
    h("button", {
      class: "hidden-items-toggle",
      type: "button",
      "aria-expanded": open ? "true" : "false",
      onClick: () => {
        state.inventoryHiddenOpen = !state.inventoryHiddenOpen;
        draw();
      },
    }, `Hidden items (${hiddenItems.length})`),
    open ? (hiddenItems.length
      ? hiddenItems.map((item) => h("div", { class: "hidden-item" }, [
        h("div", {}, [
          h("p", { class: "item-name" }, item.item_name),
          h("p", { class: "item-meta" }, [zoneLabel(item.zone) || item.zone, item.unit].filter(Boolean).join(" · ")),
        ]),
        h("button", {
          class: "button button-secondary button-compact",
          type: "button",
          onClick: () => setInventoryHidden(item, false),
        }, "Unhide"),
      ]))
      : h("p", { class: "hint" }, "No items are hidden.")) : null,
  ]);
}

function inventoryUndoToast() {
  const undo = state.inventoryUndo;
  if (!undo) return null;
  return h("div", { class: "inventory-undo", role: "status" }, [
    h("span", {}, undo.message),
    h("button", {
      class: "text-button",
      type: "button",
      onClick: () => setInventoryHidden(undo.item, false, { fromUndo: true }),
    }, "Undo"),
  ]);
}

function bindQtyInput(input, item, field) {
  input.addEventListener("input", () => {
    const next = input.value.replace(/[^0-9./\-\s]/g, "");
    if (next !== input.value) input.value = next;
    const entry = qtyEntry(item);
    entry[field] = input.value;
    state.inventoryQtys[qtyStateKey(item)] = entry;
    input.closest(".count-item")?.classList.toggle("is-counted", itemIsCounted(item));
    const line = input.closest(".count-item")?.querySelector("[data-bottle-on-hand]");
    if (line) line.textContent = computeBottleOnHand(item, qtyEntry(item)).text;
    updateCountProgress();
    queueInventoryDraft();
  });
  input.addEventListener("blur", () => {
    const parsed = parseCountInput(input.value);
    if (!parsed.blank && !parsed.error && input.value.includes("/")) {
      input.value = formatCountInput(parsed.value);
      const entry = qtyEntry(item);
      entry[field] = input.value;
      state.inventoryQtys[qtyStateKey(item)] = entry;
    }
    flushInventoryDraft();
  });
}

function updateCountProgress() {
  const progress = document.querySelector(".inventory-page .progress span");
  if (progress) progress.textContent = `${countedItemCount()} of ${state.inventory?.itemCount || 0} counted`;
  const meter = document.querySelector(".inventory-page .meter span");
  if (meter && state.inventory?.itemCount) meter.style.width = `${Math.round((countedItemCount() / state.inventory.itemCount) * 100)}%`;
}

function inventoryUnitSelect(item) {
  const isManager = state.person?.kind === "manager";
  const current = itemCountUnit(item);
  const choices = inventoryUnitChoices(current);
  const adding = state.inventoryAddingCountUnit === qtyStateKey(item);
  return h("select", {
    class: "count-unit-select",
    "aria-label": `Unit for ${item.item_name}`,
    onChange: (event) => {
      if (event.target.value === "__add__") {
        state.inventoryAddingCountUnit = qtyStateKey(item);
        state.inventoryNewCountUnit = "";
        draw();
        return;
      }
      state.inventoryAddingCountUnit = "";
      state.inventoryNewCountUnit = "";
      const entry = qtyEntry(item);
      entry.unit = event.target.value;
      state.inventoryQtys[qtyStateKey(item)] = entry;
      queueInventoryDraft();
    },
  }, [
    ...choices.units.map((unit) => h("option", {
      value: unit,
      selected: !adding && unit === choices.selected,
    }, unitSelectLabel(unit))),
    isManager ? h("option", { value: "__add__", selected: adding ? true : null }, "+ Add new unit…") : null,
  ]);
}

function inventoryQtyWithUnit(item) {
  const entry = qtyEntry(item);
  const input = h("input", {
    type: "text",
    inputmode: "text",
    enterkeyhint: "next",
    "aria-label": `Quantity for ${item.item_name}`,
    value: entry.units ?? "",
    placeholder: "",
    "aria-placeholder": "Not counted",
  });
  bindQtyInput(input, item, "units");
  return h("div", { class: "count-qty count-qty-with-unit" }, [
    h("span", {}, "Quantity"),
    h("div", { class: "count-qty-row" }, [
      input,
      inventoryUnitSelect(item),
    ]),
  ]);
}

function inventoryAddCountUnitRow(item) {
  if (state.person?.kind !== "manager" || state.inventoryAddingCountUnit !== qtyStateKey(item)) return null;
  const input = h("input", {
    type: "text",
    class: "count-new-unit",
    value: state.inventoryNewCountUnit || "",
    placeholder: "New unit name",
    "aria-label": "New unit name",
    onInput: (event) => {
      state.inventoryNewCountUnit = event.target.value;
    },
  });
  const add = h("button", {
    class: "button button-secondary",
    type: "button",
    onClick: async (event) => {
      event.preventDefault();
      const raw = (state.inventoryNewCountUnit || input.value || "").trim();
      if (!raw) {
        state.message = "Enter a unit name.";
        state.messageOk = false;
        draw();
        return;
      }
      try {
        const result = await api("inventory-unit", { unit: raw });
        if (result.units) state.inventory.units = result.units;
        const entry = qtyEntry(item);
        entry.unit = result.unit || raw;
        state.inventoryQtys[qtyStateKey(item)] = entry;
        state.inventoryAddingCountUnit = "";
        state.inventoryNewCountUnit = "";
        state.message = result.unit ? `Added ${result.unit}.` : "Unit added.";
        state.messageOk = true;
        queueInventoryDraft();
      } catch (error) {
        setMessage(error);
      }
      draw();
    },
  }, "Add");
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      add.click();
    } else if (event.key === "Escape") {
      event.preventDefault();
      state.inventoryAddingCountUnit = "";
      state.inventoryNewCountUnit = "";
      draw();
    }
  });
  queueMicrotask(() => input.focus());
  return h("div", { class: "count-add-unit" }, [input, add]);
}

function inventoryQtyBox(item, field, label, inputMode) {
  const entry = qtyEntry(item);
  const value = entry[field] ?? "";
  const input = h("input", {
    type: "text",
    inputmode: inputMode || "text",
    enterkeyhint: "next",
    "aria-label": `${label} for ${item.item_name}`,
    value,
    placeholder: "",
    "aria-placeholder": "Not counted",
  });
  bindQtyInput(input, item, field);
  return h("label", { class: "count-qty" }, [
    h("span", {}, label),
    input,
  ]);
}

function orderFlagStateKey(item) {
  return `${item.item_id}::${item.zone}`;
}

function itemNeedsOrder(item) {
  const flags = state.inventory?.needToOrder || {};
  return Boolean(flags[orderFlagStateKey(item)] || flags[item.item_id]);
}

function needToOrderControl(item) {
  const checked = itemNeedsOrder(item);
  return h("label", { class: ["count-need", checked ? "is-checked" : ""].filter(Boolean).join(" ") }, [
    h("input", {
      type: "checkbox",
      checked,
      "aria-label": `Need to order ${item.item_name}`,
      onChange: (event) => {
        event.stopPropagation();
        toggleNeedToOrder(item, event.target.checked);
      },
    }),
    h("span", {}, "Need to order"),
  ]);
}

async function toggleNeedToOrder(item, needed) {
  const key = orderFlagStateKey(item);
  const previous = { ...(state.inventory.needToOrder || {}) };
  const next = { ...previous };
  if (needed) next[key] = { flagged_by: state.person?.name || "", flagged_at: new Date().toISOString() };
  else delete next[key];
  state.inventory.needToOrder = next;
  try {
    const result = await api("inventory-need-to-order", { item_id: item.item_id, zone: item.zone, needed });
    if (result.needToOrder) state.inventory.needToOrder = result.needToOrder;
    if (result.orderList) state.inventory.orderList = result.orderList;
  } catch (error) {
    state.inventory.needToOrder = previous;
    setMessage(error);
    draw();
  }
}

function inventoryOrderListView() {
  const list = state.inventory?.orderList;
  const count = list?.count || 0;
  const isManager = state.person?.kind === "manager";
  if (!count) {
    return h("p", { class: "lede" }, "Nothing is marked need to order yet. Check Need to order on an item while you count.");
  }
  return h("div", { class: "order-list" }, [
    isManager ? h("div", { class: "order-list-actions" }, [
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: () => markOrdered({ clearAll: true }),
      }, "Clear all"),
    ]) : null,
    (list.vendors || []).map((vendor) => h("section", { class: "order-vendor" }, [
      h("h2", { class: "order-vendor-title" }, vendor.vendor),
      (vendor.zones || []).map((zone) => h("div", { class: "order-zone" }, [
        h("h3", { class: "order-zone-title" }, zone.zone_label),
        (zone.items || []).map((item) => h("article", { class: "order-item" }, [
          h("div", { class: "order-item-copy" }, [
            h("p", { class: "item-name" }, item.item_name),
            h("p", { class: "item-meta" }, [item.unit, item.flagged_by ? `Flagged by ${item.flagged_by}` : "", item.flagged_at_label].filter(Boolean).join(" · ")),
          ]),
          isManager ? h("button", {
            class: "button button-secondary button-compact",
            type: "button",
            onClick: () => markOrdered({ keys: [item.key] }),
          }, "Mark ordered") : null,
        ])),
      ])),
    ])),
  ]);
}

async function markOrdered(payload) {
  try {
    const result = await api("inventory-order-clear", payload);
    if (result.needToOrder) state.inventory.needToOrder = result.needToOrder;
    if (result.orderList) state.inventory.orderList = result.orderList;
    state.message = result.message || "Cleared from the order list.";
    state.messageOk = true;
  } catch (error) {
    setMessage(error);
  }
  draw();
}

function inventoryRow(item) {
  const counted = itemIsCounted(item);
  const par = item.par === "" || item.par == null ? "" : `Par ${item.par}`;
  const pack = item.pack_label || (item.pack_size ? `1 case = ${item.pack_size} ${item.unit_label || "units"}` : "");
  const unit = item.unit || "";
  const showCases = Boolean(item.show_cases || item.pack_size);
  const unitLabel = displayUnitLabel(item.unit_label || item.pack_unit || unit || "units");
  const open = state.inventorySwipe === item.item_id;
  const isManager = state.person.kind === "manager";
  const alsoIn = (item.also_in || []).filter((zone) => zone && zone !== (item.home_zone || item.zone));
  const alsoLabel = item.also_count
    ? `Also in ${zoneLabel(item.home_zone)}`
    : (alsoIn.length ? `Also in ${alsoIn.map(zoneLabel).join(", ")}` : "");
  const meta = [unit, isManager ? "" : pack, par].filter(Boolean).join(" · ");
  const front = h("div", { class: "count-item-front" }, [
    h("div", { class: "count-item-main" }, [
      h("div", { class: "count-item-copy" }, [
        h("p", { class: "item-name" }, item.item_name),
        meta ? h("p", { class: "item-meta" }, meta) : null,
        alsoLabel ? h("p", { class: "item-also" }, alsoLabel) : null,
      ]),
      isManager ? itemOptionsButton(item) : null,
    ]),
    itemUsesBottleCount(item)
      ? h("div", { class: "count-qtys is-bottle" }, [
          inventoryQtyBox(item, "open_gross_oz", "Open bottle weight (oz)", "decimal"),
          inventoryQtyBox(item, "full_bottles", "Full sealed bottles", "decimal"),
          h("p", { class: "bottle-on-hand", "data-bottle-on-hand": "1" }, computeBottleOnHand(item, qtyEntry(item)).text),
        ])
      : h("div", { class: "count-qty-block" }, [
          h("div", { class: ["count-qtys", showCases ? "has-cases" : ""].filter(Boolean).join(" ") }, [
            showCases ? inventoryQtyBox(item, "cases", "Cases") : null,
            inventoryQtyWithUnit(item),
          ]),
          inventoryAddCountUnitRow(item),
        ]),
    needToOrderControl(item),
  ]);
  const hideBtn = isManager ? h("button", {
    class: "count-hide-action",
    type: "button",
    tabindex: open ? "0" : "-1",
    onClick: (event) => {
      event.preventDefault();
      event.stopPropagation();
      setInventoryHidden(item, true);
    },
  }, "Hide") : null;
  const row = h("article", {
    class: ["count-item", counted ? "is-counted" : "", isManager ? "is-manager" : "", open ? "is-open" : ""].filter(Boolean).join(" "),
  }, [
    isManager ? h("div", { class: "count-swipe-actions", "aria-hidden": open ? "false" : "true" }, hideBtn) : null,
    front,
  ]);
  if (isManager) attachHideSwipe(row, item);
  return h("div", { class: "count-swipe" }, [row]);
}

function openPackSizeSheet(item) {
  state.inventoryOptions = "";
  state.inventoryOptionsZone = "";
  state.inventoryAlsoEdit = "";
  state.inventoryBottleEdit = "";
  state.inventoryBottleZone = "";
  state.inventoryPackEdit = item.item_id;
  state.inventoryPackSizeDraft = item.pack_size == null || item.pack_size === "" ? "" : String(item.pack_size);
  state.inventoryPackUnit = item.pack_unit || item.unit_label || "units";
  state.inventoryAddingUnit = false;
  state.inventoryNewUnit = "";
  state.inventorySwipe = "";
  state.inventoryMenu = "";
  draw();
}

function openBottleCountSheet(item) {
  state.inventoryOptions = "";
  state.inventoryOptionsZone = "";
  state.inventoryPackEdit = "";
  state.inventoryAlsoEdit = "";
  state.inventoryBottleEdit = item.item_id;
  state.inventoryBottleZone = item.zone;
  state.inventorySwipe = "";
  state.inventoryMenu = "";
  draw();
}

function closeBottleCountSheet() {
  releasePackSheet();
  state.inventoryBottleEdit = "";
  state.inventoryBottleZone = "";
  draw();
}

function bottleCountSheet() {
  if (state.person?.kind !== "manager" || !state.inventoryBottleEdit) return null;
  const item = (state.inventory?.items || []).find((row) => row.item_id === state.inventoryBottleEdit && row.zone === (state.inventoryBottleZone || row.zone))
    || findInventoryItem(state.inventoryBottleEdit);
  if (!item) return null;
  const zone = state.inventoryBottleZone || item.zone;
  const current = (item.zone_units || {})[zone] || {};
  const modeValue = itemUsesBottleCount(item) || isBottleModeValue(current.count_mode) ? "open_bottle" : "standard";
  const modeSelect = h("select", {
    "aria-label": "Count method",
    class: "pack-sheet-unit",
  }, [
    h("option", { value: "standard", selected: modeValue === "standard" ? true : null }, "Cases / units"),
    h("option", { value: "open_bottle", selected: modeValue === "open_bottle" ? true : null }, "Open bottle weight + full sealed bottles"),
  ]);
  const tareInput = h("input", {
    type: "text",
    inputmode: "decimal",
    enterkeyhint: "next",
    value: current.empty_bottle_oz == null || current.empty_bottle_oz === "" ? (item.empty_bottle_oz == null ? "" : String(item.empty_bottle_oz)) : String(current.empty_bottle_oz),
    "aria-label": "Empty bottle weight (oz)",
    placeholder: "Don't guess",
    class: "pack-sheet-qty",
  });
  const netInput = h("input", {
    type: "text",
    inputmode: "decimal",
    enterkeyhint: "done",
    value: current.full_bottle_net_oz == null || current.full_bottle_net_oz === "" ? (item.full_bottle_net_oz == null ? "" : String(item.full_bottle_net_oz)) : String(current.full_bottle_net_oz),
    "aria-label": "Full bottle contents (oz)",
    placeholder: "Don't guess",
    class: "pack-sheet-qty",
  });
  const form = h("form", {
    class: "pack-sheet",
    tabindex: "-1",
    "aria-labelledby": "bottle-sheet-title",
    onSubmit: async (event) => {
      event.preventDefault();
      const tare = parseCountInput(tareInput.value);
      const net = parseCountInput(netInput.value);
      if (tare.error || (!tare.blank && tare.value < 0) || net.error || (!net.blank && net.value <= 0)) {
        setMessage(new Error("Enter the empty bottle weight and full bottle contents as numbers, or leave a field blank if you don't know it yet."));
        return;
      }
      const zoneUnits = { ...(item.zone_units || {}) };
      zoneUnits[zone] = {
        ...(zoneUnits[zone] || {}),
        unit: (zoneUnits[zone] || {}).unit || item.unit || "",
        pack_size: (zoneUnits[zone] || {}).pack_size ?? item.pack_size ?? "",
        count_mode: modeSelect.value,
        empty_bottle_oz: tare.blank ? "" : tare.value,
        full_bottle_net_oz: net.blank ? "" : net.value,
      };
      try {
        const result = await api("inventory-item-zone", {
          item_id: item.item_id,
          home_zone: item.home_zone || item.zone,
          also_in: item.also_in || [],
          zone_units: zoneUnits,
          conversions: item.conversions || [],
          base_unit: item.base_unit || (modeSelect.value === "open_bottle" ? "oz" : ""),
        });
        applyInventoryPresentation(result);
        releasePackSheet();
        state.inventoryBottleEdit = "";
        state.inventoryBottleZone = "";
        state.message = result.message || "Bottle count settings saved.";
        state.messageOk = true;
      } catch (error) {
        setMessage(error);
      }
      draw();
    },
  }, [
    h("h2", { id: "bottle-sheet-title" }, item.item_name),
    h("p", { class: "hint" }, `For ${zoneLabel(zone)}. Empty bottle weight is the bottle only, with nothing in it. Full bottle contents is the net amount of product in a sealed bottle — not the weight of a full bottle including glass. If a bottle is marked 17.5 oz, enter which of those it is; don't assume.`),
    field("Count method", modeSelect),
    field("Empty bottle weight (oz)", tareInput),
    field("Full bottle contents (oz)", netInput),
    h("div", { class: "split pack-sheet-actions" }, [
      h("button", { class: "button", type: "submit" }, "Save"),
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: (event) => {
          event.preventDefault();
          closeBottleCountSheet();
        },
      }, "Cancel"),
    ]),
  ]);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeBottleCountSheet();
    }
  });
  const overlay = h("div", {
    class: "pack-sheet-overlay",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "bottle-sheet-title",
    onClick: (event) => {
      if (event.target === event.currentTarget) closeBottleCountSheet();
    },
  }, form);
  queueMicrotask(() => bindPackSheetOverlay(overlay));
  return overlay;
}

function isBottleModeValue(value) {
  const text = String(value || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return text === "open_bottle" || text === "bottle" || text === "bottle_weight" || text === "partial_weight";
}

function openItemLocationSheet(item) {
  const home = item.home_zone || item.zone;
  const alsoIn = (item.also_in || []).filter((zone) => zone && zone !== home);
  const zoneUnits = { ...(item.zone_units || {}) };
  if (!zoneUnits[home]) zoneUnits[home] = { unit: item.unit || item.unit_label || "", pack_size: item.pack_size || "" };
  state.inventoryAlsoEdit = item.item_id;
  state.inventoryAlsoDraft = {
    origin_home: home,
    home_zone: home,
    also_in: alsoIn.slice(),
    kept: [home, ...alsoIn],
    zone_units: zoneUnits,
    conversions: (item.conversions || []).map((row) => ({ ...row })),
    base_unit: item.base_unit || "",
    showConversion: Boolean((item.conversions || []).length),
    keepOneNote: false,
  };
  state.inventoryPackEdit = "";
  state.inventoryBottleEdit = "";
  state.inventoryBottleZone = "";
  state.inventoryAddingUnit = false;
  state.inventoryAddingUnitZone = "";
  state.inventoryNewUnit = "";
  state.inventorySwipe = "";
  state.inventoryMenu = "";
  state.inventoryOptions = "";
  state.inventoryOptionsZone = "";
  draw();
}

function closeAlsoCountSheet() {
  releasePackSheet();
  state.inventoryAlsoEdit = "";
  state.inventoryAlsoDraft = null;
  state.inventoryAddingUnit = false;
  state.inventoryAddingUnitZone = "";
  state.inventoryNewUnit = "";
  draw();
}

function alsoCountUnitSelect(zone, current) {
  const choices = inventoryUnitChoices(current || "unit");
  const adding = Boolean(state.inventoryAddingUnit && state.inventoryAddingUnitZone === zone);
  return h("select", {
    "aria-label": `Count unit in ${zoneLabel(zone)}`,
    class: "pack-sheet-unit",
    onChange: (event) => {
      if (event.target.value === "__add__") {
        state.inventoryAddingUnit = true;
        state.inventoryAddingUnitZone = zone;
        state.inventoryNewUnit = "";
        draw();
        return;
      }
      state.inventoryAddingUnit = false;
      state.inventoryAddingUnitZone = "";
      const draft = state.inventoryAlsoDraft || { zone_units: {} };
      draft.zone_units = { ...(draft.zone_units || {}) };
      draft.zone_units[zone] = { ...(draft.zone_units[zone] || {}), unit: event.target.value };
      state.inventoryAlsoDraft = draft;
      draw();
    },
  }, [
    ...choices.units.map((unit) => h("option", { value: unit, selected: unit === (adding ? "__add__" : choices.selected) }, unit)),
    h("option", { value: "__add__", selected: adding ? true : null }, "+ Add new unit…"),
  ]);
}

function alsoCountAddUnitRow(zone) {
  if (!(state.inventoryAddingUnit && state.inventoryAddingUnitZone === zone)) return null;
  const newUnitInput = h("input", {
    type: "text",
    inputmode: "text",
    autocomplete: "off",
    enterkeyhint: "done",
    value: state.inventoryNewUnit || "",
    "aria-label": "New unit name",
    placeholder: "bag",
    class: "pack-sheet-new-unit",
    onInput: (event) => {
      state.inventoryNewUnit = event.target.value;
    },
  });
  return h("div", { class: "pack-sheet-add-unit" }, [
    newUnitInput,
    h("button", {
      class: "button",
      type: "button",
      onClick: async (event) => {
        event.preventDefault();
        const raw = (state.inventoryNewUnit || newUnitInput.value || "").trim();
        if (!raw) {
          setMessage(new Error("Enter a unit name."));
          draw();
          return;
        }
        try {
          const result = await api("inventory-unit", { unit: raw });
          if (result.units && state.inventory) state.inventory.units = result.units;
          const draft = state.inventoryAlsoDraft || { zone_units: {} };
          draft.zone_units = { ...(draft.zone_units || {}) };
          draft.zone_units[zone] = { ...(draft.zone_units[zone] || {}), unit: result.unit || raw };
          state.inventoryAlsoDraft = draft;
          state.inventoryAddingUnit = false;
          state.inventoryAddingUnitZone = "";
          state.inventoryNewUnit = "";
          state.message = "";
        } catch (error) {
          setMessage(error);
        }
        draw();
      },
    }, "Save"),
  ]);
}

function itemKeptZones(draft, item) {
  if (Array.isArray(draft?.kept) && draft.kept.length) {
    return INVENTORY_ZONE_IDS.filter((zone) => draft.kept.includes(zone));
  }
  const home = draft?.home_zone || item?.home_zone || item?.zone;
  const also = draft?.also_in || [];
  return INVENTORY_ZONE_IDS.filter((zone) => zone === home || also.includes(zone));
}

function deriveKeptHome(kept, originHome) {
  if (originHome && kept.includes(originHome)) return originHome;
  return INVENTORY_ZONE_IDS.find((zone) => kept.includes(zone)) || kept[0] || "";
}

function zoneUnitForDraft(draft, zone, item) {
  const raw = String(draft?.zone_units?.[zone]?.unit || "").trim();
  if (raw) return raw;
  return String(item?.unit || item?.unit_label || "").trim();
}

function uniqueKeptUnits(draft, item) {
  const units = [];
  const seen = new Set();
  for (const zone of itemKeptZones(draft, item)) {
    const unit = zoneUnitForDraft(draft, zone, item);
    const key = unitOptionKey(unit) || unit;
    if (!key || seen.has(key)) continue;
    seen.add(key);
    units.push(unit);
  }
  return units;
}

function unitsNeedConversion(units) {
  if (!units || units.length < 2) return false;
  const keys = units.map((unit) => unitOptionKey(unit) || unit);
  const first = keys[0];
  return keys.some((key) => {
    if (key === first) return false;
    const pair = `${first}->${key}`;
    return pair !== "oz->lb" && pair !== "lb->oz";
  });
}

function setKeptZones(draft, kept, originHome) {
  const next = INVENTORY_ZONE_IDS.filter((zone) => kept.includes(zone));
  const home = deriveKeptHome(next, originHome || draft.origin_home);
  return {
    ...draft,
    kept: next,
    home_zone: home,
    also_in: next.filter((zone) => zone !== home),
    keepOneNote: false,
  };
}

function alsoCountSheet() {
  if (state.person?.kind !== "manager" || !state.inventoryAlsoEdit) return null;
  const item = findInventoryItem(state.inventoryAlsoEdit);
  if (!item) return null;
  const draft = state.inventoryAlsoDraft || { home_zone: "", also_in: [], kept: [], zone_units: {}, conversions: [], base_unit: "" };
  const originHome = draft.origin_home || item.home_zone || item.zone;
  const kept = itemKeptZones(draft, item);
  const home = deriveKeptHome(kept, originHome);
  const defaultUnit = item.unit || item.unit_label || "unit";
  const distinctUnits = uniqueKeptUnits({ ...draft, kept, home_zone: home }, item);
  const homeUnit = zoneUnitForDraft(draft, home, item) || defaultUnit;
  const showConversion = Boolean(draft.showConversion || (draft.conversions || []).length) && unitsNeedConversion(distinctUnits);
  const canConvert = unitsNeedConversion(distinctUnits);

  const form = h("form", {
    class: "pack-sheet item-options-sheet kept-sheet",
    tabindex: "-1",
    "aria-labelledby": "item-location-title",
    onSubmit: async (event) => {
      event.preventDefault();
      if (state.inventoryAddingUnit) return;
      const currentKept = itemKeptZones(state.inventoryAlsoDraft || draft, item);
      if (!currentKept.length) {
        state.inventoryAlsoDraft = { ...draft, keepOneNote: true };
        draw();
        return;
      }
      const nextHome = deriveKeptHome(currentKept, originHome);
      const zoneUnits = { ...(draft.zone_units || {}) };
      for (const zone of currentKept) {
        zoneUnits[zone] = {
          ...(zoneUnits[zone] || {}),
          unit: zoneUnitForDraft(state.inventoryAlsoDraft || draft, zone, item) || defaultUnit,
        };
      }
      const conversions = [];
      form.querySelectorAll("[data-conversion-from]").forEach((input) => {
        const from = input.getAttribute("data-conversion-from");
        const to = input.getAttribute("data-conversion-to");
        const factor = String(input.value || "").trim();
        if (from && to && factor) conversions.push({ from, to, factor });
      });
      try {
        const result = await api("inventory-item-zone", {
          item_id: item.item_id,
          home_zone: nextHome,
          also_in: currentKept.filter((zone) => zone !== nextHome),
          zone_units: zoneUnits,
          conversions,
          base_unit: zoneUnitForDraft(state.inventoryAlsoDraft || draft, nextHome, item) || defaultUnit,
        });
        applyInventoryPresentation(result);
        releasePackSheet();
        state.inventoryAlsoEdit = "";
        state.inventoryAlsoDraft = null;
        state.inventoryAddingUnit = false;
        state.inventoryAddingUnitZone = "";
        state.inventoryNewUnit = "";
        const areas = currentKept.map(zoneLabel).filter(Boolean);
        state.message = areas.length > 1
          ? `Kept in ${areas.slice(0, -1).join(", ")} and ${areas[areas.length - 1]}.`
          : (result.message || `Kept in ${zoneLabel(nextHome)}.`);
        if (result.message && /^Moved to /i.test(result.message) && currentKept.length === 1) {
          state.message = result.message;
        }
        state.messageOk = true;
      } catch (error) {
        setMessage(error);
      }
      draw();
    },
  }, [
    h("h2", { id: "item-location-title" }, "Where is this kept?"),
    h("p", { class: "hint" }, item.item_name),
    h("p", { class: "hint" }, "Check every area where you count this item."),
    draft.keepOneNote ? h("p", { class: "banner" }, "Keep at least one area checked.") : null,
    h("div", { class: "kept-zones" }, INVENTORY_ZONE_IDS.map((zone) => {
      const checked = kept.includes(zone);
      const currentUnit = zoneUnitForDraft(draft, zone, item) || defaultUnit;
      return h("div", { class: ["kept-zone", checked ? "is-checked" : ""].filter(Boolean).join(" ") }, [
        h("label", { class: "kept-zone-toggle" }, [
          h("input", {
            type: "checkbox",
            checked,
            "aria-label": zoneLabel(zone),
            onChange: (event) => {
              const next = new Set(itemKeptZones(state.inventoryAlsoDraft || draft, item));
              if (event.target.checked) {
                next.add(zone);
                const zoneUnits = { ...(draft.zone_units || {}) };
                if (!String(zoneUnits[zone]?.unit || "").trim()) {
                  zoneUnits[zone] = { ...(zoneUnits[zone] || {}), unit: defaultUnit };
                }
                state.inventoryAlsoDraft = setKeptZones({ ...draft, zone_units: zoneUnits }, [...next], originHome);
              } else {
                if (next.size <= 1) {
                  state.inventoryAlsoDraft = { ...draft, keepOneNote: true };
                } else {
                  next.delete(zone);
                  state.inventoryAlsoDraft = setKeptZones(draft, [...next], originHome);
                }
              }
              draw();
            },
          }),
          h("span", {}, zoneLabel(zone)),
        ]),
        checked ? h("div", { class: "kept-zone-details" }, [
          h("label", { class: "count-qty" }, [
            h("span", {}, "Unit"),
            alsoCountUnitSelect(zone, currentUnit),
          ]),
          alsoCountAddUnitRow(zone),
        ]) : null,
      ]);
    })),
    canConvert ? (showConversion
      ? h("div", { class: "kept-conversions" }, distinctUnits.filter((unit) => unitOptionKey(unit) !== unitOptionKey(homeUnit)).map((unit) => {
          const existing = (draft.conversions || []).find((row) => unitOptionKey(row.from) === unitOptionKey(unit) && unitOptionKey(row.to) === unitOptionKey(homeUnit))
            || (draft.conversions || []).find((row) => unitOptionKey(row.from) === unitOptionKey(homeUnit) && unitOptionKey(row.to) === unitOptionKey(unit));
          let factor = "";
          if (existing) {
            factor = unitOptionKey(existing.from) === unitOptionKey(unit) ? String(existing.factor) : "";
            if (!factor && existing.factor) {
              const inverse = Number(existing.factor);
              factor = inverse ? String(Number((1 / inverse).toFixed(6))) : "";
            }
          }
          return h("label", { class: "kept-conversion" }, [
            h("span", {}, `1 ${unitSelectLabel(unit)} =`),
            h("input", {
              type: "text",
              inputmode: "decimal",
              class: "kept-conversion-factor",
              "data-conversion-from": unit,
              "data-conversion-to": homeUnit,
              value: factor,
              "aria-label": `How many ${unitSelectLabel(homeUnit)} are in 1 ${unitSelectLabel(unit)}`,
            }),
            h("span", {}, unitSelectLabel(homeUnit)),
          ]);
        }))
      : h("button", {
          class: "kept-conversion-link",
          type: "button",
          onClick: (event) => {
            event.preventDefault();
            state.inventoryAlsoDraft = { ...draft, showConversion: true };
            draw();
          },
        }, "Add a conversion")) : null,
    h("div", { class: "split pack-sheet-actions" }, [
      h("button", { class: "button", type: "submit" }, "Save"),
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: (event) => {
          event.preventDefault();
          closeAlsoCountSheet();
        },
      }, "Cancel"),
    ]),
  ]);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeAlsoCountSheet();
    }
  });
  const overlay = h("div", {
    class: "pack-sheet-overlay is-bottom",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "item-location-title",
    onClick: (event) => {
      if (event.target === event.currentTarget) closeAlsoCountSheet();
    },
  }, form);
  queueMicrotask(() => bindPackSheetOverlay(overlay));
  return overlay;
}




let packSheetCleanup = null;

function releasePackSheet() {
  if (typeof packSheetCleanup === "function") packSheetCleanup();
  packSheetCleanup = null;
}

function closePackSizeSheet() {
  releasePackSheet();
  state.inventoryPackEdit = "";
  state.inventoryPackSizeDraft = "";
  state.inventoryPackUnit = "";
  state.inventoryAddingUnit = false;
  state.inventoryNewUnit = "";
  draw();
}

function unitOptionKey(value) {
  return String(value || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function singularUnitKey(value) {
  const key = unitOptionKey(value);
  if (!key) return "";
  if (key.endsWith("s") && !key.endsWith("ss") && key.length > 3) return key.slice(0, -1);
  return key;
}

function findUnitOption(value, units) {
  const key = unitOptionKey(value);
  if (!key) return "";
  const list = units || [];
  return list.find((unit) => unitOptionKey(unit) === key)
    || list.find((unit) => singularUnitKey(unit) === singularUnitKey(key))
    || "";
}

function inventoryUnitChoices(current) {
  const units = [...(state.inventory?.units || [])];
  if (!units.includes("unit")) units.push("unit");
  units.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  const selected = findUnitOption(current, units) || unitOptionKey(current);
  if (selected && !findUnitOption(selected, units)) units.unshift(selected);
  return { units, selected: findUnitOption(selected, units) || selected };
}

function currentVisualViewport() {
  const view = window.visualViewport;
  if (view) {
    return {
      offsetTop: view.offsetTop,
      offsetLeft: view.offsetLeft,
      height: view.height,
      width: view.width,
    };
  }
  return {
    offsetTop: 0,
    offsetLeft: 0,
    height: window.innerHeight,
    width: window.innerWidth,
  };
}

function syncPackSheetOverlay(overlay) {
  if (!overlay || typeof applyPackSheetOverlay !== "function") return;
  const app = overlay.closest(".staff-app") || document.querySelector(".staff-app");
  const appRect = (app || overlay.parentElement || overlay).getBoundingClientRect();
  applyPackSheetOverlay(overlay, appRect, currentVisualViewport());
}

function bindPackSheetOverlay(overlay) {
  releasePackSheet();
  const main = document.querySelector(".staff-main");
  const previousOverflow = main ? main.style.overflow : "";
  if (main) main.style.overflow = "hidden";
  const previousBody = document.body.style.overflow;
  const previousHtml = document.documentElement.style.overflow;
  document.body.style.overflow = "hidden";
  document.documentElement.style.overflow = "hidden";

  const sync = () => syncPackSheetOverlay(overlay);
  const preventBackgroundScroll = (event) => {
    if (event.target.closest?.(".pack-sheet")) return;
    event.preventDefault();
  };
  sync();
  const view = window.visualViewport;
  view?.addEventListener("resize", sync);
  view?.addEventListener("scroll", sync);
  window.addEventListener("resize", sync);
  overlay.addEventListener("touchmove", preventBackgroundScroll, { passive: false });

  packSheetCleanup = () => {
    view?.removeEventListener("resize", sync);
    view?.removeEventListener("scroll", sync);
    window.removeEventListener("resize", sync);
    overlay.removeEventListener("touchmove", preventBackgroundScroll);
    if (main) main.style.overflow = previousOverflow;
    document.body.style.overflow = previousBody;
    document.documentElement.style.overflow = previousHtml;
  };
}

function packSizeSheet() {
  if (state.person?.kind !== "manager" || !state.inventoryPackEdit) return null;
  const item = findInventoryItem(state.inventoryPackEdit);
  if (!item) return null;
  const sizeValue = state.inventoryPackSizeDraft != null
    ? String(state.inventoryPackSizeDraft)
    : (item.pack_size == null || item.pack_size === "" ? "" : String(item.pack_size));
  const unitValue = state.inventoryPackUnit || item.pack_unit || item.unit_label || "unit";
  const choices = inventoryUnitChoices(unitValue);
  if (!state.inventoryPackUnit) state.inventoryPackUnit = choices.selected;
  const sizeInput = h("input", {
    type: "text",
    inputmode: "decimal",
    enterkeyhint: "done",
    value: sizeValue,
    "aria-label": "How many units in 1 case?",
    class: "pack-sheet-qty",
    onInput: (event) => {
      state.inventoryPackSizeDraft = event.target.value;
    },
  });
  const unitSelect = h("select", {
    "aria-label": "Unit name",
    class: "pack-sheet-unit",
    onChange: (event) => {
      if (event.target.value === "__add__") {
        state.inventoryAddingUnit = true;
        state.inventoryNewUnit = "";
        draw();
        return;
      }
      state.inventoryAddingUnit = false;
      state.inventoryPackUnit = event.target.value;
      state.inventoryNewUnit = "";
    },
  }, [
    ...choices.units.map((unit) => h("option", {
      value: unit,
      selected: unit === (state.inventoryAddingUnit ? "__add__" : choices.selected),
    }, unit)),
    h("option", { value: "__add__", selected: Boolean(state.inventoryAddingUnit) }, "+ Add new unit…"),
  ]);
  const newUnitInput = h("input", {
    type: "text",
    inputmode: "text",
    autocomplete: "off",
    enterkeyhint: "done",
    value: state.inventoryNewUnit || "",
    "aria-label": "New unit name",
    placeholder: "bag",
    class: "pack-sheet-new-unit",
    onInput: (event) => {
      state.inventoryNewUnit = event.target.value;
    },
  });
  const addUnitRow = state.inventoryAddingUnit
    ? h("div", { class: "pack-sheet-add-unit" }, [
        newUnitInput,
        h("button", {
          class: "button",
          type: "button",
          onClick: async (event) => {
            event.preventDefault();
            const raw = (state.inventoryNewUnit || newUnitInput.value || "").trim();
            if (!raw) {
              setMessage(new Error("Enter a unit name."));
              draw();
              return;
            }
            try {
              const result = await api("inventory-unit", { unit: raw });
              if (result.units) state.inventory.units = result.units;
              state.inventoryPackUnit = result.unit || raw;
              state.inventoryAddingUnit = false;
              state.inventoryNewUnit = "";
              state.message = "";
            } catch (error) {
              setMessage(error);
            }
            draw();
          },
        }, "Save"),
      ])
    : null;
  const form = h("form", {
    class: "pack-sheet",
    tabindex: "-1",
    "aria-labelledby": "pack-sheet-title",
    onSubmit: async (event) => {
      event.preventDefault();
      if (state.inventoryAddingUnit) return;
      const parsed = parseCountInput(sizeInput.value);
      if (parsed.error || (!parsed.blank && parsed.value <= 0)) {
        setMessage(new Error("Enter how many units are in one case, or leave it blank to clear."));
        return;
      }
      const unit = state.inventoryPackUnit || choices.selected;
      if (!unit || unit === "__add__") {
        setMessage(new Error("Pick a unit, or add a new one."));
        return;
      }
      try {
        const result = await api("inventory-packsize", {
          item_id: item.item_id,
          pack_size: parsed.blank ? "" : parsed.value,
          unit,
        });
        applyInventoryPresentation(result);
        state.inventorySave = "saved";
        releasePackSheet();
        state.inventoryPackEdit = "";
        state.inventoryPackSizeDraft = "";
        state.inventoryPackUnit = "";
        state.inventoryAddingUnit = false;
        state.inventoryNewUnit = "";
        state.message = "";
      } catch (error) {
        setMessage(error);
      }
      draw();
    },
  }, [
    h("h2", { id: "pack-sheet-title" }, item.item_name),
    field("How many units in 1 case?", sizeInput),
    field("Unit name", unitSelect),
    addUnitRow,
    h("p", { class: "hint" }, "For example, 1 case = 10 bags."),
    h("div", { class: "split pack-sheet-actions" }, [
      h("button", { class: "button", type: "submit" }, "Save"),
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: (event) => {
          event.preventDefault();
          closePackSizeSheet();
        },
      }, "Cancel"),
    ]),
  ]);
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePackSizeSheet();
    }
  });
  const overlay = h("div", {
    class: "pack-sheet-overlay",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "pack-sheet-title",
    onClick: (event) => {
      if (event.target === event.currentTarget) closePackSizeSheet();
    },
  }, form);
  queueMicrotask(() => bindPackSheetOverlay(overlay));
  return overlay;
}

function itemOptionsButton(item) {
  if (state.person?.kind !== "manager") return null;
  const open = state.inventoryOptions === item.item_id && (state.inventoryOptionsZone || item.zone) === item.zone;
  return h("button", {
    class: "item-options-button",
    type: "button",
    "data-options-for": `${item.item_id}::${item.zone}`,
    "aria-haspopup": "dialog",
    "aria-expanded": open ? "true" : "false",
    "aria-label": `Options for ${item.item_name}`,
    onClick: (event) => {
      event.preventDefault();
      event.stopPropagation();
      openItemOptions(item);
    },
  }, "⋯ Options");
}

function openItemOptions(item) {
  state.inventoryOptions = item.item_id;
  state.inventoryOptionsZone = item.zone;
  state.inventoryMenu = "";
  state.inventorySwipe = "";
  state.inventoryPackEdit = "";
  state.inventoryAlsoEdit = "";
  state.inventoryBottleEdit = "";
  state.inventoryBottleZone = "";
  draw();
}

function closeItemOptions() {
  releasePackSheet();
  const itemId = state.inventoryOptions;
  const zone = state.inventoryOptionsZone;
  state.inventoryOptions = "";
  state.inventoryOptionsZone = "";
  draw();
  queueMicrotask(() => {
    const button = document.querySelector(`[data-options-for="${itemId}::${zone}"]`);
    button?.focus();
  });
}

function findOptionsItem() {
  const itemId = state.inventoryOptions;
  const zone = state.inventoryOptionsZone;
  return (state.inventory?.items || []).find((row) => row.item_id === itemId && row.zone === (zone || row.zone))
    || findInventoryItem(itemId);
}

function itemOptionsSheet() {
  if (state.person?.kind !== "manager" || !state.inventoryOptions) return null;
  const item = findOptionsItem();
  if (!item) return null;
  const packSet = item.pack_size != null && item.pack_size !== "";
  const packLabel = item.pack_label || (packSet ? `1 case = ${item.pack_size} ${item.pack_unit || item.unit_label || "units"}` : "");
  const alsoIn = (item.also_in || []).filter((zone) => zone && zone !== (item.home_zone || item.zone));
  const actions = [
    {
      title: "Set case size",
      hint: packSet ? packLabel : "How many units are in one case.",
      onChoose: () => openPackSizeSheet(item),
    },
    {
      title: "Set bottle count",
      hint: itemUsesBottleCount(item)
        ? "Edit the empty-bottle weight and full-bottle size."
        : "Weigh the open bottle and count sealed bottles.",
      onChoose: () => openBottleCountSheet(item),
    },
    {
      title: "Where is this kept?",
      hint: [zoneLabel(item.home_zone || item.zone), ...alsoIn.map(zoneLabel)].filter(Boolean).join(", ") || "Choose the areas where you count this item.",
      onChoose: () => openItemLocationSheet(item),
    },
    {
      title: "Hide item",
      hint: "Remove it from the count list. You can unhide it later.",
      onChoose: () => {
        closeItemOptions();
        setInventoryHidden(item, true);
      },
    },
  ];
  const rows = actions.map((action, index) => h("button", {
    class: "item-options-action",
    type: "button",
    onClick: (event) => {
      event.preventDefault();
      action.onChoose();
    },
  }, [
    h("span", { class: "item-options-action-title" }, action.title),
    h("span", { class: "item-options-action-hint" }, action.hint),
  ]));
  const sheet = h("div", {
    class: "pack-sheet item-options-sheet",
    tabindex: "-1",
  }, [
    h("h2", { id: "item-options-title" }, "Options"),
    h("p", { class: "hint" }, item.item_name),
    h("div", { class: "item-options-actions" }, rows),
    h("button", {
      class: "button button-secondary",
      type: "button",
      onClick: (event) => {
        event.preventDefault();
        closeItemOptions();
      },
    }, "Close"),
  ]);
  sheet.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closeItemOptions();
      return;
    }
    if (event.key !== "Tab") return;
    const focusable = [...sheet.querySelectorAll("button")];
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  const overlay = h("div", {
    class: "pack-sheet-overlay is-bottom",
    role: "dialog",
    "aria-modal": "true",
    "aria-labelledby": "item-options-title",
    onClick: (event) => {
      if (event.target === event.currentTarget) closeItemOptions();
    },
  }, sheet);
  queueMicrotask(() => {
    bindPackSheetOverlay(overlay);
    sheet.querySelector(".item-options-action")?.focus();
  });
  return overlay;
}

function attachHideSwipe(row, item) {
  const front = row.querySelector(".count-item-front");
  if (!front) return;
  let startX = 0;
  let startY = 0;
  let startOffset = 0;
  let tracking = false;
  let dragging = false;
  let pointerId = null;

  const currentOffset = () => (state.inventorySwipe === item.item_id ? -HIDE_REVEAL : 0);

  const endDrag = (event) => {
    if (!tracking) return;
    tracking = false;
    row.classList.remove("is-dragging");
    if (!dragging) return;
    dragging = false;
    try { if (pointerId != null) row.releasePointerCapture(pointerId); } catch { /* ignore */ }
    const dx = event.clientX - startX;
    const next = Math.min(0, Math.max(-HIDE_REVEAL, startOffset + dx));
    const open = next <= -HIDE_REVEAL * 0.4 || dx < -24;
    state.inventorySwipe = open ? item.item_id : (state.inventorySwipe === item.item_id ? "" : state.inventorySwipe);
    state.inventoryMenu = "";
    draw();
  };

  row.addEventListener("pointerdown", (event) => {
    if (event.target.closest("input, textarea, button, a, select, .count-menu, .item-options-button, .pack-size-link, .pack-sheet-overlay")) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    startX = event.clientX;
    startY = event.clientY;
    startOffset = currentOffset();
    tracking = true;
    dragging = false;
    pointerId = event.pointerId;
  });
  row.addEventListener("pointermove", (event) => {
    if (!tracking || event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!dragging) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) {
        tracking = false;
        return;
      }
      if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
        dragging = true;
        row.classList.add("is-dragging");
        if (state.inventorySwipe && state.inventorySwipe !== item.item_id) {
          state.inventorySwipe = "";
          document.querySelectorAll(".count-item.is-open .count-item-front").forEach((node) => {
            node.style.transform = "translateX(0)";
          });
          document.querySelectorAll(".count-item.is-open").forEach((node) => node.classList.remove("is-open"));
        }
        try { row.setPointerCapture(pointerId); } catch { /* ignore */ }
      } else {
        return;
      }
    }
    event.preventDefault();
    const next = Math.min(0, Math.max(-HIDE_REVEAL, startOffset + dx));
    front.style.transform = `translateX(${next}px)`;
  }, { passive: false });
  row.addEventListener("pointerup", endDrag);
  row.addEventListener("pointercancel", endDrag);
}

async function setInventoryHidden(item, hidden, { fromUndo = false } = {}) {
  try {
    const result = await api("inventory-hide", { item_id: item.item_id, hidden });
    applyInventoryPresentation(result);
    state.inventorySwipe = "";
    state.inventoryMenu = "";
    for (const key of Object.keys(state.inventoryQtys)) {
      if (key === item.item_id || key.startsWith(`${item.item_id}::`)) delete state.inventoryQtys[key];
    }
    if (hidden) {
      if (state.inventoryUndo?.timer) clearTimeout(state.inventoryUndo.timer);
      const timer = setTimeout(() => {
        if (state.inventoryUndo?.item?.item_id === item.item_id) {
          state.inventoryUndo = null;
          const toast = document.querySelector(".inventory-undo");
          if (toast) {
            const next = inventoryUndoToast();
            if (next) toast.replaceWith(next);
            else toast.remove();
          }
        }
      }, 6000);
      state.inventoryUndo = {
        item,
        message: `${item.item_name} is hidden from the count list.`,
        timer,
      };
    } else if (fromUndo || state.inventoryUndo?.item?.item_id === item.item_id) {
      if (state.inventoryUndo?.timer) clearTimeout(state.inventoryUndo.timer);
      state.inventoryUndo = null;
    }
    state.inventorySave = "saved";
  } catch (error) {
    setMessage(error);
  }
  draw();
}

async function submitInventory() {
  const zone = state.inventoryZone;
  const zoneItems = (state.inventory?.zones || []).find((item) => item.id === zone)?.items || [];
  const qtys = {};
  const notes = {};
  for (const item of zoneItems) {
    const key = qtyStateKey(item);
    qtys[key] = qtyEntry(item);
    const note = state.inventoryNotes[key] ?? state.inventoryNotes[item.item_id];
    if (note != null) notes[key] = note;
  }
  try {
    if (state.inventoryTimer) {
      clearTimeout(state.inventoryTimer);
      state.inventoryTimer = null;
    }
    const result = await api("inventory-submit", { qtys, notes, zones: zone ? [zone] : [] });
    state.message = result.message;
    state.messageOk = true;
    state.inventorySave = "saved";
    if (typeof markInventoryDraftSynced === "function") {
      markInventoryDraftSynced(window.localStorage, { countId: currentInventoryCountId() });
    }
    await refreshInventory({ quiet: true });
  } catch (error) {
    setMessage(error);
  }
  draw();
}


function listsView() {
  const roster = state.roster;
  if (!roster) return h("p", {}, "Loading lists…");
  const roles = (roster.roles || []).filter(matchesDepartment);
  return h("section", {}, [
    h("p", { class: "date-line" }, "Side work"),
    h("h1", {}, "Lists"),
    departmentToggle(),
    h("p", { class: "hint" }, "Edit a list here when the floor changes. Kitchen and opening lists can be added without a code change."),
    h("form", {
      class: "panel person",
      onSubmit: async (event) => {
        event.preventDefault();
        const data = new FormData(event.target);
        try {
          const result = await api("save-role", {
            name: data.get("name"),
            subtitle: data.get("subtitle"),
            scheduleLabel: data.get("scheduleLabel"),
            department: data.get("department") || "foh",
            service: data.get("service") || "lunch",
            requiresManagerSignoff: data.get("requiresSignoff") === "on",
            sections: [{ title: data.get("section") || "Side work", tasks: [{ text: data.get("task") }] }],
          });
          state.roster.roles = result.roles;
          state.message = "Role added.";
          state.messageOk = true;
        } catch (error) {
          setMessage(error);
        }
        draw();
      },
    }, [
      h("h2", {}, "Add a role"),
      field("Role", h("input", { name: "name", type: "text", required: true, placeholder: "Line cook" })),
      field("Subtitle", h("input", { name: "subtitle", type: "text", placeholder: "Opening" })),
      field("Usual days", h("input", { name: "scheduleLabel", type: "text", placeholder: "Every day" })),
      field("Department", h("select", { name: "department" }, selectOptions([["foh", "FOH"], ["boh", "BOH"]], "foh"))),
      field("Service", h("select", { name: "service" }, selectOptions([["lunch", "Brunch"], ["dinner", "Dinner"], ["all", "All day"]], "lunch"))),
      h("label", { class: "check-line" }, [
        h("input", { type: "checkbox", name: "requiresSignoff" }),
        " Requires manager sign-off",
      ]),
      field("First section", h("input", { name: "section", type: "text", value: "Side work" })),
      field("First task", h("input", { name: "task", type: "text", required: true })),
      h("button", { class: "button", type: "submit" }, "Add role"),
    ]),
    ...roles.map((role) => roleEditor(role)),
  ]);
}

function selectOptions(choices, selected) {
  return choices.map(([value, label]) => h("option", {
    value,
    selected: String(selected) === String(value) ? true : null,
  }, label));
}

function readWeeklyDays(form, sectionIndex, taskIndex) {
  const raw = form.elements[`freq-weekdays-${sectionIndex}-${taskIndex}`]?.value;
  const days = String(raw ?? "")
    .split(",")
    .map(Number)
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  const unique = [...new Set(days)].sort((a, b) => a - b);
  if (unique.length) return unique;
  const weekday = Number(form.elements[`freq-weekday-${sectionIndex}-${taskIndex}`]?.value ?? 1);
  return Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 ? [weekday] : [1];
}

function readTaskFrequency(form, sectionIndex, taskIndex) {
  const frequency = form.elements[`freq-${sectionIndex}-${taskIndex}`]?.value || "daily";
  if (frequency === "weekly") {
    const weekdays = readWeeklyDays(form, sectionIndex, taskIndex);
    return weekdays.length === 1
      ? { frequency: "weekly", weekday: weekdays[0] }
      : { frequency: "weekly", weekdays };
  }
  if (frequency === "monthly") {
    const monthDay = form.elements[`freq-month-${sectionIndex}-${taskIndex}`]?.value || "1";
    if (monthDay === "last") return { frequency: "monthly", monthDay: "last" };
    if (String(monthDay).startsWith("first-")) {
      return { frequency: "monthly", monthDay: "first", weekday: Number(String(monthDay).slice(6)) };
    }
    return { frequency: "monthly", monthDay: Number(monthDay) };
  }
  return { frequency: "daily" };
}

function applyTaskFrequency(task, frequency) {
  delete task.frequency;
  delete task.weekday;
  delete task.weekdays;
  delete task.monthDay;
  if (!frequency?.frequency || frequency.frequency === "daily") return;
  Object.assign(task, frequency);
}

function refreshRoleDraft(form, draft, role) {
  readRoleForm(form, draft);
  state.roster.roles = state.roster.roles.map((item) => item.id === role.id ? draft : item);
  draw();
}

function monthFrequencyValue(task) {
  if (task.monthDay === "last") return "last";
  if (task.monthDay === "first") return `first-${Number.isInteger(Number(task.weekday)) ? task.weekday : 1}`;
  return String(task.monthDay || 1);
}

function taskWeekdays(task) {
  if (Array.isArray(task.weekdays) && task.weekdays.length) {
    return [...new Set(task.weekdays.map(Number))]
      .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6)
      .sort((a, b) => a - b);
  }
  const weekday = Number(task.weekday);
  return Number.isInteger(weekday) && weekday >= 0 && weekday <= 6 ? [weekday] : [1];
}

function taskFrequencyEditor(task, sectionIndex, taskIndex, draft, role) {
  const frequency = task.frequency || "daily";
  const weekdays = taskWeekdays(task);
  const monthOptions = [
    ...Array.from({ length: 28 }, (_, index) => {
      const day = index + 1;
      const suffix = (day % 10 === 1 && day !== 11) ? "st"
        : (day % 10 === 2 && day !== 12) ? "nd"
          : (day % 10 === 3 && day !== 13) ? "rd" : "th";
      return [String(day), `${day}${suffix}`];
    }),
    ["last", "Last day"],
    ...DAY_NAMES.map((label, index) => [`first-${index}`, `First ${label}`]),
  ];
  return h("div", { class: "freq-row" }, [
    field("How often", h("select", {
      name: `freq-${sectionIndex}-${taskIndex}`,
      onChange: (event) => refreshRoleDraft(event.currentTarget.form, draft, role),
    }, selectOptions([["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"]], frequency))),
    frequency === "weekly" ? h("div", { class: "field freq-days" }, [
      "On",
      h("input", {
        type: "hidden",
        name: `freq-weekdays-${sectionIndex}-${taskIndex}`,
        value: weekdays.join(","),
      }),
      h("div", { class: "days" }, DAY_NAMES.map((label, index) => h("button", {
        type: "button",
        "aria-pressed": weekdays.includes(index) ? "true" : "false",
        "aria-label": label,
        onClick: (event) => {
          const next = weekdays.includes(index)
            ? weekdays.filter((day) => day !== index)
            : [...weekdays, index].sort((a, b) => a - b);
          if (!next.length) return;
          const hidden = event.currentTarget.form?.elements[`freq-weekdays-${sectionIndex}-${taskIndex}`];
          if (hidden) hidden.value = next.join(",");
          refreshRoleDraft(event.currentTarget.form, draft, role);
        },
      }, label))),
    ]) : null,
    frequency === "monthly" ? field("On", h("select", {
      name: `freq-month-${sectionIndex}-${taskIndex}`,
    }, selectOptions(monthOptions, monthFrequencyValue(task)))) : null,
  ]);
}

function readRoleForm(form, draft) {
  if (!form) return;
  draft.name = form.elements.name.value;
  draft.subtitle = form.elements.subtitle.value;
  draft.scheduleLabel = form.elements.schedule.value;
  draft.department = form.elements.department?.value || draft.department || "foh";
  draft.service = form.elements.service?.value || draft.service || "lunch";
  draft.backupRoleId = form.elements.backupRole?.value || "";
  draft.active = form.elements.active.checked;
  draft.requiresManagerSignoff = form.elements.requiresSignoff?.checked === true;
  draft.sections.forEach((section, sectionIndex) => {
    const title = form.elements[`section-${sectionIndex}`];
    if (title) section.title = title.value;
    section.tasks.forEach((task, taskIndex) => {
      const input = form.elements[`task-${sectionIndex}-${taskIndex}`];
      if (input) task.text = input.value;
      applyTaskFrequency(task, readTaskFrequency(form, sectionIndex, taskIndex));
    });
  });
}

function roleEditor(role) {
  const draft = JSON.parse(JSON.stringify(role));
  return h("form", {
    class: "role-card stack",
      onSubmit: async (event) => {
      event.preventDefault();
      readRoleForm(event.target, draft);
      try {
        const result = await api("save-role", { role: draft });
        state.roster.roles = result.roles;
        state.message = `${draft.name} saved.`;
        state.messageOk = true;
      } catch (error) {
        setMessage(error);
      }
      draw();
    },
  }, [
    h("h2", {}, role.name),
    field("Role", h("input", { name: "name", type: "text", value: role.name, required: true })),
    field("Subtitle", h("input", { name: "subtitle", type: "text", value: role.subtitle || "" })),
    field("Usual days", h("input", { name: "schedule", type: "text", value: role.scheduleLabel || "" })),
    field("Department", h("select", { name: "department" }, selectOptions([["foh", "FOH"], ["boh", "BOH"]], role.department === "boh" ? "boh" : "foh"))),
    field("Service", h("select", { name: "service" }, selectOptions([["lunch", "Brunch"], ["dinner", "Dinner"], ["all", "All day"]], roleService(role)))),
    field("Backup role", h("select", { name: "backupRole" }, [
      h("option", { value: "", selected: draft.backupRoleId ? null : true }, "None"),
      ...(state.roster.roles || [])
        .filter((item) => item.id !== role.id)
        .map((item) => h("option", {
          value: item.id,
          selected: draft.backupRoleId === item.id ? true : null,
        }, `${item.name}${item.subtitle ? ` · ${item.subtitle}` : ""} (${roleDepartment(item) === "boh" ? "BOH" : "FOH"})`)),
    ])),
    h("div", { class: "days" }, DAY_NAMES.map((label, index) => h("button", {
      type: "button",
      "aria-pressed": draft.days.includes(index) ? "true" : "false",
      "aria-label": label,
      onClick: (event) => {
        draft.days = draft.days.includes(index) ? draft.days.filter((day) => day !== index) : [...draft.days, index].sort();
        event.currentTarget.setAttribute("aria-pressed", draft.days.includes(index) ? "true" : "false");
      },
    }, label))),
    h("label", { class: "hint" }, [
      h("input", { name: "active", type: "checkbox", checked: role.active ? true : null }),
      " Role is in use",
    ]),
    h("label", { class: "hint" }, [
      h("input", { name: "requiresSignoff", type: "checkbox", checked: roleRequiresSignoff(role) ? true : null }),
      " Requires manager sign-off",
    ]),
    ...draft.sections.map((section, sectionIndex) => h("div", { class: "stack" }, [
      field("Section", h("input", { name: `section-${sectionIndex}`, type: "text", value: section.title })),
      ...section.tasks.map((task, taskIndex) => h("div", { class: "stack" }, [
        field("Task", h("input", {
          name: `task-${sectionIndex}-${taskIndex}`,
          type: "text",
          value: task.text,
        })),
        taskFrequencyEditor(task, sectionIndex, taskIndex, draft, role),
      ])),
      h("button", {
        class: "button button-secondary",
        type: "button",
        onClick: (event) => {
          readRoleForm(event.currentTarget.form, draft);
          section.tasks.push({ text: "" });
          state.roster.roles = state.roster.roles.map((item) => item.id === role.id ? draft : item);
          draw();
        },
      }, "Add task"),
    ])),
    h("button", {
      class: "button button-secondary",
      type: "button",
      onClick: (event) => {
        readRoleForm(event.currentTarget.form, draft);
        draft.sections.push({ title: "New section", tasks: [{ text: "" }] });
        state.roster.roles = state.roster.roles.map((item) => item.id === role.id ? draft : item);
        draw();
      },
    }, "Add section"),
    h("div", { class: "split" }, [
      h("button", { class: "button", type: "submit" }, "Save list"),
      h("button", {
        class: "button button-quiet",
        type: "button",
        onClick: async (event) => {
          readRoleForm(event.currentTarget.form, draft);
          const total = draft.sections.reduce((sum, section) => sum + section.tasks.length, 0);
          if (total < 1) {
            setMessage(new Error("This list is already empty."));
            draw();
            return;
          }
          const section = draft.sections[draft.sections.length - 1];
          section.tasks.pop();
          if (!section.tasks.length && draft.sections.length > 1) draft.sections.pop();
          state.message = "";
          state.roster.roles = state.roster.roles.map((item) => item.id === role.id ? draft : item);
          draw();
        },
      }, "Remove last task"),
    ]),
  ]);
}

async function start() {
  try {
    state.status = await api("status", {}, "GET");
    state.department = loadDepartmentFilter();
    if (!state.status.needsBootstrap) {
      try {
        const session = await api("session", {}, "GET");
        state.person = session.person;
        state.reportDate = session.date;
        state.shiftDate = session.date;
        if (session.person.kind === "manager") {
          state.roster = await api("roster", {}, "GET");
          state.report = await api("report", { date: session.date }, "GET");
        } else {
          state.today = await api("today", {}, "GET");
        }
      } catch {
        state.person = null;
      }
    }
  } catch (error) {
    state.status = { needsBootstrap: false, setupConfigured: false, dateLabel: "" };
    setMessage(error);
  }
  draw();
}

function guestStatusLabel(status) {
  if (status === "active") return "Valid";
  if (status === "redeemed") return "Redeemed";
  if (status === "expired") return "Expired";
  return status || "Unknown";
}

function guestsView() {
  const found = state.guestLookup?.guest;
  const manager = state.person?.kind === "manager";
  return h("section", { class: "guest-tools" }, [
    h("h1", {}, "Guest rewards"),
    h("p", { class: "lede" }, "Look up a table code or mobile number. Redeeming a valid code adds loyalty points."),
    h("form", {
      class: "guest-lookup",
      onSubmit: async (event) => {
        event.preventDefault();
        const q = state.guestQuery.trim();
        if (!q) return;
        state.busy = true;
        draw();
        try {
          state.guestLookup = await api("guest-lookup", { q }, "GET");
          state.message = "";
        } catch (error) {
          state.guestLookup = null;
          setMessage(error);
        }
        state.busy = false;
        draw();
      },
    }, [
      field("Code or mobile", h("input", {
        type: "search",
        name: "q",
        value: state.guestQuery,
        placeholder: "MAPLE-7K or (801) 555-1212",
        autocomplete: "off",
        onInput: (event) => { state.guestQuery = event.target.value; },
      })),
      h("button", { class: "button", type: "submit" }, state.busy ? "Looking…" : "Look up"),
    ]),
    found ? h("article", { class: "guest-card" }, [
      h("p", { class: "kicker" }, guestStatusLabel(found.reward.status)),
      h("h2", {}, found.reward.code),
      h("p", {}, `${found.name} · ${found.phone}`),
      h("p", {}, found.email),
      h("p", {}, `Birthday ${found.birthday.month}/${found.birthday.day} · ${found.loyaltyPoints} points`),
      h("p", {}, `Expires ${String(found.reward.expiresAt).slice(0, 10)}`),
      h("p", {}, found.smsOptedOut ? "Texts: opted out" : (found.smsConsent ? "Texts: yes" : "Texts: no consent")),
      found.reward.redeemedAt ? h("p", {}, `Redeemed ${String(found.reward.redeemedAt).slice(0, 16).replace("T", " ")} by ${found.reward.redeemedBy || "staff"}`) : null,
      found.reward.status === "active" ? h("button", {
        class: "button",
        type: "button",
        onClick: async () => {
          state.busy = true;
          draw();
          try {
            const result = await api("guest-redeem", { code: found.reward.code });
            state.guestLookup = result;
            const text = result.text?.status === "skipped" || !result.text
              ? "Redeemed. No text was sent."
              : `Redeemed. Bring-a-friend text: ${result.text.status}.`;
            setMessage({ message: `${text} ${result.guest.loyaltyPoints} points.` }, true);
            if (manager) {
              state.guestList = await api("guest-list", {}, "GET");
              state.guestMessages = await api("guest-messages", {}, "GET");
            }
          } catch (error) {
            setMessage(error);
          }
          state.busy = false;
          draw();
        },
      }, "Mark redeemed") : null,
      state.guestLookup?.referralLink ? h("p", { class: "guest-link" }, `Referral link: ${state.guestLookup.referralLink}`) : null,
    ]) : null,
    manager ? h("div", { class: "guest-admin" }, [
      h("p", { class: "guest-actions" }, [
        h("a", { href: "/.netlify/functions/staff?action=guest-csv" }, "Download CSV"),
        h("button", {
          class: "text-button",
          type: "button",
          onClick: async () => {
            try {
              const result = await api("guest-run", {});
              const summary = result.summary || {};
              setMessage({ message: `Texts checked. Dry-run ${summary.dryRun || 0}, sent ${summary.sent || 0}, failed ${summary.failed || 0}.` }, true);
              state.guestMessages = await api("guest-messages", {}, "GET");
            } catch (error) {
              setMessage(error);
            }
            draw();
          },
        }, "Run scheduled texts"),
      ]),
      h("h2", {}, "Signups"),
      (state.guestList?.guests || []).length ? h("ul", { class: "guest-list" }, state.guestList.guests.slice(0, 40).map((guest) => h("li", {}, [
        h("strong", {}, guest.name),
        ` · ${guest.reward.code} · ${guestStatusLabel(guest.reward.status)} · ${guest.phone}`,
      ]))) : h("p", {}, "No signups yet."),
      h("h2", {}, "Texts"),
      h("p", {}, state.guestMessages?.live ? "Quo is configured. New texts send." : "Dry-run: texts are logged here and not sent until QUO_API_KEY and QUO_FROM_NUMBER are set."),
      (state.guestMessages?.messages || []).length ? h("ul", { class: "guest-messages" }, state.guestMessages.messages.slice(0, 20).map((message) => h("li", {}, [
        h("strong", {}, `${message.status} · ${message.type}`),
        h("span", {}, ` ${message.name} · ${String(message.at).slice(0, 16).replace("T", " ")}`),
        h("p", {}, message.body),
      ]))) : h("p", {}, "No texts yet."),
    ]) : null,
  ]);
}

start();


function closeInventoryChrome(event) {
  if (state.tab !== "inventory") return;
  if (!state.inventorySwipe && !state.inventoryMenu) return;
  if (event.target.closest(".count-item, .count-menu, .count-menu-button, .item-options-button, .inventory-undo, .hidden-items, .pack-sheet-overlay, .pack-size-link")) return;
  state.inventorySwipe = "";
  state.inventoryMenu = "";
  draw();
}

document.addEventListener("pointerdown", closeInventoryChrome);
