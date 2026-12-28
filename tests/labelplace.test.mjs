// The 3D figures' labels: off the muscles, off each other, inside the frame.
import { test } from "node:test";
import assert from "node:assert/strict";
import { layoutLabels } from "../js/labelplace.js";
import { dressBody, muscleBelly, taperPath } from "../js/body3d.js";
import { readFileSync } from "node:fs";

const frame = { x: 0, y: 0, width: 400, height: 300 };
const touches = (b, q) => Math.hypot(Math.max(b.x - q.x, 0, q.x - b.x - b.width), Math.max(b.y - q.y, 0, q.y - b.y - b.height)) < q.r;
const label = (id, ...anchors) => ({ id, width: 70, height: 16, anchors });
const patch = (x0, x1, y0, y1, kind = "muscle") => { const out = []; for (let x = x0; x <= x1; x += 8) for (let y = y0; y <= y1; y += 8) out.push({ x, y, r: 5, kind }); return out; };
const apart = (p, q) => p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y;

test("a label's one place is off the muscles in every position of the lift, in the frame and close by", () => {
  const poses = [patch(100, 180, 100, 160), patch(150, 250, 120, 180), patch(200, 300, 60, 120)];
  const p = layoutLabels([label("lever", { x: 140, y: 130 }, { x: 200, y: 150 }, { x: 250, y: 90 })], poses, { frame }).get("lever");
  for (const points of poses) assert.ok(!points.some((q) => touches(p, q)));
  assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.width <= 400 && p.y + p.height <= 300);
  assert.ok(Math.hypot(p.x + 35 - 200, p.y + 8 - 130) < 130);
});

test("labels do not overlap each other or a blocked box", () => {
  const at = { x: 200, y: 130 }, box = { x: 180, y: 60, width: 60, height: 60 };
  const out = [...layoutLabels(["a", "b", "c", "d"].map((id) => label(id, at)), [[]], { frame, blocked: [box] }).values()];
  out.forEach((p, i) => { assert.ok(apart(p, box)); for (const q of out.slice(i + 1)) assert.ok(apart(p, q)); });
});

test("labels one above the other name points in the same order: their leaders don't cross", () => {
  const poses = [patch(150, 250, 40, 260)];
  const out = layoutLabels([label("low", { x: 245, y: 200 }), label("high", { x: 245, y: 100 })], poses, { frame });
  assert.ok(out.get("high").y < out.get("low").y);
});

test("every model muscle gets finite, tapered outlines", () => {
  for (const f of ["leg-paths", "arm-paths"]) {
    const { muscles } = JSON.parse(readFileSync(new URL(`../data/opensim/${f}.json`, import.meta.url)));
    for (const [name, m] of Object.entries(muscles)) {
      const short = name.replace(/_r$/, "");
      // Uneven pieces: rounding must not push a share below 0 or above 1.
      const pts = [0, 0.013, 0.1 / 3, 0.171, 0.29].map((y) => ({ x: 0.1 * y, y, z: 0 }));
      for (const q of muscleBelly(short, pts, m.fmax, m.lopt)) {
        assert.ok(q.radii.every((r) => r > 0 && r < 0.035), `${name}: ${q.radii}`);
        assert.ok(!taperPath(q.a, q.b, q.radii, 150).includes("NaN"), name);
      }
    }
  }
});

test("shins lying sideways (side plank) are shins, not a hip bar", () => {
  const p = (x, y, z) => ({ x, y, z }), line = (a, b, w) => ({ kind: "line", cls: "body", a, b, w });
  const out = dressBody([line(p(0, 0.3, 0), p(0, 0.5, -0.5), 0.3), { kind: "dot", cls: "body", c: p(0, 0.6, -0.7), r: 0.11 }, line(p(0, 0.3, -0.08), p(0, 0.3, 0.08), 0.16), line(p(0, 0.3, 0), p(0, 0.2, 0.42), 0.14), line(p(0, 0.2, 0.42), p(0, 0.15, 0.84), 0.1)]);
  const lines = out.filter((q) => q.kind === "line");
  assert.ok(lines[1].hidden, "hip bar inside the trunk");
  assert.ok(lines[3].rings && !lines[3].hidden, "shin drawn");
});
