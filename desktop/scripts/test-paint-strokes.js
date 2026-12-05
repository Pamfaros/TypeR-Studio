// Run with node desktop/scripts/test-paint-strokes.js. Uses the editor in the working tree.
const assert = require("node:assert/strict");
const path = require("node:path");
const { chromium } = require("playwright-core");
const { REPO } = require("./site-files");

async function checkEdges(page) {
  const result = await page.evaluate(() => {
    const PS = TypeRPhotoshop;
    const { ops } = PS;
    const bitmap = PS.newCanvas(142, 80);
    const ink = bitmap.getContext("2d");
    ink.fillStyle = "rgba(30,120,200,0.5)";
    ink.fillRect(5, 12, 86, 24);
    const layer = PS.newRaster("Ink", { bitmap });
    const doc = ops.addDoc({ name: "Edges", width: 304, height: 96, layers: [layer] });
    const alpha = (x, y) => {
      const c = PS.newCanvas(1, 1).getContext("2d", { willReadFrequently: true });
      PS.paintDoc(doc, c, { screen: true, x: -x, y: -y, rect: { left: x, top: y, right: x + 1, bottom: y + 1 } });
      return c.getImageData(0, 0, 1, 1).data[3];
    };
    const stroke = (fields, xs, y) => {
      ops.beginStroke(layer.id, { size: 12, hardness: 100, ...fields });
      xs.forEach(x => ops.extendStroke(x, y));
      ops.endStroke();
    };
    // The source for the end of this line crosses pixels changed at its start.
    stroke({ clone: { sample: "current", ox: -20, oy: 0 } }, [94, 104, 114, 124, 134], 20);
    const overlap = [99, 118].map(x => alpha(x, 20));
    ops.undo();
    const selection = new Uint8Array(152 * 42).fill(1);
    for (let y = 0; y < 42; y++) selection.fill(0, y * 152 + 20, y * 152 + 28);
    ops.selectMask(selection, 152, 42, 48, 39, "Strip with a hole");
    stroke({ clone: { sample: "current", ox: 0, oy: -32 } }, [28, 60, 72, 130, 163, 220], 52);
    const clipped = [40, 55, 72, 110, 160].map(x => alpha(x, 52));
    ops.toggleQuickMask();
    const masks = [];
    for (const gray of [128, 255, 0]) {
      stroke({ target: "quick", gray }, [53, 92, 126], 69);
      masks.push([alpha(60, 69), alpha(40, 69)]);
    }
    ops.toggleQuickMask();
    ops.moveLayer(layer.id, 0.5, 0.25);
    const full = PS.newCanvas(doc.width, doc.height).getContext("2d", { willReadFrequently: true });
    PS.paintDoc(doc, full);
    const crop = PS.newCanvas(13, 17).getContext("2d", { willReadFrequently: true });
    PS.paintDoc(doc, crop, { x: -48, y: -46, rect: { left: 48, top: 46, right: 61, bottom: 63 } });
    const expected = full.getImageData(48, 46, 13, 17).data;
    const sameCrop = crop.getImageData(0, 0, 13, 17).data.every((value, i) => value === expected[i]);
    return { overlap, clipped, masks, sameCrop };
  });
  assert.deepEqual(result.overlap, [128, 0], "the stamp samples the layer before this stroke");
  assert.deepEqual(result.clipped, [0, 128, 0, 0, 0], "selection holes and out-of-source pixels stay clear");
  assert.deepEqual(result.masks, [[64, 128], [0, 128], [128, 128]], "gray, white and black on an offset quick mask");
  assert.ok(result.sameCrop, "a dirty rectangle on a fractionally positioned layer matches a full repaint");
}

// Compare what the editor actually put on screen after a history jump with the same
// state when first painted. A separate render here would miss a stale screen rectangle.
async function checkHistoryTimeline(page) {
  await page.evaluate(async () => {
    const PS = TypeRPhotoshop;
    const { ops } = PS;
    const frame = () => new Promise(requestAnimationFrame);
    const layer = PS.newRaster("Ink", { mask: { defaultColor: 255, left: 7, top: 5 } });
    let doc = ops.addDoc({ name: "History", width: 368, height: 220, layers: [layer] });
    let screen;
    const paints = [];
    const paint = PS.paintDoc;
    PS.paintDoc = (model, ctx, options) => {
      if (model === doc && options?.screen) {
        screen = ctx;
        paints.push(options.rect || null);
      }
      return paint(model, ctx, options);
    };
    const snapshots = new Map();
    const check = (value, message) => { if (!value) throw new Error(message); };
    const pixels = () => screen.getImageData(0, 0, doc.width, doc.height).data;
    const save = async () => {
      await frame();
      snapshots.set(doc.historyIndex, pixels());
    };
    const verify = async (index, redraw) => {
      await frame();
      check(doc.historyIndex === index, "unexpected history index " + doc.historyIndex);
      const expected = snapshots.get(index);
      const current = pixels();
      check(expected?.length === current.length, "incorrect canvas size at history step " + index);
      const first = current.findIndex((value, i) => value !== expected[i]);
      if (first >= 0) {
        const p = first >> 2;
        throw new Error("history " + index + " (" + redraw + ") differs at " + (p % doc.width) + "," + Math.floor(p / doc.width) +
          ": expected " + expected.slice(p * 4, p * 4 + 4) + ", got " + current.slice(p * 4, p * 4 + 4));
      }
      if (redraw === "overlay") check(!paints.length, "selection recomposited page pixels");
      else if (redraw === "local") check(paints.length === 1 && paints[0] && paints[0].bottom - paints[0].top < doc.height, "expected one bounded repaint at " + index);
      else check(paints.includes(null), "expected a full repaint at " + index);
      paints.length = 0;
    };
    const history = document.getElementById("history");
    const visit = (i) => history.children[i].click();
    const stroke = (i, fields) => {
      const x = 23 + (i * 31) % 200;
      const y = 65 + (i * 13) % 64;
      check(ops.beginStroke(layer.id, { size: 21, hardness: 60, color: { r: 20 + i * 4, g: 85, b: 180 }, ...fields }), "stroke did not start");
      ops.extendStroke(x, y);
      ops.extendStroke(x + 81, y + 8);
      ops.extendStroke(x + 28, y - 11);
      ops.endStroke();
    };
    try {
      await save();
      // Cross a raster checkpoint and revisit the same pixels with an eraser and a layer mask.
      for (let i = 0; i < 20; i++) {
        stroke(i, i === 5 || i === 13 ? { target: "mask", gray: 96 } : { erase: i % 5 === 3 });
        await save();
      }
      ops.toggleQuickMask();
      await save();
      const quick = doc.historyIndex;
      for (let i = 0; i < 5; i++) {
        stroke(i, { target: "quick", gray: [0, 96, 255, 128, 0][i] });
        await save();
      }
      const row = history.firstElementChild;
      paints.length = 0;
      for (const i of [quick, quick + 4, quick + 2]) {
        visit(i);
        await verify(i, "local");
      }
      visit(20);
      await verify(20, "full"); // crossing into or out of Quick Mask changes the whole screen
      for (const i of [2, 19, 15]) {
        visit(i);
        await verify(i, "local");
      }
      check(row === history.firstElementChild && history.children[15].classList.contains("is-on"), "history rows were replaced or lost their cursor");

      stroke(32, {});
      check(doc.history.length === 17 && !ops.redo(), "a new stroke kept the old redo branch");
      await save();
      ops.selectMask(new Uint8Array(12 * 15).fill(1), 12, 15, 126, 79);
      await save();
      paints.length = 0;
      ops.undo();
      await verify(16, "overlay");
      ops.undo();
      ops.redo(); // two transitions before the compositing frame
      await verify(16, "local");
      ops.resizeCanvas(392, 234, 0.5, 0.5);
      await save();
      paints.length = 0;
      ops.undo();
      await verify(16, "full");
      ops.redo();
      await verify(17, "full");

      // Restoring a saved session supplies new state objects and no in-memory tile backups.
      const entries = doc.history.map(entry => ({ ...entry, state: { ...entry.state } }));
      const saved = { ...doc, nextId: PS.newId(), state: entries[17].state, history: entries, view: { ...doc.view } };
      ops.closeDoc(doc);
      doc = ops.restoreDoc(saved, true);
      await verify(17, "full");
      for (const i of [16, 10, 15, 16]) {
        visit(i);
        await verify(i, "full");
      }
      const knots = [[48, 32], [200, 32], [200, 144], [48, 144]].map(([x, y]) => ({ points: [x, y, x, y, x, y] }));
      ops.setLayerProps(layer.id, { mask: null, vectorMask: { paths: [{ knots }] } }, "Vector mask");
      await save();
      const start = doc.historyIndex;
      stroke(24, {});
      await save();
      stroke(25, {});
      await save();
      paints.length = 0;
      ops.undo();
      await verify(start + 1, "local");
      ops.redo();
      await verify(start + 2, "local");
      ops.groupHistory(doc, doc.history[start].id, "Ink pair");
      snapshots.set(start + 1, snapshots.get(start + 2));
      check(history.lastElementChild.textContent === "Ink pair", "panel did not show the grouped history entry");
      ops.undo();
      await verify(start, "full");
      ops.redo();
      await verify(start + 1, "full");
      ops.beginStroke(layer.id, { size: 16, hardness: 100, color: { r: 250, g: 70, b: 15 } });
      ops.extendStroke(90, 70);
      await frame();
      snapshots.set(start + 2, pixels());
      paints.length = 0;
      ops.undo(); // a shortcut can arrive while the pen is still down
      ops.extendStroke(156, 96);
      ops.endStroke();
      await verify(start + 1, "local");
      ops.redo();
      await verify(start + 2, "local");
    } finally {
      PS.paintDoc = paint;
    }
  });
}

async function exercise(browser, tablet) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 960 }, hasTouch: tablet, locale: "en-US", serviceWorkers: "block",
  });
  try {
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      const file = path.resolve(REPO, "." + decodeURIComponent(url.pathname));
      if (url.origin !== "http://localhost" || !file.startsWith(REPO + path.sep)) return route.abort();
      await route.fulfill({ path: file }).catch(() => route.fulfill({ status: 404 }));
    });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("http://localhost/web/index.html?ui=" + (tablet ? "tablet" : "desktop"));
    await page.waitForFunction(() => window.TypeRApp?.booted || document.querySelector(".onboard[open]"));
    const skip = page.locator(".onboard[open] .onboard__skip");
    if (await skip.isVisible()) await skip.click();
    await page.waitForFunction(() => window.TypeRApp?.booted);

    await page.evaluate(() => {
      const PS = TypeRPhotoshop;
      const bitmap = PS.newCanvas(360, 100);
      const ink = bitmap.getContext("2d");
      ink.fillStyle = "rgba(30,120,200,0.5)";
      ink.fillRect(0, 0, 360, 24);
      const layer = PS.newRaster("Ink", { bitmap, dx: 7.5, dy: 3.25, top: 9975 });
      const doc = PS.ops.addDoc({ name: "Strip", path: "new://paint-test", width: 720, height: 20860, layers: [layer] });
      Object.assign(doc.view, { zoom: 1.25, x: 8, y: 180 - 9978 * 1.25, fitted: false });
      TypeRApp.viewChanged();
      TypeRApp.setTool("stamp");
      Object.assign(PS.app.brush, { size: 22, hardness: 65 });

      // Catch the costly operation independently of the machine's frame rate.
      window.paintStats = { wholePageDraws: 0, barUpdates: 0 };
      const paint = PS.paintDoc;
      PS.paintDoc = (model, ctx, options) => {
        if (window.historyRects && model === doc && options?.screen && ctx.canvas.height === doc.height) {
          window.historyRects.push(options.rect || null);
        }
        return paint(model, ctx, options);
      };
      const drawImage = CanvasRenderingContext2D.prototype.drawImage;
      CanvasRenderingContext2D.prototype.drawImage = function (source, ...args) {
        if (doc.liveStroke && source.height >= doc.height && (args.length !== 8 || args[3] >= doc.height)) {
          paintStats.wholePageDraws++;
        }
        return drawImage.call(this, source, ...args);
      };
      window.addEventListener("typer-bars", () => { if (doc.liveStroke) paintStats.barUpdates++; });

      window.strokeSample = async (cold = false) => {
        // A fresh layer and document id force both raster and mask history to replay.
        const model = cold ? { ...doc, id: PS.newId(), liveStroke: null, state: {
          ...doc.state, layers: doc.state.layers.map(item => ({ ...item, id: PS.newId() })),
        } } : doc;
        const ctx = PS.newCanvas(320, 64).getContext("2d", { willReadFrequently: true });
        PS.paintDoc(model, ctx, { screen: true, y: -10000, rect: { left: 0, top: 10000, right: 320, bottom: 10064 } });
        const { data } = ctx.getImageData(0, 0, 320, 64);
        const pixel = (x, y) => Array.from(data.subarray((320 * y + x) * 4, (320 * y + x) * 4 + 4));
        const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
        return { hash, middle: pixel(156, 32), away: pixel(60, 32) };
      };
    });
    const screen = (x, y) => page.evaluate(([x, y]) => {
      const box = document.querySelector("#stage").getBoundingClientRect();
      const [sx, sy] = TypeRApp.toScreen(x, y);
      return [box.left + sx, box.top + sy];
    }, [x, y]);
    const [sx, sy] = await screen(86, 9989);
    if (tablet) await page.touchscreen.tap(sx, sy);
    else {
      await page.keyboard.down("Alt");
      await page.mouse.click(sx, sy);
      await page.keyboard.up("Alt");
    }
    const cdp = await context.newCDPSession(page);
    const sample = cold => page.evaluate(cold => strokeSample(cold), cold);
    const drag = async () => {
      const [x0, y] = await screen(86, 10032);
      const [x1] = await screen(274, 10032);
      // Cross two tile boundaries and go back over the same semitransparent pixels.
      const pointer = async (type, x, down) => cdp.send("Input.dispatchMouseEvent", {
        type, x, y, button: type === "mouseMoved" ? "none" : "left", buttons: down ? 1 : 0,
        pointerType: tablet ? "pen" : "mouse", force: down ? 0.7 : 0, clickCount: 1,
      });
      await pointer("mouseMoved", x0, false);
      await pointer("mousePressed", x0, true);
      await pointer("mouseMoved", x0 + (x1 - x0) / 24, true);
      await page.waitForFunction(() => Boolean(TypeRPhotoshop.app.doc.liveStroke));
      for (let i = 2; i <= 24; i++) await pointer("mouseMoved", x0 + (x1 - x0) * i / 24, true);
      await pointer("mouseMoved", x0, true);
      const live = await sample();
      await pointer("mouseReleased", x0, false);
      return live;
    };
    const verifyHistory = async (before, live) => {
      assert.deepEqual(await sample(), live, "the preview survives pointer-up");
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await page.evaluate(() => { window.historyRects = []; });
      if (tablet) await page.locator('#t-bar [aria-label="Undo"]').tap();
      else await page.keyboard.press("Control+z");
      await page.evaluate(() => new Promise(requestAnimationFrame));
      assert.deepEqual(await sample(), before, "one undo restores the page");
      if (tablet) await page.locator('#t-bar [aria-label="Redo"]').tap();
      else await page.keyboard.press("Control+Shift+z");
      await page.evaluate(() => new Promise(requestAnimationFrame));
      assert.deepEqual(await sample(), live, "redo restores the stroke");
      const rects = await page.evaluate(() => {
        const result = window.historyRects;
        window.historyRects = null;
        return result;
      });
      assert.equal(rects.length, 2, "one composite per command");
      assert.ok(rects.every(rect => rect && rect.bottom - rect.top < 100), "only the band containing the stroke was repainted");
      assert.deepEqual(await sample(true), live, "replaying from the saved operation matches the preview");
    };
    const blank = await sample();
    const cloned = await drag();
    assert.ok(Math.abs(cloned.middle[3] - 128) <= 1 && cloned.middle[2] > 190);
    assert.deepEqual(cloned.away, blank.away);
    await verifyHistory(blank, cloned);

    await page.evaluate(() => TypeRApp.setTool("brush"));
    await page.keyboard.press("q");
    assert.equal(await page.evaluate(() => Boolean(TypeRPhotoshop.app.doc.state.quickMask)), true);
    const clearMask = await sample();
    const masked = await drag();
    assert.ok(masked.middle[0] > cloned.middle[0] && masked.middle[3] > cloned.middle[3], "live red overlay");
    assert.deepEqual(masked.away, clearMask.away);
    await verifyHistory(clearMask, masked);
    await page.keyboard.press("q");
    assert.deepEqual(await page.evaluate(() => [156, 60].map(x => TypeRPhotoshop.ops.selectionContains(x, 10032))), [false, true]);
    assert.deepEqual(await page.evaluate(() => window.paintStats), { wholePageDraws: 0, barUpdates: 0 });
    if (!tablet) {
      await checkEdges(page);
      await checkHistoryTimeline(page);
    }
    assert.deepEqual(errors, []);
    console.log("OK", tablet ? "tablet pen" : "desktop mouse", "clone, quick mask, undo/redo and bounded drawing on a 720 x 20860 page");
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
