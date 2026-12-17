// Hip muscle model (js/hipmodel.js): straight-line moment arms from the OpenSim geometry, the
// static-optimisation split, and the 3D scene.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { abductionArm, momentArm, hipPosture, hipActivations, hipScene3d, activeFactor } from "../js/hipmodel.js";
import { analyze, limbWeights, withSex, G } from "../js/physics.js";
import { citedRefs } from "../js/numbers.js";
import { muscleActivation } from "../js/muscles.js";
import { scene3d } from "../js/view3d.js";

const json = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const geo = json("../data/opensim/hip-muscles.json");
const load = (id) => { const ex = json(`../data/exercises/${id}.json`); ex.hipModel.geometry = geo; return ex; };
const byId = (id) => geo.muscles.find((m) => m.id === id);

test("moment arm of a straight muscle matches the cross product", () => {
  // Pelvis point 10 cm above the hip, femur point 10 cm down and 5 cm out: the force along the
  // line, about the hip's front-to-back axis: |r × u| = |r_y u_z − r_z u_y| = 0.005 / 0.2062 m.
  const m = { fmax: 100, points: [{ frame: "pelvis", at: [0, 0.1, 0] }, { frame: "femur", at: [0, -0.1, 0.05] }] };
  assert.ok(Math.abs(abductionArm(m, {}) - 0.005 / Math.hypot(0.2, 0.05)) < 1e-5);
  // Straight in line with the flexion axis: no flexion moment.
  assert.ok(Math.abs(momentArm(m, {}, "flexion")) < 1e-6);
});

test("gluteus medius loses its abduction leverage as the hip bends (Dostal et al.'s direction)", () => {
  for (const id of ["glmed1", "glmed2", "glmed3"]) {
    const straight = abductionArm(byId(id), { flexion: 0 }, geo.wraps);
    const bent = abductionArm(byId(id), { flexion: 90 }, geo.wraps);
    assert.ok(straight > 0.035 && bent < 0.02 && bent < straight / 2, `${id}: ${straight} → ${bent}`);
  }
  // TFL and piriformis keep abducting with the hip bent 90°.
  for (const id of ["tfl", "piri"]) assert.ok(abductionArm(byId(id), { flexion: 90 }, geo.wraps) > 0.015, id);
  // Adductors adduct at both.
  for (const id of ["addlong", "addbrev", "addmagMid"]) for (const flexion of [0, 90]) assert.ok(abductionArm(byId(id), { flexion }, geo.wraps) < -0.02, `${id} @${flexion}`);
});

test("seated lean: the hip bend is 90° minus the lean", () => {
  const ex = load("hip-abduction");
  const seat = ex.variants.find((v) => v.id === "seated");
  assert.equal(hipPosture(seat, 20, { lean: 30 }).flexion, 60);
  assert.equal(hipPosture(seat, 20, { lean: -20 }).flexion, 110);
  assert.equal(hipPosture(ex.variants.find((v) => v.id === "cable"), 20, { lean: 30 }).flexion, 0);
});

test("static optimisation: the muscles produce the joint torque and balance the other hip moments", () => {
  for (const id of ["hip-abduction", "hip-adduction"]) {
    const ex = load(id);
    const sign = id === "hip-adduction" ? -1 : 1;
    for (const v of ex.variants) {
      const x = id === "hip-adduction" ? 10 : 20;
      const r = analyze(ex, v, x, { loadKg: v.defaultLoadKg, peakTorqueNm: ex.defaults.peakTorqueNm, bodyMassKg: 75, placement: v.params });
      assert.ok(r.effort < 0.9, `${id}/${v.id}: effort ${r.effort}`);
      const a = hipActivations(ex, v, r, geo);
      assert.ok(Object.values(a).every((y) => y >= 0 && y <= 1), v.id);
      // Moments the muscles make (scaled like the solver: all working-way capacity = the measured strength).
      const arm = (m, q) => m.fmax * activeFactor(m, r.hip, geo, Boolean(v.hip.kneeBent)) * momentArm(m, r.hip, q, geo.wraps);
      const total = geo.muscles.reduce((s, m) => s + Math.max(0, -sign * arm(m, "adduction")), 0);
      const made = (q) => geo.muscles.reduce((s, m) => s + a[m.id] * arm(m, q), 0) * (r.capacity / total);
      assert.ok(Math.abs(-sign * made("adduction") - r.jointTorque) < 0.01 * r.capacity, `${id}/${v.id}: ${made("adduction")} vs ${r.jointTorque}`);
      for (const q of v.hip.balance ? [] : ["flexion", "rotation"]) assert.ok(Math.abs(made(q)) < 0.01 * r.capacity, `${id}/${v.id}: ${q} ${made(q)}`);
    }
  }
});

test("seated abduction: leaning forward shifts work from the gluteus medius to the gluteus maximus", () => {
  const ex = load("hip-abduction");
  const v = ex.variants.find((x) => x.id === "seated");
  const at = (lean) => {
    const r = analyze(ex, v, 20, { loadKg: 10, peakTorqueNm: 110, bodyMassKg: 75, placement: { lean } });
    return Object.fromEntries(muscleActivation(ex, v, r, 20).map((m) => [m.id, m.value]));
  };
  const back = at(40), forward = at(-30);
  assert.ok(back["gluteus-medius"] > forward["gluteus-medius"] * 2, `${back["gluteus-medius"]} vs ${forward["gluteus-medius"]}`);
  assert.ok(forward["gluteus-maximus"] > forward["gluteus-medius"] && back["gluteus-medius"] > forward["gluteus-medius"]);
});

test("3D scene: finite points for every variant, lean and angle", () => {
  for (const id of ["hip-abduction", "hip-adduction"]) {
    const ex = load(id);
    for (const v of ex.variants) {
      for (const lean of [-30, 0, 45]) {
        for (const x of [ex.angleRange[0], 20, ex.angleRange[1]]) {
          const r = analyze(ex, v, x, { loadKg: 5, peakTorqueNm: 110, bodyMassKg: 75, placement: { lean } });
          const act = muscleActivation(ex, v, r, x);
          const prims = scene3d(ex, hipScene3d(ex, v, r, { geometry: geo, acts: act[0].parts, muscles: ex.muscles }), act);
          const pts = prims.flatMap((p) => (p.kind === "line" ? [p.a, p.b] : p.kind === "dot" ? [p.c] : p.pts));
          assert.ok(pts.every((p) => [p.x, p.y, p.z].every(Number.isFinite)), `${id}/${v.id} @${x} lean ${lean}`);
        }
      }
    }
  }
});

test("force–length factors: grid values at grid points, held at the edges, knee bend matters for the hamstrings", async () => {
  const { activeFactor } = await import("../js/hipmodel.js");
  const g = geo.forceGrid, m = byId("glmed2");
  assert.equal(activeFactor(m, { flexion: g.flexion[2], adduction: g.adduction[3] }, geo), m.active.knee0[2][3]);
  assert.equal(activeFactor(m, { flexion: 500, adduction: -500 }, geo), m.active.knee0.at(-1)[0]);
  const ham = byId("semimem");
  assert.ok(activeFactor(ham, { flexion: 90, adduction: 0 }, geo, true) > 3 * activeFactor(ham, { flexion: 90, adduction: 0 }, geo, false));
  for (const x of geo.muscles) for (const t of [x.active.knee0, x.active.knee90]) assert.ok(t.flat().every((v) => v >= 0 && v <= 1.5), x.id);
});

test("hip bent forward (standing abduction): the leg's weight in the tilted plane scales with cos(bend); the hip model gets the bend", async () => {
  const { readFileSync } = await import("node:fs");
  const { analyze } = await import("../js/physics.js");
  const ex = JSON.parse(readFileSync(new URL("../data/exercises/hip-abduction.json", import.meta.url)));
  const v = ex.variants.find((x) => x.id === "machine");
  const at = (hipFlex) => analyze(ex, v, 20, { loadKg: 0, peakTorqueNm: ex.defaults.peakTorqueNm, bodyMassKg: 75, placement: { hipFlex } });
  const r0 = at(0), r60 = at(60);
  assert.ok(Math.abs(r60.limbTorque - r0.limbTorque * Math.cos(Math.PI / 3)) < 1e-9);
  assert.equal(r60.hip.flexion, 60);
  // Taylor et al. 2026: abduction 4% stronger at 60° of hip bend than at 45° (= straight), 7% weaker at 90°
  assert.ok(Math.abs(r60.capacity / r0.capacity - 1.04) < 1e-9);
  assert.ok(Math.abs(at(90).capacity / r0.capacity - 0.93) < 1e-9);
});

// The male model (Rajagopal et al. 2016) and the average female model (Stansfield & Kainz 2026,
// non-commercial use only), each calibrated by tools/hip-fit.mjs.
for (const [body, suffix] of [["male", ""], ["female", "-female"]]) {
  const g = json(`../data/opensim/hip-muscles${suffix}.json`);
  const muscle = (id) => g.muscles.find((m) => m.id === id);

  test(`calibration (tools/hip-fit.mjs, ${body}): every muscle in one group, factors in range, fmax = OpenSim × factor`, () => {
    const cal = json(`../data/opensim/hip-calibration${suffix}.json`);
    const all = Object.values(cal.groups).flat();
    assert.equal(new Set(all).size, all.length);
    assert.deepEqual([...all].sort(), g.muscles.map((m) => m.id).sort());
    for (const [grp, ids] of Object.entries(cal.groups)) {
      assert.ok(cal.force[grp] >= 0.5 && cal.force[grp] <= 2, grp);
      assert.ok(Math.abs(cal.tendon[grp]) <= 0.3, grp);
      for (const id of ids) assert.equal(muscle(id).fmax, Math.round(muscle(id).fmaxOpenSim * cal.force[grp]), id);
    }
    assert.equal(g.calibration?.file, `data/opensim/hip-calibration${suffix}.json`);
    if (body === "female") assert.match(g.licence + cal.licence, /non-commercial use only[\s\S]*non-commercial use only/);
  });

  test(`calibrated ${body} model strength follows the measured shapes (the uncalibrated model didn't)`, () => {
    // Σ force at full activation × moment arm, in one direction (+1 abduction), hip bend, abduction angle.
    const S = (dir, flex, abd) => {
      const hip = { flexion: flex, adduction: -abd, rotation: 0 };
      return g.muscles.reduce((s, m) => s + Math.max(0, -dir * m.fmax * activeFactor(m, hip, g, flex >= 45) * momentArm(m, hip, "adduction", g.wraps)), 0);
    };
    // Abduction vs angle: Neumann et al. 0.70 / 0.56 of the 0° value at 20° / 30°, Welsh et al. 0.74 at 20°
    // (OpenSim alone: male 0.99 / 0.83, female 0.93 / 0.75).
    assert.ok(Math.abs(S(1, 0, 20) / S(1, 0, 0) - 0.72) < 0.08);
    assert.ok(Math.abs(S(1, 0, 30) / S(1, 0, 0) - 0.56) < 0.08);
    // Adduction with the hip bent 90°: Taylor et al. about 0.54 of straight (OpenSim alone: male 0.93, female 0.79).
    assert.ok(S(-1, 90, 0) / S(-1, 0, 0) < 0.75);
    // Seated abduction is still too weak (measured 0.93): the model lacks the deep rotators.
    assert.ok(S(1, 90, 0) / S(1, 0, 0) > 0.5 && S(1, 90, 0) / S(1, 0, 0) < 0.93);
    // Adduction / abduction at neutral: about 1.2 (men and mixed groups), 1.1 in women.
    assert.ok(Math.abs(S(-1, 0, 0) / S(1, 0, 0) - (body === "female" ? 1.1 : 1.2)) < 0.15);
  });
}

test("female vs male hip model: shorter abductor moment arms; strength ratio close to the measured women / men ratio", () => {
  const f = json("../data/opensim/hip-muscles-female.json");
  const hip = { flexion: 0, adduction: 0, rotation: 0 };
  const arm = (g, id) => momentArm(g.muscles.find((m) => m.id === id), hip, "adduction", g.wraps);
  // Stansfield & Kainz: abductor moment arms 9.5–12% smaller in the female model (over gait).
  for (const id of ["glmed1", "glmed2", "glmed3", "tfl"]) assert.ok(Math.abs(arm(f, id)) < 0.92 * Math.abs(arm(geo, id)), id);
  // Full-activation abduction strength at neutral: women / men 0.61 (Whiler et al. 2017), 0.62
  // (Danneskiold-Samsøe et al. 2009), 0.66 (Neumann et al. 1988). Not a fit target.
  const S = (g) => g.muscles.reduce((s, m) => s + Math.max(0, -m.fmax * activeFactor(m, hip, g, false) * momentArm(m, hip, "adduction", g.wraps)), 0);
  assert.ok(Math.abs(S(f) / S(geo) - 0.63) < 0.06);
});

test("female body (withSex): its data replaces the male's, one level deep; others keep the exercise as written", () => {
  const refs = json("../data/references.json");
  for (const id of ["hip-abduction", "hip-adduction"]) {
    const ex = json(`../data/exercises/${id}.json`);
    assert.equal(withSex(ex, "male"), ex);
    const f = withSex(ex, "female");
    assert.equal(f.sex, "female");
    assert.equal(f.defaults.peakTorqueNm, ex.sexes.female.defaults.peakTorqueNm);
    assert.equal(f.defaults.variant, ex.defaults.variant); // kept from the exercise
    assert.deepEqual(f.strengthCurve.points, ex.strengthCurve.points); // the same measured shape
    assert.equal(f.hipModel.direction, ex.hipModel.direction);
    assert.equal(f.hipModel.data, "data/opensim/hip-muscles-female.json");
    assert.ok(json(`../${f.hipModel.data}`).muscles.length > 20);
    assert.match(f.hipModel.note + f.hipModel.source, /non-commercial use only/);
    assert.equal(ex.defaults.peakTorqueNm > f.defaults.peakTorqueNm, true); // the exercise itself is untouched
    // Every paper the female body cites is a listed reference.
    for (const src of [f.strengthCurve.source, f.hipModel.source, f.segments.massSource]) assert.ok(citedRefs(src, refs).length, src.slice(0, 60));
    // Leg weight from de Leva's female table: thigh 14.78% of body mass at 36.1% of its length.
    const v = f.variants.find((x) => x.id === "side-lying") ?? f.variants[0];
    const p = { base: { x: 0, y: 0 }, mid: { x: 0, y: -0.35 }, tip: { x: 0, y: -0.76 } };
    const w = limbWeights({ ...f, movingJoint: "proximal" }, v, p, 60);
    assert.ok(Math.abs(Math.hypot(w[0].f.x, w[0].f.y) - 0.1478 * 60 * G) < 1e-9);
    assert.ok(Math.abs(w[0].at.y - -0.35 * 0.361) < 1e-9);
  }
});
