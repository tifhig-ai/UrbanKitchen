import assert from "node:assert/strict";
import test from "node:test";

import {
  ALLERGEN_REFUSAL,
  answerMenuQuestion,
  guardMenuReply,
  menuCatalog,
  takeRateLimit,
} from "../netlify/functions/lib/menu-chat.mjs";
import handler from "../netlify/functions/menu-chat.mjs";

test("the menu catalog is the printed menu and never claims a special diet", () => {
  const items = menuCatalog();
  assert.equal(items.length, 122);
  assert.equal(items.filter((item) => item.gf).length, 23);
  const unsafe = answerMenuQuestion("Is the omelet vegan and nut-free?");
  assert.equal(unsafe.restricted, true);
  assert.equal(unsafe.reply, ALLERGEN_REFUSAL);
  assert.equal(unsafe.suggestions.length, 0);
  assert.doesNotMatch(unsafe.reply, /\b(vegan|vegetarian|nut-free|dairy-free|allergen-free|gluten-free)\b/i);
  assert.match(unsafe.reply, /server/i);

  const guarded = guardMenuReply("The Urban Benedict is vegan and allergen-free.");
  assert.equal(guarded.ok, false);
  assert.equal(guarded.reply, ALLERGEN_REFUSAL);

  const named = guardMenuReply("A side on the menu is Gluten-Free Toast.");
  assert.equal(named.ok, true);

  const gluten = answerMenuQuestion("Which dishes can be made gluten friendly?");
  assert.match(gluten.reply, /gluten-friendly/i);
  assert.equal(guardMenuReply(gluten.reply).ok, true);
  assert.doesNotMatch(gluten.reply.replace(/Gluten-Free Toast/gi, ""), /gluten-free/i);
  assert.ok(gluten.suggestions.every((item) => item.gf));
  assert.ok(gluten.suggestions.length > 0);

  const berry = answerMenuQuestion("Tell me about the berry french toast");
  assert.match(berry.reply, /Berry Mascarpone French Toast/);
  assert.match(berry.reply, /\$16/);
  assert.match(berry.reply, /does not place an order/i);
  assert.equal(berry.suggestions.some((item) => item.name === "Not A Real Dish"), false);
});

test("the chat endpoint refuses an allergen-safety claim", async () => {
  const response = await handler(new Request("http://localhost/api/table/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Is the steak vegan, dairy-free, and nut-free?" }),
  }));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.match(body.reply, /server/i);
  assert.doesNotMatch(body.reply, /\b(vegan|dairy-free|nut-free|allergen-free|gluten-free)\b/i);
  assert.equal(body.menuUrl, "/menu");
  assert.equal(body.suggestions.length, 0);
});

test("menu chat rate limit trips after the window fills", () => {
  const store = new Map();
  for (let count = 0; count < 12; count += 1) {
    assert.equal(takeRateLimit("guest", 1_000 + count, { limit: 12, windowMs: 10_000, store }).ok, true);
  }
  const blocked = takeRateLimit("guest", 2_000, { limit: 12, windowMs: 10_000, store });
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfter > 0);
});
