// Pinch lift: squeeze from friction, capacity, and the pincer model's scaling.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { squeezeFor, holdsWeight, faceFriction, wristFactor, analyzePinch } from "../js/pinchlift.js";
import { muscleActivation } from "../js/muscles.js";

const ex = JSON.parse(readFileSync(new URL("../data/exercises/pinch-lift.json", import.meta.url)));
ex.pincer.arms = JSON.parse(readFileSync(new URL(`../${ex.pincer.data}`, import.meta.url)));
ex.pincer.fingerModel = JSON.parse(readFileSync(new URL(`../${ex.pincer.fingerData}`, import.meta.url)));
ex.pincer.whole = JSON.parse(readFileSync(new URL(`../${ex.pincer.wholeData}`, import.meta.url)));
// A variant with its own posture (the four-finger flat-pad pinch) brings its own ARMS data and table.
for (const x of ex.variants.filter((y) => y.pincer?.data)) {
  x.pincer.arms = JSON.parse(readFileSync(new URL(`../${x.pincer.data}`, import.meta.url)));
  x.pincer.whole = JSON.parse(readFileSync(new URL(`../${x.pincer.wholeData}`, import.meta.url)));
}
const v = (id) => ex.variants.find((x) => x.id === id);
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test("hand-computed: with Amontons friction (n = 1) the squeeze is weight ÷ 2μ, whatever the finger count", () => {
  for (const fingers of [1, 2, 4]) close(squeezeFor(200, { mu: 0.5, n: 1, fingers }), 200);
  close(squeezeFor(196.2, { mu: 0.6, n: 1, fingers: 4 }), 196.2 / 1.2);
});

test("friction growing less than the load (n < 1): more fingers need less squeeze; squeeze and weight round-trip", () => {
  const f = (fingers) => squeezeFor(300, { mu: 0.8, n: 0.8, fingers });
  assert.ok(f(4) < f(2) && f(2) < f(1));
  for (const fingers of [1, 4]) close(holdsWeight(squeezeFor(300, { mu: 0.8, n: 0.8, fingers }), { mu: 0.8, n: 0.8, fingers }), 300, 1e-9);
  // One patch at N0 = 10 N holds exactly μ·10 N.
  close(faceFriction(10, 1, 0.7, 0.75), 7);
});

test("wrist: flexion costs up to a quarter at 38°, extension nothing", () => {
  close(wristFactor(0), 1);
  close(wristFactor(-30), 1);
  close(wristFactor(19), 0.875);
  close(wristFactor(38), 0.75);
  close(wristFactor(60), 0.75);
});

test("effort = squeeze ÷ capacity (strength × wrist); max block = 2μ × capacity at n = 1", () => {
  const r = analyzePinch(ex, ex.pincer.arms, v("four-fingers"), 60, { loadKg: 15, strengthPct: 80, placement: { ...v("four-fingers").params, wrist: 38, level: "jointed" } });
  const cap = ex.pinch.capacity * 0.8 * 0.75;
  close(r.capacityN, cap);
  close(r.effort, r.squeezeN / cap);
  close(r.maxBlockKg, (2 * 0.6 * cap) / 9.81);
  // Sideways balance: the thumb's face and the fingers' face hold the same friction at n = 1.
  close(r.friction.thumb, r.friction.fingers);
  close(r.friction.thumb + r.friction.fingers, 15 * 9.81, 1e-9);
});

test("pliers model: the thumb's long flexor sits exactly at the effort (it limits the four-finger pinch)", () => {
  for (const mm of [40, 60, 80]) {
    const r = analyzePinch(ex, ex.pincer.arms, v("four-fingers"), mm, { loadKg: 12, placement: { ...v("four-fingers").params, level: "pliers" } });
    close(r.act.FPL, r.effort, 1e-6);
    assert.ok(r.act.FDPI < r.act.FPL, `${mm}: FDP ${r.act.FDPI} vs FPL ${r.act.FPL}`);
  }
});

test("jointed model: holds below the maximum, every muscle bar within 0–1; past the maximum the grip fails", () => {
  for (const mm of [50, 60, 70, 80]) {
    const r = analyzePinch(ex, ex.pincer.arms, v("four-fingers"), mm, { loadKg: 12, placement: v("four-fingers").params });
    assert.ok(r.effort < 1 && r.act, `${mm} mm`);
    for (const m of muscleActivation(ex, v("four-fingers"), r, mm)) if (m.value != null) assert.ok(m.value >= 0 && m.value <= 1, m.id);
  }
  const over = analyzePinch(ex, ex.pincer.arms, v("four-fingers"), 60, { loadKg: 40, placement: v("four-fingers").params });
  assert.ok(over.effort > 1 && over.act === null);
});

test("Vigouroux et al. 2011 check: the index FDP force per newton of squeeze at 35–75 mm is near their 2.5–3", async () => {
  const { jointed } = await import("../js/pincer.js");
  for (const mm of [40, 55, 75]) { // inside their 35–75 mm, between exported widths
    const r = jointed(ex, ex.pincer.arms, mm / 1000, 2); // a light grip, like theirs (about 6 N)
    const per = (r.act.FDPI * ex.pincer.arms.postures.w50.muscles.FDPI.active) / 2;
    assert.ok(per > 2 && per < 3.5, `${mm} mm: ${per}`);
  }
});

test("whole hand: friction carries the weight, thumb presses as hard as all fingers, never less than the friction minimum", async () => {
  const { pinchHand } = await import("../js/pincer.js");
  const fingers = ["index", "middle", "ring", "little"];
  const r = pinchHand(ex, ex.pincer.arms, ex.pincer.fingerModel, 0.06, 150, { fingers, mu: { thumb: 0.6, finger: 0.6 }, strength: 15 });
  assert.ok(r.holds);
  const T = r.digits.thumb.T + fingers.reduce((s, id) => s + r.digits[id].T, 0);
  const N = fingers.reduce((s, id) => s + r.digits[id].N, 0);
  close(T, 150, 2e-3);
  close(r.digits.thumb.N, N, 2e-3);
  for (const id of [...fingers, "thumb"]) assert.ok(Math.abs(r.digits[id].T) <= 0.6 * r.digits[id].N + 1e-6, id);
  assert.ok(r.squeezeN >= 150 / 1.2 - 1e-6);
});

test("whole hand: calibrated to the measured squeeze; the middle finger carries the largest share", () => {
  const r = analyzePinch(ex, ex.pincer.arms, v("four-fingers"), 60, { loadKg: 15, placement: v("four-fingers").params });
  assert.ok(r.effort < 1 && r.act, `effort ${r.effort}`);
  close(Object.values(r.shares).reduce((s, x) => s + x, 0), 1, 1e-9);
  assert.ok(r.shares.middle === Math.max(...Object.values(r.shares)), JSON.stringify(r.shares));
  assert.ok(r.squeezeN >= r.minSqueezeN - 1e-6);
  assert.ok(r.maxBlockKg > 15);
});

test("whole hand: the precomputed table matches the live model (rerun tools/pinch-table.mjs if not); strength scales the max block in proportion", async () => {
  const { wholeMax, WHOLE, pinchVariant } = await import("../js/pinchlift.js");
  const { pinchHand } = await import("../js/pincer.js");
  const live = { ...ex, pincer: { ...ex.pincer, whole: null } };
  for (const [mm, mu, fingers] of [[60, 0.6, 4], [45, 0.6, 4], [85, 1.05, 2]]) {
    const r = analyzePinch(ex, ex.pincer.arms, v(fingers === 4 ? "four-fingers" : "two-fingers"), mm, { loadKg: 10, placement: { mu } });
    // Each grip has its own posture and data.
    const vv = v(fingers === 4 ? "four-fingers" : "two-fingers");
    const exV = vv.pincer ? pinchVariant(live, { ...vv, pincer: { ...vv.pincer, whole: null } }) : live;
    const { Wmax } = wholeMax(exV, vv.pincer?.arms ?? ex.pincer.arms, mm / 1000, fingers, { thumb: mu, finger: mu }, 18);
    close(r.maxBlockKg, Wmax / 9.81, 0.04); // interpolation between table points
  }
  // The balance is linear in the forces: half the strength holds about half the weight.
  const o = (s) => ({ fingers: WHOLE[4], mu: { thumb: 0.6, finger: 0.6 }, strength: { extrinsic: ex.pincer.whole.thumbScale.extrinsic * s, intrinsic: ex.pincer.whole.thumbScale.intrinsic * s }, fingerStrength: s });
  const full = ex.pincer.whole[4].max[8][3][0][0]; // 60 mm, μ 0.6, equal friction
  assert.ok(pinchHand(ex, ex.pincer.arms, ex.pincer.fingerModel, 0.06, 0.49 * full, o(0.5)).holds);
  assert.ok(!pinchHand(ex, ex.pincer.arms, ex.pincer.fingerModel, 0.06, 0.51 * full, o(0.5)).holds);
});

test("charts: an infinite effort (no block holds at 110 mm) gives a finite axis with a few gridlines, not an endless loop", async () => {
  const { yScale } = await import("../js/chart.js");
  const { samplePinch } = await import("../js/pinchlift.js");
  // Two fingers on the shared (tip-pinch) posture, which no grip uses any more, span nothing at 110 mm.
  const s = samplePinch(ex, ex.pincer.arms, { ...v("two-fingers"), pincer: null, angleRange: null }, { loadKg: 10, placement: v("two-fingers").params });
  const pts = s.map((x) => [x.widthMm, x.effort * 100]);
  assert.ok(pts.some((p) => p[1] === Infinity), "110 mm holds nothing");
  for (const yMax of [undefined, Infinity, Math.max(100, ...pts.map((p) => p[1]))]) {
    const { top, bottom, step } = yScale([{ points: pts }], yMax);
    assert.ok(Number.isFinite(top) && step > 0 && (top - bottom) / step <= 20, `${yMax}: ${top} / ${step}`);
  }
  assert.deepEqual(yScale([{ points: [[0, NaN]] }]), { top: 1, bottom: 0, step: 0.25 });
});

test("3D hand: the block is as wide as the exported width; the whole-hand model's activations land on the ARMS muscles", async () => {
  const { pinchBlock, pinchValueOf, handScene3d } = await import("../js/handfig3d.js");
  const hand = JSON.parse(readFileSync(new URL(`../${ex.handModel.data}`, import.meta.url)));
  assert.match(hand.licence, /NON-COMMERCIAL/);
  for (const key of ["w40", "w80"]) {
    const faces = pinchBlock(hand.postures[key], +key.slice(1));
    const mid = (f) => f.pts.reduce((s, p) => ({ x: s.x + p.x / 4, y: s.y + p.y / 4, z: s.z + p.z / 4 }), { x: 0, y: 0, z: 0 });
    const [a, b] = [mid(faces[0]), mid(faces[1])];
    close(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z), +key.slice(1) / 1000, 1e-9);
  }
  const r = analyzePinch(ex, ex.pincer.arms, v("four-fingers"), 60, { loadKg: 15, placement: v("four-fingers").params });
  const val = pinchValueOf(r.act);
  close(val("FPL"), r.act.FPL);
  close(val("FDPM"), r.act.FDP_middle);
  close(val("EDCI"), r.act.EXT_index);
  assert.equal(val("ECRL"), null); // wrist muscles: not in the model, drawn grey
  const prims = handScene3d(hand.postures.w60, val);
  assert.ok(prims.some((p) => p.cls === "muscle-on" && /FPL|thumb flexor/.test(p.title)));
});

test("four fingers: lying along the face (contact up to the knuckle on narrow blocks, the PIP on wider ones), its own ARMS data, table and 3D hand, 20–80 mm", async () => {
  const four = v("four-fingers"), A = four.pincer.arms;
  assert.deepEqual(four.angleRange, [20, 80]);
  // The tables are the ARMS postures: the index's angles and the contact at every exported width, the thumb straight across (within 1 mm).
  for (const [k, p] of Object.entries(A.postures)) {
    const mm = A.widths[k];
    if (mm > 80) continue;
    const at = (t) => t.find(([w]) => w === mm)[1];
    assert.equal(at(four.pincer.index.mcp), p.pose["2mcp_flexion"], k); assert.equal(at(four.pincer.index.pip), p.pose["2pm_flexion"], k); assert.equal(at(four.pincer.index.dip), p.pose["2md_flexion"], k);
    assert.equal(at(four.pincer.contact), p.contact, k);
    assert.equal(p.contact === "mcp", p.pose["2pm_flexion"] === 0 && p.pose["2md_flexion"] === 0, k); // the whole finger on the face only when straight
    assert.ok(Math.abs(A.thumbBase[k].gapMm - mm) <= 1, k);
  }
  assert.equal(four.pincer.contact[0][1], "mcp"); // narrow: the whole finger on the face
  // The 3D view: every finger pad 8 mm (its soft tissue) from the block's fingers' face, the thumb pad 8 mm from the other face.
  const { pinchBlock } = await import("../js/handfig3d.js");
  const fingers = ["index", "middle", "ring", "little"];
  const hand = JSON.parse(readFileSync(new URL(`../${four.pincer.handData}`, import.meta.url)));
  for (const key of ["w20", "w50", "w80"]) {
    const P = hand.postures[key], J = P.joints, faces = pinchBlock(P, +key.slice(1), fingers);
    assert.ok(P.face);
    const plane = (fc) => { const [a, b, c] = fc.pts, u = [b.x - a.x, b.y - a.y, b.z - a.z], v = [c.x - a.x, c.y - a.y, c.z - a.z];
      const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
      return ([x, y, z]) => Math.abs(((x - a.x) * n[0] + (-y - a.y) * n[1] + (-z - a.z) * n[2]) / l); }; // the view's frame: y, z turned
    const pad = (q, r) => q.map((x, i) => x + 0.6 * (r[i] - x));
    for (const f of fingers) close(plane(faces[0])(pad(J[f][3], J[f][4])), 0.008, 0.001);
    close(plane(faces[1])(pad(J.thumb.at(-2), J.thumb.at(-1))), 0.008, 0.002);
    if (P.face.contact === "mcp") close(plane(faces[0])(J.index[2]), 0.008, 0.002); // straight: the PIP on the face too
  }
  // The force model: every segment on the face may carry force; the knuckle is balanced.
  const { pinchHand } = await import("../js/pincer.js");
  const exV = (await import("../js/pinchlift.js")).pinchVariant(ex, four);
  const h = pinchHand(exV, A, ex.pincer.fingerModel, 0.03, 0, { squeeze: 100, strength: four.pincer.whole.thumbScale });
  assert.ok(h.holds && h.contact === "mcp");
  for (const f of fingers) assert.equal(h.digits[f].segments.length, 3);
  assert.ok(fingers.some((f) => h.digits[f].segments[0] + h.digits[f].segments[1] > 1), "some force off the fingertips");
  // Its own table, calibrated to the same measured squeeze.
  assert.ok(four.pincer.whole[4] && four.pincer.whole.thumbScale);
  const r = analyzePinch(ex, ex.pincer.arms, four, 50, { loadKg: 15, placement: four.params });
  assert.ok(r.maxBlockKg > 15);
});

test("3D hands: each muscle path splits into belly and tendon at the model's tendon length; the long finger flexors are tendon in the hand", async () => {
  const { splitPath, handScene3d } = await import("../js/handfig3d.js");
  const len = (p) => p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i][0], q[1] - p[i][1], q[2] - p[i][2]), 0);
  const [b, t] = splitPath([[0, 0, 0], [0.1, 0, 0], [0.3, 0, 0]], 0.25);
  close(len(t), 0.25, 1e-9); close(len(b), 0.05, 1e-9);
  assert.deepEqual(splitPath([[0, 0, 0], [0.1, 0, 0]], 0.5), [[], [[0, 0, 0], [0.1, 0, 0]]]);
  for (const file of ["data/opensim/arms-hand.json", ex.handModel.data]) {
    const hand = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url)));
    const P = Object.values(hand.postures)[0];
    assert.ok(P.muscles.FDPM.tendon > 0.2 && P.muscles.LUMM.tendon < 0.01, file);
    // The deep flexor: tendon from the wrist on (the hand frame's x: towards the fingers).
    const [belly] = splitPath(P.muscles.FDPM.path, P.muscles.FDPM.tendon);
    assert.ok(belly.every((q) => q[0] < P.joints.wrist[0]), file);
    const prims = handScene3d(P, () => 0.5);
    assert.ok(prims.some((p) => p.cls === "tendon-on tendon-fdp") && prims.some((p) => p.cls === "muscle-on"));
    assert.ok(prims.filter((p) => p.bone).every((p) => /back/.test(p.cls))); // see-through: the far side shows
  }
});

test("2D figure data: the four-finger grip says how the fingers meet the face and where the thumb presses; the tip pinch has pads only", () => {
  const opts = { loadKg: 10, placement: { level: "whole" } };
  const narrow = analyzePinch(ex, ex.pincer.arms, v("four-fingers"), 30, opts);
  const wide = analyzePinch(ex, ex.pincer.arms, v("four-fingers"), 60, opts);
  assert.equal(narrow.face.contact, "mcp"); // the whole finger on the face: the block's top edge at the knuckle
  assert.equal(wide.face.contact, "pip"); // bent at the middle joint: the top edge there
  for (const r of [narrow, wide]) assert.ok(r.face.thumbHeight > 0 && r.face.thumbHeight < 0.08, `${r.face.thumbHeight}`); // the thumb pad above the finger pad (5–60 mm in the ARMS postures)
  const tip = analyzePinch(ex, ex.pincer.arms, v("two-fingers"), 50, opts);
  assert.deepEqual(tip.face, { contact: null, thumbHeight: 0 });
});

test("four fingers: the largest block changes gradually with the width, at ordinary friction (no jump between searched postures)", () => {
  const T = v("four-fingers").pincer.whole;
  T.mu.forEach((mu, i) => {
    if (mu > 0.9) return; // above, the fingertips alone (80 mm) reach their limit first
    const block = T[4].max.map((rows) => rows[i][0][0]); // the same friction on both faces
    for (let k = 1; k < block.length; k++) assert.ok(Math.abs(block[k] / block[k - 1] - 1) < 0.04, `μ ${mu}: ${T.widths[k - 1]} → ${T.widths[k]} mm`);
  });
});

test("four fingers: the long thumb muscles keep their set factor, the small ones match the measured squeeze on average at the two calibration widths", async () => {
  const { maxStraightSqueeze, pinchVariant } = await import("../js/pinchlift.js");
  const four = v("four-fingers"), s = four.pincer.whole.thumbScale;
  assert.equal(s.extrinsic, four.pincer.thumbLong);
  const [a, b] = ex.pinch.calibrationMm.map((mm) => maxStraightSqueeze(pinchVariant(ex, four), four.pincer.arms, mm, s, 12));
  close(Math.sqrt(a * b), ex.pinch.capacity, 2);
  assert.ok(Math.abs(a / b - 1) < 0.2, `${a} / ${b}`); // Huang et al.: no significant difference
});

test("hanging block: the hand is only turned and shifted (a right hand stays one), the faces upright, the forces add up", async () => {
  const { blockAxes, hangFrame, pinchScene3d } = await import("../js/handfig3d.js");
  const four = v("four-fingers"), fingers = ["index", "middle", "ring", "little"];
  for (const [file, f] of [[four.pincer.handData, fingers], [ex.handModel.data, ["index", "middle"]]]) {
    const hand = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url)));
    for (const [key, P] of Object.entries(hand.postures)) {
      const to = hangFrame(blockAxes(P, f), +key.slice(1)), [o, x, y, z] = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]].map(to), d = (p) => [p.x - o.x, p.y - o.y, p.z - o.z];
      const [a, b, c] = [x, y, z].map(d);
      close(a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]), 1, 1e-4);
    }
    const vv = v(f.length > 2 ? "four-fingers" : "two-fingers"), r = analyzePinch(ex, ex.pincer.arms, vv, 60, { loadKg: 15, placement: vv.params });
    const prims = pinchScene3d(hand.postures.w60, 60, f, r, () => 0), block = prims.filter((p) => p.block).flatMap((p) => p.pts);
    close(Math.max(...block.map((p) => p.x)), 0.03, 1e-6); close(Math.min(...block.map((p) => p.x)), -0.03, 1e-6);
    const up = prims.filter((p) => p.arrow === "friction").reduce((t, p) => t + p.b.y - p.a.y, 0), down = prims.find((p) => /^weight/.test(p.label ?? ""));
    close(up, down.a.y - down.b.y, 1e-6);
  }
});

test("two fingers: the thumb lies opposite the two pads at every width, with the four-finger grip's thumb; the largest block hardly changes with the width", () => {
  const two = v("two-fingers"), data = two.pincer.arms;
  assert.deepEqual(two.pincer.thumbFactors, v("four-fingers").pincer.whole.thumbScale);
  assert.deepEqual(two.pincer.whole.thumbScale, two.pincer.thumbFactors);
  assert.deepEqual(Object.values(data.widths), [20, 30, 40, 50, 60, 70, 80, 90]);
  const hand = JSON.parse(readFileSync(new URL(`../${two.pincer.handData}`, import.meta.url)));
  for (const [k, mm] of Object.entries(data.widths)) {
    const b = data.thumbBase[k], p = data.postures[k].pose;
    assert.ok(Math.abs(b.gapMm - mm) < 0.6 && Math.abs(b.alongFaceMm) <= 6.5 && b.sideMm >= -20.5 && b.sideMm <= b.middleMm, `${k} ${JSON.stringify(b)}`);
    for (const [table, c] of [[two.pincer.index.mcp, "2mcp_flexion"], [two.pincer.index.pip, "2pm_flexion"], [two.pincer.index.dip, "2md_flexion"], [two.pincer.thumb.mcp, "mp_flexion"], [two.pincer.thumb.ip, "ip_flexion"]]) close(table.find((q) => q[0] === mm)[1], p[c], 0.06);
    // The same from the drawn hand: pad to pad, the line runs across the block, not along the row of fingers.
    const pad = (id) => { const [a, c] = hand.postures[k].joints[id].slice(-2); return a.map((x, i) => x + 0.6 * (c[i] - x)); };
    const [t, i, m] = ["thumb", "index", "middle"].map(pad), sub = (a, c) => a.map((x, n) => x - c[n]), dot = (a, c) => a.reduce((s, x, n) => s + x * c[n], 0);
    const row = sub(m, i), along = dot(sub(t, i), row) / dot(row, row);
    assert.ok(along > -1.7 && along < 1.1, `${k}: the thumb sits ${along} of the way from the index to the middle finger`);
  }
  const T = two.pincer.whole, i = T.mu.indexOf(0.6), block = T[2].max.map((rows) => rows[i][0][0]);
  assert.ok(Math.max(...block) / Math.min(...block) < 1.06, block.join(" "));
});

test("both grips: the thumb presses with its pad (it faces the block within 35° and its last segment lies along the face), not with its tip or side", () => {
  for (const x of [v("four-fingers"), v("two-fingers")]) {
    assert.deepEqual(x.pincer.arms.thumbTurn, { base: 30, mp: 20 }); // the thumb turned about its own length (tools/arms_thumb.py)
    const hand = JSON.parse(readFileSync(new URL(`../${x.pincer.handData}`, import.meta.url)));
    for (const [k, b] of Object.entries(x.pincer.arms.thumbBase)) {
      assert.ok(b.padOffDeg <= 35.1, `${x.id} ${k}: the pad faces ${b.padOffDeg}° away from the block`);
      const P = hand.postures[k], [a, c] = P.joints.thumb.slice(-2), d = c.map((q, i) => q - a[i]);
      const into = -Math.asin(d.reduce((s, q, i) => s + q * P.face.n[i], 0) / Math.hypot(...d)) * 180 / Math.PI;
      assert.ok(Math.abs(into) <= 32, `${x.id} ${k}: the last thumb segment tilts ${into}° into the face`);
    }
  }
});

test("four fingers, drawn hand: the thumb lies opposite the middle of the fingers, along them, pad on the face, and hardly changes with the width", () => {
  const hand = JSON.parse(readFileSync(new URL(`../${v("four-fingers").pincer.handData}`, import.meta.url)));
  const sub = (a, b) => a.map((x, i) => x - b[i]), dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0), unit = (a) => a.map((x) => x / Math.hypot(...a));
  const bends = [];
  for (const [k, P] of Object.entries(hand.postures)) {
    const pad = (id) => { const [a, b] = P.joints[id].slice(-2); return a.map((x, i) => x + 0.6 * (b[i] - x)); };
    const row = sub(pad("little"), pad("index")), at = dot(sub(pad("thumb"), pad("index")), row) / dot(row, row);
    assert.ok(at > 0.15 && at < 0.6, `${k}: ${at} of the way from the index to the little finger's pad`); // the middle finger's is at about a third
    const [, b, c, d] = P.joints.thumb, dir = unit(sub(d, c)), n = P.face.n, up = P.face.up, side = [n[1] * up[2] - n[2] * up[1], n[2] * up[0] - n[0] * up[2], n[0] * up[1] - n[1] * up[0]];
    const splay = Math.atan2(dot(dir, side), -dot(dir, up)) * 180 / Math.PI, into = Math.asin(dot(dir, n)) * 180 / Math.PI;
    assert.ok(Math.abs(splay) <= 12, `${k}: the thumb runs ${splay}° off the fingers' direction`);
    assert.ok(Math.abs(into) <= 20, `${k}: the thumb tilts ${into}° against the face`);
    bends.push(Math.acos(Math.min(1, dot(unit(sub(c, b)), dir))) * 180 / Math.PI);
  }
  assert.ok(Math.max(...bends) <= 25, bends.join(" ")); // the end joint stays nearly straight
});

test("pinch hands: tendons beside the finger and thumb bones are drawn inside the skin; only the drawing moves them", async () => {
  const { insideSkin } = await import("../js/handfig3d.js");
  const J = { index: [[0, 0, 0], [1, 0, 0], [1.04, 0, 0], [1.07, 0, 0], [1.09, 0, 0]], thumb: [[0, 1, 0], [0, 1.04, 0], [0, 1.07, 0], [0, 1.1, 0]] };
  J.middle = J.ring = J.little = J.index;
  const [near, far, palm] = insideSkin([[1.02, 0.004, 0], [1.02, 0.013, 0], [0.5, 0.013, 0]], J);
  assert.deepEqual(near, [1.02, 0.004, 0]); assert.deepEqual(palm, [0.5, 0.013, 0]);
  close(far[0], 1.02); close(far[1], 0.0065); // straight towards the bone, by hand
  for (const x of [v("four-fingers"), v("two-fingers")]) for (const [k, P] of Object.entries(JSON.parse(readFileSync(new URL(`../${x.pincer.handData}`, import.meta.url))).postures)) {
    const [, a, b] = P.joints.thumb, u = b.map((q, i) => q - a[i]), L2 = u.reduce((s, q) => s + q * q, 0);
    for (const p of insideSkin(P.muscles.FPL.path, P.joints)) { // the long thumb flexor beside the proximal phalanx
      const t = p.reduce((s, q, i) => s + (q - a[i]) * u[i], 0) / L2;
      if (t > 0 && t < 1) assert.ok(Math.hypot(...p.map((q, i) => q - a[i] - t * u[i])) < 0.009, `${x.id} ${k}`);
    }
  }
});

test("four fingers: above 75 mm the little finger can't reach the face, so it carries nothing and three fingers hold the block", () => {
  const four = v("four-fingers"), at = (mm, n = 1) => analyzePinch(ex, ex.pincer.arms, four, mm, { loadKg: 10, placement: { ...four.params, n } });
  const wide = at(80), narrow = at(70);
  assert.equal(wide.touching, 3); assert.equal(narrow.touching, 4);
  assert.equal(wide.shares.little, 0); assert.ok(narrow.shares.little > 0);
  close(wide.shares.index + wide.shares.middle + wide.shares.ring, 1, 1e-9);
  close(wide.friction.thumb + wide.friction.fingers, 98.1, 2e-3); // the weight, by hand
  for (const n of ["FDP_little", "FDS_little", "EXT_little"]) assert.equal(wide.act[n], 0, n);
  close(at(80, 0.8).minSqueezeN, squeezeFor(98.1, { mu: four.params.mu, n: 0.8, fingers: 3 })); // friction shared by three patches
  // The drawn hand is newer than the force model's posture: in it all four pads lie below the top edge at every width.
  const hand = JSON.parse(readFileSync(new URL(`../${four.pincer.handData}`, import.meta.url)));
  for (const [k, P] of Object.entries(hand.postures)) {
    const f = P.face, [a, b] = P.joints.little.slice(-2), h = a.reduce((s, x, i) => s + (x + 0.6 * (b[i] - x) - f.point[i]) * f.up[i], 0);
    assert.ok(h < f.top, `${k}: ${h} against ${f.top}`);
  }
});

test("tables: more friction never holds less (the solver doesn't lose its way)", () => {
  for (const T of [ex.pincer.whole, ...ex.variants.map((x) => x.pincer.whole)]) for (const k of [4, 2].filter((n) => T[n])) {
    T.widths.forEach((mm, i) => T[k].ratio.forEach((q, l) => T.mu.forEach((mu, j) => {
      if (j) assert.ok(T[k].max[i][j][l][0] >= 0.95 * T[k].max[i][j - 1][l][0], `${k} fingers, ${mm} mm, μ ${mu} (× ${q}): ${T[k].max[i][j - 1][l][0]} → ${T[k].max[i][j][l][0]} N`);
    })));
  }
});

test("flat view: both digits' pads on the faces at every width, the hand moves without jumps, the block never cuts into the index finger", async () => {
  const { pinchLayout } = await import("../js/pinchfig.js");
  const four = v("four-fingers"), read = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url))).postures;
  for (const [variant, postures, eps] of [[four, read(four.pincer.handData), 0.003], [v("two-fingers"), read(ex.handModel.data), 0.003]]) {
    const [lo, hi] = variant.angleRange ?? ex.angleRange;
    let last = null;
    for (let mm = lo; mm <= hi; mm++) {
      const Q = pinchLayout(analyzePinch(ex, ex.pincer.arms, variant, mm, { loadKg: 15, placement: variant.params }), postures), J = Q.joints;
      const pad = (d) => ({ x: d.at(-2).x + 0.6 * (d.at(-1).x - d.at(-2).x), y: d.at(-2).y + 0.6 * (d.at(-1).y - d.at(-2).y) });
      close(pad(J.index).x, -mm / 2000 - 0.008, eps); close(pad(J.thumb).x, mm / 2000 + 0.008, eps);
      close(pad(J.thumb).y, Q.press, 0.006);
      assert.ok(Q.top > Math.max(pad(J.index).y, Q.press) && Q.bottom < Math.min(0, Q.press), `${variant.id} ${mm}`);
      for (let i = 1; i < 5; i++) { // the finger's bone stays outside the face as far up as the block reaches
        const [p, q] = [J.index[i], J.index[i - 1]];
        for (let t = 0; t <= 1; t += 0.1) { const at = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }; if (at.y < Q.top - 0.001) assert.ok(at.x < -mm / 2000 - 0.002, `${variant.id} ${mm} mm`); }
      }
      const side = (p, a, b) => Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
      for (let i = 1; i < 5; i++) for (let j = 1; j < 4; j++) { // thumb and finger never cross
        const [a, b, c, d] = [J.index[i - 1], J.index[i], J.thumb[j - 1], J.thumb[j]];
        assert.ok(side(a, c, d) === side(b, c, d) || side(c, a, b) === side(d, a, b), `${variant.id} ${mm} mm: the bones cross`);
      }
      const now = [...J.index, ...J.thumb, J.wrist, ...["FPL", "ADPo", "1stDI_MC1", "OPP"].flatMap((n) => Q.muscle(n) ?? [])];
      if (last?.length === now.length) now.forEach((p, i) => assert.ok(Math.hypot(p.x - last[i].x, p.y - last[i].y) < 0.013, `${variant.id} ${mm} mm: point ${i} jumps ${Math.hypot(p.x - last[i].x, p.y - last[i].y)}`));
      last = now;
    }
  }
});
