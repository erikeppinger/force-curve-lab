// The 2D mannequin's muscles against the OpenSim models' paths, and inside the body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PROFILE, ACHILLES, tube, arc, calfMuscles, trunkMuscles, flyMuscles, chestSection } from "../js/mannequin.js";
import { legMusclePaths } from "../js/legmodel.js";
import { armMusclePaths } from "../js/armmodel.js";

const J = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const V = (x, y, z = 0) => ({ x, y, z });
const near = (a, b, tol, what) => { const d = Math.hypot(a.x - b.x, a.y - b.y); assert.ok(d <= tol, `${what}: ${(d * 100).toFixed(1)} cm apart`); };
const inside = (p, poly) => poly.reduce((c, a, i) => { const b = poly[(i + 1) % poly.length]; return (a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x ? !c : c; }, false);
const mean = (ps) => ({ x: ps.reduce((s, p) => s + p.x, 0) / ps.length, y: ps.reduce((s, p) => s + p.y, 0) / ps.length });
const area = (poly) => Math.abs(poly.reduce((s, a, i) => { const b = poly[(i + 1) % poly.length]; return s + a.x * b.y - b.x * a.y; }, 0)) / 2;

test("calf: origin and Achilles insertion within 1.5 cm of the leg model, soleus as big as the gastrocnemius", () => {
  const data = J("data/opensim/leg-paths.json"), L = 0.43, K = V(0, L), A = V(0, 0);
  for (const [hip, thigh] of [[V(0, 2 * L), { x: 0, y: 1 }], [V(-L, L), { x: -1, y: 0 }]]) {
    const model = legMusclePaths(data, { trunk: { from: hip, to: V(hip.x, hip.y + 0.5) }, thigh: { from: hip, to: K }, shank: { from: K, to: A }, foot: { from: A, to: V(0.16, 0) } });
    const pts = (n) => model.find((m) => m.name.startsWith(n)).pts;
    const M = calfMuscles(K, A, { x: ACHILLES[0], y: ACHILLES[1] }, thigh);
    near(M.origin, mean([pts("gasmed")[0], pts("gaslat")[0]]), 0.02, "gastrocnemius origin");
    near(M.tendon.at(-1), pts("gasmed").at(-1), 0.005, "Achilles insertion");
    // Size (strength × fibre length in the model): soleus 6195 N × 4.4 cm, gastrocnemius 3116 × 5.1 + 1575 × 5.9: 1.08 to 1.
    const ratio = area(M.soleus) / area(M.gastroc);
    assert.ok(ratio > 0.85 && ratio < 1.5, `soleus ÷ gastrocnemius ${ratio.toFixed(2)}`);
  }
});

test("calf: muscles stay inside the leg for short and long legs, straight and bent", () => {
  for (const k of [0.85, 0.96, 1, 1.15]) for (const thigh of [{ x: 0, y: 1 }, { x: -1, y: 0 }]) {
    const K = { x: 0, y: 0.43 * k }, A = { x: 0, y: 0 }, hip = { x: K.x + thigh.x * 0.43 * k, y: K.y + thigh.y * 0.43 * k };
    const body = [tube([K, A], PROFILE.shank), tube([hip, K], PROFILE.thigh)], M = calfMuscles(K, A, { x: ACHILLES[0], y: ACHILLES[1] }, thigh);
    for (const p of [...M.soleus, ...M.gastroc]) assert.ok(body.some((b) => inside(p, b)), `leg × ${k}, thigh ${thigh.x}: ${p.x.toFixed(3)}, ${p.y.toFixed(3)} outside`);
  }
});

test("trunk: rectus and oblique reach the lumbar model's attachments and stay inside the trunk", () => {
  const P = J("data/opensim/lumbar-muscles.json"), L5 = P.bodies.lumbar5, up = 0.4 / (P.bodies.thorax[1] - L5[1]); // pivot → shoulders 0.4 m here
  const model = ([x, y]) => ({ x: x - L5[0], y: (y - L5[1]) * (y > L5[1] ? up : 1) });
  const axis = [...arc({ x: 0, y: 0.4 }, { x: 0, y: 0.2 }, { x: 0, y: 0 }), { x: 0, y: -0.12 }], M = trunkMuscles(axis), body = tube(axis, PROFILE.trunk);
  const ra = P.paths["rectus-abdominis"].find((m) => m.side === "r").path.map(model).sort((a, b) => b.y - a.y);
  M.ends.rectus.forEach((p, i) => { assert.ok(Math.abs(p.y - ra[i].y) < 0.015, `rectus end ${i}: height ${p.y.toFixed(3)} vs ${ra[i].y.toFixed(3)}`); assert.ok(Math.abs(p.x - ra[i].x) < 0.035, `rectus end ${i}: depth ${p.x.toFixed(3)} vs ${ra[i].x.toFixed(3)}`); });
  const eo = P.paths["external-oblique"].filter((m) => m.side === "r").flatMap((m) => m.path.map(model)), span = (ps, k) => [Math.min(...ps.map((p) => p[k])), Math.max(...ps.map((p) => p[k]))];
  for (const [k, tol] of [["y", 0.03], ["x", 0.035]]) span(M.oblique, k).forEach((v, i) => assert.ok(Math.abs(v - span(eo, k)[i]) < tol, `oblique ${k} ${i}: ${v.toFixed(3)} vs ${span(eo, k)[i].toFixed(3)}`));
  for (const p of [...M.rectus, ...M.oblique]) assert.ok(inside(p, body), `${p.x.toFixed(3)}, ${p.y.toFixed(3)} outside the trunk`);
  // The spine passes through the pivot (L5/S1).
  assert.ok(Math.min(...M.spine.map((p) => Math.hypot(p.x, p.y))) < 0.02);
});

test("chest fly: pectoralis, front deltoid and biceps attach where the arm model has them, inside the body", () => {
  const data = J("data/opensim/arm-paths.json"), mid = { x: -0.19, y: 0 }, sh = { x: 0, y: 0 };
  for (const deg of [-20, 0, 45, 90]) {
    const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180), E = V(0.3 * s, 0, 0.3 * c), W = V(0.63 * s, 0, 0.63 * c);
    const paths = armMusclePaths(data, { trunk: { from: V(0, -0.5), to: V(0, 0), forward: V(1, 0), right: V(0, 0, 1) }, upperArm: { from: V(0, 0), to: E, anterior: V(c, 0, -s) }, forearm: { from: E, to: W } });
    const pts = (n) => paths.find((m) => m.name === n).pts.map((p) => ({ x: p.z, y: p.x })); // seen from above
    const F = flyMuscles(mid, sh, { x: 0.3 * c, y: 0.3 * s }, { x: 0.63 * c, y: 0.63 * s });
    near(F.ends.pec[1], pts("PECM2")[0], 0.01, `${deg}° pectoralis insertion`);
    assert.ok(Math.abs(F.ends.pec[0].y - pts("PECM2").at(-1).y) < 0.015, "breastbone depth");
    near(F.ends.delt[1], pts("DELT1")[0], 0.012, `${deg}° deltoid insertion`);
    near(F.ends.delt[0], pts("DELT1").reduce((a, p) => (Math.hypot(p.x - F.ends.delt[0].x, p.y - F.ends.delt[0].y) < Math.hypot(a.x - F.ends.delt[0].x, a.y - F.ends.delt[0].y) ? p : a)), 0.01, `${deg}° deltoid at the collarbone`); // nearest path point: wrapping adds some
    near(F.ends.coracoid, pts("BICshort")[0], 0.005, `${deg}° coracoid`);
    const elbow = { x: 0.3 * c, y: 0.3 * s }, hand = { x: 0.63 * c, y: 0.63 * s }, body = [chestSection(mid), tube([sh, elbow], PROFILE.upperArm), tube([elbow, hand], PROFILE.forearm)];
    for (const [n, m] of Object.entries({ pec: F.pec, delt: F.delt, biceps: F.biceps, midBack: F.midBack })) for (const p of m) assert.ok(body.some((b) => inside(p, b)), `${deg}° ${n} ${p.x.toFixed(3)}, ${p.y.toFixed(3)} outside`);
  }
});
