// The 3D scenes of every exercise and variant, at the start, middle and end: no broken geometry, every body
// piece drawn with its contour, nobody through the floor or the seat, and no hand holding thin air in a squat.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { scene3d, autoParts, project, CAMERAS } from "../js/view3d.js";
import { dressBody, elbowPoint, ringsPath } from "../js/body3d.js";
import { chainScene3d } from "../js/chain3d.js";
import { hipScene3d } from "../js/hipmodel.js";
import { trunkScene3d, trunkChainScene3d, pallofScene3d } from "../js/trunk3d.js";
import { analyze, gravityOf } from "../js/physics.js";
import { analyzeMulti } from "../js/multijoint.js";
import { muscleActivation } from "../js/muscles.js";

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url)));
const body = read("data/body.json"), lumbar = read("data/opensim/lumbar-muscles.json");
// As main.js places the trunk model on a multi-joint result.
const place = (ex, r) => {
  const [H, P] = r.segs.pelvis ?? r.segs.trunk, l = Math.hypot(P.x - H.x, P.y - H.y) || 1, j = r.joints.find((q) => q.id === "lumbar");
  return { flexDeg: ex.trunk3d.pose === "lumbar" ? j?.angle ?? 0 : 0, at: j?.at ?? P, up: { x: (P.x - H.x) / l, y: (P.y - H.y) / l }, top: (r.segs.upperBack ?? r.segs.trunk)[1], plane: ex.view === "front" ? "frontal" : "sagittal", arms: ex.trunk3d.arms, result: r };
};
function build(ex, v, x) {
  const r = (ex.solver ? analyzeMulti : analyze)(ex, v, x, { loadKg: 10, bodyMassKg: 75, body }), act = muscleActivation(ex, v, r, x);
  if (ex.trunk3d) return ex.trunk3d.pose === "standing" ? pallofScene3d(lumbar, ex, v, r, act, body) : ex.solver ? trunkScene3d(lumbar, ex, act, place(ex, r)) : trunkChainScene3d(lumbar, ex, v, r, act, gravityOf(v));
  if (ex.view === "3d") return scene3d(ex, r, act);
  if (ex.figure3d?.kind === "chain") return scene3d(ex, chainScene3d(ex, v, r, { activation: act, body, pulley: v.load?.pulley }), act);
  return ex.hipModel ? scene3d(ex, hipScene3d(ex, v, r, { geometry: ex.hipModel.geometry, acts: act[0]?.parts ?? {}, muscles: ex.muscles, pulley: v.load?.pulley }), act) : null;
}
const isBody = (p) => /(^| )body( |$)/.test(p.cls ?? "");
const ok = (...v) => v.every((p) => Number.isFinite(p.x + p.y + p.z));

for (const file of readdirSync(new URL("../data/exercises/", import.meta.url))) {
  const ex = read(`data/exercises/${file}`);
  if (!ex.variants || ["finger", "pinch"].includes(ex.model)) continue;
  for (const m of [ex.hipModel, ex.legModel, ex.armModel]) if (m?.data) m.geometry = read(m.data);
  if (ex.trunk3d) ex.trunk3d.data = lumbar;
  if (ex.lumbarModel) ex.lumbarModel.data = lumbar;
  test(`3D scene of ${ex.id}: whole, above the floor, not through the seat`, () => {
    for (const v of ex.variants) for (const q of [0, 0.5, 1]) {
      const [a, b] = v.angleRange ?? ex.angleRange, id = `${ex.id}/${v.id}/${q}`, scene = build(ex, v, a + (b - a) * q);
      if (!scene) continue;
      const prims = dressBody(autoParts(scene)), floor = prims.find((p) => /floor3d/.test(p.cls))?.pts[0].y ?? -Infinity;
      for (const p of prims) {
        if (p.kind === "line") assert.ok(ok(p.a, p.b) && Number.isFinite(p.w), `${id}: ${p.cls}`);
        for (const r of p.rings ?? []) {
          assert.ok(ok(r.c, r.a, r.b), `${id}: contour of ${p.part}`);
          assert.ok(r.c.y - Math.hypot(r.a.y, r.b.y) > floor - 0.075, `${id}: ${p.part} through the floor`);
        }
        if (p.kind === "line" && isBody(p) && !p.bone && p.w > 0.055) assert.ok(p.rings || p.hidden, `${id}: ${p.part} (w ${p.w}) without a contour`);
        // Shins hang in front of a level seat, not through it.
        if (p.kind === "line" && isBody(p) && p.w === 0.1) for (const s of prims.filter((o) => /bench3d/.test(o.cls) && o.pts.every((t) => Math.abs(t.y - o.pts[0].y) < 1e-9))) {
          const y = s.pts[0].y;
          if ((p.a.y - y) * (p.b.y - y) >= 0 || Math.min(Math.abs(p.a.y - y), Math.abs(p.b.y - y)) < 0.03) continue;
          const t = (y - p.a.y) / (p.b.y - p.a.y), x = p.a.x + (p.b.x - p.a.x) * t, z = p.a.z + (p.b.z - p.a.z) * t;
          const X = s.pts.map((o) => o.x), Zs = s.pts.map((o) => o.z);
          assert.ok(!(x > Math.min(...X) && x < Math.max(...X) && z > Math.min(...Zs) && z < Math.max(...Zs)), `${id}: shin through the seat`);
        }
      }
    }
  });
}

// A muscle must not jump during a lift: where two close positions differ a lot, halve the step until it shows whether that is a jump.
const alongPath = (P, n = 13) => {
  const L = [0];
  for (let i = 1; i < P.length; i++) L.push(L[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y, P[i].z - P[i - 1].z));
  return Array.from({ length: n }, (_, k) => {
    const s = (L.at(-1) * k) / (n - 1), i = Math.max(1, L.findIndex((l) => l >= s - 1e-12)), t = (s - L[i - 1]) / (L[i] - L[i - 1] || 1), a = P[i - 1], b = P[i];
    return [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t];
  });
};
test("muscles move without jumps: straight knees with the toes out, a turning pelvis, elbows near straight, deep hips", () => {
  const cases = [["squat", "high-bar"], ["deadlift", "sumo"], ["axe-chop", "standing-horizontal"], ["overhead-press", "wide"], ["biceps-curl", "reverse"], ["leg-press", "high"]];
  for (const [file, id] of cases) {
    const ex = read(`data/exercises/${file}.json`), v = ex.variants.find((q) => q.id === id), [a, b] = v.angleRange ?? ex.angleRange;
    for (const m of [ex.legModel, ex.armModel]) if (m?.data) m.geometry = read(m.data);
    if (ex.lumbarModel) ex.lumbarModel.data = lumbar;
    const every = new Set(ex.muscles.map((m) => m.id)), paths = (t) => {
      const x = a + (b - a) * t, r = (ex.solver ? analyzeMulti : analyze)(ex, v, x, { loadKg: 10, bodyMassKg: 75, body }), act = muscleActivation(ex, v, r, x), out = new Map(), seen = new Set();
      for (const p of scene3d(ex, ex.solver ? r : chainScene3d(ex, v, r, { activation: act, body }), act, every)) for (const s of p.strands ?? []) {
        if (seen.has(s)) continue;
        seen.add(s);
        let k = `${p.group} ${s.sheet} ${p.side}`;
        while (out.has(k)) k += "+";
        out.set(k, alongPath(s.st.map((q) => q.p)));
      }
      return out;
    };
    const apart = (P, Q) => Math.max(...P.map((p, i) => Math.hypot(p[0] - Q[i][0], p[1] - Q[i][1], p[2] - Q[i][2])));
    let before = paths(0);
    for (let i = 1; i <= 80; i++) {
      const now = paths(i / 80);
      for (const [k, q] of now) {
        if (!before.has(k) || apart(before.get(k), q) < 0.02) continue;
        let lo = (i - 1) / 80, hi = i / 80, P = before.get(k), Q = q;
        for (let n = 0; n < 9; n++) {
          const t = (lo + hi) / 2, M = paths(t).get(k);
          if (apart(P, M) > apart(M, Q)) { hi = t; Q = M; } else { lo = t; P = M; }
        }
        assert.ok(apart(P, Q) < 0.012, `${file}/${id}: ${k} jumps ${Math.round(1000 * apart(P, Q))} mm at ${Math.round(100 * lo)}%`);
      }
      before = now;
    }
  }
});

test("a bent arm keeps both lengths and bends towards its pole", () => {
  const S = { x: 0, y: 1.4, z: 0.19 }, H = { x: 0.05, y: 1.35, z: 0.4 }, E = elbowPoint(S, H, { x: 0, y: -1, z: 0 });
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  assert.ok(Math.abs(d(S, E) - 0.3) < 1e-9 && Math.abs(d(E, H) - 0.33) < 1e-9);
  assert.ok(E.y < H.y - 0.1);
});

// Muscles under the skin, as drawn in the 3D view: how far a muscle's axis (its thickness on top) lies outside the body's outline.
const K = 1e4; // large screen units, so the paths' rounding doesn't matter
const polygons = (d) => d.split("Z").filter(Boolean).map((q) => q.slice(1).split("L").map((t) => t.split(",").map(Number)));
function outside(P, x, y) {
  let left = true, right = true, d = Infinity;
  P.forEach((a, i) => {
    const b = P[(i + 1) % P.length], ex = b[0] - a[0], ey = b[1] - a[1], c = ex * (y - a[1]) - ey * (x - a[0]);
    if (c < 0) left = false; if (c > 0) right = false;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * ex + (y - a[1]) * ey) / (ex * ex + ey * ey || 1)));
    d = Math.min(d, Math.hypot(x - a[0] - ex * t, y - a[1] - ey * t));
  });
  return left || right ? 0 : d;
}
test("no muscle's axis sticks out of the body's outline", () => {
  const cam = CAMERAS["3d"], px = (p) => { const q = project(p, cam); return { x: q.x * K, y: -q.y * K }; }, bad = [];
  for (const file of readdirSync(new URL("../data/exercises/", import.meta.url))) {
    const ex = read(`data/exercises/${file}`);
    if (!ex.variants || ["finger", "pinch"].includes(ex.model)) continue;
    for (const m of [ex.hipModel, ex.legModel, ex.armModel]) if (m?.data) m.geometry = read(m.data);
    if (ex.trunk3d) ex.trunk3d.data = lumbar;
    if (ex.lumbarModel) ex.lumbarModel.data = lumbar;
    for (const v of ex.variants) for (const q of [0, 0.5, 1]) {
      const [a, b] = v.angleRange ?? ex.angleRange, scene = build(ex, v, a + (b - a) * q);
      if (!scene) continue;
      const prims = dressBody(autoParts(scene)), skin = prims.filter((p) => p.rings && !p.hidden).flatMap((p) => polygons(ringsPath(p.rings, px)));
      for (const p of prims) if (p.kind === "line" && /(^| )muscle-on( |$)/.test(p.cls)) {
        const A = px(p.a), B = px(p.b), gap = Math.max(...[0, 0.5, 1].map((t) => { let d = Infinity; for (const P of skin) { d = Math.min(d, outside(P, A.x + (B.x - A.x) * t, A.y + (B.y - A.y) * t)); if (!d) break; } return d; })) / K;
        // The upper trapezius strip rises to the neck beside the raised arm, where no body piece is drawn.
        if (gap > (/^Upper trapezius/.test(p.title) ? 0.03 : 0.006)) bad.push(`${ex.id}/${v.id}/${q} ${p.title}: ${(gap * 100).toFixed(1)} cm`);
      }
    }
  }
  assert.deepEqual(bad.slice(0, 10), []);
});

test("front squat: the bar and hands above the shoulder joints, the elbows ahead of them at about shoulder height", () => {
  const ex = read("data/exercises/squat.json"), v = ex.variants.find((q) => q.id === "front");
  ex.legModel.geometry = read(ex.legModel.data);
  for (const x of [0, 40, 80, 100, 120]) {
    const arms = dressBody(autoParts(build(ex, v, x))).filter((p) => isBody(p) && p.elbow);
    assert.equal(arms.length, 2, "both arms");
    for (const { a: S, b: hand, elbow: E } of arms) {
      const upper = Math.hypot(E.x - S.x, E.y - S.y, E.z - S.z);
      assert.ok(Math.abs(upper - body.lengths.upperArm) < 0.001, `${x}°: upper arm ${upper}`);
      assert.ok(E.x > hand.x + 0.12, `${x}°: elbow ahead of the bar`);
      assert.ok(hand.y > S.y + 0.02 && hand.y > E.y + 0.04, `${x}°: hand ${(hand.y - S.y).toFixed(2)} m above the shoulder joint`);
      assert.ok(E.y < S.y + 0.02 && E.y > S.y - 0.12, `${x}°: elbow ${(E.y - S.y).toFixed(2)} m from shoulder height`);
      assert.ok(E.z * S.z > 0 && Math.abs(E.z - S.z) < 0.1, `${x}°: elbow ${(E.z - S.z).toFixed(2)} m sideways of the shoulder`);
    }
  }
});
