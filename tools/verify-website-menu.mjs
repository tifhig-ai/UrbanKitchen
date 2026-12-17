import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');
const data = JSON.parse(read('data/current-menu.json'));
const indexHtml = read('index.html');
const menuHtml = read('menu.html');

assert.equal(data.panels.length, 7, 'Expected seven menu panels.');
assert.equal(new Set(data.panels.map((panel) => panel.id)).size, data.panels.length, 'Menu panel IDs must be unique.');
assert.deepEqual(data.sourceFiles.map((f) => f.name), [
  'brunch_menu_2026-11-12.pdf',
  'dinner_menu_2026-11-06.pdf',
  'menu-b.pdf',
], 'Menu source-file manifest does not match the three approved printed PDFs.');

const allItems = data.panels.flatMap((panel) => panel.groups.flatMap((group) => group.items));
assert.equal(allItems.length, 122, 'Menu item count no longer matches the three approved printed menus.');

const glutenFriendlyItems = allItems.filter((item) => item.gf === true);
assert.equal(glutenFriendlyItems.length, 23, 'Gluten-friendly item count no longer matches the approved brunch PDF.');
assert.ok(
  data.notes.some((note) => note.startsWith('◇ Can be made gluten-friendly by request.')) && data.notes.some((note) => note.startsWith('* Marked items may be served undercooked.')),
  'The gluten-friendly substitution and shared-kitchen note is missing.',
);

for (const requiredName of ['The Urban', 'Omelet', 'Trillionaire Bacon', 'Beef Tartare', 'Peppermint Mocha', 'Peppermint Hot Chocolate', 'Tres Leches', 'Urban Benedict', 'The Urban Legend', 'MomTok Meltdown', 'Matcha Latte']) {
  assert.ok(allItems.some((item) => item.name === requiredName), `Approved printed-menu item is missing: ${requiredName}`);
}
for (const removedName of ['The Basic', 'Garden Omelet', 'Flatiron Steak & Eggs', 'Mixed Greens Salad', 'Steak Tartare', 'Tenderloin Tips & Crispy Yuca']) {
  assert.ok(!allItems.some((item) => item.name === removedName), `Item not present on the approved printed menus remains: ${removedName}`);
}

for (const highlight of data.highlights) {
  const menuItem = allItems.find((item) => item.name === highlight.name);
  assert.ok(menuItem, `Homepage highlight is missing from the full menu: ${highlight.name}`);
  assert.equal(menuItem.price, highlight.price, `Homepage and full-menu prices differ for ${highlight.name}.`);
}

assert.equal((indexHtml.match(/GENERATED_HIGHLIGHTS_START/g) || []).length, 1, 'Homepage highlight start marker must appear once.');
assert.equal((indexHtml.match(/GENERATED_HIGHLIGHTS_END/g) || []).length, 1, 'Homepage highlight end marker must appear once.');
assert.equal((menuHtml.match(/GENERATED_MENU_START/g) || []).length, 1, 'Menu start marker must appear once.');
assert.equal((menuHtml.match(/GENERATED_MENU_END/g) || []).length, 1, 'Menu end marker must appear once.');
assert.ok(menuHtml.includes(`data-menu-version="${data.version}"`), 'Rendered menu version is missing.');

for (const stalePattern of [
  'old-menu-mount',
  'typed-menu-archive',
  "fetch('/?menu=old-v2'",
  '$11.50',
  'The Basic',
  'Flatiron Steak',
  'North County, Suite D',
  'Steak Tartare',
  'Tenderloin Tips &amp; Crispy Yuca',
]) {
  assert.ok(!menuHtml.includes(stalePattern), `Stale menu artifact remains: ${stalePattern}`);
}
assert.ok(!indexHtml.includes('<div class="menu-shell reveal">'), 'Homepage still contains a hidden full-menu copy.');

const tabCount = (menuHtml.match(/data-menu-tab=/g) || []).length;
const panelCount = (menuHtml.match(/data-menu-panel=/g) || []).length;
assert.equal(tabCount, data.panels.length, 'Rendered tab count does not match the source data.');
assert.equal(panelCount, data.panels.length, 'Rendered panel count does not match the source data.');
assert.equal(
  (menuHtml.match(/<h4>[^<]* ◇<\/h4>/g) || []).length,
  glutenFriendlyItems.length,
  'Rendered gluten-friendly markers do not match the menu source.',
);

const schemaMatch = menuHtml.match(/<script id="menu-structured-data" type="application\/ld\+json">([\s\S]*?)<\/script>/);
assert.ok(schemaMatch, 'Menu structured data is missing.');
const schema = JSON.parse(schemaMatch[1]);
assert.equal(schema['@type'], 'Menu', 'Structured data must describe a Menu.');
assert.equal(schema.hasMenuSection.length, data.panels.flatMap((panel) => panel.groups.filter((group) => group.items.length)).length, 'Structured-data section count does not match the menu source.');

const rawItems = allItems.filter((item) => item.raw === true);
assert.equal((menuHtml.match(/<h4>[^<]* \*( ◇)?<\/h4>/g) || []).length, rawItems.length, 'Rendered undercooked markers do not match the menu source.');
console.log(`Verified ${data.panels.length} panels, ${allItems.length} menu items, ${glutenFriendlyItems.length} gluten-friendly markers, homepage highlights, and structured data for ${data.version}.`);
