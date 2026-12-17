import assert from "node:assert/strict";
import test from "node:test";

import reservations from "../netlify/functions/lib/reservations-http.js";

const probe = (service, date, time) => ({
  httpMethod: "POST",
  body: JSON.stringify({ name: "Dec 8 Probe", email: "probe@example.com", phone: "0000000000", service, date, time, partySize: 2 }),
});
const parse = (response) => ({ statusCode: response.statusCode, body: JSON.parse(response.body) });

test("Dec 8 dinner is closed for a private event", async () => {
  for (const time of ["17:00", "20:30"]) {
    const result = parse(await reservations.handler(probe("dinner", "2026-12-08", time)));
    assert.equal(result.statusCode, 400);
    assert.match(result.body.error, /Dinner is closed on Tuesday, December 8 for a private event/);
  }
});

test("Dec 8 brunch rejects 1:00 PM and later", async () => {
  for (const time of ["13:00", "13:30"]) {
    const result = parse(await reservations.handler(probe("brunch", "2026-12-08", time)));
    assert.equal(result.statusCode, 400);
    assert.equal(result.body.error, "Dec 8: brunch seating until 1 PM only. Please choose a time of 12:30 PM or earlier.");
  }
});

test("Dec 8 brunch at 12:30 PM is not blocked by the date limit", async () => {
  const result = parse(await reservations.handler(probe("brunch", "2026-12-08", "12:30")));
  assert.doesNotMatch(String(result.body.error || ""), /Dec 8|private event|current hours/);
});

test("other Tuesdays keep normal brunch and dinner hours", async () => {
  const brunch = parse(await reservations.handler(probe("brunch", "2026-12-15", "13:30")));
  assert.doesNotMatch(String(brunch.body.error || ""), /Dec 8|current hours/);
  const dinner = parse(await reservations.handler(probe("dinner", "2026-12-15", "17:00")));
  assert.doesNotMatch(String(dinner.body.error || ""), /private event|current hours/);
});
