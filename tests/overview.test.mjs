// The 3D overview: the main muscles filled in as one shape per group, the others as outlines.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { scene3d, autoParts } from "../js/view3d.js";
import { deltoidHead, dressBody, modelStrand, sheetPath, trunkBack } from "../js/body3d.js";
import { analyzeMulti } from "../js/multijoint.js";
import { muscleActivation, mainMuscles } from "../js/muscles.js";

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url)));
const ex = read("data/exercises/squat.json"), body = read("data/body.json");
ex.legModel.geometry = read(ex.legModel.data);
const solve = (v, x) => { const r = analyzeMulti(ex, v, x, { loadKg: 40, bodyMassKg: 75, body }); return { r, act: muscleActivation(ex, v, r, x) }; };

test("main muscles: the highest mean over the lift, not the highest peak; idle ones never count", () => {
  // a: mean 0.5, peak 0.5. b: mean 0.35, peak 1. c: mean 0.04 (< 5%). d: not modelled.
  const runs = [0, 1].map((i) => [{ id: "b", value: i ? 0 : 0.7 }, { id: "a", value: 0.5 }, { id: "c", value: 0.04 }, { id: "d", value: null }]);
  assert.deepEqual(mainMuscles(runs), ["a", "b"]);
  assert.deepEqual(mainMuscles(runs, { max: 1 }), ["a"]);
});

test("main muscles: as many as there are before the first clear drop, 2 to 6", () => {
  const pick = (...values) => mainMuscles([values.map((v, i) => ({ id: `m${i}`, value: v / 100 }))]).length;
  assert.equal(pick(40, 35, 33, 31, 16, 11), 4); // 16 < 0.6 × 31
  assert.equal(pick(31, 28, 26, 24, 22, 13), 5); // 13 < 0.6 × 22 = 13.2
  assert.equal(pick(98, 87, 28, 26), 2);
  assert.equal(pick(47, 18, 16, 6), 3); // the drop after the first doesn't leave one alone
  assert.equal(pick(33, 30, 28, 26, 24, 22, 20, 18), 6);
  assert.equal(pick(50, 4), 1); // below 5%
});

test("squat overview: every variant fills four to six groups, quadriceps and gluteus maximus always among them", () => {
  for (const v of ex.variants) {
    const [a, b] = v.angleRange ?? ex.angleRange, runs = [];
    for (let x = a; x <= b; x += 5) runs.push(solve(v, x).act);
    const main = mainMuscles(runs);
    assert.ok(main.length >= 4 && main.length <= 6, `${v.id}: ${main}`);
    assert.ok(main.includes("quadriceps") && main.includes("gluteus-maximus"), `${v.id}: ${main}`);
  }
});

test("overview scene: every muscle of the exercise is a tagged group, nothing else; forces and levers as in the detailed view", () => {
  const { r, act } = solve(ex.variants[0], 80), shown = new Set(["quadriceps"]);
  const all = scene3d(ex, r, act), over = scene3d(ex, r, act, shown), muscles = over.filter((p) => /muscle/.test(p.cls));
  assert.ok(muscles.every((p) => p.group && p.name && p.radii), "tagged");
  assert.deepEqual(new Set(muscles.map((p) => p.group)), new Set(ex.muscles.map((m) => m.id)));
  for (const p of muscles) assert.equal(p.cls, shown.has(p.group) ? "muscle-on" : "muscle-faint", p.group);
  const rest = (list) => list.filter((p) => !/muscle/.test(p.cls));
  assert.equal(rest(over).length, rest(all).length);
  assert.ok(over.length < all.length / 2, `${over.length} of ${all.length} pieces`);
});

test("overview of every 3D lift: only its own muscles are drawn, tagged, and each main one is there to fill", () => {
  const lumbar = read("data/opensim/lumbar-muscles.json");
  for (const file of readdirSync(new URL("../data/exercises/", import.meta.url))) {
    const lift = read(`data/exercises/${file}`);
    if (lift.view !== "3d") continue;
    for (const m of [lift.legModel, lift.armModel]) if (m?.data) m.geometry = read(m.data);
    if (lift.lumbarModel) lift.lumbarModel.data = lumbar;
    for (const v of lift.variants) {
      const [a, b] = v.angleRange ?? lift.angleRange, runs = [0, 0.25, 0.5, 0.75, 1].map((q) => {
        const r = analyzeMulti(lift, v, a + (b - a) * q, { loadKg: 40, bodyMassKg: 75, body });
        return { r, act: muscleActivation(lift, v, r, a + (b - a) * q) };
      });
      const main = new Set(mainMuscles(runs.map((q) => q.act)));
      const drawn = scene3d(lift, runs[2].r, runs[2].act, main).filter((p) => /muscle|tendon/.test(p.cls ?? ""));
      assert.ok(drawn.every((p) => p.group && p.radii && Number.isFinite(p.a.x + p.b.x)), `${lift.id}/${v.id}: tagged`);
      const filled = new Set(drawn.filter((p) => p.cls === "muscle-on").map((p) => p.group));
      assert.deepEqual([...main].filter((id) => !filled.has(id)), [], `${lift.id}/${v.id}: main muscles without a shape`);
    }
  }
});

test("muscle shapes: a sheet fills the gap between its strands, tendons are not part of the belly", () => {
  const V = (x, y) => ({ x, y, z: 0 }), px = (p) => ({ x: p.x * 100, y: p.y * 100 });
  const covered = (d, x, y) => d.split("Z").filter(Boolean).some((part) => { // inside one of the closed pieces?
    const q = part.slice(1).split("L").map((c) => c.split(",").map(Number));
    return q.every(([ax, ay], i) => { const [bx, by] = q[(i + 1) % q.length]; return (bx - ax) * (y - ay) - (by - ay) * (x - ax) >= -1e-6; });
  });
  // Two strands of the lat, 8 cm apart where they arise, meeting at the arm: the middle between them is filled.
  const a = modelStrand("LAT1", [V(0, 0), V(-0.04, 0.3)], 400, 0.2, 1), b = modelStrand("LAT2", [V(0, 0), V(0.04, 0.3)], 400, 0.2, 1);
  assert.equal(a.sheet, b.sheet);
  assert.ok(covered(sheetPath([a, b], px, 100).shape, 0, 25));
  assert.ok(!covered(sheetPath([a], px, 100).shape, 0, 25));
  // The biceps' long head: belly from 25% to 88% of the path, tendons beyond.
  const c = modelStrand("BIClong", [V(0, 0), V(0, 0.4)], 600, 0.12, 1);
  assert.ok(Math.abs(c.st[0].p.y - 0.1) < 1e-9 && Math.abs(c.st.at(-1).p.y - 0.352) < 1e-9);
  assert.equal(c.tendons.length, 2);
  // Neighbouring heads of the deltoid share their border, halfway between them.
  const heads = { DELT1: [V(0, 0), V(0, 0.1)], DELT2: [V(0.04, 0), V(0.04, 0.1)], DELT3: [V(0.08, 0), V(0.08, 0.1)] };
  const [front, side] = ["DELT1", "DELT2"].map((n) => deltoidHead(n, (k) => heads[k]));
  assert.deepEqual([front.length, side.length], [2, 3]);
  assert.ok(Math.abs(front[1].st[5].p.x - 0.02) < 1e-9 && Math.abs(side[0].st[5].p.x - 0.02) < 1e-9);
});

test("shoulder blades lie under the skin of the back, not behind it", () => {
  for (const [id, along] of [["bent-over-row", "row"], ["lat-pulldown", "pull"], ["pull-up", "pull"], ["bench-press", "press"], ["seated-row", "row"]]) {
    const lift = read(`data/exercises/${id}.json`);
    for (const v of lift.variants) for (const q of [0, 0.5, 1]) {
      const [a, b] = v.angleRange ?? lift.angleRange, r = analyzeMulti(lift, v, a + (b - a) * q, { loadKg: 40, bodyMassKg: 75, body });
      const blades = r.scene.filter((p) => p.cls === "scapula3d"), trunk = dressBody(autoParts(r.scene)).find((p) => p.rings && p.w >= 0.22);
      assert.equal(blades.length, 2, `${id} (${along})`);
      for (const P of blades.flatMap((p) => p.pts)) {
        const out = Math.min(...trunk.rings.slice(1).map((s, i) => { // distance outside the nearest piece of the trunk's contour
          const o = trunk.rings[i], d = ["x", "y", "z"].map((k) => s.c[k] - o.c[k]), w = ["x", "y", "z"].map((k) => P[k] - o.c[k]), dd = d.reduce((t, k) => t + k * k, 0);
          const t = Math.max(0, Math.min(1, d.reduce((sum, k, j) => sum + k * w[j], 0) / dd)), e = w.map((k, j) => k - d[j] * t);
          const la = Math.hypot(o.a.x, o.a.y, o.a.z) * (1 - t) + Math.hypot(s.a.x, s.a.y, s.a.z) * t, lb = Math.hypot(o.b.x, o.b.y, o.b.z) * (1 - t) + Math.hypot(s.b.x, s.b.y, s.b.z) * t;
          const u = (e[0] * s.a.x + e[1] * s.a.y + e[2] * s.a.z) / Math.hypot(s.a.x, s.a.y, s.a.z), n = (e[0] * s.b.x + e[1] * s.b.y + e[2] * s.b.z) / Math.hypot(s.b.x, s.b.y, s.b.z);
          const k = Math.hypot(u / la, n / lb);
          return k > 1 ? Math.hypot(u, n) * (1 - 1 / k) : 0;
        }));
        assert.ok(out < 0.015, `${id}/${v.id}/${q}: ${(out * 100).toFixed(1)} cm outside the back`);
      }
    }
  }
  assert.ok(trunkBack(0.1, 0) > 0.09 && trunkBack(0.1, 0) < 0.12); // the drawn back, 10–11 cm behind the axis
  assert.ok(trunkBack(0.1, 0.14) < trunkBack(0.1, 0));
});

test("the upper arm never flips over from one step of a lift to the next", () => {
  for (const id of ["one-arm-pull-up", "pull-up", "lat-pulldown", "seated-row", "bent-over-row", "bench-press", "push-up", "overhead-press"]) {
    const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url)));
    const ex = read(`data/exercises/${id}.json`), body = read("data/body.json");
    for (const m of [ex.legModel, ex.armModel]) if (m?.data) m.geometry = read(m.data);
    if (ex.lumbarModel) ex.lumbarModel.data = read("data/opensim/lumbar-muscles.json");
    for (const v of ex.variants) {
      const [a, b] = v.angleRange ?? ex.angleRange;
      let last = null;
      for (let i = 0; i <= 50; i++) {
        const q = analyzeMulti(ex, v, a + ((b - a) * i) / 50, { loadKg: 40, bodyMassKg: 75, body }).frames.upperArm.anterior;
        if (last) assert.ok(last.x * q.x + last.y * q.y + last.z * q.z > Math.cos((30 * Math.PI) / 180), `${id} ${v.id} at ${i * 2}%`);
        last = q;
      }
    }
  }
});
