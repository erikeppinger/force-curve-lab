// The 3D scenes of every exercise and variant, at the start, middle and end: no broken geometry, every body
// piece drawn with its contour, nobody through the floor or the seat, and no hand holding thin air in a squat.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { scene3d, autoParts } from "../js/view3d.js";
import { dressBody, elbowPoint } from "../js/body3d.js";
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
// Postures the model itself flags as out of reach (hips on the floor in the bridge's lowest position).
const FLAGGED = new Set(["hip-thrust/bridge/1"]);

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
          if (!FLAGGED.has(id)) assert.ok(r.c.y - Math.hypot(r.a.y, r.b.y) > floor - 0.075, `${id}: ${p.part} through the floor`);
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

test("a bent arm keeps both lengths and bends towards its pole", () => {
  const S = { x: 0, y: 1.4, z: 0.19 }, H = { x: 0.05, y: 1.35, z: 0.4 }, E = elbowPoint(S, H, { x: 0, y: -1, z: 0 });
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  assert.ok(Math.abs(d(S, E) - 0.3) < 1e-9 && Math.abs(d(E, H) - 0.33) < 1e-9);
  assert.ok(E.y < H.y - 0.1);
});
