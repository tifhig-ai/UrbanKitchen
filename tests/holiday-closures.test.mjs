import assert from "node:assert/strict";
import test from "node:test";

import reservations from "../netlify/functions/lib/reservations-http.js";

const closedProbe = (service, date) => ({
  httpMethod: "POST",
  body: JSON.stringify({
    name: "Closure Probe",
    email: "probe@example.com",
    phone: "0000000000",
    service,
    date,
    time: "09:00",
  }),
});

const parse = (response) => ({
  statusCode: response.statusCode,
  body: JSON.parse(response.body),
});

test("Christmas Eve brunch and dinner are both closed", async () => {
  for (const service of ["brunch", "dinner"]) {
    const result = parse(await reservations.handler(closedProbe(service, "2026-12-24")));
    assert.equal(result.statusCode, 400);
    assert.equal(result.body.error, "Urban Kitchen is closed on Christmas Eve.");
  }
});

test("other holiday closures are unchanged", async () => {
  const thanksgiving = parse(await reservations.handler(closedProbe("brunch", "2026-11-26")));
  assert.equal(thanksgiving.statusCode, 400);
  assert.equal(thanksgiving.body.error, "Urban Kitchen is closed on Thanksgiving.");

  const christmas = parse(await reservations.handler(closedProbe("dinner", "2026-12-25")));
  assert.equal(christmas.statusCode, 400);
  assert.equal(christmas.body.error, "Urban Kitchen is closed on Christmas Day.");
});
