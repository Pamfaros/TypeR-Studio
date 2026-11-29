// Run with node desktop/scripts/test-pen.js. Uses the working tree and an isolated Chrome profile.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { REPO } = require("./site-files");

async function exercise(browser, tablet) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 }, hasTouch: tablet, serviceWorkers: "block", locale: "en-US",
  });
  try {
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== "http://localhost") return route.abort();
      const file = path.resolve(REPO, "." + decodeURIComponent(url.pathname));
      if (!file.startsWith(REPO + path.sep)) return route.abort();
      await route.fulfill({ path: file }).catch(() => route.fulfill({ status: 404 }));
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto("http://localhost/web/index.html?ui=" + (tablet ? "tablet" : "desktop"));
    await page.waitForFunction(() => window.TypeRApp?.booted || document.querySelector(".onboard[open]"));
    const skip = page.locator(".onboard[open] .onboard__skip");
    if (await skip.isVisible()) await skip.click();
    await page.waitForFunction(() => window.TypeRApp?.booted);
    await page.evaluate(() => {
      TypeRPhotoshop.ops.newDocument({ name: "Pen test", width: 400, height: 320, resolution: 72 });
      TypeRApp.fitView();
    });
    const tool = page.locator('#tools [data-tool="pen"]');
    if (tablet) await tool.tap();
    else await page.keyboard.press("Alt+p");
    assert.equal(await page.evaluate(() => TypeRPhotoshop.app.tool), "pen");
    const screen = point => page.evaluate(([x, y]) => {
      const box = document.querySelector("#stage").getBoundingClientRect();
      const pos = TypeRApp.toScreen(x, y);
      return [pos[0] + box.left, pos[1] + box.top];
    }, point);
    const tap = async point => {
      const pos = await screen(point);
      if (tablet) await page.touchscreen.tap(...pos);
      else await page.mouse.click(...pos);
    };
    const state = () => page.evaluate(() => TypeRPhotoshop.app.doc.state.penPath);
    const button = name => page.locator("#options").getByRole("button", { name, exact: true });
    const anchorType = page.locator('#options select[aria-label="Anchor type"]');
    const drag = async (from, to) => {
      await page.mouse.move(...await screen(from));
      await page.mouse.down();
      await page.mouse.move(...await screen(to), { steps: 3 });
      await page.mouse.up();
    };
    await tap([75, 60]);
    if (tablet) await tap([210, 65]);
    else {
      await drag([210, 65], [225, 77]);
      let curve = (await state()).nodes[1];
      assert.equal(curve[6], 2);
      await drag(curve.slice(4, 6), [240, 85]);
      curve = (await state()).nodes[1];
      assert.ok(Math.hypot(curve[2] + curve[4] - 2 * curve[0], curve[3] + curve[5] - 2 * curve[1]) < 1e-6);
      await anchorType.selectOption("smooth");
      const incomingLength = p => Math.hypot(p[2] - p[0], p[3] - p[1]);
      const before = incomingLength(curve);
      await drag(curve.slice(4, 6), [230, 95]);
      curve = (await state()).nodes[1];
      assert.equal(curve[6], 1);
      assert.ok(Math.abs(incomingLength(curve) - before) < 1e-6);
      const opposite = curve.slice(2, 4);
      await page.keyboard.down("Alt");
      await drag(curve.slice(4, 6), [235, 70]);
      await page.keyboard.up("Alt");
      curve = (await state()).nodes[1];
      assert.equal(curve[6], 0);
      assert.deepEqual(curve.slice(2, 4), opposite);
      // Abort an unfinished new point without publishing it to history.
      const beforeEscape = await state();
      await page.mouse.move(...await screen([120, 195]));
      await page.mouse.down();
      await page.mouse.move(...await screen([135, 200]));
      await page.keyboard.press("Escape");
      await page.mouse.up();
      assert.deepEqual(await state(), beforeEscape);
      await page.keyboard.press("Alt+p");
    }
    assert.equal(await button("Close Path").isDisabled(), true);
    await tap([195, 200]);
    await anchorType.selectOption("smooth");
    assert.equal((await state()).nodes[2][6], 1);
    await anchorType.selectOption("symmetric");
    const third = (await state()).nodes[2];
    assert.equal(third[6], 2);
    assert.ok(Math.abs(third[2] + third[4] - 2 * third[0]) < 1e-7);
    await tap([75, 60]);
    const closed = await state();
    assert.equal(closed.closed, true);
    assert.equal(closed.nodes.length, 3);
    await page.waitForFunction(() => document.querySelectorAll("#handles rect").length === 3);
    const painted = await page.evaluate(() => document.querySelector("#handles rect").getBoundingClientRect().toJSON());
    const pos = await screen(closed.nodes[0]);
    assert.ok(Math.hypot(painted.x + painted.width / 2 - pos[0], painted.y + painted.height / 2 - pos[1]) < 2,
      JSON.stringify({ painted, pos }));
    // Split the closing curve, then undo the subdivision without moving the old handles.
    const [a, , b] = closed.nodes;
    const midpoint = [0, 1].map(k => (b[k] + 3 * b[k + 4] + 3 * a[k + 2] + a[k]) / 8);
    await tap(midpoint);
    assert.equal((await state()).nodes.length, 4);
    await page.evaluate(() => TypeRPhotoshop.ops.undo());
    assert.deepEqual(await state(), closed);
    await button("Make Selection").click();
    assert.equal(await page.evaluate(() => TypeRPhotoshop.app.doc.state.selection.source), "pen");
    // On touch the contextual bar switches to selection actions after Make Selection.
    if (tablet && !(await button("Stroke Path").isVisible())) await page.locator('[aria-controls="options"]:visible').click();
    await button("Stroke Path").click();
    await button("Fill Path").click();
    await button("Vector Mask").click();
    const saved = await page.evaluate(async () => {
      const doc = TypeRPhotoshop.app.doc;
      const buffer = await TypeRPSD.write(doc, "Pen.psd");
      const reopened = await TypeRPSD.read(buffer, "Pen.psd");
      return {
        path: reopened.penPath,
        mask: reopened.layers.find(layer => layer.vectorMask)?.vectorMask.paths[0].knots.length,
        layers: reopened.layers.map(layer => layer.name),
      };
    });
    assert.deepEqual(saved.path, closed);
    assert.equal(saved.mask, 3);
    assert.ok(saved.layers.includes("Fill Path") && saved.layers.includes("Stroke Path"));
    await tap(closed.nodes[2]);
    await button("Delete Anchor").click();
    assert.equal((await state()).closed, false);
    assert.equal((await state()).nodes.length, 2);
    await page.evaluate(() => TypeRPhotoshop.ops.undo());
    assert.deepEqual(await state(), closed);
    assert.deepEqual(errors, []);
    console.log("OK", tablet ? "tablet touch" : "desktop mouse and shortcut", "editing, selection, paint and PSD round trip");
  } finally {
    await context.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: "chrome" });
  try {
    await exercise(browser, false);
    await exercise(browser, true);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
