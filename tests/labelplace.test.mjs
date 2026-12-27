// The 3D figures' labels: off the muscles, off each other, inside the frame.
import { test } from "node:test";
import assert from "node:assert/strict";
import { placeLabels } from "../js/labelplace.js";
import { dressBody, muscleBelly, taperPath } from "../js/body3d.js";
import { readFileSync } from "node:fs";

const frame = { x: 0, y: 0, width: 400, height: 300 };
const touches = (b, q) => Math.hypot(Math.max(b.x - q.x, 0, q.x - b.x - b.width), Math.max(b.y - q.y, 0, q.y - b.y - b.height)) < q.r;
const label = (id, a, b) => ({ id, width: 70, height: 16, a, b });

test("a label leaves the muscles its lever lies on, and stays in the frame", () => {
  const points = [];
  for (let x = 150; x <= 250; x += 8) for (let y = 120; y <= 180; y += 8) points.push({ x, y, r: 5, kind: "muscle" });
  const [p] = placeLabels([label("lever", { x: 160, y: 150 }, { x: 240, y: 150 })], points, { frame });
  assert.ok(!points.some((q) => touches(p, q)));
  assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.width <= 400 && p.y + p.height <= 300);
});

test("two labels of the same line do not overlap", () => {
  const a = { x: 200, y: 100 }, b = { x: 200, y: 160 };
  const [p, q] = placeLabels([label("force", a, b), label("lever", a, b)], [], { frame });
  assert.ok(p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y);
});

test("a label keeps its side while the figure moves a little", () => {
  const last = new Map(), run = (d) => placeLabels([label("force", { x: 200 + d, y: 100 }, { x: 200 + d, y: 160 })], [{ x: 230 + d, y: 130, r: 4, kind: "body" }], { frame, last })[0];
  const p = run(0), q = run(3);
  assert.ok(Math.abs(q.x - p.x - 3) < 1e-6 && Math.abs(q.y - p.y) < 1e-6);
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
