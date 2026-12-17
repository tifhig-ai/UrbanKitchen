import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const helperPath = path.join(root, "staff/pack-sheet-viewport.js");

function loadHelper() {
  const context = { window: {}, console };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(helperPath, "utf8"), context);
  return context.window;
}

test("pack sheet overlay stays inside a 390x844 screen when the visual viewport is 500px", () => {
  const { packSheetOverlayBox } = loadHelper();
  const appRect = { top: 0, left: 0, width: 390, height: 844 };
  const keyboard = { offsetTop: 0, offsetLeft: 0, height: 500, width: 390 };
  const box = packSheetOverlayBox(appRect, keyboard);
  assert.equal(box.top, 0);
  assert.equal(box.left, 0);
  assert.equal(box.width, 390);
  assert.equal(box.height, 500);
});

test("pack sheet overlay moves down when the visual viewport is inset by the iOS chrome", () => {
  const { packSheetOverlayBox } = loadHelper();
  const appRect = { top: 0, left: 0, width: 390, height: 844 };
  const keyboard = { offsetTop: 48, offsetLeft: 0, height: 452, width: 390 };
  const box = packSheetOverlayBox(appRect, keyboard);
  assert.equal(box.top, 48);
  assert.equal(box.height, 452);
  assert.equal(box.top + box.height, 500);
});

test("pack sheet fields stay above a simulated iOS keyboard at 390x844", async () => {
  const chrome = "/usr/bin/google-chrome-stable";
  if (!fs.existsSync(chrome)) return;
  let puppeteer;
  try {
    puppeteer = await import("puppeteer-core");
  } catch {
    return;
  }
  const fixture = pathToFileURL(path.join(root, "tests/fixtures/pack-sheet-keyboard.html")).href;
  const browser = await puppeteer.default.launch({
    executablePath: chrome,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2 });
    await page.goto(fixture, { waitUntil: "load" });
    const result = await page.evaluate(() => {
      const app = document.querySelector(".staff-app");
      const overlay = document.getElementById("overlay");
      const keyboard = { offsetTop: 0, offsetLeft: 0, height: 500, width: 390 };
      const box = window.applyPackSheetOverlay(overlay, app.getBoundingClientRect(), keyboard);
      const addRow = document.getElementById("add-unit-row");
      if (addRow) addRow.hidden = false;
      const nodes = {
        title: document.getElementById("pack-sheet-title"),
        qty: document.querySelector(".pack-sheet-qty"),
        unit: document.querySelector(".pack-sheet-unit"),
        add: document.querySelector(".pack-sheet-new-unit"),
        save: document.querySelector(".pack-sheet-actions .button"),
        cancel: document.querySelector(".pack-sheet-actions .button-secondary"),
      };
      const bounds = {};
      for (const [key, node] of Object.entries(nodes)) {
        const rect = node.getBoundingClientRect();
        bounds[key] = { top: rect.top, bottom: rect.bottom, height: rect.height };
      }
      return { box, bounds };
    });
    assert.equal(result.box.height, 500);
    for (const [name, rect] of Object.entries(result.bounds)) {
      assert.ok(rect.height > 0, `${name} should be visible`);
      assert.ok(rect.top >= 0, `${name} should sit below the top of the viewport`);
      assert.ok(rect.bottom <= 500 + 1, `${name} should sit above the simulated keyboard (bottom ${rect.bottom})`);
    }
    assert.ok(result.bounds.save.top > result.bounds.unit.bottom - 1, "Save should sit under the unit field");
    assert.ok(result.bounds.cancel.top > result.bounds.unit.bottom - 1, "Cancel should sit under the unit field");
  } finally {
    await browser.close();
  }
});
