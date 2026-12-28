// The edge lift's 3D hand: bent to the statics' posture, on a real edge, the forearm in the line of pull.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeEdge } from "../js/finger.js";
import { edgeJoints, edgeScene3d, fingerOf, follow } from "../js/edgehand3d.js";

const load = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url)));
const ex = load("data/exercises/edge-lift.json"), body = load("data/body.json"), hand = load(ex.handModel.data);
const run = (v, pip, placement = {}) => {
  const P = { ...v.params, ...placement }, r = analyzeEdge(ex, v, pip, { loadKg: 20, bodyMassKg: 75, body, placement: P }), posture = hand.postures[v.id];
  return { r, P, posture, J: edgeJoints(posture, r.set, P, pip), prims: edgeScene3d(posture, r.set, P, pip, { newton: 196, hang: P.mode === "hang" }) };
};
const finite = (p) => (p.kind === "poly" ? p.pts : p.kind === "dot" ? [p.c] : [p.a, p.b]).every((q) => [q.x, q.y, q.z].every(Number.isFinite));
const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) < eps, `${msg ?? ""} ${a} vs ${b}`);

test("edge hand: the bones keep the statics' lengths and angles, and every touching pad rests on the edge's top", () => {
  for (const v of ex.variants) for (const pip of [40, 72, 90, 105]) {
    const { r, J, prims } = run(v, pip);
    for (const f of r.set.fingers) {
      const [, mcp, pipJ, dip, tip] = J.joints[f.id], d = (a, b) => Math.hypot(...a.map((x, i) => x - b[i])), L = f.g.lengths;
      near(d(mcp, pipJ), L.proximal, 1e-9); near(d(pipJ, dip), L.middle, 1e-9); near(d(dip, tip), L.distal, 1e-9);
    }
    // The top of the ledge (the first box) lies 8 mm of pad below the bones. The posture search lets each
    // pad rest up to 6 mm deeper or shallower than the row (finger.js DEPTH), so that much is allowed.
    const top = prims.filter((p) => p.block)[4].pts, [a, b, c] = top;
    const u = [b.x - a.x, b.y - a.y, b.z - a.z], w = [c.x - a.x, c.y - a.y, c.z - a.z], n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n);
    const tips = prims.filter((p) => p.bone && p.w === 0.011); // the four distal phalanges
    r.set.fingers.forEach((f, i) => {
      if (!f.touches) return;
      const q = tips[i], t = J.pads[f.id], share = Math.hypot(...t.at.map((x, k) => x - J.joints[f.id][3][k])) / f.g.lengths.distal;
      const at = [q.a.x + (q.b.x - q.a.x) * share - a.x, q.a.y + (q.b.y - q.a.y) * share - a.y, q.a.z + (q.b.z - q.a.z) * share - a.z];
      near(Math.abs((at[0] * n[0] + at[1] * n[1] + at[2] * n[2]) / l), 0.008, 0.006, `${v.id} ${pip} ${f.id}`);
    });
  }
});

test("edge hand: with the edge level, it lies level in the picture; the wrist stands above it and the forearm above the wrist (hanging: below)", () => {
  for (const v of ex.variants) for (const mode of ["block", "hang"]) {
    const { prims } = run(v, 90, { mode }), s = mode === "hang" ? -1 : 1;
    const ledge = prims.filter((p) => p.block)[0].pts; // the lip: its long sides run along the edge
    near(ledge[0].y, ledge[1].y, 0.004, `${v.id} ${mode} level`);
    const y = ledge.reduce((t, p) => t + p.y, 0) / 4, arm = prims.find((p) => p.rings);
    assert.ok(s * (0 - y) > 0.05 && s * arm.rings.at(-1).c.y > 0.25);
    near(arm.rings.at(-1).c.z, 0, 0.01);
  }
});

test("edge hand: finite at every corner of the sliders and the whole range; tendons stay with their fingers", () => {
  const S = ex.placement.filter((s) => typeof s.min === "number");
  for (const v of ex.variants) for (let c = 0; c < 6; c++) for (const pip of [0, 60, 110]) {
    const { prims } = run(v, pip, Object.fromEntries(S.map((s, i) => [s.key, (c + i) % 3 === 0 ? s.min : (c + i) % 3 === 1 ? s.max : s.default ?? v.params[s.key]])));
    assert.ok(prims.every(finite), `${v.id} ${c} ${pip}`);
  }
  for (const P of Object.values(hand.postures)) {
    const of = (n) => fingerOf(P, P.muscles[n].path);
    assert.deepEqual(["FDPI", "FDPM", "FDPR", "FDPL", "EDCM", "FPL", "ECRL", "FCU"].map(of), ["index", "middle", "ring", "little", "middle", null, null, null]);
    // Nothing moved: a point comes back where it was.
    const same = follow(P.joints.index, P.joints.index)([0.02, 0.01, 0.02]);
    same.forEach((x, i) => near(x, [0.02, 0.01, 0.02][i], 1e-9));
  }
});
