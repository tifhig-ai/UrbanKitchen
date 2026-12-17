import assert from "node:assert/strict";
import test from "node:test";

import {
  createMemoryStore,
  createSeedRoles,
  denverDate,
  denverTimeLabel,
  denverWeekdayIndex,
  displaySubtitle,
  handleStaffRequest,
  hashSecret,
  coverageTarget,
  roleDepartment,
  rolesForDate,
  scheduledOn,
  taskFrequencyLabel,
  taskMatchesDate,
  taskVisibleOnDate,
  usualDaysLabel,
  verifySecret,
} from "../netlify/functions/lib/staff-portal.mjs";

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
    now: () => clock.time,
    limits: overrides.limits,
    method: options.method || "POST",
    headers: options.headers || {},
    query: options.query || {},
    body: options.body || {},
    ip: options.ip || "203.0.113.8",
  });
  return { store, clock, env, call };
}

async function body(response) {
  const json = response.headers["Content-Type"]?.includes("text/csv") ? null : JSON.parse(response.body);
  return { status: response.statusCode, json, headers: response.headers, text: response.body };
}

function auth(token) {
  return { authorization: `Bearer ${token}` };
}

async function bootstrap(call, extra = {}) {
  const response = await body(await call({
    body: { action: "bootstrap", setupSecret: "test-setup-secret", name: "Avery Cole", pin: "9753", ...extra },
  }));
  assert.equal(response.status, 200);
  return response.json;
}

test("seed lists use the printed side-work wording", () => {
  const roles = createSeedRoles();
  const byId = Object.fromEntries(roles.map((role) => [role.id, role]));
  const texts = (role) => role.sections.flatMap((section) => section.tasks.map((task) => task.text));
  assert.deepEqual(roles.map((role) => role.name), ["Server 1", "Server 2", "Server 3", "Host", "Busser"]);
  assert.equal(byId["server-1"].subtitle, "First Opener");
  assert.equal(byId["server-2"].subtitle, "Mid-Shift");
  assert.equal(byId["server-3"].subtitle, "Last In / Brunch Closer");
  assert.equal(byId.host.scheduleLabel, "Friday \u2013 Sunday");
  assert.deepEqual(byId.host.days, [0, 5, 6]);
  assert.deepEqual(byId.busser.days, [0, 5, 6]);
  assert.equal(texts(byId["server-1"])[0], "Turn on orange juice machine and fill dispenser.");
  assert.equal(texts(byId["server-2"])[1], "Complete primary restocking of cups, kids' cups, straws, to-go containers, and other supplies.");
  assert.equal(texts(byId["server-3"])[2], "Clean orange juice machine and dispenser.");
  assert.equal(texts(byId.host).at(-1), "Leave the host stand and entrance area clean and organized for the next shift.");
  assert.equal(texts(byId.busser)[4], "Sweep the hallway leading to the dish pit.");
  assert.equal(texts(byId["server-1"]).length + texts(byId["server-2"]).length + texts(byId["server-3"]).length + texts(byId.host).length + texts(byId.busser).length, 43);
});

test("Denver civil dates and weekday indexes", () => {
  assert.equal(denverDate(SUNDAY), "2026-11-22");
  assert.equal(denverTimeLabel("2026-11-22T18:05:00.000Z"), "11:05 AM");
  assert.equal(denverWeekdayIndex("2026-11-22"), 0);
  assert.equal(denverWeekdayIndex("2026-11-21"), 6);
  assert.equal(denverWeekdayIndex("2026-11-20"), 5);
});

test("PIN hashes verify and do not keep the PIN", async () => {
  const hashed = await hashSecret("1357");
  assert.equal(await verifySecret("1357", hashed), true);
  assert.equal(await verifySecret("1358", hashed), false);
  assert.equal(JSON.stringify(hashed).includes("1357"), false);
});

test("bootstrap requires the setup secret once and stores no plaintext secrets", async () => {
  const { call, store } = harness();
  const wrong = await body(await call({ body: { action: "bootstrap", setupSecret: "nope", name: "Avery Cole", pin: "9753" } }));
  assert.equal(wrong.status, 403);

  const created = await bootstrap(call);
  assert.equal(created.person.kind, "manager");
  const again = await body(await call({ body: { action: "bootstrap", setupSecret: "test-setup-secret", name: "Other", pin: "1111" } }));
  assert.equal(again.status, 409);

  const raw = store.dump();
  for (const secret of ["9753", "test-setup-secret", "test-pepper-value", "test-session-secret"]) {
    assert.equal(raw.includes(`"${secret}"`), false, secret);
  }
  assert.match(raw, /"hash":"[a-f0-9]{64}"/);
});

test("login cookie is HttpOnly and a tampered or expired session is rejected", async () => {
  const { call, clock } = harness();
  const created = await bootstrap(call);
  const me = await body(await call({ method: "GET", query: { action: "session" }, headers: auth(created.token) }));
  assert.equal(me.json.person.name, "Avery Cole");

  const logged = await body(await call({ body: { action: "login", pin: "9753" } }));
  assert.match(logged.headers["Set-Cookie"], /HttpOnly/);
  assert.match(logged.headers["Set-Cookie"], /SameSite=Lax/);
  assert.equal(logged.headers["Cache-Control"], "no-store");

  const [signed, sig] = logged.json.token.split(".");
  const flipped = `${signed}.${sig.slice(0, -1)}${sig.endsWith("a") ? "b" : "a"}`;
  const tampered = await body(await call({ method: "GET", query: { action: "roster" }, headers: auth(flipped) }));
  assert.equal(tampered.status, 401);

  clock.time = new Date(clock.time.getTime() + 13 * 60 * 60 * 1000);
  const expired = await body(await call({ method: "GET", query: { action: "session" }, headers: auth(logged.json.token) }));
  assert.equal(expired.status, 401);
});

test("repeated wrong PINs lock that guess without revealing whether it exists", async () => {
  const { call } = harness({
    limits: { credentialFails: 3, credentialLockMs: 30 * 60 * 1000, ipFails: 100, globalFails: 100 },
  });
  await bootstrap(call);
  await call({
    body: { action: "save-employee", name: "Maya Chen", pin: "1357" },
    headers: auth((await body(await call({ body: { action: "login", pin: "9753" } }))).json.token),
  });

  const manager = await body(await call({ body: { action: "login", pin: "9753" } }));
  assert.equal(manager.status, 200);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const missed = await body(await call({ body: { action: "login", pin: "0000" }, ip: "203.0.113.9" }));
    assert.equal(missed.status, 401);
    assert.equal(missed.json.error, "That PIN or password wasn't recognized.");
  }
  const locked = await body(await call({ body: { action: "login", pin: "0000" }, ip: "203.0.113.10" }));
  assert.equal(locked.status, 429);
  assert.match(locked.json.error, /Too many tries/);
  assert.ok(locked.json.retryAfterSeconds > 0);

  const real = await body(await call({ body: { action: "login", pin: "1357" }, ip: "203.0.113.11" }));
  assert.equal(real.status, 200);
  assert.equal(real.json.person.name, "Maya Chen");
});

test("shared-network guessing trips the global lock", async () => {
  const { call } = harness({
    limits: { credentialFails: 20, ipFails: 20, globalFails: 3, globalLockMs: 15 * 60 * 1000 },
  });
  await bootstrap(call);
  for (const pin of ["1111", "2222"]) {
    const missed = await body(await call({ body: { action: "login", pin }, ip: `198.51.100.${pin[0]}` }));
    assert.equal(missed.status, 401);
  }
  const tripped = await body(await call({ body: { action: "login", pin: "3333" }, ip: "198.51.100.19" }));
  assert.equal(tripped.status, 429);
  const locked = await body(await call({ body: { action: "login", pin: "9753" }, ip: "198.51.100.20" }));
  assert.equal(locked.status, 429);
});

test("staff can claim a role and check-offs record who, what, and Denver time", async () => {
  const { call, store } = harness();
  const manager = await bootstrap(call);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Maya Chen", pin: "1357" },
  }));
  assert.equal(saved.status, 200);
  const duplicate = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Other Maya", pin: "1357" },
  }));
  assert.equal(duplicate.status, 409);

  const maya = await body(await call({ body: { action: "login", pin: "1357" } }));
  const before = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(maya.json.token) }));
  assert.equal(before.json.openRoles[0].name, "Server 1");
  const claimed = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "pick-role", roleId: "server-1" },
  }));
  assert.equal(claimed.json.checklist.name, "Server 1");
  assert.equal(claimed.json.checklist.sections[0].tasks[0].text, "Turn on orange juice machine and fill dispenser.");

  const checked = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "toggle-task", taskId: "s1-open-1", checked: true },
  }));
  const task = checked.json.checklist.sections[0].tasks[0];
  assert.equal(task.done, true);
  assert.equal(task.employeeName, "Maya Chen");
  assert.equal(task.atLabel, "11:05 AM");
  assert.equal(checked.json.checklist.sections[0].tasks[1].done, false);

  const luis = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Luis Ortiz", pin: "2580" },
  }));
  assert.equal(luis.status, 200);
  const luisLogin = await body(await call({ body: { action: "login", pin: "2580" } }));
  const stolen = await body(await call({
    headers: auth(luisLogin.json.token),
    body: { action: "pick-role", roleId: "server-1" },
  }));
  assert.equal(stolen.status, 409);
  const notMine = await body(await call({
    headers: auth(luisLogin.json.token),
    body: { action: "toggle-task", taskId: "s1-open-2", checked: true },
  }));
  assert.equal(notMine.status, 403);

  const report = await body(await call({
    method: "GET",
    query: { action: "report" },
    headers: auth(manager.token),
  }));
  const server = report.json.roles.find((role) => role.id === "server-1");
  assert.equal(server.assignee.employeeName, "Maya Chen");
  assert.equal(server.assignee.source, "self");
  assert.equal(server.sections[0].tasks[0].atLabel, "11:05 AM");
  assert.equal(server.sections[0].tasks[1].done, false);
  assert.ok(server.missed > 0);

  const cleared = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "toggle-task", taskId: "s1-open-1", checked: false },
  }));
  assert.equal(cleared.json.checklist.sections[0].tasks[0].done, false);
  assert.match(store.dump(), /"type":"uncheck"/);

  const forbidden = await body(await call({
    method: "GET",
    query: { action: "report" },
    headers: auth(maya.json.token),
  }));
  assert.equal(forbidden.status, 403);
});

test("managers assign the shift, edit tasks, add roles, and export the day", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Maya Chen", pin: "1357" } });
  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Luis Ortiz", pin: "2580" } });
  const roster = await body(await call({ method: "GET", query: { action: "roster" }, headers: auth(manager.token) }));
  const maya = roster.json.employees.find((person) => person.name === "Maya Chen");
  const luis = roster.json.employees.find((person) => person.name === "Luis Ortiz");

  let report = await body(await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: "server-1", employeeId: maya.id },
  }));
  assert.equal(report.json.roles.find((role) => role.id === "server-1").assignee.source, "manager");
  report = await body(await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: "server-2", employeeId: maya.id },
  }));
  assert.equal(report.json.roles.find((role) => role.id === "server-1").assignee, null);
  assert.equal(report.json.roles.find((role) => role.id === "server-2").assignee.employeeId, maya.id);

  await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: "server-1", employeeId: luis.id },
  });

  const roles = roster.json.roles.map((role) => role.id === "server-1"
    ? {
      ...role,
      sections: role.sections.map((section) => ({
        ...section,
        tasks: section.tasks.map((task) => task.id === "s1-open-1"
          ? { ...task, text: "Turn on the orange juice machine and fill the dispenser." }
          : task),
      })),
    }
    : role);
  const savedRole = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-role", role: roles[0] },
  }));
  assert.equal(savedRole.status, 200);
  assert.equal(
    savedRole.json.roles.find((role) => role.id === "server-1").sections[0].tasks[0].text,
    "Turn on the orange juice machine and fill the dispenser.",
  );

  const mayaLogin = await body(await call({ body: { action: "login", pin: "1357" } }));
  const today = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(mayaLogin.json.token) }));
  assert.equal(today.json.checklist.name, "Server 2");
  assert.equal(today.json.openRoles.length, 0);

  const added = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Line cook",
      subtitle: "Opening",
      scheduleLabel: "Every day",
      sections: [{ title: "Opening", tasks: [{ text: "Light the flat top." }] }],
    },
  }));
  assert.ok(added.json.roles.some((role) => role.name === "Line cook"));

  const csv = await call({
    method: "GET",
    query: { action: "report-csv", date: "2026-11-22" },
    headers: auth(manager.token),
  });
  assert.equal(csv.statusCode, 200);
  assert.match(csv.body, /Missed/);
  assert.match(csv.body, /Server 2 \(Mid-Shift\)/);
  assert.match(csv.body, /Time \(America\/Denver\)/);
  assert.match(csv.headers["Content-Disposition"], /side-work-2026-11-22\.csv/);
});

test("deactivated employees and old PINs cannot sign in, and the last manager stays", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Maya Chen", pin: "1357" },
  }));
  const maya = saved.json.employees[0];
  const mayaLogin = await body(await call({ body: { action: "login", pin: "1357" } }));
  await call({
    headers: auth(manager.token),
    body: { action: "save-employee", id: maya.id, name: "Maya Chen", pin: "2468" },
  });
  const oldPin = await body(await call({ body: { action: "login", pin: "1357" } }));
  assert.equal(oldPin.status, 401);
  const oldSession = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(mayaLogin.json.token) }));
  assert.equal(oldSession.status, 401);
  const newPin = await body(await call({ body: { action: "login", pin: "2468" } }));
  assert.equal(newPin.status, 200);

  await call({
    headers: auth(manager.token),
    body: { action: "save-employee", id: maya.id, name: "Maya Chen", active: false },
  });
  const inactive = await body(await call({ body: { action: "login", pin: "2468" } }));
  assert.equal(inactive.status, 401);

  const removed = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-manager", id: manager.person.id, name: "Avery Cole", active: false },
  }));
  assert.equal(removed.status, 400);

  const password = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-manager", name: "Jordan Hale", password: "correct horse battery" },
  }));
  assert.equal(password.status, 200);
  const jordan = await body(await call({ body: { action: "login", password: "correct horse battery" } }));
  assert.equal(jordan.status, 200);
  assert.equal(jordan.json.person.kind, "manager");
});

test("a short PIN still works when no pepper is configured", async () => {
  const { call } = harness({ env: { UK_STAFF_PIN_PEPPER: "" } });
  await bootstrap(call);
  const manager = await body(await call({ body: { action: "login", password: "" } }));
  assert.notEqual(manager.status, 200);
  const signedIn = await body(await call({ body: { action: "login", pin: "9753" } }));
  assert.equal(signedIn.status, 200);
  await call({ headers: auth(signedIn.json.token), body: { action: "save-employee", name: "Maya Chen", pin: "1357" } });
  const maya = await body(await call({ body: { action: "login", pin: "1357" } }));
  assert.equal(maya.status, 200);
});

test("usual days labels come from the day buttons and hide day-range subtitles", () => {
  assert.equal(usualDaysLabel([]), "Every day");
  assert.equal(usualDaysLabel([0, 1, 2, 3, 4, 5, 6]), "Every day");
  assert.equal(usualDaysLabel([5, 6, 0]), "Friday \u2013 Sunday");
  assert.equal(usualDaysLabel([1, 2, 3, 4]), "Monday \u2013 Thursday");
  assert.equal(usualDaysLabel([0, 6]), "Saturday \u2013 Sunday");
  assert.equal(usualDaysLabel([0, 1, 5, 6]), "Friday \u2013 Monday");
  assert.equal(usualDaysLabel([6]), "Saturday");
  assert.equal(displaySubtitle("Friday - Sunday"), "");
  assert.equal(displaySubtitle("Friday \u2013 Sunday"), "");
  assert.equal(displaySubtitle("Mon/Fri/Sat/Sun"), "");
  assert.equal(displaySubtitle("First Opener"), "First Opener");
  assert.equal(displaySubtitle("Last In / Brunch Closer"), "Last In / Brunch Closer");
  const host = { id: "host", active: true, days: [0, 5, 6], sections: [] };
  const opener = { id: "weekday-opener", active: true, days: [1, 2, 3, 4], sections: [{ tasks: [{ id: "open-1" }] }] };
  const dinner = { id: "dinner-server", active: true, days: [], sections: [{ tasks: [{ id: "dinner-1" }] }] };
  const saturday = rolesForDate([host, opener, dinner], { assignments: {}, checks: {} }, "2026-11-21");
  assert.deepEqual(saturday.map((role) => role.id), ["host", "dinner-server"]);
  assert.equal(scheduledOn(opener, "2026-11-21"), false);
  const worked = rolesForDate([host, opener, dinner], {
    assignments: { "weekday-opener": { employeeId: "emp-1" } },
    checks: {},
  }, "2026-11-21");
  assert.deepEqual(worked.map((role) => role.id), ["host", "weekday-opener", "dinner-server"]);
});

test("off-day roles stay off the picker and out of missed counts unless they were worked", async () => {
  const { call, clock } = harness({ now: "2026-11-18T18:00:00.000Z" });
  const manager = await bootstrap(call);
  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Jonah Blake", pin: "1470" } });
  const added = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Weekday Opener",
      subtitle: "Monday - Thursday",
      days: [1, 2, 3, 4],
      sections: [{ title: "Opening", tasks: [{ text: "Unlock the dining room." }] }],
    },
  }));
  assert.equal(added.status, 200);
  const opener = added.json.roles.find((role) => role.name === "Weekday Opener");
  assert.ok(opener);

  const jonah = await body(await call({ body: { action: "login", pin: "1470" } }));
  const wednesday = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(jonah.json.token) }));
  assert.equal(wednesday.json.openRoles.some((role) => role.id === "host"), false);
  assert.ok(wednesday.json.openRoles.some((role) => role.id === opener.id));
  const blocked = await body(await call({ headers: auth(jonah.json.token), body: { action: "pick-role", roleId: "host" } }));
  assert.equal(blocked.status, 400);

  clock.time = new Date("2026-11-21T18:00:00.000Z");
  const managerSat = await body(await call({ body: { action: "login", pin: "9753" } }));
  assert.equal(managerSat.status, 200);
  const jonahSat = await body(await call({ body: { action: "login", pin: "1470" } }));
  assert.equal(jonahSat.status, 200);
  const saturdayToday = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(jonahSat.json.token) }));
  assert.equal(saturdayToday.status, 200);
  assert.ok(saturdayToday.json.openRoles.some((role) => role.id === "host"));
  assert.equal(saturdayToday.json.openRoles.find((role) => role.id === "host").subtitle, "");
  assert.equal(saturdayToday.json.openRoles.find((role) => role.id === "host").daysLabel, "Friday \u2013 Sunday");
  assert.equal(saturdayToday.json.openRoles.some((role) => role.id === opener.id), false);
  const hostCard = saturdayToday.json.openRoles.find((role) => role.id === "server-1");
  assert.equal(hostCard.subtitle, "First Opener");

  const saturdayReport = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-21" },
    headers: auth(managerSat.json.token),
  }));
  assert.equal(saturdayReport.status, 200);
  assert.equal(saturdayReport.json.roles.some((role) => role.id === opener.id), false);
  assert.ok(saturdayReport.json.unscheduledRoles.some((role) => role.id === opener.id));
  const openerTasks = opener.sections[0].tasks.length;
  assert.equal(saturdayReport.json.roles.some((role) => role.id === "host"), true);
  assert.ok(saturdayReport.json.missed > 0);
  const missedWithoutOpener = saturdayReport.json.missed;

  const assigned = await body(await call({
    headers: auth(managerSat.json.token),
    body: { action: "assign", date: "2026-11-21", roleId: opener.id, employeeId: jonahSat.json.person.id },
  }));
  assert.equal(assigned.status, 200);
  assert.ok(assigned.json.roles.some((role) => role.id === opener.id));
  assert.equal(assigned.json.unscheduledRoles.some((role) => role.id === opener.id), false);
  assert.equal(assigned.json.missed, missedWithoutOpener + openerTasks);

  clock.time = new Date("2026-11-22T18:00:00.000Z");
  const managerSun = await body(await call({ body: { action: "login", pin: "9753" } }));
  assert.equal(managerSun.status, 200);
  const past = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-21" },
    headers: auth(managerSun.json.token),
  }));
  assert.equal(past.status, 200);
  assert.ok(past.json.roles.some((role) => role.id === opener.id));
  const pastPlain = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-18" },
    headers: auth(managerSun.json.token),
  }));
  assert.ok(pastPlain.json.roles.some((role) => role.id === opener.id));
  assert.equal(pastPlain.json.roles.some((role) => role.id === "host"), false);
});

test("memory store compare-and-set rejects a stale etag", async () => {
  const store = createMemoryStore();
  const first = await store.compareAndSet("config/people", { people: [] }, undefined);
  assert.equal(first.modified, true);
  const stale = await store.compareAndSet("config/people", { people: [{ id: "x" }] }, undefined);
  assert.equal(stale.modified, false);
  const current = await store.getWithEtag("config/people");
  const wrote = await store.compareAndSet("config/people", { people: [{ id: "x" }] }, current.etag);
  assert.equal(wrote.modified, true);
  assert.deepEqual((await store.get("config/people")).people, [{ id: "x" }]);
});

test("setup stays closed until the environment variable exists", async () => {
  const { call } = harness({ env: { UK_STAFF_SETUP_SECRET: "" } });
  const status = await body(await call({ method: "GET", query: { action: "status" } }));
  assert.equal(status.json.needsBootstrap, true);
  assert.equal(status.json.setupConfigured, false);
  const attempt = await body(await call({
    body: { action: "bootstrap", setupSecret: "anything", name: "Avery Cole", pin: "9753" },
  }));
  assert.equal(attempt.status, 503);
});

test("a manager can grant and remove manager access on an existing employee PIN", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Dave Howell", pin: "1357" },
  }));
  const dave = saved.json.employees.find((person) => person.name === "Dave Howell");
  assert.ok(dave);

  const asStaff = await body(await call({ body: { action: "login", pin: "1357" } }));
  assert.equal(asStaff.status, 200);
  assert.equal(asStaff.json.person.kind, "employee");
  const forbidden = await body(await call({
    method: "GET",
    query: { action: "roster" },
    headers: auth(asStaff.json.token),
  }));
  assert.equal(forbidden.status, 403);

  const staffCannotPromote = await body(await call({
    headers: auth(asStaff.json.token),
    body: { action: "save-employee", id: dave.id, name: "Dave Howell", manager: true },
  }));
  assert.equal(staffCannotPromote.status, 403);

  const promoted = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", id: dave.id, name: "Dave Howell", manager: true },
  }));
  assert.equal(promoted.status, 200);
  assert.equal(promoted.json.employees.some((person) => person.id === dave.id), false);
  assert.equal(promoted.json.managers.some((person) => person.id === dave.id && person.kind === "manager"), true);

  const stale = await body(await call({
    method: "GET",
    query: { action: "today" },
    headers: auth(asStaff.json.token),
  }));
  assert.equal(stale.status, 401);

  const signedIn = await body(await call({ body: { action: "login", pin: "1357" } }));
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.json.person.kind, "manager");
  const roster = await body(await call({
    method: "GET",
    query: { action: "roster" },
    headers: auth(signedIn.json.token),
  }));
  assert.equal(roster.status, 200);

  const demoted = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-manager", id: dave.id, name: "Dave Howell", manager: false },
  }));
  assert.equal(demoted.status, 200);
  assert.equal(demoted.json.employees.some((person) => person.id === dave.id), true);
  const back = await body(await call({ body: { action: "login", pin: "1357" } }));
  assert.equal(back.status, 200);
  assert.equal(back.json.person.kind, "employee");
});

test("the last active manager cannot lose manager access", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const removed = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-manager", id: manager.person.id, name: "Avery Cole", manager: false },
  }));
  assert.equal(removed.status, 400);
  assert.match(removed.json.error, /at least one active manager/);
});

test("adding an employee as a manager uses the same PIN", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const added = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Todd Davis", pin: "2580", manager: true },
  }));
  assert.equal(added.status, 200);
  assert.equal(added.json.employees.some((person) => person.name === "Todd Davis"), false);
  assert.ok(added.json.managers.some((person) => person.name === "Todd Davis" && person.kind === "manager"));
  const signedIn = await body(await call({ body: { action: "login", pin: "2580" } }));
  assert.equal(signedIn.status, 200);
  assert.equal(signedIn.json.person.kind, "manager");
});

test("a password-only manager needs a PIN before losing manager access", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const password = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-manager", name: "Jordan Hale", password: "correct horse battery" },
  }));
  assert.equal(password.status, 200);
  const jordan = password.json.managers.find((person) => person.name === "Jordan Hale");
  const denied = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-manager", id: jordan.id, name: "Jordan Hale", manager: false },
  }));
  assert.equal(denied.status, 400);
  assert.match(denied.json.error, /PIN before removing manager access/);
});

test("the first manager is an admin, and a manager cannot edit another manager", async () => {
  const { call } = harness();
  const admin = await bootstrap(call);
  assert.equal(admin.person.admin, true);
  const created = await body(await call({
    headers: auth(admin.token),
    body: { action: "save-manager", name: "Oscar Arroyo", pin: "2468" },
  }));
  assert.equal(created.status, 200);
  const oscar = created.json.managers.find((person) => person.name === "Oscar Arroyo");
  assert.equal(oscar.admin, false);

  const asOscar = await body(await call({ body: { action: "login", pin: "2468" } }));
  assert.equal(asOscar.json.person.kind, "manager");
  assert.equal(asOscar.json.person.admin, false);

  const cannotAdd = await body(await call({
    headers: auth(asOscar.json.token),
    body: { action: "save-manager", name: "Jordan Hale", pin: "1357" },
  }));
  assert.equal(cannotAdd.status, 403);
  assert.match(cannotAdd.json.error, /only an admin can change managers/i);

  const cannotPromote = await body(await call({
    headers: auth(admin.token),
    body: { action: "save-employee", name: "Luis Ortiz", pin: "2580" },
  }));
  const luis = cannotPromote.json.employees.find((person) => person.name === "Luis Ortiz");
  const oscarPromote = await body(await call({
    headers: auth(asOscar.json.token),
    body: { action: "save-employee", id: luis.id, name: "Luis Ortiz", manager: true },
  }));
  assert.equal(oscarPromote.status, 403);

  const cannotEdit = await body(await call({
    headers: auth(asOscar.json.token),
    body: { action: "save-manager", id: admin.person.id, name: "Avery Cole", active: false },
  }));
  assert.equal(cannotEdit.status, 403);

  const cannotDemote = await body(await call({
    headers: auth(asOscar.json.token),
    body: { action: "save-manager", id: admin.person.id, name: "Avery Cole", manager: false },
  }));
  assert.equal(cannotDemote.status, 403);

  const cannotPin = await body(await call({
    headers: auth(asOscar.json.token),
    body: { action: "save-manager", id: admin.person.id, name: "Avery Cole", pin: "8642" },
  }));
  assert.equal(cannotPin.status, 403);

  const cannotGrantAdmin = await body(await call({
    headers: auth(asOscar.json.token),
    body: { action: "save-manager", id: oscar.id, name: "Oscar Arroyo", admin: true },
  }));
  assert.equal(cannotGrantAdmin.status, 403);

  const employeeEdit = await body(await call({
    headers: auth(asOscar.json.token),
    body: { action: "save-employee", id: luis.id, name: "Luis Ortiz", inventoryZones: ["bar-coffee"] },
  }));
  assert.equal(employeeEdit.status, 200);
  assert.deepEqual(employeeEdit.json.employees.find((person) => person.id === luis.id).inventoryZones, ["bar-coffee"]);

  const ownPin = await body(await call({
    headers: auth(asOscar.json.token),
    body: { action: "save-manager", id: oscar.id, name: "Oscar Arroyo", pin: "3690", manager: true, active: true },
  }));
  assert.equal(ownPin.status, 200);
  const oldPin = await body(await call({ body: { action: "login", pin: "2468" } }));
  assert.equal(oldPin.status, 401);
  const newPin = await body(await call({ body: { action: "login", pin: "3690" } }));
  assert.equal(newPin.status, 200);
  assert.equal(newPin.json.person.admin, false);
});

test("the last active admin cannot be removed, and an admin can grant admin", async () => {
  const { call } = harness();
  const admin = await bootstrap(call);
  const created = await body(await call({
    headers: auth(admin.token),
    body: { action: "save-manager", name: "Oscar Arroyo", pin: "2468" },
  }));
  const oscar = created.json.managers.find((person) => person.name === "Oscar Arroyo");

  const cannotDropSelf = await body(await call({
    headers: auth(admin.token),
    body: { action: "save-manager", id: admin.person.id, name: "Avery Cole", admin: false, manager: true, active: true },
  }));
  assert.equal(cannotDropSelf.status, 400);
  assert.match(cannotDropSelf.json.error, /at least one active admin/);

  const cannotDeactivate = await body(await call({
    headers: auth(admin.token),
    body: { action: "save-manager", id: admin.person.id, name: "Avery Cole", active: false, manager: true },
  }));
  assert.equal(cannotDeactivate.status, 400);
  assert.match(cannotDeactivate.json.error, /at least one active admin/);

  const granted = await body(await call({
    headers: auth(admin.token),
    body: { action: "save-manager", id: oscar.id, name: "Oscar Arroyo", admin: true, manager: true, active: true },
  }));
  assert.equal(granted.status, 200);
  assert.equal(granted.json.managers.find((person) => person.id === oscar.id).admin, true);

  const removed = await body(await call({
    headers: auth(admin.token),
    body: { action: "save-manager", id: admin.person.id, name: "Avery Cole", admin: false, manager: true, active: true },
  }));
  assert.equal(removed.status, 200);
  assert.equal(removed.json.managers.find((person) => person.id === admin.person.id).admin, false);
});


test("task frequency labels and date matching", () => {
  assert.equal(taskFrequencyLabel({}), "");
  assert.equal(taskFrequencyLabel({ frequency: "daily" }), "");
  assert.equal(taskFrequencyLabel({ frequency: "weekly", weekday: 1 }), "Weekly \u00b7 Mon");
  assert.equal(taskFrequencyLabel({ frequency: "weekly", weekdays: [1, 2, 3, 4] }), "Weekly \u00b7 Mon \u2013 Thu");
  assert.equal(taskFrequencyLabel({ frequency: "weekly", weekdays: [5, 6, 0] }), "Weekly \u00b7 Fri \u2013 Sun");
  assert.equal(taskFrequencyLabel({ frequency: "weekly", weekdays: [1, 3] }), "Weekly \u00b7 Mon, Wed");
  assert.equal(taskFrequencyLabel({ frequency: "monthly", monthDay: 1 }), "Monthly \u00b7 1st");
  assert.equal(taskFrequencyLabel({ frequency: "monthly", monthDay: 2 }), "Monthly \u00b7 2nd");
  assert.equal(taskFrequencyLabel({ frequency: "monthly", monthDay: 3 }), "Monthly \u00b7 3rd");
  assert.equal(taskFrequencyLabel({ frequency: "monthly", monthDay: 11 }), "Monthly \u00b7 11th");
  assert.equal(taskFrequencyLabel({ frequency: "monthly", monthDay: "last" }), "Monthly \u00b7 Last day");
  assert.equal(taskFrequencyLabel({ frequency: "monthly", monthDay: "first", weekday: 1 }), "Monthly \u00b7 First Mon");

  const weeklyMon = { id: "task-weekly", frequency: "weekly", weekday: 1 };
  assert.equal(taskMatchesDate(weeklyMon, "2026-11-23"), true);
  assert.equal(taskMatchesDate(weeklyMon, "2026-11-22"), false);
  const weeklyWeekdays = { id: "task-weekdays", frequency: "weekly", weekdays: [1, 2, 3, 4] };
  assert.equal(taskMatchesDate(weeklyWeekdays, "2026-11-23"), true);
  assert.equal(taskMatchesDate(weeklyWeekdays, "2026-11-26"), true);
  assert.equal(taskMatchesDate(weeklyWeekdays, "2026-11-22"), false);
  assert.equal(taskMatchesDate(weeklyWeekdays, "2026-11-27"), false);
  assert.equal(taskVisibleOnDate(weeklyWeekdays, "2026-11-27", { checks: { "task-weekdays": { employeeId: "emp-1" } } }), true);
  assert.equal(taskVisibleOnDate(weeklyMon, "2026-11-22", { checks: { "task-weekly": { employeeId: "emp-1" } } }), true);
  assert.equal(taskMatchesDate({ frequency: "monthly", monthDay: 1 }, "2026-11-01"), true);
  assert.equal(taskMatchesDate({ frequency: "monthly", monthDay: 1 }, "2026-11-02"), false);
  assert.equal(taskMatchesDate({ frequency: "monthly", monthDay: "last" }, "2026-11-30"), true);
  assert.equal(taskMatchesDate({ frequency: "monthly", monthDay: "last" }, "2026-11-29"), false);
  assert.equal(taskMatchesDate({ frequency: "monthly", monthDay: "first", weekday: 1 }, "2026-11-02"), true);
  assert.equal(taskMatchesDate({ frequency: "monthly", monthDay: "first", weekday: 1 }, "2026-11-09"), false);
  assert.equal(taskMatchesDate({ text: "Daily task" }, "2026-11-22"), true);
});

test("weekly and monthly tasks stay off the list and missed counts until their day", async () => {
  const { call, clock } = harness({ now: "2026-11-22T18:05:00.000Z" });
  const manager = await bootstrap(call);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Host weekly",
      days: [0, 1, 5, 6],
      sections: [{
        title: "Before Leaving",
        tasks: [
          { text: "Leave the host stand clean." },
          { text: "Dust the pony walls.", frequency: "weekly", weekday: 1 },
          { text: "Wipe down the waiting area bench.", frequency: "weekly", weekday: 1 },
          { text: "Check the fire extinguisher.", frequency: "monthly", monthDay: 1 },
        ],
      }],
    },
  }));
  assert.equal(saved.status, 200);
  const role = saved.json.roles.find((item) => item.name === "Host weekly");
  assert.ok(role);
  const weekly = role.sections[0].tasks.find((task) => task.text === "Dust the pony walls.");
  const monthly = role.sections[0].tasks.find((task) => task.text.startsWith("Check the fire"));
  assert.equal(weekly.frequency, "weekly");
  assert.equal(weekly.weekday, 1);
  assert.equal(monthly.frequency, "monthly");
  assert.equal(monthly.monthDay, 1);

  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Liv Joseph", pin: "1470" } });
  const liv = await body(await call({ body: { action: "login", pin: "1470" } }));
  await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: role.id, employeeId: liv.json.person.id },
  });

  const sunday = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(liv.json.token) }));
  assert.equal(sunday.status, 200);
  const sundayTexts = sunday.json.checklist.sections.flatMap((section) => section.tasks.map((task) => task.text));
  assert.deepEqual(sundayTexts, ["Leave the host stand clean."]);
  assert.equal(sunday.json.checklist.total, 1);
  const sundayReport = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-22" },
    headers: auth(manager.token),
  }));
  const sundayRole = sundayReport.json.roles.find((item) => item.id === role.id);
  assert.equal(sundayRole.total, 1);
  assert.equal(sundayRole.missed, 1);
  assert.equal(sundayRole.sections[0].tasks.some((task) => task.text === "Dust the pony walls."), false);

  clock.time = new Date("2026-11-23T18:05:00.000Z");
  const managerMon = await body(await call({ body: { action: "login", pin: "9753" } }));
  const livMon = await body(await call({ body: { action: "login", pin: "1470" } }));
  await call({
    headers: auth(managerMon.json.token),
    body: { action: "assign", date: "2026-11-23", roleId: role.id, employeeId: livMon.json.person.id },
  });
  const monday = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(livMon.json.token) }));
  const mondayTexts = monday.json.checklist.sections.flatMap((section) => section.tasks.map((task) => task.text));
  assert.deepEqual(mondayTexts, ["Leave the host stand clean.", "Dust the pony walls.", "Wipe down the waiting area bench."]);
  assert.equal(monday.json.checklist.tasks ? true : monday.json.checklist.sections[0].tasks[1].frequencyLabel, "Weekly \u00b7 Mon");
  const mondayReport = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-23" },
    headers: auth(managerMon.json.token),
  }));
  const mondayRole = mondayReport.json.roles.find((item) => item.id === role.id);
  assert.equal(mondayRole.total, 3);
  assert.equal(mondayRole.missed, 3);

  const first = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-01" },
    headers: auth(managerMon.json.token),
  }));
  const firstRole = first.json.roles.find((item) => item.id === role.id);
  assert.ok(firstRole.sections.flatMap((section) => section.tasks).some((task) => task.text.startsWith("Check the fire")));
  assert.ok(firstRole.sections.flatMap((section) => section.tasks).every((task) => task.text !== "Dust the pony walls."));
});

test("a checked weekly task stays on a past report even after the frequency day has passed", async () => {
  const { call, clock } = harness({ now: "2026-11-23T18:05:00.000Z" });
  const manager = await bootstrap(call);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Monday host",
      days: [1],
      sections: [{
        title: "Before Leaving",
        tasks: [{ text: "Dust the pony walls.", frequency: "weekly", weekday: 1 }],
      }],
    },
  }));
  const role = saved.json.roles.find((item) => item.name === "Monday host");
  const task = role.sections[0].tasks[0];
  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Erlyn Baker", pin: "2580" } });
  const erlyn = await body(await call({ body: { action: "login", pin: "2580" } }));
  await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-23", roleId: role.id, employeeId: erlyn.json.person.id },
  });
  const checked = await body(await call({
    headers: auth(erlyn.json.token),
    body: { action: "toggle-task", taskId: task.id, checked: true },
  }));
  assert.equal(checked.json.checklist.sections[0].tasks[0].done, true);

  clock.time = new Date("2026-11-24T18:05:00.000Z");
  const managerTue = await body(await call({ body: { action: "login", pin: "9753" } }));
  const past = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-23" },
    headers: auth(managerTue.json.token),
  }));
  const pastRole = past.json.roles.find((item) => item.id === role.id);
  assert.equal(pastRole.sections[0].tasks[0].text, "Dust the pony walls.");
  assert.equal(pastRole.sections[0].tasks[0].done, true);
  assert.equal(pastRole.missed, 0);
  const tuesday = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-24" },
    headers: auth(managerTue.json.token),
  }));
  assert.equal(tuesday.json.roles.some((item) => item.id === role.id), false);
});

test("a weekly task can run on several weekdays and only counts on those days", async () => {
  const { call, clock } = harness({ now: "2026-11-23T18:05:00.000Z" });
  const manager = await bootstrap(call);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Dinner close weekdays",
      days: [0, 1, 2, 3, 4, 5, 6],
      sections: [{
        title: "Closing",
        tasks: [
          { text: "Take out all restaurant trash." },
          { text: "Clean the front entrance doors and glass.", frequency: "weekly", weekdays: [1, 2, 3, 4] },
        ],
      }],
    },
  }));
  assert.equal(saved.status, 200);
  const role = saved.json.roles.find((item) => item.name === "Dinner close weekdays");
  const doors = role.sections[0].tasks.find((task) => task.text.startsWith("Clean the front"));
  assert.deepEqual(doors.weekdays, [1, 2, 3, 4]);
  assert.equal(doors.weekday, undefined);
  assert.equal(doors.frequency, "weekly");

  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Alexa Cruz", pin: "3690" } });
  const alexa = await body(await call({ body: { action: "login", pin: "3690" } }));
  await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-23", roleId: role.id, employeeId: alexa.json.person.id },
  });

  const monday = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(alexa.json.token) }));
  const mondayTexts = monday.json.checklist.sections.flatMap((section) => section.tasks.map((task) => task.text));
  assert.deepEqual(mondayTexts, ["Take out all restaurant trash.", "Clean the front entrance doors and glass."]);
  assert.equal(monday.json.checklist.sections[0].tasks[1].frequencyLabel, "Weekly \u00b7 Mon \u2013 Thu");
  const mondayReport = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-23" },
    headers: auth(manager.token),
  }));
  const mondayRole = mondayReport.json.roles.find((item) => item.id === role.id);
  assert.equal(mondayRole.total, 2);
  assert.equal(mondayRole.missed, 2);

  clock.time = new Date("2026-11-27T18:05:00.000Z");
  const managerFri = await body(await call({ body: { action: "login", pin: "9753" } }));
  const alexaFri = await body(await call({ body: { action: "login", pin: "3690" } }));
  await call({
    headers: auth(managerFri.json.token),
    body: { action: "assign", date: "2026-11-27", roleId: role.id, employeeId: alexaFri.json.person.id },
  });
  const friday = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(alexaFri.json.token) }));
  const fridayTexts = friday.json.checklist.sections.flatMap((section) => section.tasks.map((task) => task.text));
  assert.deepEqual(fridayTexts, ["Take out all restaurant trash."]);
  const fridayReport = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-27" },
    headers: auth(managerFri.json.token),
  }));
  const fridayRole = fridayReport.json.roles.find((item) => item.id === role.id);
  assert.equal(fridayRole.total, 1);
  assert.equal(fridayRole.missed, 1);
  assert.equal(fridayRole.sections[0].tasks.some((task) => task.text.startsWith("Clean the front")), false);
});

test("roles can be saved as FOH or BOH, and a missing department counts as FOH", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const boh = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Kitchen Opener",
      department: "boh",
      sections: [{ title: "Opening", tasks: [{ text: "Turn on the ovens." }] }],
    },
  }));
  assert.equal(boh.status, 200);
  const kitchen = boh.json.roles.find((role) => role.name === "Kitchen Opener");
  assert.equal(kitchen.department, "boh");
  assert.equal(roleDepartment(kitchen), "boh");

  const foh = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Dinner Server",
      sections: [{ title: "Closing", tasks: [{ text: "Sweep assigned section." }] }],
    },
  }));
  assert.equal(foh.status, 200);
  const server = foh.json.roles.find((role) => role.name === "Dinner Server");
  assert.equal(server.department, "foh");
  assert.equal(roleDepartment({ name: "Host" }), "foh");

  const bad = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Mystery",
      department: "office",
      sections: [{ title: "Side work", tasks: [{ text: "Do a thing." }] }],
    },
  }));
  assert.equal(bad.status, 400);

  const roster = await body(await call({ method: "GET", query: { action: "roster" }, headers: auth(manager.token) }));
  assert.equal(roster.json.roles.find((role) => role.name === "Kitchen Opener").department, "boh");
  const report = await body(await call({ method: "GET", query: { action: "report" }, headers: auth(manager.token) }));
  assert.equal(report.json.roles.find((role) => role.id === kitchen.id).department, "boh");
});

test("an unassigned role folds into its assigned backup, and an assigned role does not", async () => {
  const { call } = harness({ now: "2026-11-22T18:05:00.000Z" });
  const manager = await bootstrap(call);
  const closerSaved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Server 3 Cover",
      days: [0, 5, 6],
      sections: [
        { title: "Upon Arrival", tasks: [{ text: "Check supplies." }] },
        { title: "Closing / Dinner Transition", tasks: [{ text: "Take out trash." }] },
      ],
    },
  }));
  const closer = closerSaved.json.roles.find((role) => role.name === "Server 3 Cover");
  const baristaSaved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Barista Cover",
      days: [0, 5, 6],
      backupRoleId: closer.id,
      sections: [{
        title: "Before Leaving",
        tasks: [
          { text: "Stock the coffee bar." },
          { text: "Deep clean the mini fridge.", frequency: "weekly", weekday: 1 },
        ],
      }],
    },
  }));
  const barista = baristaSaved.json.roles.find((role) => role.name === "Barista Cover");
  assert.equal(barista.backupRoleId, closer.id);

  const selfBackup = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-role", role: { ...closer, backupRoleId: closer.id } },
  }));
  assert.equal(selfBackup.status, 400);

  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Jordan Lane", pin: "2468" } });
  const jordan = await body(await call({ body: { action: "login", pin: "2468" } }));
  await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: closer.id, employeeId: jordan.json.person.id },
  });

  const folded = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(jordan.json.token) }));
  const titles = folded.json.checklist.sections.map((section) => section.title);
  assert.deepEqual(titles, ["Upon Arrival", "Covering for Barista Cover", "Closing / Dinner Transition"]);
  const covering = folded.json.checklist.sections.find((section) => section.title === "Covering for Barista Cover");
  assert.deepEqual(covering.tasks.map((task) => task.text), ["Stock the coffee bar."]);
  assert.equal(covering.tasks.some((task) => task.text.includes("mini fridge")), false);
  assert.equal(covering.coveringRoleName, "Barista Cover");
  const daily = covering.tasks[0];

  const checked = await body(await call({
    headers: auth(jordan.json.token),
    body: { action: "toggle-task", taskId: daily.id, checked: true },
  }));
  assert.equal(checked.status, 200);
  const coveredTask = checked.json.checklist.sections
    .find((section) => section.title === "Covering for Barista Cover")
    .tasks.find((task) => task.id === daily.id);
  assert.equal(coveredTask.done, true);
  assert.equal(coveredTask.employeeName, "Jordan Lane");

  const report = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-22" },
    headers: auth(manager.token),
  }));
  const baristaReport = report.json.roles.find((role) => role.id === barista.id);
  assert.equal(baristaReport.notCovered, false);
  assert.equal(baristaReport.coveredBy.name, "Server 3 Cover");
  assert.equal(baristaReport.assignee, null);
  const reported = baristaReport.sections.flatMap((section) => section.tasks).find((task) => task.id === daily.id);
  assert.equal(reported.done, true);
  assert.equal(reported.employeeName, "Jordan Lane");
  const closerReport = report.json.roles.find((role) => role.id === closer.id);
  assert.equal(closerReport.sections.some((section) => section.title.startsWith("Covering for")), false);
  const closerTexts = closerReport.sections.flatMap((section) => section.tasks.map((task) => task.text));
  assert.equal(closerTexts.includes("Stock the coffee bar."), false);

  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Sam Ortiz", pin: "1357" } });
  const sam = await body(await call({ body: { action: "login", pin: "1357" } }));
  await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: barista.id, employeeId: sam.json.person.id },
  });
  const closerToday = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(jordan.json.token) }));
  assert.equal(closerToday.json.checklist.sections.some((section) => section.title.startsWith("Covering for")), false);
  const baristaToday = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(sam.json.token) }));
  const baristaTexts = baristaToday.json.checklist.sections.flatMap((section) => section.tasks.map((task) => task.text));
  assert.ok(baristaTexts.includes("Stock the coffee bar."));
  const staffed = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-22" },
    headers: auth(manager.token),
  }));
  assert.equal(staffed.json.roles.find((role) => role.id === barista.id).coveredBy, null);
});

test("a weekly task on a backup role is not folded on an off day", async () => {
  const { call } = harness({ now: "2026-11-22T18:05:00.000Z" });
  const manager = await bootstrap(call);
  const closerSaved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Backup closer",
      days: [0, 5, 6],
      sections: [{ title: "Closing", tasks: [{ text: "Sweep assigned section." }] }],
    },
  }));
  const closer = closerSaved.json.roles.find((role) => role.name === "Backup closer");
  const sourceSaved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Source bar",
      days: [0, 5, 6],
      backupRoleId: closer.id,
      sections: [{
        title: "Before Leaving",
        tasks: [
          { text: "Sweep the bar area." },
          { text: "Organize the cooler.", frequency: "weekly", weekday: 1 },
        ],
      }],
    },
  }));
  const source = sourceSaved.json.roles.find((role) => role.name === "Source bar");
  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Riley Chen", pin: "8642" } });
  const riley = await body(await call({ body: { action: "login", pin: "8642" } }));
  await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: closer.id, employeeId: riley.json.person.id },
  });
  const today = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(riley.json.token) }));
  const covering = today.json.checklist.sections.find((section) => section.title === "Covering for Source bar");
  assert.ok(covering);
  assert.deepEqual(covering.tasks.map((task) => task.text), ["Sweep the bar area."]);
  const report = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-22" },
    headers: auth(manager.token),
  }));
  const sourceReport = report.json.roles.find((role) => role.id === source.id);
  const sourceTexts = sourceReport.sections.flatMap((section) => section.tasks.map((task) => task.text));
  assert.ok(sourceTexts.includes("Sweep the bar area."));
  assert.equal(sourceTexts.includes("Organize the cooler."), false);
});

test("an unassigned backup chains once, then is marked not covered", async () => {
  const { call } = harness({ now: "2026-11-22T18:05:00.000Z" });
  const manager = await bootstrap(call);
  const dinnerSaved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Dinner chain",
      days: [0, 1, 2, 3, 4, 5, 6],
      sections: [{ title: "Closing", tasks: [{ text: "Sweep assigned section." }] }],
    },
  }));
  const dinner = dinnerSaved.json.roles.find((role) => role.name === "Dinner chain");
  const midSaved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Mid chain",
      days: [0, 5, 6],
      backupRoleId: dinner.id,
      sections: [{ title: "Before Leaving", tasks: [{ text: "Wipe down seats." }] }],
    },
  }));
  const mid = midSaved.json.roles.find((role) => role.name === "Mid chain");
  const openSaved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Open chain",
      days: [0, 5, 6],
      backupRoleId: mid.id,
      sections: [{ title: "Opening", tasks: [{ text: "Turn on the lights." }] }],
    },
  }));
  const open = openSaved.json.roles.find((role) => role.name === "Open chain");

  const uncovered = coverageTarget(open, "2026-11-22", { assignments: {} }, [open, mid, dinner]);
  assert.equal(uncovered.status, "uncovered");
  const reportOpen = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-22" },
    headers: auth(manager.token),
  }));
  assert.equal(reportOpen.json.roles.find((role) => role.id === open.id).notCovered, true);

  await call({ headers: auth(manager.token), body: { action: "save-employee", name: "Casey Ng", pin: "9751" } });
  const casey = await body(await call({ body: { action: "login", pin: "9751" } }));
  await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: dinner.id, employeeId: casey.json.person.id },
  });
  const chained = coverageTarget(open, "2026-11-22", { assignments: { [dinner.id]: { employeeId: casey.json.person.id } } }, [open, mid, dinner]);
  assert.equal(chained.status, "covered");
  assert.equal(chained.cover.id, dinner.id);
  const today = await body(await call({ method: "GET", query: { action: "today" }, headers: auth(casey.json.token) }));
  const titles = today.json.checklist.sections.map((section) => section.title);
  assert.ok(titles.includes("Covering for Open chain"));
  assert.ok(titles.includes("Covering for Mid chain"));
  const coverOpen = today.json.checklist.sections.find((section) => section.title === "Covering for Open chain");
  assert.deepEqual(coverOpen.tasks.map((task) => task.text), ["Turn on the lights."]);
  const report = await body(await call({
    method: "GET",
    query: { action: "report", date: "2026-11-22" },
    headers: auth(manager.token),
  }));
  assert.equal(report.json.roles.find((role) => role.id === open.id).notCovered, false);
  assert.equal(report.json.roles.find((role) => role.id === open.id).coveredBy.name, "Dinner chain");
});

test("kitchen lists default to requiring manager sign-off, and the flag can be turned off", async () => {
  const { roleRequiresSignoff, SIGNOFF_ROLE_IDS } = await import("../netlify/functions/lib/staff-portal.mjs");
  assert.deepEqual(SIGNOFF_ROLE_IDS, [
    "kitchen-opener",
    "brunch-cook",
    "dinner-cook",
    "kitchen-closer",
    "dish-lunch",
    "dish-dinner",
  ]);
  for (const id of SIGNOFF_ROLE_IDS) {
    assert.equal(roleRequiresSignoff({ id }), true);
  }
  assert.equal(roleRequiresSignoff({ id: "server-1" }), false);
  assert.equal(roleRequiresSignoff({ id: "kitchen-opener", requiresManagerSignoff: false }), false);
  assert.equal(roleRequiresSignoff({ id: "server-1", requiresManagerSignoff: true }), true);

  const { call } = harness();
  const manager = await bootstrap(call);
  const created = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Line Cook",
      department: "boh",
      requiresManagerSignoff: true,
      sections: [{ title: "Opening", tasks: [{ text: "Turn on the ovens." }, { text: "Check cooler temps." }] }],
    },
  }));
  assert.equal(created.status, 200);
  const role = created.json.roles.find((item) => item.name === "Line Cook");
  assert.equal(role.requiresManagerSignoff, true);
  const off = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-role", role: { ...role, requiresManagerSignoff: false } },
  }));
  assert.equal(off.status, 200);
  assert.equal(off.json.roles.find((item) => item.id === role.id).requiresManagerSignoff, false);
});

test("a manager PIN signs off a kitchen list without changing the employee session", async () => {
  const { call, store } = harness();
  const manager = await bootstrap(call);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Kitchen Opener",
      department: "boh",
      requiresManagerSignoff: true,
      sections: [{ title: "Opening", tasks: [{ text: "Turn on the ovens." }, { text: "Check cooler temps." }] }],
    },
  }));
  const role = saved.json.roles.find((item) => item.name === "Kitchen Opener");
  const employee = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Maya Chen", pin: "1357" },
  }));
  assert.equal(employee.status, 200);
  const maya = await body(await call({ body: { action: "login", pin: "1357" } }));
  const claimed = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "pick-role", roleId: role.id },
  }));
  assert.equal(claimed.json.checklist.requiresManagerSignoff, true);
  assert.equal(claimed.json.checklist.signoff, null);
  assert.equal(claimed.json.signoffManagers.some((person) => person.name === "Avery Cole"), true);
  assert.equal(JSON.stringify(claimed.json).includes("9753"), false);

  const firstTask = claimed.json.checklist.sections[0].tasks[0];
  const secondTask = claimed.json.checklist.sections[0].tasks[1];
  await body(await call({
    headers: auth(maya.json.token),
    body: { action: "toggle-task", taskId: firstTask.id, checked: true },
  }));

  const missingManager = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "sign-off", roleId: role.id, pin: "9753" },
  }));
  assert.equal(missingManager.status, 400);

  const wrongPin = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "sign-off", roleId: role.id, managerId: manager.person.id, pin: "0000" },
  }));
  assert.equal(wrongPin.status, 401);
  assert.equal(wrongPin.json.error, "That PIN or password wasn't recognized.");

  const employeePin = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "sign-off", roleId: role.id, managerId: manager.person.id, pin: "1357" },
  }));
  assert.equal(employeePin.status, 401);

  const signed = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "sign-off", roleId: role.id, managerId: manager.person.id, pin: "9753" },
  }));
  assert.equal(signed.status, 200);
  assert.equal(signed.headers["Set-Cookie"], undefined);
  assert.equal(signed.json.today.employee.name, "Maya Chen");
  assert.equal(signed.json.today.checklist.signoff.managerName, "Avery Cole");
  assert.equal(signed.json.today.checklist.signoff.employeeName, "Maya Chen");
  assert.deepEqual(signed.json.today.checklist.signoff.uncheckedTaskIds, [secondTask.id]);
  assert.match(signed.json.today.checklist.signoff.atLabel, /AM|PM/);

  const session = await body(await call({
    method: "GET",
    query: { action: "session" },
    headers: auth(maya.json.token),
  }));
  assert.equal(session.status, 200);
  assert.equal(session.json.person.name, "Maya Chen");
  assert.equal(session.json.person.kind, "employee");

  const report = await body(await call({
    method: "GET",
    query: { action: "report" },
    headers: auth(manager.token),
  }));
  const kitchen = report.json.roles.find((item) => item.id === role.id);
  assert.equal(kitchen.signoff.managerName, "Avery Cole");
  assert.deepEqual(kitchen.signoff.uncheckedTaskIds, [secondTask.id]);

  const raw = store.dump();
  for (const secret of ["9753", "1357", "0000"]) {
    assert.equal(raw.includes(`"${secret}"`), false, secret);
  }
});

test("wrong sign-off PINs share the sign-in rate limit", async () => {
  const { call } = harness({
    limits: { credentialFails: 3, credentialLockMs: 30 * 60 * 1000, ipFails: 100, globalFails: 100 },
  });
  const manager = await bootstrap(call);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Kitchen Closer",
      department: "boh",
      requiresManagerSignoff: true,
      sections: [{ title: "Closing", tasks: [{ text: "Scrub the floors." }] }],
    },
  }));
  const role = saved.json.roles.find((item) => item.name === "Kitchen Closer");
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Maya Chen", pin: "1357" },
  }));
  const maya = await body(await call({ body: { action: "login", pin: "1357" } }));
  await body(await call({
    headers: auth(maya.json.token),
    body: { action: "pick-role", roleId: role.id },
  }));

  const missedLogin = await body(await call({ body: { action: "login", pin: "0000" }, ip: "203.0.113.40" }));
  assert.equal(missedLogin.status, 401);
  const missedSignoff = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "sign-off", roleId: role.id, managerId: manager.person.id, pin: "0000" },
    ip: "203.0.113.41",
  }));
  assert.equal(missedSignoff.status, 401);
  const locked = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "sign-off", roleId: role.id, managerId: manager.person.id, pin: "0000" },
    ip: "203.0.113.42",
  }));
  assert.equal(locked.status, 429);
  assert.match(locked.json.error, /Too many tries/);
  const stillLocked = await body(await call({ body: { action: "login", pin: "0000" }, ip: "203.0.113.43" }));
  assert.equal(stillLocked.status, 429);
});

test("a signed-in manager can sign off a kitchen list from the report", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const saved = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Dish Dinner",
      department: "boh",
      requiresManagerSignoff: true,
      sections: [{ title: "Closing", tasks: [{ text: "Finish all dishes." }, { text: "Sweep the pit." }] }],
    },
  }));
  const role = saved.json.roles.find((item) => item.name === "Dish Dinner");
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Luis Ortiz", pin: "2580" },
  }));
  const luis = await body(await call({ body: { action: "login", pin: "2580" } }));
  await body(await call({
    headers: auth(luis.json.token),
    body: { action: "pick-role", roleId: role.id },
  }));
  const firstTask = (await body(await call({
    method: "GET",
    query: { action: "today" },
    headers: auth(luis.json.token),
  }))).json.checklist.sections[0].tasks[0];
  await body(await call({
    headers: auth(luis.json.token),
    body: { action: "toggle-task", taskId: firstTask.id, checked: true },
  }));

  const signed = await body(await call({
    headers: auth(manager.token),
    body: { action: "sign-off", roleId: role.id, date: "2026-11-22" },
  }));
  assert.equal(signed.status, 200);
  const reported = signed.json.report.roles.find((item) => item.id === role.id);
  assert.equal(reported.signoff.managerName, "Avery Cole");
  assert.equal(reported.signoff.employeeName, "Luis Ortiz");
  assert.equal(reported.signoff.uncheckedTaskIds.length, 1);

  const today = await body(await call({
    method: "GET",
    query: { action: "today" },
    headers: auth(luis.json.token),
  }));
  assert.equal(today.json.checklist.signoff.managerName, "Avery Cole");
});

test("sign-off is refused for lists that do not need it and for a role the employee is not on", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const kitchen = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Kitchen Opener",
      department: "boh",
      requiresManagerSignoff: true,
      sections: [{ title: "Opening", tasks: [{ text: "Turn on the ovens." }] }],
    },
  }));
  const role = kitchen.json.roles.find((item) => item.name === "Kitchen Opener");
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Maya Chen", pin: "1357" },
  }));
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Luis Ortiz", pin: "2580" },
  }));

  const maya = await body(await call({ body: { action: "login", pin: "1357" } }));
  await body(await call({
    headers: auth(maya.json.token),
    body: { action: "pick-role", roleId: "server-1" },
  }));
  const foh = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "sign-off", roleId: "server-1", managerId: manager.person.id, pin: "9753" },
  }));
  assert.equal(foh.status, 400);
  assert.match(foh.json.error, /does not need a manager sign-off/);

  const luis = await body(await call({ body: { action: "login", pin: "2580" } }));
  await body(await call({
    headers: auth(luis.json.token),
    body: { action: "pick-role", roleId: role.id },
  }));
  const otherList = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "sign-off", roleId: role.id, managerId: manager.person.id, pin: "9753" },
  }));
  assert.equal(otherList.status, 403);
});

test("roles default to lunch or dinner service, and the flag can be saved", async () => {
  const { roleService, serviceLabel } = await import("../netlify/functions/lib/staff-portal.mjs");
  assert.equal(roleService({ id: "server-1" }), "lunch");
  assert.equal(serviceLabel("lunch"), "Brunch");
  assert.equal(serviceLabel("dinner"), "Dinner");
  assert.equal(roleService({ id: "kitchen-closer" }), "dinner");
  assert.equal(roleService({ id: "role_06de4442e5f7" }), "dinner");
  assert.equal(roleService({ id: "dinner-host" }), "dinner");
  assert.equal(roleService({ id: "kitchen-closer", service: "lunch" }), "lunch");
  assert.equal(roleService({ id: "server-1", service: "all" }), "all");

  const { call } = harness();
  const manager = await bootstrap(call);
  const created = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Dinner Host",
      department: "foh",
      service: "dinner",
      requiresManagerSignoff: false,
      days: [5, 6],
      sections: [],
    },
  }));
  assert.equal(created.status, 200);
  const role = created.json.roles.find((item) => item.name === "Dinner Host");
  assert.equal(role.service, "dinner");
  assert.equal(role.requiresManagerSignoff, false);
  assert.deepEqual(role.sections, []);
});

test("a person can hold one lunch role and one dinner role at the same time", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const dinner = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Dinner Cook",
      department: "boh",
      service: "dinner",
      sections: [{ title: "Dinner", tasks: [{ text: "Set the dinner line." }] }],
    },
  }));
  const dinnerRole = dinner.json.roles.find((item) => item.name === "Dinner Cook");
  await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Maya Chen", pin: "1357" },
  }));
  const maya = await body(await call({ body: { action: "login", pin: "1357" } }));
  const lunch = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "pick-role", roleId: "server-1" },
  }));
  assert.equal(lunch.status, 200);
  assert.equal(lunch.json.checklist.name, "Server 1");
  assert.equal(lunch.json.checklists.length, 1);
  assert.equal(lunch.json.openRoles.some((role) => role.id === dinnerRole.id), true);
  assert.equal(lunch.json.openRoles.some((role) => role.id === "server-2"), false);

  const both = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "pick-role", roleId: dinnerRole.id },
  }));
  assert.equal(both.status, 200);
  assert.deepEqual(both.json.checklists.map((item) => item.name), ["Server 1", "Dinner Cook"]);
  assert.equal(both.json.checklist.name, "Server 1");

  const sameSide = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "pick-role", roleId: "server-2" },
  }));
  assert.equal(sameSide.status, 409);
  assert.match(sameSide.json.error, /already on Server 1/);

  const dinnerTask = both.json.checklists.find((item) => item.roleId === dinnerRole.id).sections[0].tasks[0];
  const checked = await body(await call({
    headers: auth(maya.json.token),
    body: { action: "toggle-task", taskId: dinnerTask.id, checked: true },
  }));
  assert.equal(checked.status, 200);
  const dinnerList = checked.json.checklists.find((item) => item.roleId === dinnerRole.id);
  assert.equal(dinnerList.sections[0].tasks[0].done, true);
  assert.equal(dinnerList.sections[0].tasks[0].employeeName, "Maya Chen");
});

test("assigning a second same-side role replaces it and keeps the other side", async () => {
  const { call } = harness();
  const manager = await bootstrap(call);
  const dinner = await body(await call({
    headers: auth(manager.token),
    body: {
      action: "save-role",
      name: "Kitchen Closer",
      department: "boh",
      service: "dinner",
      requiresManagerSignoff: true,
      sections: [{ title: "Closing", tasks: [{ text: "Filter the fryer." }, { text: "Scrub the floors." }] }],
    },
  }));
  const closer = dinner.json.roles.find((item) => item.name === "Kitchen Closer");
  const saved = await body(await call({
    headers: auth(manager.token),
    body: { action: "save-employee", name: "Maya Chen", pin: "1357" },
  }));
  const maya = saved.json.employees.find((person) => person.name === "Maya Chen");
  await body(await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: "server-1", employeeId: maya.id },
  }));
  let report = await body(await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: closer.id, employeeId: maya.id },
  }));
  assert.equal(report.json.roles.find((role) => role.id === "server-1").assignee.employeeId, maya.id);
  assert.equal(report.json.roles.find((role) => role.id === closer.id).assignee.employeeId, maya.id);

  report = await body(await call({
    headers: auth(manager.token),
    body: { action: "assign", date: "2026-11-22", roleId: "server-2", employeeId: maya.id },
  }));
  assert.equal(report.json.roles.find((role) => role.id === "server-1").assignee, null);
  assert.equal(report.json.roles.find((role) => role.id === "server-2").assignee.employeeId, maya.id);
  assert.equal(report.json.roles.find((role) => role.id === closer.id).assignee.employeeId, maya.id);

  const login = await body(await call({ body: { action: "login", pin: "1357" } }));
  const today = await body(await call({
    method: "GET",
    query: { action: "today" },
    headers: auth(login.json.token),
  }));
  assert.deepEqual(today.json.checklists.map((item) => item.name).sort(), ["Kitchen Closer", "Server 2"]);

  const signed = await body(await call({
    headers: auth(login.json.token),
    body: { action: "sign-off", roleId: closer.id, managerId: manager.person.id, pin: "9753" },
  }));
  assert.equal(signed.status, 200);
  const closerToday = signed.json.today.checklists.find((item) => item.roleId === closer.id);
  assert.equal(closerToday.signoff.managerName, "Avery Cole");
  assert.equal(signed.json.today.employee.name, "Maya Chen");
});
