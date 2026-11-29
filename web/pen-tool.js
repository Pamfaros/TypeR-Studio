// A document's work path uses the same knots as TypeR's editable lettering outlines.
// A drag previews a private copy. Pointer-up publishes one immutable history state.
(function () {
  "use strict";
  const { app, ops } = window.TypeRPhotoshop;
  const outline = window.TypeROutline;
  const ui = () => window.TypeRApp;
  const selected = new WeakMap();
  const { PenPath } = window.TypeRPenEngine;
  // Keep the original outline format for document history and previously saved PSDs.
  const modes = ["corner", "smooth", "symmetric"];
  const modeLabels = ["Corner Point", "Smooth Point", "Symmetric Point"];
  const fromNode = ([x, y, ix, iy, ox, oy, mode]) => ({
    x, y, handleIn: { x: ix, y: iy }, handleOut: { x: ox, y: oy }, mode: modes[mode] || "corner",
  });
  const toNode = a => [a.x, a.y, a.handleIn.x, a.handleIn.y, a.handleOut.x, a.handleOut.y, modes.indexOf(a.mode)];
  function editPath(path) {
    const model = new PenPath();
    if (path) {
      model.anchors = path.nodes.map(fromNode);
      model.closed = path.closed;
    }
    return model;
  }
  const snapshot = model => ({ closed: model.closed, nodes: model.anchors.map(toNode) });
  const indexOf = (doc) => selected.get(doc) ?? -1;

  function down(event, point, base) {
    const doc = app.doc;
    const original = doc.state.penPath;
    const model = editPath(original);
    const nodes = original?.nodes || [];
    const [x, y] = point;
    const radius = (event.pointerType === "touch" ? 13 : 7) / doc.view.zoom;
    const distance = (node, k) => Math.hypot(node[k] - x, node[k + 1] - y);
    const active = nodes[indexOf(doc)];
    let index = -1, part = 0, action = "anchor";
    if (active) {
      for (const k of [2, 4]) {
        if ((active[k] !== active[0] || active[k + 1] !== active[1]) && distance(active, k) < Math.min(radius, distance(active, 0))) {
          index = indexOf(doc);
          part = k;
          break;
        }
      }
    }
    if (index < 0) {
      let closest = radius;
      nodes.forEach((node, i) => {
        const d = distance(node, 0);
        if (d < closest) { closest = d; index = i; }
      });
      if (index >= 0) {
        if (event.altKey) action = "convert";
        else if (!model.closed && index === 0 && nodes.length >= 3) action = "close";
      } else {
        const hit = nodes.length >= 2 && outline.nearest([nodes], x, y, model.closed);
        if (hit && hit.distance <= radius) {
          const split = outline.split([nodes], 0, hit.i, hit.t);
          model.anchors = split.contours[0].map(fromNode);
          // Subdivision shortens one handle at each end. Preserve the curve and
          // allow the newly unequal handles to keep their individual lengths.
          for (const end of [model.anchors[hit.i], model.anchors[(split.index + 1) % model.anchors.length]]) {
            if (end.mode === "symmetric") end.mode = "smooth";
          }
          index = split.index;
          action = "insert";
        } else {
          if (!model.addAnchor(x, y)) return null;
          index = model.anchors.length - 1;
          action = "add";
        }
      }
    }
    return Object.assign(base, { kind: "pen", doc, original, model, index, part, action, node: toNode(model.anchors[index]) });
  }

  function move(g, event, point) {
    if (!g.moved && Math.hypot(event.clientX - g.x, event.clientY - g.y) <= g.slop) return;
    g.moved = true;
    const { model, index, node } = g;
    const anchor = model.anchors[index] = fromNode(node);
    const dx = point[0] - g.start[0], dy = point[1] - g.start[1];
    if (g.part) {
      const k = g.part;
      if (event.altKey) anchor.mode = "corner";
      model.setHandle(index, k === 2 ? "In" : "Out", node[k] + dx, node[k + 1] + dy);
    } else if (g.action === "add" || g.action === "convert") {
      anchor.mode = "symmetric";
      model.setHandle(index, "Out", anchor.x + dx, anchor.y + dy);
    } else {
      model.moveAnchor(index, anchor.x + dx, anchor.y + dy);
    }
  }

  function up(g, event, point) {
    if (app.doc !== g.doc || app.tool !== "pen" || app.doc.state.penPath !== g.original) return;
    move(g, event, point);
    selected.set(g.doc, g.index);
    if (!g.moved && g.action === "close") g.model.close();
    if (!g.moved && g.action === "convert") {
      const a = g.model.anchors[g.index];
      a.mode = "corner";
      g.model.setHandle(g.index, "In", a.x, a.y);
      g.model.setHandle(g.index, "Out", a.x, a.y);
    }
    if (g.moved || g.action !== "anchor") ops.setPenPath(snapshot(g.model));
    ui().renderOptions();
  }

  function draw(parent, gesture) {
    const doc = app.doc;
    if (!doc || app.tool !== "pen") return;
    const preview = gesture?.kind === "pen" && gesture.doc === doc ? gesture : null;
    const path = preview ? snapshot(preview.model) : doc.state.penPath;
    if (!path) return;
    const unit = 1 / doc.view.zoom;
    const group = document.createElementNS("http://www.w3.org/2000/svg", "g");
    group.setAttribute("transform", `translate(${doc.view.x} ${doc.view.y}) scale(${doc.view.zoom})`);
    parent.appendChild(group);
    const el = (name, attrs) => {
      const item = document.createElementNS("http://www.w3.org/2000/svg", name);
      for (const [key, val] of Object.entries(attrs)) item.setAttribute(key, val);
      group.appendChild(item);
    };
    const d = outline.svgPath([path.nodes], undefined, path.closed);
    el("path", { d, fill: "none", stroke: "white", "stroke-width": 3 * unit });
    el("path", { d, fill: "none", stroke: "#146eae", "stroke-width": 1.5 * unit });
    const index = preview?.index ?? indexOf(doc);
    const active = path.nodes[index];
    if (active) for (const k of [2, 4]) {
      if (active[0] === active[k] && active[1] === active[k + 1]) continue;
      el("line", { x1: active[0], y1: active[1], x2: active[k], y2: active[k + 1], stroke: "#146eae", "stroke-width": unit });
      el("circle", { cx: active[k], cy: active[k + 1], r: 3.5 * unit, fill: "white", stroke: "#146eae", "stroke-width": unit });
    }
    path.nodes.forEach(([x, y], i) => el("rect", { x: x - 3.5 * unit, y: y - 3.5 * unit, width: 7 * unit, height: 7 * unit, fill: i === index ? "#146eae" : "white", stroke: "#174669", "stroke-width": unit }));
  }

  function removePoint() {
    const doc = app.doc, path = doc?.state.penPath;
    const i = doc ? indexOf(doc) : -1;
    if (!path?.nodes[i]) return false;
    const model = editPath(path);
    model.deleteAnchor(i);
    selected.set(doc, Math.min(i, model.anchors.length - 1));
    ops.setPenPath(model.anchors.length ? snapshot(model) : null);
    return true;
  }

  function closePath() {
    const model = editPath(app.doc?.state.penPath);
    if (!model.closed && model.close()) ops.setPenPath(snapshot(model));
  }

  function changeMode(mode) {
    const model = editPath(app.doc?.state.penPath), i = indexOf(app.doc);
    const anchors = model.anchors, a = anchors[i];
    if (!a || a.mode === mode) return;
    a.mode = mode;
    if (mode !== "corner") {
      let side = "Out", handle = a.handleOut;
      if (handle.x === a.x && handle.y === a.y) {
        side = "In";
        handle = a.handleIn;
      }
      if (handle.x === a.x && handle.y === a.y) {
        // A corner without handles needs a visible tangent for touch editing.
        const prev = anchors[i - 1] || (model.closed ? anchors.at(-1) : a);
        const next = anchors[i + 1] || (model.closed ? anchors[0] : a);
        const dx = next.x - prev.x, dy = next.y - prev.y;
        side = "Out";
        const handleX = dx === 0 && dy === 0 ? 12 / app.doc.view.zoom : dx / 6;
        handle = { x: a.x + handleX, y: a.y + dy / 6 };
      }
      model.setHandle(i, side, handle.x, handle.y);
    }
    ops.setPenPath(snapshot(model));
  }

  function options(bar) {
    const doc = app.doc, path = doc?.state.penPath, count = path?.nodes.length || 0;
    const add = (label, enabled, action) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "btn btn--small";
      button.textContent = ui().T(label);
      button.disabled = !enabled;
      button.addEventListener("click", action);
      bar.appendChild(button);
    };
    add("New Path", count, () => { selected.delete(doc); ops.setPenPath(null); });
    add("Close Path", count >= 3 && !path.closed, closePath);
    add("Delete Anchor", path?.nodes[indexOf(doc)], removePoint);
    const node = path?.nodes[indexOf(doc)];
    const select = document.createElement("select");
    select.setAttribute("aria-label", ui().T("Anchor type"));
    select.title = ui().T("Anchor type");
    modes.forEach((mode, i) => {
      const option = document.createElement("option");
      option.value = mode;
      option.textContent = ui().T(modeLabels[i]);
      select.appendChild(option);
    });
    select.disabled = !node;
    select.value = modes[node?.[6]] || "corner";
    select.addEventListener("change", () => changeMode(select.value));
    bar.appendChild(select);
    add("Make Selection", path?.closed, () => ops.applyPenPath("selection"));
    add("Fill Path", path?.closed, () => ops.applyPenPath("fill"));
    add("Stroke Path", count >= 2, () => ops.applyPenPath("stroke"));
    add("Vector Mask", path?.closed && doc.state.layers.some(l => doc.state.activeIds.includes(l.id) && ops.canHaveMask(l) && !l.locked && !l.vectorMask), () => ops.applyPenPath("mask"));
  }

  function key(event) {
    if (event.key === "Escape") { ui().setTool("move"); return true; }
    if (!event.altKey && !event.ctrlKey && !event.metaKey && (event.key === "Delete" || event.key === "Backspace")) {
      removePoint();
      return true;
    }
    const path = app.doc?.state.penPath;
    if (event.key !== "Enter" || !path || path.nodes.length < 3) return false;
    if (!path.closed) closePath();
    if (event.ctrlKey || event.metaKey) ops.applyPenPath("selection");
    return true;
  }
  window.TypeRPen = { down, move, up, draw, options, key };
})();
