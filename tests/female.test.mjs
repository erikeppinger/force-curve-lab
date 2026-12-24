// The shared female body (data/body.json `female`, js/physics.js femaleVersion / bodyWithSex).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyze, withSex, femaleShare, femaleCurveShape, reshapeCurve, bodyWithSex, limbWeights, interp } from "../js/physics.js";
import { analyzeMulti, proportionedBody } from "../js/multijoint.js";

const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
const ids = [...main.match(/const EXERCISES = \[([^\]]*)\]/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const load = (id) => JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url)));
const body = JSON.parse(readFileSync(new URL("../data/body.json", import.meta.url)));
const female = body.female;
const close = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg ?? ""} ${a} vs ${b}`);

test("female body: every exercise has a female version, and every peak found its share", () => {
  for (const id of ids) {
    const base = load(id), ex = withSex(base, "female", female);
    assert.equal(ex.sex, "female", id);
    if (base.sexes?.female) continue; // the hip exercises' own female model
    assert.equal(ex.defaults.bodyMassKg, female.bodyMassKg, id);
    assert.ok(ex.femaleScale.length > 0, `${id}: nothing scaled`);
    for (const x of ex.femaleScale) {
      assert.ok(x.rule, `${id}: no share for "${x.action}"`);
      assert.ok(x.rule.ratio > 0.4 && x.rule.ratio < 0.8, `${id}: ${x.action} ${x.rule.ratio}`);
      assert.ok(x.rule.source && x.rule.note, `${id}: ${x.action} has no note or source`);
    }
    // The catalog entry itself is untouched.
    assert.deepEqual(base, load(id), id);
  }
});

test("female body: peaks are the men's × the share (hand-checked cases)", () => {
  const curl = withSex(load("biceps-curl"), "female", female);
  assert.equal(curl.defaults.peakTorqueNm, Math.round(65 * 0.52)); // Harbo et al.: elbow flexion 26.5 / 50.9 Nm
  const wrist = withSex(load("reverse-wrist-curl"), "female", female);
  assert.equal(wrist.defaults.peakTorqueNm, Math.round(6.5 * 0.53 * 10) / 10); // small torques keep a decimal
  const bench = withSex(load("bench-press"), "female", female);
  const elbow = bench.joints.find((j) => j.id === "elbow");
  assert.equal(elbow.peakTorqueNm, Math.round(80 * 0.58)); // elbow extension
  assert.equal(elbow.negative.peakTorqueNm, Math.round(80 * 0.52)); // the other direction: elbow flexion
  assert.equal(bench.joints.find((j) => j.id === "shoulder-h").peakTorqueNm, Math.round(92 * 0.55)); // horizontal adduction (Kritzer et al.)
  // Order of the rules: the hip's rotation before the shoulder's, horizontal before plain abduction.
  assert.equal(femaleShare("Hip external rotation", female).ratio, 0.74); // Danneskiold-Samsøe et al.: 36.6 / 49.7 Nm
  assert.equal(femaleShare("Hip internal rotation", female).ratio, 0.56); // 40.6 / 72.7 Nm
  assert.equal(femaleShare("Hip rotation, one in and one out", female).ratio, 0.65); // their mean
  assert.equal(femaleShare("Trunk rotation", female).ratio, 0.72); // Pan et al.: (34.1 + 35.2) / (47.7 + 49.2) Nm
  assert.equal(femaleShare("Trunk side-bend", female).ratio, 0.71); // (49.5 + 46.2) / (71.3 + 63.2) Nm
  assert.equal(femaleShare("Side-bend towards the arm", female).ratio, 0.71);
  assert.equal(femaleShare("Trunk flexion", female).ratio, 0.66);
  assert.equal(femaleShare("External rotation", female).ratio, 0.6);
  assert.equal(femaleShare("Horizontal abduction", female).ratio, 0.51);
  // Edge and pinch lifts: strength starts as a percentage of the men's.
  assert.equal(withSex(load("edge-lift"), "female", female).defaults.strengthPct, 70); // measured on edges (González-Martín, Berta)
  assert.equal(withSex(load("pinch-lift"), "female", female).defaults.strengthPct, 69); // three-point pinch norms, mean of four studies
  // The hip exercises keep their own female block (its measured peak).
  assert.equal(withSex(load("hip-abduction"), "female", female).defaults.peakTorqueNm, 104);
  // The male body is the exercise as written.
  const ex = load("squat");
  assert.equal(withSex(ex, "male", female), ex);
});

test("female body: de Leva's masses add up to the whole body, as the men's do", () => {
  for (const m of [body.mass, female.mass]) close(2 * (m.foot + m.shank + m.thigh + m.upperArm + m.forearmHand) + m.headTrunk, 1, 0.002);
  const t = female.trunkParts;
  close(t.head + t.upperTrunk + t.middleTrunk + t.lowerTrunk, female.mass.headTrunk, 0.0005, "trunk parts");
});

test("female body: the single-joint length factors are the typical woman's proportions preset", () => {
  const w = body.proportions.presets.find((x) => x.id === female.proportions);
  const L0 = body.lengths, L = proportionedBody(body, w).lengths;
  const k = female.lengthScale;
  close(k.height, w.height / body.proportions.referenceHeightCm, 0.0005, "height");
  close(k.thigh, L.thigh / L0.thigh, 0.0005, "thigh");
  close(k.shank, L.shank / L0.shank, 0.0005, "shank");
  close(k.trunk, L.trunk / L0.trunk, 0.0005, "trunk");
  close(k.arm, L.upperArm / L0.upperArm, 0.0005, "arm");
});

test("female body: single-joint segments get de Leva's female masses and scaled lengths; limb weight = m·g·r", () => {
  for (const id of ids) {
    const base = load(id);
    if (base.model || base.sexes?.female || !base.segments?.massFractions) continue;
    const ex = withSex(base, "female", female);
    assert.notDeepEqual(ex.segments.massFractions, base.segments.massFractions, `${id}: masses not swapped`);
    assert.ok(ex.segments.proximal < base.segments.proximal && ex.segments.distal < base.segments.distal, `${id}: lengths not scaled`);
  }
  // Biceps curl, upper arm hanging, forearm horizontal: forearm + hand weight acts at 0.544 of the scaled forearm.
  const ex = withSex(load("biceps-curl"), "female", female);
  const [w] = limbWeights(ex, ex.variants[0], { base: { x: 0, y: 0 }, mid: { x: 0, y: -0.3 }, tip: { x: ex.segments.distal, y: -0.3 } }, 60);
  close(-w.f.y, 0.0194 * 60 * 9.81, 1e-9, "forearm + hand weight");
  close(w.at.x, 0.544 * 0.33 * female.lengthScale.arm, 1e-9, "its centre of mass");
});

test("female body: the multi-joint lifts run on the female body; its holding norms are women's", () => {
  const fb = bodyWithSex(body, "female");
  assert.equal(fb.holdingStrength.grip.kgPerHand, 31);
  assert.equal(fb.holdingStrength["lower-back"].nm, 181);
  assert.equal(bodyWithSex(body, "male"), body);
  const w = body.proportions.presets.find((x) => x.id === female.proportions);
  const b = proportionedBody(fb, w);
  for (const id of ["squat", "deadlift", "bench-press", "pull-up", "plank"]) {
    const m = load(id), f = withSex(m, "female", female), v = f.variants.find((x) => x.id === f.defaults.variant) ?? f.variants[0];
    const r = analyzeMulti(f, v, f.defaults.angle ?? (f.angleRange?.[0] + f.angleRange?.[1]) / 2, { loadKg: f.defaults.loadKg, bodyMassKg: 60, body: b, placement: {} });
    for (const j of r.joints) assert.ok(Number.isFinite(j.torque) && (j.effort == null || Number.isFinite(j.effort)), `${id}: ${j.id}`);
  }
  // Same load, same relative strength: the female body works harder in the squat (lower strength, a bit lighter).
  const sq = load("squat"), v = sq.variants.find((x) => x.id === sq.defaults.variant);
  const at = (ex, bd, kg) => analyzeMulti(ex, v, 45, { loadKg: 40, bodyMassKg: kg, body: bd, placement: {} });
  const male = at(sq, body, 75), fem = at(withSex(sq, "female", female), b, 60);
  const knee = (r) => r.joints.find((j) => j.id === "knee").effort;
  assert.ok(knee(fem) > knee(male), `${knee(fem)} vs ${knee(male)}`);
});

test("female body: a single-joint analysis uses the scaled peak (hand-computable curl)", () => {
  const ex = withSex(load("biceps-curl"), "female", female);
  const v = ex.variants.find((x) => x.id === ex.defaults.variant);
  const r = analyze(ex, v, 90, { loadKg: 5, peakTorqueNm: ex.defaults.peakTorqueNm, bodyMassKg: 60 });
  assert.ok(r.effort > 0 && Number.isFinite(r.effort));
  const m = analyze(load("biceps-curl"), v, 90, { loadKg: 5, peakTorqueNm: 65, bodyMassKg: 75 });
  assert.ok(r.effort > m.effort, "same dumbbell is harder for the female default");
});

test("female body: the knee's curve shape (hand-checked leg extension, peak kept)", () => {
  const base = load("leg-extension"), ex = withSex(base, "female", female);
  const f = femaleCurveShape("Knee extension", female);
  assert.ok(f && f.source.includes("non-commercial use only"), "the female model's licence is stated");
  assert.equal(interp(f.points, 30), 1);
  // Men's 0.14 at 0° × 1.08; the peak (0.99 × 0.88 at 60°) scaled back to 0.99.
  const k = 0.99 / (0.99 * 0.88);
  close(ex.strengthCurve.points[0][1], 0.14 * 1.08 * k, 0.001, "0°");
  close(ex.strengthCurve.points[4][1], 0.99, 0.001, "60° (the peak)");
  assert.deepEqual(ex.strengthCurve.points.map((p) => p[0]), base.strengthCurve.points.map((p) => p[0]), "same measured angles");
  // Rises less steeply from a straight knee than the men's (Pincivero et al. 2004).
  assert.ok(ex.strengthCurve.points[1][1] > base.strengthCurve.points[1][1]);
  assert.equal(ex.femaleCurves.length, 1);
  assert.deepEqual(reshapeCurve([[0, 0.5], [60, 1]], [[0, 2], [60, 1]]), [[0, 1], [60, 1]]);
});

test("female body: every knee extension and flexion curve is reshaped, peak kept; nothing else", () => {
  let seen = 0;
  const peak = (pts) => Math.max(...pts.map((p) => p[1]));
  for (const id of ids) {
    const base = load(id);
    if (base.sexes?.female) { assert.ok(!withSex(base, "female", female).femaleCurves, id); continue; }
    const ex = withSex(base, "female", female);
    if (base.joints) base.joints.forEach((j, i) => {
      const k = ex.joints[i], knee = /^knee (extension|flexion)/i.test(j.action);
      if (!j.strength?.points) return;
      if (knee) { seen++; close(peak(k.strength.points), peak(j.strength.points), 0.001, `${id} ${j.name}`); assert.notDeepEqual(k.strength.points, j.strength.points, `${id} ${j.name}`); }
      else assert.deepEqual(k.strength.points, j.strength.points, `${id} ${j.name}`);
      if (j.negative && /^knee flexion/i.test(j.negative.action)) {
        assert.ok(k.negative.points, `${id}: the flexion side reshaped`);
        close(peak(k.negative.points), peak(j.negative.points ?? j.strength.points), 0.001, `${id} flexion`);
      } else if (j.negative) assert.deepEqual(k.negative.points, j.negative.points, `${id} ${j.name} other side`);
    });
    else if (base.strengthCurve && !/^knee/i.test(base.joint)) assert.deepEqual(ex.strengthCurve, base.strengthCurve, id);
  }
  assert.ok(seen >= 8, `multi-joint knees reshaped: ${seen}`);
});
