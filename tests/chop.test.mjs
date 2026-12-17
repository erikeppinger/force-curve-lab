// The axe chop (solver "chop" = chop3d in js/multijoint3d.js; x forward, y up, z the right side,
// the cable from the left): hand-computable checks of the twist, the gym-ball wrap, the standing
// hips, the lower back's moments and the diagonal chops' shoulders.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeMulti } from "../js/multijoint.js";
import { G } from "../js/physics.js";
import { muscleActivation } from "../js/muscles.js";

const body = JSON.parse(readFileSync(new URL("../data/body.json", import.meta.url)));
const ex = JSON.parse(readFileSync(new URL("../data/exercises/axe-chop.json", import.meta.url)));
const variant = (id) => ex.variants.find((v) => v.id === id);
const run = (id, x, extra = {}) => analyzeMulti(ex, variant(id), x, { loadKg: 10, bodyMassKg: 75, body, ...extra });
const J = (r) => Object.fromEntries(r.joints.map((j) => [j.id, j]));
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);
// Horizontal distance from the vertical through (px, pz) to the line through a and b, seen from above.
const fromAbove = (px, pz, a, b) => { const dx = b.x - a.x, dz = b.z - a.z; return Math.abs(dx * (a.z - pz) - dz * (a.x - px)) / Math.hypot(dx, dz); };

test("axe chop, straight arms with a level cable: twist = cable force × its line's distance from the spine (seen from above)", () => {
  for (const x of [-45, 0, 30]) {
    const r = run("seated-arms", x);
    close(r.hand.y, r.anchor.y, 1e-12, "level cable");
    close(J(r).rotation.torque, 10 * G * fromAbove(0, 0, r.hand, r.anchor), 1e-9, `twist at ${x}°`);
    assert.ok(J(r).rotation.torque > 0, "resists the turn away from the cable");
  }
  // Turned towards the cable the arms point more along it: a smaller twist than facing forward.
  assert.ok(J(run("seated-arms", -45)).rotation.torque < J(run("seated-arms", 0)).rotation.torque);
});

test("axe chop, gym ball: the cable touches the ball (one radius from its centre) and the twist is the force × its line's distance from the spine", () => {
  for (const ball of ["0.55", "0.65", "0.75"]) for (const x of [-45, 0, 30]) {
    const r = run("seated-ball", x, { placement: { ball } });
    close(fromAbove(r.ball.C.x, r.ball.C.z, r.pull.at, r.anchor), Number(ball) / 2, 1e-9, `tangent, ball ${ball} at ${x}°`);
    close(J(r).rotation.torque, 10 * G * fromAbove(0, 0, r.pull.at, r.anchor), 1e-9, `twist, ball ${ball} at ${x}°`);
    // It runs round the ball's outer side: the line passes beyond the ball's centre, not between it and the spine.
    const parallelThroughC = { x: r.ball.C.x + r.anchor.x - r.pull.at.x, z: r.ball.C.z + r.anchor.z - r.pull.at.z };
    assert.ok(fromAbove(0, 0, r.pull.at, r.anchor) > fromAbove(0, 0, r.ball.C, parallelThroughC), `outer side, ball ${ball} at ${x}°`);
  }
});

test("axe chop: the gym ball makes the twist more even through the turn than straight arms", () => {
  const spread = (id) => { const t = [-45, -30, -15, 0, 15, 30, 45].map((x) => J(run(id, x)).rotation.torque); return Math.min(...t) / Math.max(...t); };
  assert.ok(spread("seated-ball") > spread("seated-arms") + 0.05, `${spread("seated-ball")} vs ${spread("seated-arms")}`);
});

test("axe chop: seated, no hips row and the trunk turns it all; standing, the hips carry the whole twist and take 58% of the turn", () => {
  const seated = J(run("seated-arms", 30));
  assert.equal(seated.hips, undefined);
  assert.equal(seated.rotation.angle, 30);
  for (const id of ["standing-horizontal", "high-to-low", "low-to-high"]) {
    const j = J(run(id, 40));
    close(j.hips.torque, j.rotation.torque, 1e-12, `${id}: same twist through the hips`);
    close(j.hips.angle, 0.58 * 40, 1e-9, `${id}: pelvis turn`);
    close(j.rotation.angle, 0.42 * 40, 1e-9, `${id}: trunk turn`);
  }
  const m = muscleActivation(ex, variant("seated-ball"), run("seated-ball", 0), 0).find((q) => q.id === "hip-rotators");
  assert.equal(m.value, 0);
});

test("axe chop: twist, side-bend and front–back make up the cable's whole moment about L5/S1; level, the bend is the pull × hand height", () => {
  for (const [id, x] of [["seated-arms", -30], ["seated-ball", 20], ["standing-horizontal", 50], ["high-to-low", -40], ["low-to-high", 35]]) {
    const r = run(id, x), j = J(r), l5 = j.sidebend.at, a = r.pull.at, f = r.pull.f;
    const rr = { x: a.x - l5.x, y: a.y - l5.y, z: a.z - l5.z };
    const M = Math.hypot(rr.y * f.z - rr.z * f.y, rr.z * f.x - rr.x * f.z, rr.x * f.y - rr.y * f.x);
    close(Math.hypot(j.rotation.torque, j.sidebend.torque, j.flexion.torque), M, 1e-9, `${id} at ${x}°`);
    if (!variant(id).params.lift) close(Math.hypot(j.sidebend.torque, j.flexion.torque), 10 * G * (a.y - l5.y), 1e-9, `${id}: level pull × height`);
  }
  // Level: turned towards the cable it pulls the hands forward (the back extensors hold); turned away, back.
  assert.ok(J(run("seated-arms", -40)).flexion.torque > 0);
  assert.ok(J(run("seated-arms", 40)).flexion.torque < 0);
});

test("axe chop, diagonal: high-to-low runs the hands from high to low, the shoulders' extensors hold the arms down and the trunk is tipped back; low-to-high the reverse", () => {
  const L = body.lengths, shoulderY = L.ankleHeight + L.shank + L.thigh + L.trunk;
  const [lo, hi] = variant("high-to-low").angleRange;
  const h0 = run("high-to-low", lo).hand.y, h1 = run("high-to-low", hi).hand.y;
  assert.ok(h0 > shoulderY + 0.3 && h1 < shoulderY - 0.4, `high-to-low hands ${h0} → ${h1}`);
  const l0 = run("low-to-high", lo).hand.y, l1 = run("low-to-high", hi).hand.y;
  assert.ok(l0 < shoulderY - 0.4 && l1 > shoulderY + 0.3, `low-to-high hands ${l0} → ${l1}`);
  // Through the middle of the turn. At the very ends the arms point nearly along the cable, or past
  // it (40° up while the cable rises about 11° to a 2.1 m pulley), and the small moment can flip.
  for (const x of [-30, -15, 0, 15, 30]) {
    assert.ok(J(run("high-to-low", x)).shoulders.torque > 0, `high-to-low ${x}°: the cable lifts the arms`);
    assert.ok(J(run("low-to-high", x)).shoulders.torque < 0, `low-to-high ${x}°: the cable pulls them down`);
  }
  // Mid-turn, arms in front: an upward pull tips the trunk back (negative), a downward one forward.
  assert.ok(J(run("high-to-low", 0)).flexion.torque < 0);
  assert.ok(J(run("low-to-high", 0)).flexion.torque > 0);
  // The lats work only in the high-to-low chop, the front deltoids only in the low-to-high one.
  const act = (id, x) => Object.fromEntries(muscleActivation(ex, variant(id), run(id, x), x).map((m) => [m.id, m.value]));
  assert.ok(act("high-to-low", 0).latissimus > 0 && act("high-to-low", 0)["anterior-deltoid"] === 0);
  assert.ok(act("low-to-high", 0)["anterior-deltoid"] > 0 && act("low-to-high", 0).latissimus === 0);
});

test("axe chop: the trunk's twisting strength falls as it turns the way it twists (Torén & Öberg)", () => {
  const cap = (x) => J(run("seated-arms", x)).rotation.capacity;
  close(cap(0), 105, 1e-9);
  assert.ok(cap(-30) > cap(0) && cap(0) > cap(30));
});

test("axe chop, gym ball: the drawn wrap runs from where the cable touches the ball to the right hand, round the side away from the chest", () => {
  for (const x of [-45, -40, 0, 40, 45]) {
    const r = run("seated-ball", x), { C, r: rad } = r.ball;
    const wrap = r.scene.filter((p) => p.kind === "line" && p.cls === "cable" && p.b !== r.anchor);
    assert.equal(wrap.length, 12);
    close(Math.hypot(wrap[0].a.x - r.pull.at.x, wrap[0].a.z - r.pull.at.z), 0, 1e-12, `${x}°: starts where the cable touches the ball`);
    close(Math.hypot(wrap.at(-1).b.x - r.hand.x, wrap.at(-1).b.z - r.hand.z), 0, 1e-9, `${x}°: ends at the right hand`);
    const l = Math.hypot(C.x, C.z), chestSide = { x: C.x - (C.x / l) * rad, z: C.z - (C.z / l) * rad };
    for (const p of wrap) {
      close(Math.hypot(p.b.x - C.x, p.b.z - C.z), rad, 1e-9, `${x}°: on the ball`);
      assert.ok(Math.hypot(p.b.x - chestSide.x, p.b.z - chestSide.z) > rad * 0.5, `${x}°: avoids the chest side`);
    }
  }
});

test("axe chop, 3D drawing: the lumbar model's own twist plus the rib cage's turn make the trunk's turn, and its right side turns back on a right turn", async () => {
  const { trunkScene3d } = await import("../js/trunk3d.js");
  const lumbar = JSON.parse(readFileSync(new URL("../data/opensim/lumbar-muscles.json", import.meta.url)));
  const exL = { ...ex, lumbarModel: { ...ex.lumbarModel, data: lumbar } };
  const runL = (id, x) => analyzeMulti(exL, exL.variants.find((v) => v.id === id), x, { loadKg: 10, bodyMassKg: 75, body });
  const yawOf = (deg) => { const t = lumbar.twisted, k = t.findIndex((p) => p.deg >= deg); return k > 0 ? t[k - 1].torsoYaw + ((t[k].torsoYaw - t[k - 1].torsoYaw) * (deg - t[k - 1].deg)) / (t[k].deg - t[k - 1].deg) : t[0].torsoYaw; };
  for (const [id, x] of [["seated-arms", -45], ["seated-arms", 20], ["standing-horizontal", 60], ["high-to-low", -30]]) {
    const r = runL(id, x), turn = J(r).rotation.angle;
    close(yawOf(r.lumbarPlace.twist) + r.lumbarPlace.ribYaw, turn, 1e-9, `${id} at ${x}°`);
  }
  // The right external oblique's rib end moves back (−x) as the trunk turns right.
  const ribX = (x) => {
    const r = runL("seated-arms", x), act = muscleActivation(exL, variant("seated-arms"), r, x);
    const l5 = J(r).sidebend.at;
    const pts = trunkScene3d(lumbar, exL, act, r.lumbarPlace).filter((p) => p.kind === "line" && /^External oblique \(right\)/.test(p.title ?? "")).flatMap((p) => [p.a, p.b]).filter((p) => p.y > l5.y + 0.18);
    return pts.reduce((s, p) => s + p.x, 0) / pts.length;
  };
  assert.ok(ribX(40) < ribX(0) - 0.03, `${ribX(0)} → ${ribX(40)}`);
});

test("axe chop, 3D drawing: the left limbs' own frames follow the drawn left arm and leg (the body turns over planted feet)", () => {
  const L = body.lengths;
  for (const [id, x] of [["seated-ball", 40], ["standing-horizontal", -50], ["low-to-high", 60]]) {
    const r = run(id, x), fl = r.framesLeft, f = r.frames;
    const len = (s) => Math.hypot(s.to.x - s.from.x, s.to.y - s.from.y, s.to.z - s.from.z);
    close(len(fl.upperArm), L.upperArm, 1e-9, `${id}: left upper arm`);
    assert.ok(Math.abs(len(fl.forearm) - L.forearm) < 0.006, `${id}: left forearm ${len(fl.forearm)}`);
    // The left limbs are on the left: shoulder, hip and foot at negative z relative to the right ones' mirror.
    assert.ok(fl.upperArm.from.z < f.upperArm.from.z && fl.thigh.from.z < f.thigh.from.z && fl.foot.from.z < 0, `${id}: left side`);
    // Each drawn leg line starts at its frame's hip.
    const legL = r.scene.find((p) => p.part === "legL");
    close(Math.hypot(legL.a.x - fl.thigh.from.x, legL.a.z - fl.thigh.from.z), 0, 1e-12, `${id}: left hip`);
  }
});
