// Multi-joint statics: hand formulas, equilibrium checks and the lifts' teaching points.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyzeMulti, sampleMulti, jointTorque, ik2, jointScaleAt, proportionedBody, liftRange } from "../js/multijoint.js";
import { G, interp } from "../js/physics.js";
import { muscleActivation } from "../js/muscles.js";
import { pushUpProtraction, protractedShoulder, len3 as len } from "../js/multijoint3d.js";

const body = JSON.parse(readFileSync(new URL("../data/body.json", import.meta.url)));
const load = (id) => JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url)));
const close = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const opts = { loadKg: 60, bodyMassKg: 75, body };
// These lifts run in 3D in the app; the side-view tests below check their 2D solvers.
const TWO_D = { "romanian-deadlift": "standing", deadlift: "standing", "split-squat": "split", "hip-thrust": "hipThrust", "bent-over-row": "standing", "seated-row": "seatedRow" };
const ONLY_3D = ["hip-frontal", "hip-rotation", "knee-frontal", "shoulder-h", "shoulder-rotation", "elbow-side", "lumbar"];
const load2d = (id) => { const ex = load(id); return TWO_D[id] ? { ...ex, solver: TWO_D[id], joints: ex.joints.filter((j) => !ONLY_3D.includes(j.id)) } : ex; };
const run = (id, vid, x, o = opts) => {
  const ex = load2d(id);
  return analyzeMulti(ex, ex.variants.find((v) => v.id === vid), x, o);
};
const J = (r, id) => r.joints.find((j) => j.id === id);
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: (a.z ?? 0) + ((b.z ?? 0) - (a.z ?? 0)) * t });

test("body segment masses add up to the whole body", () => {
  const m = body.mass;
  close(2 * (m.foot + m.shank + m.thigh + m.upperArm + m.forearmHand) + m.headTrunk, 1, 1e-9);
});

test("jointTorque: one weight in front of the hip, trunk side free = m·g·d", () => {
  const r = jointTorque({ x: 0, y: 1 }, [{ at: { x: 0.3, y: 1.4 }, f: { x: 0, y: -10 * G } }], "hip-extension", "proximal");
  close(r.torque, 10 * G * 0.3);
  close(r.momentArm, 0.3);
  close(r.foot.x, 0.3);
});

test("ik2 keeps both segment lengths", () => {
  const a = { x: 0, y: 0 }, b = { x: 0.5, y: 0.4 };
  const k = ik2(a, b, 0.43, 0.43, 1);
  close(Math.hypot(k.x - a.x, k.y - a.y), 0.43);
  close(Math.hypot(b.x - k.x, b.y - k.y), 0.43);
});

// ---------- squat and hinge ----------
for (const [id, vids, xs] of [["romanian-deadlift", ["barbell", "stiff-leg"], [20, 50, 90]], ["deadlift", ["conventional", "trap-bar"], [0, 60, 90, 135]], ["bent-over-row", ["barbell", "pendlay", "upright"], [0, 50, 100]]]) {
  for (const vid of vids) {
    test(`${id}/${vid}: centre of mass over the mid-foot, and torques match the hand formulas`, () => {
      for (const x of xs) {
        const r = run(id, vid, x);
        assert.ok(r.balance.ok, `balanced @${x}`);
        close(r.balance.com, r.balance.x, 1e-6);
        const { trunk, arms, load: bar, thigh, shank } = r.parts;
        const hip = J(r, "hip"), knee = J(r, "knee"), ankle = J(r, "ankle");
        // Per leg: half of trunk, arms and load; one thigh and one shank.
        const above = [[trunk, 0.5], [arms, 0.5], [bar, 0.5]];
        const sum = (list, ref, sign) => list.reduce((s, [p, k]) => s + sign * k * p.kg * G * (p.at.x - ref.x), 0);
        close(hip.torque, sum(above, hip.at, 1), 1e-6); // mass in front of the hip → hip extensors
        close(knee.torque, sum([...above, [thigh, 1]], knee.at, -1), 1e-6); // mass behind the knee → knee extensors
        close(ankle.torque, sum([...above, [thigh, 1], [shank, 1]], ankle.at, 1), 1e-6); // in front of the ankle → calves
      }
    });
  }
}

test("RDL: bottom-up from the floor gives the same ankle torque as top-down", () => {
  for (const x of [30, 80]) {
    const r = run("romanian-deadlift", "barbell", x);
    const p = r.parts;
    const W = (p.trunk.kg + p.arms.kg + p.load.kg + 2 * (p.thigh.kg + p.shank.kg + p.foot.kg)) * G;
    const A = J(r, "ankle").at;
    // Each foot: floor pushes W/2 up under the centre of mass; the foot's own weight acts at the mid-foot.
    const fromBelow = jointTorque(A, [{ at: { x: r.balance.com, y: 0 }, f: { x: 0, y: W / 2 } }, { at: p.foot.at, f: { x: 0, y: -p.foot.kg * G } }], "plantarflexion", "distal");
    close(fromBelow.torque, J(r, "ankle").torque, 1e-6);
  }
});

test("Romanian deadlift: hip torque grows with the hinge; the knee needs its flexors", () => {
  const ex = load2d("romanian-deadlift");
  const curve = sampleMulti(ex, ex.variants[0], opts, 10).map((s) => J(s, "hip").torque);
  curve.forEach((t, i) => i && assert.ok(t > curve[i - 1]));
  assert.ok(J(run("romanian-deadlift", "barbell", 80), "knee").torque < 0);
});

// Shin front at height y: the line A→K (or K→H) plus the drawn half-width and the bar radius.
const legFrontAt = (r, y) => {
  const [A, K, H] = ["ankle", "knee", "hip"].map((id) => J(r, id).at);
  const [p, q, half] = y <= K.y ? [A, K, 0.05] : [K, H, 0.07];
  return p.x + ((q.x - p.x) * (y - p.y)) / (q.y - p.y) + half + 0.015;
};

test("deadlift: the conventional bar never passes through the legs, and the arms stay straight", () => {
  const arm = body.lengths.upperArm + body.lengths.forearm;
  for (let x = 0; x <= 135; x += 5) {
    const r = run("deadlift", "conventional", x);
    const bar = r.loads[0].at, S = r.arms[0].from;
    close(Math.hypot(bar.x - S.x, bar.y - S.y), arm, 1e-9);
    assert.ok(bar.x >= legFrontAt(r, bar.y) - 1e-4, `@${x}: bar ${bar.x} inside the legs`);
    assert.ok(bar.x >= S.x - 1e-9, `@${x}: arms only swing forward`);
  }
  // With the measured knee bend the shins stay steep and the bar hangs clear of them. With a
  // squattier start (knees bending 0.9° per degree of hip flexion) the rule kicks in around the knees:
  // the bar sits in front of the shoulders.
  const ex = load2d("deadlift"), deep = { ...ex.variants.find((v) => v.id === "conventional") };
  deep.params = { ...deep.params, kneeBase: 0, kneePerHip: 0.9 };
  assert.ok([60, 90, 110].some((x) => { const r = analyzeMulti(ex, deep, x, opts); return r.loads[0].at.x > r.arms[0].from.x + 0.02; }));
});

test("deadlift: the trap bar hangs straight down and moves work from the hip to the knee", () => {
  for (const x of [0, 60, 120]) {
    const r = run("deadlift", "trap-bar", x);
    close(r.loads[0].at.x, r.arms[0].from.x, 1e-12);
  }
  for (const x of [90, 120, 135]) {
    const c = run("deadlift", "conventional", x), t = run("deadlift", "trap-bar", x);
    assert.ok(J(t, "hip").torque < J(c, "hip").torque, `@${x}: hip`);
    assert.ok(J(t, "knee").torque > J(c, "knee").torque, `@${x}: knee`);
  }
});

test("deadlift: the bottom of the range is about where the bar sits on the floor", () => {
  for (const vid of ["conventional", "trap-bar"]) {
    const y = run("deadlift", vid, 135).loads[0].at.y;
    assert.ok(y > 0.17 && y < 0.27, `${vid}: bar at ${y} m (plates hold it about 0.225 m up)`);
  }
});

test("bent-over row: shoulder and elbow torques match the hand formulas (half the load per arm)", () => {
  const F = 20 * G;
  for (const vid of ["barbell", "pendlay", "upright"]) {
    for (const x of [0, 40, 80, 100]) {
      const r = run("bent-over-row", vid, x, { ...opts, loadKg: 40, bodyMassKg: 1e-9 });
      const hand = r.loads[0].at, S = J(r, "shoulder").at, E = J(r, "elbow").at;
      close(J(r, "elbow").torque, F * (hand.x - E.x), 1e-6); // hand in front of the elbow → flexors
      close(J(r, "shoulder").torque, F * (S.x - hand.x), 1e-6); // hand behind the shoulder → extensors (lats)
      close(Math.hypot(E.x - S.x, E.y - S.y), body.lengths.upperArm, 1e-9);
      close(Math.hypot(hand.x - E.x, hand.y - E.y), body.lengths.forearm, 1e-9);
    }
  }
});

test("bent-over row: the flatter the trunk, the more hip torque; the pull brings the bar closer to the hips", () => {
  for (const x of [0, 50, 100]) {
    const [p, b, u] = ["pendlay", "barbell", "upright"].map((vid) => J(run("bent-over-row", vid, x), "hip").torque);
    assert.ok(p > b && b > u, `@${x}: ${p} > ${b} > ${u}`);
  }
  const ex = load("bent-over-row");
  const hip = sampleMulti(ex, ex.variants.find((v) => v.id === "pendlay"), opts, 10).map((s) => J(s, "hip").torque);
  hip.forEach((t, i) => i && assert.ok(t < hip[i - 1]));
  // Upright: the load travels along the trunk, so the shoulder does little and the elbow flexors more.
  const [top, flat] = [run("bent-over-row", "upright", 100), run("bent-over-row", "pendlay", 100)];
  assert.ok(J(top, "shoulder").torque < 0.3 * J(flat, "shoulder").torque);
  assert.ok(J(top, "elbow").torque > J(flat, "elbow").torque);
});

test("seated cable row: torques match the hand formulas for the cable's pull", () => {
  const F = 20 * G; // per hand
  for (const vid of ["upright", "lean-back", "lean-forward"]) {
    for (const x of [0, 50, 100]) {
      const r = run("seated-row", vid, x, { ...opts, loadKg: 40, bodyMassKg: 1e-9 });
      const ex = load("seated-row"), P = ex.variants.find((v) => v.id === vid).params;
      const hand = r.loads[0].at, S = J(r, "shoulder").at, E = J(r, "elbow").at, H = J(r, "hip").at;
      const d = { x: P.pulley.x - hand.x, y: P.pulley.y - hand.y }, l = Math.hypot(d.x, d.y);
      const f = { x: (F * d.x) / l, y: (F * d.y) / l };
      const M = (o) => (hand.x - o.x) * f.y - (hand.y - o.y) * f.x; // moment of the cable about a point
      close(J(r, "shoulder").torque, M(S), 1e-6); // shoulder extension: counter-clockwise from the right
      close(J(r, "elbow").torque, -M(E), 1e-6); // elbow flexion: clockwise moment of the load
      close(J(r, "hip").torque, -M(H), 1e-6); // hip extension holds the trunk against the cable
    }
  }
});

test("seated cable row: leaning back lets body weight counter the cable; a chest pad takes the hip out", () => {
  for (const x of [0, 50, 100]) {
    const [b, u, f] = ["lean-back", "upright", "lean-forward"].map((vid) => J(run("seated-row", vid, x), "hip").torque);
    assert.ok(b < u && u < f, `@${x}: ${b} < ${u} < ${f}`);
    assert.equal(J(run("seated-row", "chest-supported", x), "hip").torque, 0);
  }
  // Chest-supported: dumbbells hang, so the shoulder torque is m·g × horizontal hand–shoulder distance.
  const r = run("seated-row", "chest-supported", 100, { ...opts, loadKg: 40, bodyMassKg: 1e-9 });
  close(J(r, "shoulder").torque, 20 * G * (J(r, "shoulder").at.x - r.loads[0].at.x), 1e-6);
});

// ---------- split squat ----------
test("split squat: floor and bench share the weight; leaning forward shifts work from knee to hip", () => {
  for (const x of [40, 70, 100]) {
    const r = run("split-squat", "bulgarian", x, { ...opts, loadKg: 20 });
    assert.ok(r.shares.front > 0.5 && r.shares.front < 1, `${r.shares.front}`);
    // Front knee, bottom-up: floor push at the mid-foot minus the foot and shank weights.
    const K = J(r, "knee").at, { foot, shank } = r.parts;
    const hand = r.grf.front * (K.x - r.grf.at.x) - foot.kg * G * (K.x - foot.at.x) - shank.kg * G * (K.x - shank.at.x);
    close(J(r, "knee").torque, hand, 1e-6);
  }
  const up = run("split-squat", "bulgarian", 90, { ...opts, loadKg: 20 });
  const lean = run("split-squat", "bulgarian-lean", 90, { ...opts, loadKg: 20 });
  assert.ok(J(lean, "hip").torque > J(up, "hip").torque);
  assert.ok(J(lean, "knee").torque < J(up, "knee").torque);
});

// ---------- leg press ----------
test("leg press: with the push line through the hip, the hip has no torque from the sled", () => {
  const ex = load("leg-press");
  // Feet straight under the hips, toes forward: the 3D model reduces to the side view.
  const v = { ...ex.variants[0], params: { ...ex.variants[0].params, footHeight: -body.lengths.midfoot, halfWidth: body.lengths.hipHalfWidth, toeOut: 0, kneeTrack: 0 } };
  const r = analyzeMulti(ex, v, 70, { ...opts, loadKg: 100, bodyMassKg: 1e-9 });
  close(J(r, "hip").torque, 0, 1e-6);
  // Knee: sled force per leg × perpendicular distance from the knee to the push line.
  const F = (100 * G * Math.sin(Math.PI / 4)) / 2;
  close(J(r, "knee").torque, F * J(r, "knee").momentArm, 1e-6);
});

test("leg press: feet high = more hip, less knee; feet low = the opposite", () => {
  const at = (vid) => run("leg-press", vid, 90, { ...opts, loadKg: 100 });
  const [hi, mid, lo] = ["high", "middle", "low"].map(at);
  assert.ok(J(hi, "hip").torque > J(mid, "hip").torque && J(mid, "hip").torque > J(lo, "hip").torque);
  assert.ok(J(hi, "knee").torque < J(mid, "knee").torque && J(mid, "knee").torque < J(lo, "knee").torque);
});

// ---------- hip thrust ----------
test("hip thrust: reactions balance the weight, and the hip torque is the same from either side", () => {
  for (const vid of ["barbell", "feet-far"]) {
    for (const x of [0, 30, 60]) {
      const r = run("hip-thrust", vid, x);
      close(r.reactions.shoulder + r.reactions.feet, r.reactions.weight, 1e-6);
      assert.ok(r.reactions.shoulder > 0 && r.reactions.feet > 0);
      close(J(r, "hip").torque, r.check.hipFromLegs, 1e-6);
      close(J(r, "hip").angle, x, 1e-6);
    }
  }
});

test("glute bridge flags hip angles that would put the hips through the floor", () => {
  assert.ok(!run("hip-thrust", "bridge", 10).info.some((i) => i.warn));
  assert.ok(run("hip-thrust", "bridge", 70).info.some((i) => i.warn));
});

test("glute bridge: the range ends where the hips meet the floor, for every set-up and body", () => {
  const ex = load("hip-thrust"), v = ex.variants.find((q) => q.id === "bridge");
  // By hand: feet flat under the hips' line, trunk 0.52 m → the hip joint is 10 cm up when the trunk drops 2 cm.
  const beta = Math.asin(0.02 / body.lengths.trunk), flex = liftRange(ex, v, { body })[1];
  const at = analyzeMulti(ex, v, flex, { ...opts, body }), H = at.joints.find((j) => j.id === "hip").at;
  assert.ok(Math.abs(H.y - 0.1) < 0.006 && Math.abs(Math.asin((0.12 - H.y) / body.lengths.trunk) - beta) < 0.012, `hip at ${H.y}`);
  const people = [body, proportionedBody(body, { height: 150, thighShin: 0.9, trunk: 1.1, arms: 1 }), proportionedBody(body, { height: 198, thighShin: 1.1, trunk: 0.9, arms: 1 })];
  for (const w of ex.variants) for (const b of w === v ? people : [body]) for (const placement of [{}, { halfWidth: 0.38 }, { toeOut: 45 }, { toeOut: -20, kneeTrack: -15 }]) {
    const o = { ...opts, body: b, placement }, [lo, hi] = liftRange(ex, w, o);
    for (const x of [lo, (lo + hi) / 2, hi]) assert.ok(!analyzeMulti(ex, w, x, o).info.some((i) => i.warn), `${w.id} ${JSON.stringify(placement)} at ${x}°`);
    assert.equal(sampleMulti(ex, w, o).at(-1).angle, hi);
  }
});

// ---------- leg press in 3D: stance width, toe angle, knee tracking ----------
{
  const ex = load("leg-press");
  const preset = (vid) => ex.variants.find((v) => v.id === vid);
  const at = (vid, x = 90, placement) => analyzeMulti(ex, preset(vid), x, { ...opts, loadKg: 150, placement });
  const sagittal = { halfWidth: body.lengths.hipHalfWidth, toeOut: 0, kneeTrack: 0 };

  test("leg press 3D: with the feet under the hips and toes forward, nothing leaves the side-view plane", () => {
    for (const x of [20, 60, 100]) {
      const r = at("middle", x, sagittal);
      for (const id of ["hip-frontal", "hip-rotation", "knee-frontal"]) close(J(r, id).torque, 0, 1e-9);
    }
  });

  test("leg press 3D: hip moment vector = F·(a·z − dz·v) for a straight foot set out to the side", () => {
    // Plate push F along −u at the mid-foot; a = how far up the plate, dz = how far out from the hip.
    const placement = { footHeight: 0.1, halfWidth: 0.3, toeOut: 0, kneeTrack: 0 };
    const r = analyzeMulti(ex, preset("middle"), 70, { ...opts, loadKg: 150, bodyMassKg: 1e-9, placement });
    const F = (150 * G * Math.sin(Math.PI / 4)) / 2;
    const a = placement.footHeight + body.lengths.midfoot;
    const dz = placement.halfWidth - body.lengths.hipHalfWidth;
    const vp = { x: -Math.SQRT1_2, y: Math.SQRT1_2 }; // up the plate
    close(r.moments.hip.x, -F * dz * vp.x, 1e-6);
    close(r.moments.hip.y, -F * dz * vp.y, 1e-6);
    close(r.moments.hip.z, F * a, 1e-6);
  });

  test("leg press 3D: at 90° knee bend, hip rotation and knee valgus are the same moment; not at 60°", () => {
    const r90 = at("wide", 90), r60 = at("wide", 60);
    close(J(r90, "hip-rotation").torque, J(r90, "knee-frontal").torque, 1e-6);
    assert.ok(Math.abs(J(r60, "hip-rotation").torque - J(r60, "knee-frontal").torque) > 1);
  });

  test("leg press 3D: a wide, toes-out stance loads the adductors and hip external rotators", () => {
    const [wide, mid, narrow] = ["wide", "middle", "narrow"].map((vid) => at(vid));
    assert.ok(J(wide, "hip-frontal").torque > J(mid, "hip-frontal").torque && J(mid, "hip-frontal").torque > Math.abs(J(narrow, "hip-frontal").torque));
    assert.ok(J(wide, "hip-rotation").torque > J(mid, "hip-rotation").torque);
    const act = (r, v) => Object.fromEntries(muscleActivation(ex, preset(v), r, 90).map((m) => [m.id, m.value]));
    assert.ok(act(wide, "wide").adductors > act(mid, "middle").adductors);
    assert.equal(act(wide, "wide")["gluteus-medius"], 0, "abductors idle while the adductors work");
  });

  test("leg press 3D: knees caving in raises the knee's valgus moment; knees out lowers it", () => {
    const valgus = (k) => J(at("middle", 90, { kneeTrack: k }), "knee-frontal").torque;
    assert.ok(valgus(-10) > valgus(0) && valgus(0) > valgus(10));
  });
}

// ---------- squat in 3D ----------
{
  const ex = load("squat");
  const preset = (vid) => ex.variants.find((v) => v.id === vid);
  const at = (vid, x, placement, o = opts) => analyzeMulti(ex, preset(vid), x, { ...o, placement });
  const under = { halfWidth: body.lengths.hipHalfWidth, toeOut: 0, kneeTrack: 0, sidePush: 0 };

  test("3D squat with the feet under the hips and toes forward = the side-view squat", () => {
    const flat = { ...ex, solver: "standing", joints: ex.joints.slice(0, 3) };
    for (const vid of ["high-bar", "low-bar", "front"]) {
      const v2 = { ...preset(vid), params: { ...preset(vid).params, mode: "squat" } };
      for (const x of [30, 90, 120]) {
        const r3 = at(vid, x, under), r2 = analyzeMulti(flat, v2, x, opts);
        for (const id of ["hip", "knee", "ankle"]) close(J(r3, id).torque, J(r2, id).torque, 1e-6);
        for (const id of ["hip-frontal", "hip-rotation", "knee-frontal"]) close(J(r3, id).torque, 0, 1e-9);
        close(r3.balance.com, r3.balance.x, 1e-6);
      }
    }
  });

  test("3D squat: the least-effort sideways push really is the least effort", () => {
    const cost = (r) => r.joints.filter((j) => !j.passive).reduce((s, j) => s + (j.effort ?? 0) ** 2, 0);
    for (const vid of ["high-bar", "wide"]) {
      for (const x of [40, 100]) {
        const best = cost(at(vid, x, { sidePush: "auto" }));
        for (const fixed of [-0.2, 0, 0.1, 0.3, 0.6]) assert.ok(best <= cost(at(vid, x, { sidePush: fixed })) + 1e-9, `${vid}@${x} vs ${fixed}`);
      }
    }
  });

  test("3D squat: low-bar moves torque to the hips, front squat to the knees; balance holds", () => {
    const ratio = (vid) => { const r = at(vid, 100); assert.ok(r.balance.ok); close(r.balance.com, r.balance.x, 1e-6); return J(r, "hip").torque / J(r, "knee").torque; };
    assert.ok(ratio("low-bar") > ratio("high-bar") && ratio("front") < ratio("high-bar"));
  });

  test("3D squat: knees caving in raises the knee's valgus moment at the same sideways push", () => {
    const valgus = (k) => J(at("high-bar", 100, { kneeTrack: k, sidePush: 0.1 }), "knee-frontal").torque;
    assert.ok(valgus(-12) > valgus(0) + 10);
  });

  test("3D squat: wide stance with vertical shins is hip-dominant", () => {
    const r = at("wide", 100);
    assert.ok(J(r, "hip").torque > J(r, "knee").torque);
  });
}

// ---------- bench press in 3D ----------
{
  const ex = load("bench-press");
  const preset = (vid) => ex.variants.find((v) => v.id === vid);
  const at = (vid, x, placement, o = opts) => analyzeMulti(ex, preset(vid), x, { ...o, placement });
  const noBody = { ...opts, loadKg: 80, bodyMassKg: 1e-9 };

  test("3D bench: shoulder components match the hand formulas (bar force F = half the bar per hand)", () => {
    const F = 40 * G;
    for (const vid of ["flat", "wide", "close"]) {
      for (const x of [0, 50]) {
        const r = at(vid, x, { barSpread: 0 }, noBody);
        const S = J(r, "shoulder-h").at, hand = r.forces[0].at;
        close(J(r, "shoulder-flex").torque, F * (hand.x - S.x), 1e-6); // bar in front of (towards the feet from) the shoulder
        close(J(r, "shoulder-h").torque, F * (hand.z - S.z), 1e-6); // hands outside the shoulders → pecs
      }
    }
  });

  test("3D bench: the elbow's moment is F × the horizontal elbow–hand distance; elbows stacked under the hands", () => {
    const F = 40 * G;
    for (const vid of ["flat", "close"]) {
      const r = at(vid, 0, { barSpread: 0, elbowOut: 0 }, noBody);
      const E = J(r, "elbow").at, hand = r.forces[0].at;
      const horiz = Math.hypot(hand.x - E.x, hand.z - E.z);
      const M = r.moments.elbow;
      close(Math.hypot(M.x, M.y, M.z), F * horiz, 1e-6);
      close(J(r, "elbow").momentArm, horiz, 1e-6);
      close(E.z, hand.z, 1e-3);
    }
  });

  test("3D bench: the least-effort bar spread really is the least effort", () => {
    const cost = (r) => r.joints.filter((j) => !j.passive).reduce((sum, j) => sum + (j.effort ?? 0) ** 2, 0);
    for (const vid of ["flat", "wide", "close"]) {
      for (const x of [0, 50]) {
        const best = cost(at(vid, x, { barSpread: "auto" }, { ...opts, loadKg: 80 }));
        for (const fixed of [-0.4, -0.1, 0, 0.1, 0.4]) assert.ok(best <= cost(at(vid, x, { barSpread: fixed }, { ...opts, loadKg: 80 })) + 1e-9, `${vid}@${x} vs ${fixed}`);
      }
    }
  });

  test("3D bench: close grip loads the triceps, wide grip the pecs", () => {
    const [w, c] = [at("wide", 30, undefined, { ...opts, loadKg: 80 }), at("close", 30, undefined, { ...opts, loadKg: 80 })];
    assert.ok(J(c, "elbow").torque > 1.5 * J(w, "elbow").torque);
    assert.ok(J(w, "shoulder-h").torque > 4 * J(c, "shoulder-h").torque);
  });

  test("3D bench: elbows under the bar (auto) give the smallest elbow moment arm the arm allows for a vertical push", () => {
    const ma = (r) => { const M = r.moments.elbow; return Math.hypot(M.x, M.y, M.z) / (40 * G); };
    for (const vid of ["flat", "wide", "close"]) {
      for (const x of [0, 40, 80]) {
        const best = ma(at(vid, x, { barSpread: 0, elbowOut: "auto" }, noBody));
        for (const off of [-0.06, -0.02, 0, 0.03, 0.06, 0.1]) {
          assert.ok(best <= ma(at(vid, x, { barSpread: 0, elbowOut: off }, noBody)) + 1e-6, `${vid}@${x} vs ${off}`);
        }
        // At that point the push line lies in the arm's plane: no sideways moment at the elbow.
        close(J(at(vid, x, { barSpread: 0, elbowOut: "auto" }, noBody), "elbow-side").torque, 0, 1e-3);
      }
    }
  });

  test("3D bench: elbow moment arms near the measured ones (Mausehund et al.: 7.2 cm mean, 9.2 cm peak, medium grip)", () => {
    const mas = [];
    for (let x = 0; x <= 95; x += 5) { const M = at("flat", x, undefined, noBody).moments.elbow; mas.push(Math.hypot(M.x, M.y, M.z) / (40 * G)); }
    const mean = mas.reduce((a, b) => a + b) / mas.length, peak = Math.max(...mas);
    assert.ok(mean > 0.05 && mean < 0.1, `mean ${mean}`);
    assert.ok(peak > 0.07 && peak < 0.13, `peak ${peak}`);
    // Elbow torque: narrow > medium > wide, as measured.
    const T = (vid) => J(at(vid, 40, undefined, { ...opts, loadKg: 80 }), "elbow").torque;
    assert.ok(T("close") > T("flat") && T("flat") > T("wide"));
  });
}

// ---------- overhead press in 3D ----------
{
  const ex = load("overhead-press");
  const preset = (vid) => ex.variants.find((v) => v.id === vid);
  const at = (vid, x, placement, o = opts) => analyzeMulti(ex, preset(vid), x, { ...o, placement });
  const noBody = { ...opts, loadKg: 40, bodyMassKg: 1e-9 };
  const F = 20 * G; // half the bar per hand

  test("3D overhead press: shoulder components match the hand formulas", () => {
    for (const vid of ["standing", "wide", "behind-neck", "seated-dumbbell"]) {
      for (const x of [0, 40, 80]) {
        const r = at(vid, x, { barSpread: 0 }, noBody);
        const S = J(r, "shoulder-flex").at, hand = r.forces[0].at;
        close(J(r, "shoulder-flex").torque, F * (hand.x - S.x), 1e-6); // bar in front of the shoulder → flexors
        close(J(r, "shoulder-abd").torque, F * (hand.z - S.z), 1e-6); // hands outside the shoulders → abductors
        close(r.moments.shoulder.y, 0, 1e-9); // a vertical force has no moment about the vertical
      }
    }
  });

  test("3D overhead press: the arms' own weight adds m·g·horizontal distance at the shoulder", () => {
    const o = { ...opts, loadKg: 0 };
    const r = at("standing", 30, { barSpread: 0 }, o);
    const { upperArm: u, forearm: f } = r.frames;
    const S = u.from, ua = lerp(u.from, u.to, body.com.upperArm), fa = lerp(f.from, f.to, body.com.forearmHand);
    const mu = body.mass.upperArm * 75 * G, mf = body.mass.forearmHand * 75 * G;
    close(J(r, "shoulder-flex").torque, mu * (ua.x - S.x) + mf * (fa.x - S.x), 1e-6);
    close(J(r, "shoulder-abd").torque, mu * (ua.z - S.z) + mf * (fa.z - S.z), 1e-6);
  });

  test("3D overhead press: arm lengths hold, elbows under the hands, lockout over the shoulders", () => {
    for (const x of [0, 50, 100]) {
      const r = at("standing", x, undefined, noBody);
      const { upperArm: u, forearm: f } = r.frames;
      close(Math.hypot(u.to.x - u.from.x, u.to.y - u.from.y, u.to.z - u.from.z), body.lengths.upperArm, 1e-9);
      close(Math.hypot(f.to.x - f.from.x, f.to.y - f.from.y, f.to.z - f.from.z), body.lengths.forearm, 1e-9);
      if (x < 100) close(f.from.z, f.to.z, 1e-3);
    }
    const top = at("standing", 100, undefined, noBody);
    close(top.forces[0].at.x, J(top, "shoulder-flex").at.x, 1e-9);
    close(J(top, "shoulder-flex").torque, 0, 1e-6);
  });

  test("3D overhead press: elbow moment = F × horizontal elbow–hand distance", () => {
    for (const x of [20, 60]) {
      const r = at("standing", x, { barSpread: 0 }, noBody);
      const E = J(r, "elbow").at, hand = r.forces[0].at, M = r.moments.elbow;
      close(Math.hypot(M.x, M.y, M.z), F * Math.hypot(hand.x - E.x, hand.z - E.z), 1e-6);
    }
  });

  test("3D overhead press: wide grip loads the side deltoid; behind the neck starts in extension, the elbows out to the sides under the hands (no twisting load)", () => {
    const o = { ...opts, loadKg: 30 };
    for (const x of [10, 50]) {
      const s = at("standing", x, undefined, o), w = at("wide", x, undefined, o), b = at("behind-neck", x, undefined, o);
      assert.ok(J(w, "shoulder-abd").torque > 2 * J(s, "shoulder-abd").torque, `@${x}: abduction`);
      assert.ok(J(b, "shoulder-flex").torque < 0 && J(s, "shoulder-flex").torque > 0, `@${x}: flexion sign`);
      // Elbows out beyond the shoulders and within 6 cm of the hands front to back: forearms near vertical.
      const E = b.frames.upperArm.to, H = b.frames.forearm.to, S = b.frames.upperArm.from;
      assert.ok(E.z > S.z + 0.15 && Math.abs(E.x - H.x) < 0.06, `@${x}: elbow`);
      assert.ok(Math.abs(J(b, "shoulder-rotation").torque) < 1, `@${x}: rotation`);
    }
  });

  test("3D overhead press: dumbbells can't push sideways; with a bar the least-effort spread is the minimum", () => {
    const r = at("seated-dumbbell", 40, { barSpread: "auto" });
    close(r.forces[0].dir.z, 0, 1e-12);
    const cost = (q) => q.joints.filter((j) => !j.passive).reduce((sum, j) => sum + (j.effort ?? 0) ** 2, 0);
    for (const x of [10, 60]) {
      const best = cost(at("wide", x, { barSpread: "auto" }));
      for (const fixed of [-0.3, 0, 0.3]) assert.ok(best <= cost(at("wide", x, { barSpread: fixed })) + 1e-9, `@${x} vs ${fixed}`);
    }
  });
}

// ---------- Romanian deadlift, split squat and hip thrust in 3D ----------
{
  const run3d = (id, vid, x, placement, o = opts) => { const ex = load(id); return analyzeMulti(ex, ex.variants.find((v) => v.id === vid), x, { ...o, placement }); };
  const flat = { halfWidth: body.lengths.hipHalfWidth, toeOut: 0, kneeTrack: 0, sidePush: 0 };

  test("3D hinge and hip thrust reduce exactly to the side view with feet under the hips", () => {
    for (const [id, vids, xs] of [["romanian-deadlift", ["barbell", "stiff-leg"], [10, 45, 80]], ["deadlift", ["conventional", "trap-bar"], [40, 60, 95, 130]], ["hip-thrust", ["barbell", "feet-far"], [10, 40]]]) {
      for (const vid of vids) {
        for (const x of xs) {
          const a = run(id, vid, x), b = run3d(id, vid, x, flat);
          for (const j of ["hip", "knee", "ankle"]) close(J(b, j).torque, J(a, j).torque, 1e-6);
          for (const j of ["hip-frontal", "hip-rotation", "knee-frontal"]) close(J(b, j).torque, 0, 1e-6);
        }
      }
    }
  });

  test("3D split squat: contacts carry the weight; with no sideways push the centre of mass sits on the line between them", () => {
    for (const vid of ["bulgarian", "split", "tightrope"]) {
      for (const x of [50, 80]) {
        const r = run3d("split-squat", vid, x, { sidePush: 0 });
        const [c1, c2] = r.contacts, u = { x: c2.x - c1.x, z: c2.z - c1.z }, w = { x: r.com.x - c1.x, z: r.com.z - c1.z };
        close(u.x * w.z - u.z * w.x, 0, 1e-6);
        close(r.frontal.F1 + r.frontal.F2, r.frontal.W, 1e-9);
        assert.ok(r.shares.front > 0.5 && r.shares.front < 1, `${vid}@${x}: front share ${r.shares.front}`);
        // Side view barely changes: within a few percent of the 2D split squat.
        if (vid !== "tightrope") for (const j of ["hip", "knee"]) assert.ok(Math.abs(J(r, j).torque / J(run("split-squat", vid, x), j).torque - 1) < 0.03, `${vid}@${x} ${j}`);
      }
    }
  });

  test("3D split squat with a sideways foot push: moments balance about the front-back axis (hand formula)", () => {
    for (const vid of ["bulgarian", "split", "tightrope"]) {
      for (const x of [50, 80]) {
        for (const push of ["auto", 0.2, -0.2]) {
          const r = run3d("split-squat", vid, x, { sidePush: push });
          const [c1, c2] = r.contacts, { F1, F2, W, rearY } = r.frontal, rho = r.sidePush;
          // Σ (y·Fz − z·Fy): front contact (0, F1, −ρF1) at the floor, rear (0, F2, +ρF1) at rearY, weight at the centre of mass.
          const M = -c1.z * F1 + (rearY * rho * F1 - c2.z * F2) + r.com.z * W;
          close(M, 0, 1e-4 * W);
          close(F1 + F2, W, 1e-9);
          assert.ok(Math.abs(rho) <= 0.6);
        }
      }
    }
  });

  test("3D split squat: feet in line ('tightrope') load the front hip's side and rotators more, or need more sideways push", () => {
    for (const x of [60, 90]) {
      const t = run3d("split-squat", "tightrope", x, { sidePush: 0 }), b = run3d("split-squat", "bulgarian", x, { sidePush: 0 });
      assert.ok(Math.abs(J(t, "hip-frontal").torque) > 1.2 * Math.abs(J(b, "hip-frontal").torque), `@${x}: frontal`);
      assert.ok(Math.abs(J(t, "hip-rotation").torque) > 1.2 * Math.abs(J(b, "hip-rotation").torque), `@${x}: rotation`);
      assert.ok(Math.abs(t.pelvisShift) < Math.abs(b.pelvisShift));
      // With the floor allowed to push sideways (least effort), the rotation load nearly vanishes,
      // and the narrow stance shows up as a larger push instead.
      const ta = run3d("split-squat", "tightrope", x), ba = run3d("split-squat", "bulgarian", x);
      assert.ok(J(ta, "hip-rotation").effort < 0.2 && J(ba, "hip-rotation").effort < 0.2);
      assert.ok(Math.abs(ta.sidePush) > Math.abs(ba.sidePush));
    }
  });

  test("3D hip thrust: knees caving in costs frontal-plane torque unless the feet push outwards", () => {
    const fixed = run3d("hip-thrust", "knees-in", 10, { sidePush: 0 }), auto = run3d("hip-thrust", "knees-in", 10);
    assert.ok(Math.abs(J(fixed, "hip-rotation").torque) > 5 && Math.abs(J(fixed, "knee-frontal").torque) > 5);
    assert.ok(auto.sidePush > 0.03, "least effort pushes the feet outwards");
    // Reactions add up to the weight.
    close(auto.reactions.shoulder + auto.reactions.feet, auto.reactions.weight, 1e-6);
    // The whole range is reachable, as in the side view (knees stay above the hip–ankle line).
    for (const vid of ["barbell", "knees-in", "wide"]) for (let x = 0; x <= 80; x += 10) assert.ok(!run3d("hip-thrust", vid, x).info.some((i) => i.warn), `${vid}@${x}`);
  });

  test("3D Romanian deadlift: wide toes-out stance, the floor's sideways push replaces adductor work", () => {
    const z = run3d("romanian-deadlift", "wide", 70, { sidePush: 0 }), a = run3d("romanian-deadlift", "wide", 70);
    assert.ok(J(z, "hip-frontal").torque > 3 * Math.abs(J(a, "hip-frontal").torque));
    assert.ok(a.balance.ok);
    close(a.balance.com, a.balance.x, 1e-6);
  });
}

// ---------- rows in 3D ----------
{
  const run3d = (id, vid, x, placement, o = opts, edit = (v) => v) => { const ex = load(id); return analyzeMulti(ex, edit(ex.variants.find((v) => v.id === vid)), x, { ...o, placement }); };
  const shw = body.lengths.shoulderHalfWidth;
  const sideView = { gripHalf: shw, flare: 0 };
  const pulleyAtShoulder = (v) => (v.params.pulley ? { ...v, params: { ...v.params, pulley: { ...v.params.pulley, z: shw } } } : v);

  test("3D rows reduce exactly to the side view with the elbows tucked and the hands at shoulder width", () => {
    for (const [id, vids] of [["bent-over-row", ["barbell", "pendlay", "upright"]], ["seated-row", ["upright", "lean-back", "lean-forward", "chest-supported"]]]) {
      for (const vid of vids) {
        for (const x of [20, 50, 100]) {
          const a = run(id, vid, x), b = run3d(id, vid, x, sideView, opts, pulleyAtShoulder);
          for (const j of a.joints) close(J(b, j.id).torque, j.torque, 1e-6);
          for (const j of ["shoulder-h", "shoulder-rotation", "elbow-side"]) close(J(b, j).torque, 0, 1e-6);
        }
      }
    }
  });

  test("3D bent-over row: rear-delt torque = F × the hand's sideways offset × the trunk's forward tilt", () => {
    const F = 20 * G;
    for (const pl of [{ flare: 0, gripHalf: 0.3 }, { flare: 60, gripHalf: 0.3 }, { flare: 80, gripHalf: 0.35 }]) {
      for (const x of [30, 80]) {
        const r = run3d("bent-over-row", "pendlay", x, pl, { ...opts, loadKg: 40, bodyMassKg: 1e-9 });
        const { hand, S } = r.parts;
        const t = r.frames.trunk, backX = (t.to.x - t.from.x) / Math.hypot(t.to.x - t.from.x, t.to.y - t.from.y);
        close(J(r, "shoulder-h").torque, F * (hand.z - S.z) * backX, 1e-6);
      }
    }
  });

  test("3D rows: flaring the elbows moves work from the lats to the rear delts", () => {
    for (const [id, vid] of [["bent-over-row", "barbell"], ["seated-row", "upright"]]) {
      for (const x of [50, 100]) {
        const tucked = run3d(id, vid, x, { flare: 0 }), out = run3d(id, vid, x, { flare: 70, gripHalf: 0.32 });
        assert.ok(J(out, "shoulder-h").torque > J(tucked, "shoulder-h").torque + 10, `${id}@${x}: rear delts`);
        assert.ok(J(out, "shoulder").torque < J(tucked, "shoulder").torque, `${id}@${x}: lats`);
      }
    }
    // The elbows-out variants do what their notes say.
    assert.ok(J(run3d("bent-over-row", "elbows-out", 70), "shoulder-h").torque > 10);
    assert.ok(J(run3d("seated-row", "wide-bar", 70), "shoulder-h").torque > 20);
  });
}

// ---------- pulling from overhead ----------
{
  const run3d = (id, vid, x, placement, o = opts) => { const ex = load(id); return analyzeMulti(ex, ex.variants.find((v) => v.id === vid), x, { ...o, placement }); };
  const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
  const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

  test("pulldown: shoulder components are the cable's moment split along the trunk's axes", () => {
    for (const vid of ["wide", "close-neutral", "behind-neck"]) {
      for (const x of [20, 60, 100]) {
        const r = run3d("lat-pulldown", vid, x, undefined, { ...opts, loadKg: 40, bodyMassKg: 1e-9 });
        const { hand, S } = r.parts, f = r.forces[0].dir, F = 20 * G;
        const M = cross({ x: hand.x - S.x, y: hand.y - S.y, z: hand.z - S.z }, { x: f.x * F, y: f.y * F, z: f.z * F });
        close(J(r, "shoulder-ext").torque, M.z, 1e-6);
        close(J(r, "shoulder-add").torque, -dot(M, r.frames.trunk.anterior), 1e-6);
      }
    }
  });

  test("chin-ups come out easier than wide pull-ups at body weight (the body swings behind the bar, forearms upright)", () => {
    const ex = load("pull-up");
    const peak = (vid) => { let p = 0; for (let x = 0; x <= 100; x += 5) for (const j of analyzeMulti(ex, ex.variants.find((v) => v.id === vid), x, { ...opts, loadKg: 0 }).joints) p = Math.max(p, j.effort); return p; };
    assert.ok(peak("chin-up") < peak("pull-up"), `chin-up ${peak("chin-up")} vs pull-up ${peak("pull-up")}`);
  });

  test("pull-up: each hand holds half the body; the body leans back as it rises; wide = adduction, chin-up = extension and elbows", () => {
    const r = run3d("pull-up", "pull-up", 50, undefined, { ...opts, loadKg: 10 });
    close(r.parts.F, ((75 + 10) * G) / 2, 1e-9);
    const leans = [0, 50, 100].map((x) => run3d("pull-up", "pull-up", x).parts.lean);
    assert.ok(leans[0] < leans[1] && leans[0] < leans[2], `lean ${leans}`); // most mid-pull, where the body swings behind the bar
    const w = run3d("pull-up", "pull-up", 50), c = run3d("pull-up", "chin-up", 50);
    assert.ok(J(w, "shoulder-add").torque > 3 * Math.abs(J(c, "shoulder-add").torque));
    assert.ok(J(c, "elbow").torque > Math.abs(J(w, "elbow").torque));
    assert.ok(J(c, "shoulder-ext").torque > 1.5 * J(w, "shoulder-ext").torque);
  });

  test("elbow strength grid: measured values at the grid points, bilinear in between, flat outside", () => {
    const ex = load("pull-up"), spec = ex.variants.find((v) => v.id === "chin-up").jointScale.elbow;
    close(jointScaleAt(spec, { shoulderAngle: 135, angle: 90 }), 0.7, 1e-12);
    close(jointScaleAt(spec, { shoulderAngle: 0, angle: 45 }), 1, 1e-12);
    close(jointScaleAt(spec, { shoulderAngle: 30, angle: 90 }), (1 + 0.82) / 2, 1e-12);
    close(jointScaleAt(spec, { shoulderAngle: 170, angle: 150 }), 0.75, 1e-12);
    // Chin-up grip is stronger than the pull-up grip at every grid point overhead.
    const pro = ex.variants.find((v) => v.id === "pull-up").jointScale.elbow;
    for (const e of [0, 45, 90, 120]) assert.ok(jointScaleAt(spec, { shoulderAngle: 135, angle: e }) > jointScaleAt(pro, { shoulderAngle: 135, angle: e }));
  });

  test("a muscle serving two joint components takes the larger demand (the lats)", () => {
    const ex = load("pull-up"), v = ex.variants[0], r = analyzeMulti(ex, v, 60, opts);
    const lats = muscleActivation(ex, v, r, 60).find((m) => m.id === "latissimus-dorsi");
    close(lats.value, Math.min(1, Math.max(J(r, "shoulder-ext").effort, J(r, "shoulder-add").effort)), 1e-12);
  });
}

// ---------- two-joint muscles in the multi-joint lifts ----------
test("rotator cuff: at least its EMG ratio of the main mover (bench: pectoralis, rows: lats), more where the rotation torque asks for it", () => {
  const acts = (id, vid, x) => { const ex = load(id), v = ex.variants.find((q) => q.id === vid), r = analyzeMulti(ex, v, x, { ...opts, loadKg: 40 }); return { ex, a: Object.fromEntries(muscleActivation(ex, v, r, x).map((m) => [m.id, m.value])) }; };
  for (const [id, vid, prime] of [["bench-press", "flat", "pectoralis"], ["seated-row", "upright", "latissimus-dorsi"], ["overhead-press", "standing", "anterior-deltoid"]]) {
    const { ex, a } = acts(id, vid, 50);
    for (const m of ex.muscles.filter((q) => q.follows)) {
      assert.equal(m.follows.muscle, prime);
      assert.ok(a[m.id] >= Math.min(1, a[prime] * interp(m.follows.ratio, 50)) - 1e-12, `${id} ${m.id}`);
    }
  }
  // Bench, flat: no rotation torque to speak of, so the cuff sits exactly on its ratio.
  const { a } = acts("bench-press", "flat", 50);
  close(a["rotator-cuff-ext"], Math.min(1, 1.4 * a.pectoralis), 1e-9);
  // The supraspinatus has no torque of its own: exactly its ratio (bench 0.9, rows 0.16, press 1.3).
  close(a.supraspinatus, 0.9 * a.pectoralis, 1e-9);
  const row = acts("seated-row", "upright", 50).a, press = acts("overhead-press", "standing", 50).a;
  close(row.supraspinatus, 0.16 * row["latissimus-dorsi"], 1e-9);
  close(press.supraspinatus, Math.min(1, 1.3 * press["anterior-deltoid"]), 1e-9);
  // Elbows out: the rotation torque mid-press asks the subscapularis for more than its ratio.
  assert.ok(acts("bench-press", "elbows-out", 50).a.subscapularis > 0.5 * acts("bench-press", "elbows-out", 50).a.pectoralis + 0.1);
});

test("two-joint muscles: calf strength follows the knee angle, hamstring (knee-flexor) strength the hip angle", () => {
  const ex = load("squat"), sc = ex.jointScale;
  // Cresswell et al.: 134.9 Nm straight, 103.7 Nm at 90°, relative to ~112.4 Nm at the base curve's 50°.
  close(jointScaleAt(sc.ankle, { torque: 10, angle: 0 }, { knee: { angle: 0 } }), 1.2, 1e-12);
  close(jointScaleAt(sc.ankle, { torque: 10, angle: 0 }, { knee: { angle: 90 } }), 0.92, 1e-12);
  close(jointScaleAt(sc.ankle, { torque: -10, angle: 0 }, { knee: { angle: 90 } }), 1, 1e-12); // dorsiflexors: no correction
  // Guex et al.: hip straight 62 Nm, hip 90° 110.1 Nm, relative to ~101 Nm at 70°; knee extensors untouched.
  close(jointScaleAt(sc.knee, { torque: -10, angle: 30 }, { hip: { angle: 0 } }), 0.61, 1e-12);
  close(jointScaleAt(sc.knee, { torque: 10, angle: 30 }, { hip: { angle: 0 } }), 1, 1e-12);
  // In the lifts: the RDL's knee-flexor demand now has a capacity, scaled by its hip angle.
  const rdl = load("romanian-deadlift"), v = rdl.variants[0];
  const r = analyzeMulti(rdl, v, 80, { ...opts, placement: { sidePush: 0 } });
  const k = J(r, "knee"), hip = J(r, "hip");
  assert.ok(k.torque < 0 && k.effort > 0);
  const kneeJ = rdl.joints.find((j) => j.id === "knee");
  const expect = interp(kneeJ.negative.points, k.angle) * kneeJ.negative.peakTorqueNm * interp(rdl.jointScale.knee.points, hip.angle);
  close(k.capacity, expect, 1e-9);
  // Squat: same ankle torque is easier on the calves near standing (knee straighter) than deep.
  const sq = (x) => J(analyzeMulti(ex, ex.variants[0], x, opts), "ankle");
  assert.ok(sq(10).strengthScale > sq(110).strengthScale);
});

test("arm lifts: the elbow moves smoothly through the range (no jumps between the two positions that fit)", () => {
  for (const id of ["bench-press", "overhead-press", "lat-pulldown", "pull-up"]) {
    const ex = load(id);
    for (const v of ex.variants) {
      let prev = null;
      for (let x = 0; x <= 100; x += 0.5) {
        const E = analyzeMulti(ex, v, x, { ...opts, loadKg: ex.defaults.loadKg }).frames.upperArm.to;
        if (prev) assert.ok(Math.hypot(E.x - prev.x, E.y - prev.y, E.z - prev.z) < 0.03, `${id}/${v.id} @${x}`);
        prev = E;
      }
    }
  }
});

test("3D squat: a wide, toes-out stance balances at every knee angle with a light bar (shin lean measured in the side view)", () => {
  const ex = load("squat");
  const v = ex.variants.find((x) => x.id === "wide");
  for (const kg of [0, 20, 40]) for (let x = 0; x <= 120; x += 10) {
    const r = analyzeMulti(ex, v, x, { ...opts, loadKg: kg });
    assert.ok(r.balance.ok, `${kg} kg @${x}`);
  }
});

test("holding loads: a load in the hands with the trunk horizontal gives W·d at L5/S1 and at mid-back", async () => {
  const { holding, v3 } = await import("../js/multijoint3d.js");
  // Massless body (kg = 0): only the 20 kg in the hands, 0.4 m in front of the hips along a
  // horizontal trunk, hanging straight down.
  const W = 20 * G, back = v3(1, 0, 0), pelvis = v3(0, 1, 0), S = v3(body.lengths.trunk, 1, 0);
  const hands = [{ at: v3(0.4, 0.5, 0.2), f: v3(0, -W / 2, 0) }, { at: v3(0.4, 0.5, -0.2), f: v3(0, -W / 2, 0) }];
  const h = Object.fromEntries(holding({ pelvis, back, S, hands, hang: true, kg: 0, body }).map((x) => [x.id, x]));
  assert.ok(Math.abs(h["lower-back"].torque - W * (0.4 - body.trunkParts.l5s1)) < 1e-9);
  assert.ok(Math.abs(h["upper-back"].torque - W * (0.4 - body.lengths.trunk / 2)) < 1e-9);
  assert.ok(Math.abs(h.grip.kgPerHand - 10) < 1e-9);
  // Shoulder, per arm: the hand 0.4 − trunk length behind the shoulder → negative (bar behind).
  assert.ok(Math.abs(h.shoulders.torque - (W / 2) * (0.4 - body.lengths.trunk)) < 1e-9);
  // Upright trunk, bar straight under the shoulders: nothing to hold at the back or shoulders.
  const up = Object.fromEntries(holding({ pelvis, back: v3(0, 1, 0), S: v3(0, 1 + body.lengths.trunk, 0), kg: 0, body, hang: true,
    hands: [{ at: v3(0, 0.6, 0.2), f: v3(0, -W / 2, 0) }, { at: v3(0, 0.6, -0.2), f: v3(0, -W / 2, 0) }] }).map((x) => [x.id, x]));
  for (const id of ["lower-back", "upper-back", "shoulders"]) assert.ok(Math.abs(up[id].torque) < 1e-9, id);
  // Massless body: the shoulder blades hold half the load, all of it away from the back with the
  // trunk horizontal, all of it along the trunk upright.
  close(h["shoulder-blades"].kgPerSide, 10, 1e-9);
  assert.match(h["shoulder-blades"].note, /0\.0 kg towards the hips .* 10\.0 kg away/);
  assert.match(up["shoulder-blades"].note, /10\.0 kg towards the hips .* 0\.0 kg away/);
});

test("holding loads everywhere the same physics applies: grip in pulls, dumbbells in the split squat, neck and shoulder blades in planks", () => {
  const at = (id, vid, x, loadKg) => { const ex = load(id); return analyzeMulti(ex, ex.variants.find((v) => v.id === vid), x, { ...opts, loadKg }); };
  const hold = (r, id) => r.holding.find((h) => h.id === id);
  // Pull-up hanging still at the bottom: each hand holds half of body and load.
  close(hold(at("pull-up", "pull-up", 0, 0), "grip").kgPerHand, 75 / 2, 0.5);
  // Split squat with dumbbells: grip and shoulder blades like the deadlift's; with a bar, none.
  close(hold(at("split-squat", "bulgarian", 50, 30), "grip").kgPerHand, 15, 1e-9);
  assert.ok(hold(at("split-squat", "bulgarian", 50, 30), "shoulder-blades"));
  assert.ok(!hold(at("split-squat", "split", 50, 30), "grip"));
  // Plank: the support's push less the arm's weight, per arm; the neck holds the head out in front.
  const p = at("plank", "forearm", 0, 0), m = body.mass;
  close(hold(p, "shoulder-blades").kgPerSide, p.reactions.support / 2 / G - (m.upperArm + m.forearmHand) * 75, 1e-9);
  assert.ok(hold(p, "neck").torque > 5 && hold(p, "neck").torque <= body.trunkParts.head * 75 * G * 0.13 + 1e-9);
});

test("holding loads: lower back against 270 Nm and grip against 51 kg per hand, scaled by the strength slider; none without a norm", () => {
  const ex = load("deadlift"), v = ex.variants[0];
  const at = (pct) => Object.fromEntries(analyzeMulti(ex, v, 50, { ...opts, loadKg: 100, strengthPct: pct }).holding.map((h) => [h.id, h]));
  const h = at(100), half = at(50);
  close(h["lower-back"].effort, h["lower-back"].torque / 270, 1e-9);
  close(h.grip.effort, 50 / 51, 1e-9);
  close(half.grip.effort, 2 * h.grip.effort, 1e-9);
  for (const id of ["upper-back", "neck", "shoulder-blades"]) assert.equal(h[id].effort, undefined, id);
});

test("rows and pulls: rear deltoid, mid-back and pull-up cuff at least their EMG ratio of the lats", () => {
  for (const [id, vid, m, k] of [["seated-row", "upright", "posterior-deltoid", 0.7], ["bent-over-row", "barbell", "mid-back", 0.7], ["pull-up", "pull-up", "rotator-cuff-ext", 0.6], ["lat-pulldown", "wide", "rotator-cuff-ext", 0.6]]) {
    const ex = load(id), v = ex.variants.find((q) => q.id === vid), r = analyzeMulti(ex, v, 50, { ...opts, loadKg: 40 });
    const a = Object.fromEntries(muscleActivation(ex, v, r, 50).map((q) => [q.id, q.value]));
    assert.ok(a[m] >= Math.min(1, k * a["latissimus-dorsi"]) - 1e-12, `${id} ${m}`);
  }
});

test("holding loads: the neck extensors hold the head's weight 0.13 m out with the trunk horizontal, nothing upright", async () => {
  const { holding, v3 } = await import("../js/multijoint3d.js");
  const kg = 75, pelvis = v3(0, 1, 0), at = (back, S) => holding({ pelvis, back, S, kg, body }).find((x) => x.id === "neck").torque;
  close(at(v3(1, 0, 0), v3(body.lengths.trunk, 1, 0)), body.trunkParts.head * kg * G * 0.13, 1e-9);
  close(at(v3(0, 1, 0), v3(0, 1 + body.lengths.trunk, 0)), 0, 1e-9);
});

test("holding loads: the RDL's lower-back moment grows with the hinge and stays below both hips together", () => {
  const ex = JSON.parse(readFileSync(new URL("../data/exercises/romanian-deadlift.json", import.meta.url)));
  const v = ex.variants[0];
  const at = (x) => analyzeMulti(ex, v, x, { loadKg: 50, bodyMassKg: 75, body, strengthPct: 100 });
  const lb = (r) => r.holding.find((h) => h.id === "lower-back").torque;
  assert.ok(lb(at(90)) > lb(at(45)) && lb(at(45)) > lb(at(0)));
  const r = at(90);
  assert.ok(lb(r) > 0 && lb(r) < 2 * r.joints.find((j) => j.id === "hip").torque);
});

test("incline bench, elbows set by hand: the elbow stays on the feet side all the way up (no flip beside the head)", async () => {
  const { analyzeMulti } = await import("../js/multijoint.js");
  const ex = JSON.parse(readFileSync(new URL("../data/exercises/bench-press.json", import.meta.url)));
  const body = JSON.parse(readFileSync(new URL("../data/body.json", import.meta.url)));
  const v = ex.variants.find((x) => x.id === "incline");
  for (const elbowOut of [-0.06, 0, 0.06]) {
    let prev = null;
    for (let x = 0; x <= 90; x += 5) {
      const r = analyzeMulti(ex, v, x, { loadKg: 50, bodyMassKg: 75, body, placement: { ...v.params, elbowOut } });
      const flare = +r.info[0].text.match(/: (-?\d+)°/)[1];
      if (prev != null) assert.ok(Math.abs(flare - prev) < 25, `elbowOut ${elbowOut} @${x}: flare ${prev}° → ${flare}°`);
      prev = flare;
    }
  }
});

test("hand-computed: incline bench at lockout, the abductors hold half the bar × the hand's sideways offset × sin(incline); none on a flat bench", async () => {
  const { analyzeMulti } = await import("../js/multijoint.js");
  const ex = load("bench-press");
  const run = (id) => { const v = ex.variants.find((x) => x.id === id); return [v, analyzeMulti(ex, v, 100, { loadKg: 60, bodyMassKg: 75, body, placement: { ...v.params, barSpread: 0 } })]; };
  const [, flat] = run("flat");
  close(flat.joints.find((j) => j.id === "shoulder-abd").torque, 0, 1e-9);
  const [v, inc] = run("incline");
  // Bar over the shoulders at lockout: the only lever is sideways (grip half-width − shoulder half-width).
  const dz = v.params.gripHalf - body.lengths.shoulderHalfWidth;
  const m = inc.moments.shoulder; // includes the arm's own weight, so compare the bar's part via the total about the trunk's axes
  const t = (v.params.incline * Math.PI) / 180;
  const abd = inc.joints.find((j) => j.id === "shoulder-abd").torque;
  close(abd, m.x * Math.sin(t) + m.y * Math.cos(t), 1e-9);
  // The bar's share alone: 30 kg × g × dz × sin 30°, the arm adding a little.
  const bar = 30 * 9.81 * dz * Math.sin(t);
  assert.ok(abd > bar * 0.95 && abd < bar * 1.4, `${abd} vs bar ${bar}`);
});

test("hand-computed: hip thrust quadriceps = (knee torque + hamstrings' activation × knee-flexion strength × 0.75) ÷ knee-extension strength", async () => {
  const { analyzeMulti } = await import("../js/multijoint.js");
  const { interp } = await import("../js/physics.js");
  const ex = load("hip-thrust");
  const v = ex.variants[0];
  const r = analyzeMulti(ex, v, 10, { loadKg: 50, bodyMassKg: 75, body, placement: v.params });
  const act = Object.fromEntries(muscleActivation(ex, v, r, 10).map((m) => [m.id, m.value]));
  const k = r.joints.find((j) => j.id === "knee");
  assert.ok(k.torque > 0);
  const flex = interp(k.negative.points, k.angle) * k.negative.peakTorqueNm; // strength 100%, no posture correction
  const q = ex.muscles.find((m) => m.id === "quadriceps");
  const expected = ((k.torque + act.hamstrings * flex * 0.75) / k.capacity) * interp(q.weight, k.angle);
  close(act.quadriceps, Math.max(k.effort * interp(q.weight, k.angle), expected), 1e-9);
  assert.ok(act.quadriceps > k.effort * interp(q.weight, k.angle) + 0.02, "the hamstrings' pull adds to the quadriceps");
});

test("knee direction: the quadriceps only work when the knee needs extending; in a bridge the hamstrings take the knee's flexion", async () => {
  const { sampleMulti } = await import("../js/multijoint.js");
  for (const id of ["squat", "deadlift", "hip-thrust", "leg-press", "split-squat"]) {
    const ex = load(id);
    for (const v of ex.variants) for (const r of sampleMulti(ex, v, { loadKg: ex.defaults.loadKg, bodyMassKg: 75, body, placement: v.params })) {
      const k = r.joints.find((j) => j.id === "knee");
      if (k.torque >= 0) continue;
      const q = muscleActivation(ex, v, r, r.angle).find((m) => m.id === "quadriceps");
      if (!q.coContract) assert.equal(q.value, 0, `${id}/${v.id} @${r.angle}`); // co-contraction (hip thrust) may hold against the hamstrings' excess
    }
  }
  const ex = load("hip-thrust"), v = ex.variants.find((x) => x.id === "bridge");
  const r = analyzeMulti(ex, v, 60, { loadKg: 60, bodyMassKg: 75, body, placement: v.params });
  const k = r.joints.find((j) => j.id === "knee");
  assert.ok(k.torque < 0);
  const h = muscleActivation(ex, v, r, 60).find((m) => m.id === "hamstrings");
  assert.ok(h.value >= Math.min(1, k.effort * interp(h.weight, k.angle)) - 1e-9);
});

test("rows: the shoulder blades (3D) slide out when reached forward and in towards the spine when squeezed", () => {
  for (const id of ["bent-over-row", "seated-row"]) {
    const ex = load(id), v = ex.variants[0];
    const inner = (x, travel) => {
      const blades = analyzeMulti(ex, v, x, { ...opts, loadKg: 40, placement: { scapTravel: travel } }).scene.filter((p) => p.cls === "scapula3d");
      assert.equal(blades.length, 2);
      return Math.min(...blades[0].pts.map((p) => Math.abs(p.z)));
    };
    assert.ok(inner(0, 0.08) > inner(0, 0) + 0.03 && inner(100, 0.08) < inner(100, 0) - 0.03, id);
    close(inner(0, 0), inner(100, 0)); // no travel: they stay put
  }
});

test("pull-up and pulldown: the shoulder blades (3D) ride up with the shoulders overhead and down at the end, turned upwards with the arms overhead", () => {
  for (const id of ["pull-up", "lat-pulldown"]) {
    const ex = load(id), v = ex.variants[0];
    const blade = (x, travel) => {
      const r = analyzeMulti(ex, v, x, { ...opts, loadKg: 40, placement: { scapTravel: travel } });
      return { t: r.frames.trunk, pts: r.scene.find((p) => p.cls === "scapula3d").pts };
    };
    // Height of the corner at the shoulder (the turn's pivot) above the shoulders' level, along the trunk.
    const lift = (x, travel) => {
      const { t, pts } = blade(x, travel), up = { x: t.to.x - t.from.x, y: t.to.y - t.from.y, z: t.to.z - t.from.z }, n = Math.hypot(up.x, up.y, up.z);
      return ((pts[0].x - t.to.x) * up.x + (pts[0].y - t.to.y) * up.y + (pts[0].z - t.to.z) * up.z) / n;
    };
    close(lift(0, 0.08) - lift(0, 0), 0.04, 1e-9);
    close(lift(100, 0.08) - lift(100, 0), -0.04, 1e-9);
    // Upward rotation (Braman et al.): the bottom corner further out with the arms overhead.
    assert.ok(Math.abs(blade(0, 0).pts[2].z) > Math.abs(blade(100, 0).pts[2].z) + 0.03, id);
  }
});

test("bench press: the shoulder blades (3D) squeeze together and move along the body with the sliders", () => {
  const ex = load("bench-press"), v = ex.variants[0];
  const blade = (placement) => analyzeMulti(ex, v, 50, { ...opts, loadKg: 40, placement }).scene.find((p) => p.cls === "scapula3d").pts;
  const inner = (pts) => Math.abs(pts[1].z);
  close(inner(blade({})) - inner(blade({ scapRetract: 0.04 })), 0.04, 0.003); // the inner edge 4 cm in (round the ribs)
  // Down along the body = towards the feet (+x on a flat bench), by the slider's amount.
  close(blade({ scapElevate: -0.03 })[0].x - blade({})[0].x, 0.03, 1e-9);
});

test("rows: the lower back (L5/S1) holds everything above it, against the measured lumbar strength; the erector spinae follow it", () => {
  const at = (id, vid, x) => { const ex = load(id); return analyzeMulti(ex, ex.variants.find((v) => v.id === vid), x, { ...opts, loadKg: 40 }).joints.find((j) => j.id === "lumbar"); };
  // Bent over: a flatter trunk asks more of the lower back; pulling the bar in asks less.
  assert.ok(at("bent-over-row", "pendlay", 0).torque > at("bent-over-row", "barbell", 0).torque);
  assert.ok(at("bent-over-row", "barbell", 100).torque < at("bent-over-row", "barbell", 0).torque);
  // The whole trunk's moment is less than both hips' (the pelvis is below L5/S1) but of the same order.
  const ex = load("bent-over-row"), r = analyzeMulti(ex, ex.variants[0], 50, { ...opts, loadKg: 40 });
  const hip = r.joints.find((j) => j.id === "hip").torque, lum = r.joints.find((j) => j.id === "lumbar").torque;
  assert.ok(lum < 2 * hip && lum > hip, `${lum} vs hips ${2 * hip}`);
  // Seated: the cable's pull is largest with the arms reaching forward; a chest pad holds the trunk.
  assert.ok(at("seated-row", "upright", 0).torque > at("seated-row", "upright", 100).torque);
  assert.equal(at("seated-row", "chest-supported", 50).torque, 0);
  // Strength: the same lifting-posture norm as the holding loads' lower back.
  close(at("bent-over-row", "barbell", 50).capacity, body.holdingStrength["lower-back"].nm, 1e-6);
  for (const id of ["bent-over-row", "seated-row"]) assert.equal(load(id).muscles.find((m) => m.id === "erector-spinae").joint, "lumbar");
});

test("hip thrust holding loads: with a massless body only the bench's push acts above L5/S1, so the lower back holds push × its horizontal distance from the shoulders", () => {
  const ex = load("hip-thrust"), v = ex.variants.find((q) => q.id === "barbell");
  for (const x of [0, 45]) {
    const r = analyzeMulti(ex, v, x, { ...opts, loadKg: 60, bodyMassKg: 0 });
    const { from: pelvis, to: Sm } = r.frames.trunk, R = r.reactions.shoulder;
    const d = Math.hypot(Sm.x - pelvis.x, Sm.y - pelvis.y), l5x = pelvis.x + ((Sm.x - pelvis.x) / d) * body.trunkParts.l5s1;
    const h = Object.fromEntries(r.holding.map((q) => [q.id, q]));
    assert.ok(R > 0);
    close(h["lower-back"].torque, R * (l5x - Sm.x), 1e-9);
    assert.ok(h["lower-back"].torque > 0, "the back extensors hold it"); // the bench curls the trunk up
    close(h.neck.torque, 0, 1e-12); // no head weight
  }
});

// ---------- body proportions ----------
test("proportionedBody: typical values give the body itself; height, thigh ÷ shin, torso and arms change only the lengths", () => {
  assert.equal(proportionedBody(body, {}), body);
  assert.equal(proportionedBody(body, { height: body.proportions.referenceHeightCm, thighShin: body.lengths.thigh / body.lengths.shank, trunk: 1, arms: 1 }), body);
  const L0 = body.lengths;
  const tall = proportionedBody(body, { height: 1.1 * body.proportions.referenceHeightCm }).lengths;
  for (const k of Object.keys(L0)) close(tall[k], 1.1 * L0[k], 1e-12);
  const longThigh = proportionedBody(body, { thighShin: 1.2 }).lengths;
  close(longThigh.thigh / longThigh.shank, 1.2, 1e-12);
  close(longThigh.thigh + longThigh.shank, L0.thigh + L0.shank, 1e-12); // same leg length
  const torso = proportionedBody(body, { trunk: 1.1 }).lengths;
  close(torso.trunk, 1.1 * L0.trunk, 1e-12);
  close(torso.trunk + torso.thigh + torso.shank, L0.trunk + L0.thigh + L0.shank, 1e-12); // height stays
  const arms = proportionedBody(body, { arms: 0.9 }).lengths;
  close(arms.upperArm, 0.9 * L0.upperArm, 1e-12);
  close(arms.forearm, 0.9 * L0.forearm, 1e-12);
  assert.equal(proportionedBody(body, { arms: 0.9 }).mass, body.mass); // masses stay fractions of body mass
  for (const p of body.proportions.presets) {
    for (const k of ["thighShin", "trunk", "arms"]) {
      const [lo, hi] = body.proportions.ranges[k];
      assert.ok(p[k] >= lo && p[k] <= hi, `${p.id} ${k} inside the slider range`);
    }
  }
});

test("squat with long thighs (Demers et al. 2018, Lee et al. 2025): same trunk lean for the thigh angle, shin further forward, more knee torque; balanced", () => {
  const ex = load("squat");
  const v = ex.variants[0];
  const shin = (r) => { const knee = J(r, "knee").at, ankle = J(r, "ankle").at; return Math.atan2(knee.x - ankle.x, knee.y - ankle.y); };
  const at = (thighShin) => analyzeMulti(ex, v, 90, { ...opts, body: proportionedBody(body, { thighShin }) });
  const short = at(0.87), typical = at(1), long = at(1.15);
  for (const r of [short, typical, long]) {
    assert.ok(r.balance.ok);
    close(r.balance.com, r.balance.x, 1e-6);
  }
  assert.ok(J(long, "knee").torque > J(typical, "knee").torque && J(typical, "knee").torque > J(short, "knee").torque, "knee torque grows with thigh ÷ shin");
  assert.ok(shin(long) > shin(short), "the shin leans further with long thighs");
  close(J(long, "hip").torque, J(short, "hip").torque, 0.1 * J(typical, "hip").torque); // the trunk keeps its lean
  // Typical proportions: the variant's own rule, unchanged.
  close(J(typical, "knee").torque, J(analyzeMulti(ex, v, 90, opts), "knee").torque, 1e-9);
});

test("squat with other proportions: no jumps as thigh ÷ shin changes (the wide stance's thigh angle folds back past ~130° knee)", () => {
  const ex = load("squat");
  for (const v of ex.variants) for (const x of [60, 90, 110, 120]) {
    let prev = null;
    for (let ts = 0.84; ts <= 1.16; ts += 0.01) {
      const r = analyzeMulti(ex, v, x, { ...opts, body: proportionedBody(body, { thighShin: ts }) });
      const now = { knee: J(r, "knee").torque, hip: J(r, "hip").torque };
      if (prev) for (const k of ["knee", "hip"]) assert.ok(Math.abs(now[k] - prev[k]) < 5, `${v.id} ${x}° thigh ÷ shin ${ts.toFixed(2)}: ${k} ${prev[k].toFixed(1)} → ${now[k].toFixed(1)} Nm`);
      prev = now;
    }
  }
});

test("deadlift with long or short arms: still balanced off the floor", () => {
  for (const arms of [0.94, 1.06]) {
    const r = run("deadlift", "conventional", 0, { ...opts, body: proportionedBody(body, { arms }) });
    assert.ok(r.balance.ok);
    close(r.balance.com, r.balance.x, 1e-6);
  }
});

// ---------- push-up in 3D ----------
{
  const ex = load("push-up");
  const preset = (vid) => ex.variants.find((v) => v.id === vid);
  const at = (vid, x, placement, o = opts) => analyzeMulti(ex, preset(vid), x, { ...o, loadKg: 0, placement });
  const BM = opts.bodyMassKg * G;

  test("push-up: hands and toes carry the whole weight; the hip moment is the same from the legs' side and the trunk's", () => {
    for (const v of ex.variants) {
      for (const x of [0, 50, 100]) {
        const r = at(v.id, x);
        close(r.check.handsR + r.check.toeR, r.check.weight, 1e-6);
        close(J(r, "hip").torque, r.check.hipFromTrunk, 1e-6);
        assert.ok(J(r, "lumbar").torque > 0 && J(r, "hip").torque > 0, `${v.id}@${x}: the abdominals and hip flexors hold the body from sagging`);
      }
    }
  });

  test("push-up: the lower back's moment lies between the toes' push × its lever and that less the legs' whole weight on the same lever", () => {
    // Straight on the floor at lockout: every force is vertical, so moments are force × horizontal distance.
    const r = at("regular", 100);
    const L5 = J(r, "lumbar").at, toe = r.forces[2].at, m = body.mass, kg = opts.bodyMassKg;
    const u = { x: J(r, "hip").at.x - L5.x, y: J(r, "hip").at.y - L5.y };
    assert.ok(u.x < 0, "the hips lie towards the toes");
    const toeMoment = r.check.toeR * (L5.x - toe.x);
    // The weights below L5/S1 (both legs, the pelvis) all sit between the toes and L5/S1: they reduce it.
    const legsKg = 2 * (m.foot + m.shank + m.thigh) * kg + body.trunkParts.lowerTrunk * kg;
    assert.ok(J(r, "lumbar").torque < toeMoment && J(r, "lumbar").torque > toeMoment - legsKg * G * (L5.x - toe.x));
  });

  test("push-up: the hands' share of the body near Suprak et al.'s static measurements", () => {
    const share = (vid, x) => at(vid, x).check.handsR / BM;
    close(share("regular", 100), 0.69, 0.03); close(share("regular", 0), 0.75, 0.03); // 69%, 75%
    close(share("knees", 100), 0.54, 0.03); close(share("knees", 0), 0.62, 0.03); // 54%, 62%
    // Hands set further towards the head carry less: they sit further from the body's weight.
    assert.ok(at("regular", 100, { handFwd: 0.15 }).check.handsR < at("regular", 100).check.handsR);
  });

  test("push-up: elbow moments in Donkers et al.'s order (together > normal > apart; towards the head > normal > towards the feet)", () => {
    const peak = (vid, placement) => Math.max(...[0, 10, 20, 30, 40, 50].map((x) => J(at(vid, x, placement), "elbow").torque));
    const n = peak("regular");
    assert.ok(peak("narrow") > n && n > peak("wide"));
    assert.ok(peak("regular", { handFwd: 0.15 }) > n && n > peak("regular", { handFwd: -0.15 }));
    // The model's elbow runs high: within 1.5–2.5× the measured 23 Nm (70 kg; scaled to 75 kg here),
    // and the triceps stays below its maximum in the regular push-up (measured: 56% of it).
    const measured = 23.06 * 75 / 70;
    assert.ok(n > 1.5 * measured && n < 2.5 * measured, `${n}`);
    for (const x of [0, 10, 20, 30, 50]) assert.ok(J(at("regular", x), "elbow").effort < 1);
  });

  test("push-up: the shoulder blades' measured turn (Suprak et al. 2013 less Ludewig et al. 2009's standing 41.1°), by elbow angle", () => {
    close(pushUpProtraction(105), 44.50 - 41.1, 1e-9); close(pushUpProtraction(35), 59.54 - 41.1, 1e-9);
    close(pushUpProtraction(70), (51.00 + 52.93) / 2 - 41.1, 1e-9); // halfway between 75° and 65°
    close(pushUpProtraction(150), pushUpProtraction(105), 1e-9); close(pushUpProtraction(0), pushUpProtraction(35), 1e-9); // ends hold
  });

  test("push-up: turning the shoulder blade carries the shoulder joint round the collarbone's inner end", () => {
    // With the model's own shoulder width (17 cm) the joint sits 14.45 cm out and 2.39 cm back from
    // the sternoclavicular joint; turned until it points straight out, it has come 2.39 cm forward.
    const L = { shoulderHalfWidth: 0.17 }, front = { x: 1, y: 0, z: 0 };
    const d = protractedShoulder((Math.atan2(0.0239, 0.1445) * 180) / Math.PI, L, front);
    close(d.x, 0.0239, 1e-9); close(d.z, Math.hypot(0.1445, 0.0239) - 0.1445, 1e-9); close(d.y, 0, 1e-12);
    close(len(protractedShoulder(0, L, front)), 0, 1e-12);
  });

  test("push-up: the upper arm stands from the trunk as Suprak et al. 2013 measured (elbow 105° to 35°); the arms still lock out", () => {
    const meanElevation = (vid) => {
      const el = [];
      for (let x = 0; x <= 100; x += 2) { const r = at(vid, x); const e = J(r, "elbow").angle; if (e <= 105 && e >= 35) el.push(J(r, "shoulder-flex").angle); }
      return el.reduce((a, b) => a + b, 0) / el.length;
    };
    close(meanElevation("regular"), 53.6, 3); // self-chosen
    close(meanElevation("narrow"), 35.5, 3); // arms brushing the sides
    for (const v of ex.variants) assert.ok(J(at(v.id, 100), "elbow").angle < 25, `${v.id}: nearly straight at the top`);
  });
}

// ---------- Nordic curl ----------
{
  const ex = load("nordic-curl");
  const preset = (vid) => ex.variants.find((v) => v.id === vid);
  const at = (vid, x, placement = {}, kg = 75) => analyzeMulti(ex, preset(vid), x, { body, bodyMassKg: kg, loadKg: 0, placement });

  test("Nordic curl: upright, only the arms held a little forward load the knee; leaning, the moment grows", () => {
    const k0 = J(at("standard", 0), "knee").torque;
    assert.ok(k0 > 0 && k0 < 5, `${k0}`);
    let prev = k0;
    for (let x = 10; x <= 90; x += 10) { const k = J(at("standard", x), "knee").torque; assert.ok(k > prev); prev = k; }
  });

  test("Nordic curl: the knee moment by hand (per leg): half of Σ m·g × horizontal distance from the knee", () => {
    const r = at("standard", 40), K = J(r, "knee").at, kg = 75, m = body.mass, tp = body.trunkParts, L = body.lengths;
    // Body straight 40° forward: everything above the knee lies on one line; the arms hang 3 cm in front of it.
    const s = Math.sin((40 * Math.PI) / 180), c = Math.cos((40 * Math.PI) / 180);
    const along = [[2 * m.thigh, body.com.thigh * L.thigh], [tp.lowerTrunk, L.thigh + 0.04], [tp.middleTrunk, L.thigh + tp.l5s1 + 0.7 * (L.trunk / 2 - tp.l5s1)],
      [tp.upperTrunk, L.thigh + 0.75 * L.trunk], [tp.head, L.thigh + L.trunk + 0.13]];
    // Arms along the body, the elbow 3 cm towards the chest, the hand 12 cm up the trunk and 31 cm out
    // (the solver's set-up); a point d along the body and f towards the chest lies d·sin + f·cos in front.
    const top = L.thigh + L.trunk, cu = body.com.upperArm, cf = body.com.forearmHand;
    along.push([2 * m.upperArm, top - cu * L.upperArm, 0.03 * cu], [2 * m.forearmHand, top - L.upperArm + 0.12 * cf, 0.03 + 0.28 * cf]);
    const M = along.reduce((t, [f, d, fr = 0]) => t + f * kg * G * (d * s + fr * c), 0);
    close(J(r, "knee").torque, M / 2, 1e-6);
    close(K.x, 0, 1e-12);
  });

  test("Nordic curl: near Šarabon et al.'s peak (298 Nm, both legs, 74 kg, 56° from the start, hips bent 9°) and Opar et al.'s hook force", () => {
    const r = at("standard", 56, { hipFlex: 9.4 }, 74);
    const both = 2 * J(r, "knee").torque;
    assert.ok(both > 298 * 0.9 && both < 298 * 1.15, `${both}`);
    assert.ok(r.check.hookPerLeg > 300 && r.check.hookPerLeg < 420, `${r.check.hookPerLeg}`); // Opar: 345–361 N
  });

  test("Nordic curl: a slope moves the same moment to knees straighter by the slope; the break comes later, as Šarabon et al. measured", () => {
    close(J(at("slope20", 70), "knee").torque, J(at("standard", 50), "knee").torque, 1e-9);
    const brk = (vid) => { for (let x = 0; x <= 90; x += 1) if (J(at(vid, x), "knee").effort >= 1) return x; return 91; };
    const b0 = brk("standard"), b20 = brk("slope20"), b40 = brk("slope40");
    assert.ok(Math.abs(b0 - 56) <= 8 && Math.abs(b20 - 75) <= 8 && Math.abs(b40 - 88) <= 8, `${b0} ${b20} ${b40}`);
  });
}

// ---------- Copenhagen plank ----------
{
  const ex = load("copenhagen-plank");
  const preset = (vid) => ex.variants.find((v) => v.id === vid);
  const at = (vid, x, kg = 75, loadKg = 0) => analyzeMulti(ex, preset(vid), x, { body, bodyMassKg: kg, loadKg, placement: {} });

  test("Copenhagen plank: bench + elbow carry the weight; the top hip's moment is the same from both sides", () => {
    for (const vid of ["long", "short", "partner"]) for (const x of [0, 15, 30]) {
      const r = at(vid, x, 75, 10);
      close(r.reactions.bench + r.reactions.elbow, (75 + 10) * G, 1e-6);
      close(J(r, "hip").torque, r.check.hipFromTrunk, 1e-6);
    }
  });

  test("Copenhagen plank: the top hip by hand: bench push × its distance − the top leg's weight × its distance", () => {
    const r = at("long", 0), H = J(r, "hip").at, kg = 75, m = body.mass, c = body.com, L = body.lengths;
    const [K, Hh] = r.segs.thigh, [A] = r.segs.shank, B = A; // long lever: the bench is under the ankle
    const lerpX = (p, q, t) => p.x + (q.x - p.x) * t;
    const legM = (m.thigh * (H.x - lerpX(K, Hh, c.thigh)) + m.shank * (H.x - lerpX(A, K, c.shank))) * kg * G;
    const d1 = { x: (H.x - A.x) / (L.thigh + L.shank) }; // the foot's centre 3 cm past the ankle along the leg
    const footM = m.foot * kg * G * (H.x - (A.x - 0.03 * d1.x));
    close(J(r, "hip").torque, r.reactions.bench * (H.x - B.x) - legM - footM, 1e-6);
  });

  test("Copenhagen plank: the bench's push near O'Connor et al.'s 3.3 N per kg (long lever, held straight); the short lever loads the top hip less", () => {
    const r = at("long", 0, 96.4);
    const perKg = r.reactions.bench / 96.4;
    assert.ok(perKg > 3.29 * 0.85 && perKg < 3.29 * 1.15, `${perKg}`);
    assert.ok(J(at("short", 0), "hip").torque < 0.75 * J(at("long", 0), "hip").torque);
  });
}

// One-arm pull-up / chin-up (pullOne3d): the whole body hangs from one hand.
{
  const ex = load("one-arm-pull-up");
  const preset = (vid) => ex.variants.find((v) => v.id === vid);
  const at = (vid, x, placement = {}, kg = 75, loadKg = 0) => analyzeMulti(ex, preset(vid), x, { body, bodyMassKg: kg, loadKg, placement });

  test("one-arm pull-up: hanging still, the centre of mass is straight under the hand (every variant and set-up)", () => {
    for (const vid of ["one-arm-pull-up", "one-arm-chin-up", "assisted"]) for (const x of [0, 30, 60, 100]) {
      for (const placement of [{}, { legs: "relaxed" }, { girdle: "passive" }, { turn: 0, swing: 0 }]) {
        const r = at(vid, x, placement, 75, 5);
        close(r.check.com.x, r.check.hand.x, 1e-5);
        close(r.check.com.z, r.check.hand.z, 1e-5);
      }
    }
  });

  test("one-arm pull-up: the hand carries the whole weight and any belt load; the free hand's pull on the wrist comes off it", () => {
    close(at("one-arm-chin-up", 40, {}, 75, 10).parts.F, 85 * G, 1e-9);
    close(at("assisted", 40, {}, 75, 0).parts.F, 75 * G * 0.7, 1e-9);
    const solo = J(at("one-arm-chin-up", 50), "elbow").torque, helped = J(at("assisted", 50), "elbow").torque;
    assert.ok(helped < 0.8 * solo, `${helped} vs ${solo}`);
  });

  test("one-arm pull-up: hanging from a straight arm, plumb under the hand, the shoulder carries the body with almost no turning moment", () => {
    const r = at("one-arm-chin-up", 0);
    for (const id of ["shoulder-ext", "shoulder-add", "shoulder-rotation"]) assert.ok(Math.abs(J(r, id).torque) < 1, `${id} ${J(r, id).torque}`);
  });

  test("one-arm pull-up: the lower back's side-bend by hand: what hangs below L5/S1 × its sideways reach (tipped by the tilt)", () => {
    const r = at("one-arm-chin-up", 0, { turn: 90, swing: 0 }), kg = 75, m = body.mass, tp = body.trunkParts, L = body.lengths;
    const legsKg = 2 * (m.thigh + m.shank + m.foot) * kg, legLen = L.thigh + L.shank;
    const tilt = (r.parts.tilt * Math.PI) / 180, lean = (r.parts.lean * Math.PI) / 180;
    // Straight legs in line with the trunk: everything below L5 hangs along the trunk's axis; the
    // two hips' sideways offsets cancel. The lean (near 0 here) tips that axis in the other plane.
    const reach = tp.lowerTrunk * kg * (tp.l5s1 - 0.04) + legsKg * (tp.l5s1 + 0.45 * legLen);
    close(Math.abs(J(r, "lumbar-side").torque), G * reach * Math.sin(tilt) * Math.cos(lean), 0.05);
  });

  test("one-arm pull-up: on \"auto\", one turn and one swing for the whole pull (no twisting back and forth)", () => {
    for (const v of ex.variants) {
      const parts = [0, 17, 18, 19, 50, 100].map((x) => at(v.id, x).parts);
      for (const p of parts) {
        close(p.turn, parts[0].turn, 1e-9);
        close(p.swing, parts[0].swing, 1e-9);
      }
      assert.ok(parts[0].turn >= 0 && parts[0].turn <= 90 && parts[0].swing >= 0 && parts[0].swing <= 0.3);
    }
  });
  test("one-arm pull-up: the 90° lock-off at typical strength needs more than Labott et al.'s climbers held (0.88 × body weight)", () => {
    const v = preset("lock-off"), r = at("lock-off", v.hold.angle);
    close(J(r, "elbow").angle, 90, 8);
    const worst = Math.max(...r.joints.filter((j) => j.effort != null).map((j) => j.effort));
    // Typical (untrained) strength lifts 1/worst of the body weight one-armed: below the climbers' 0.88.
    assert.ok(1 / worst < 0.88 && 1 / worst > 0.4, `${1 / worst}`);
  });
}

test("squat: the knees never fall inside the toes further than standing, and don't come in at the bottom", () => {
  const ex = load("squat");
  for (const v of ex.variants.filter((q) => !q.params.kneeTrack)) {
    const toe = (v.params.toeOut * Math.PI) / 180, most = (v.params.halfWidth - body.lengths.hipHalfWidth) * Math.cos(toe) * 0.5; // the straight leg's knee: halfway (shank = thigh)
    const [a, b] = v.angleRange ?? ex.angleRange;
    let last = 0;
    for (let i = 0; i <= 30; i++) {
      const { shank } = analyzeMulti(ex, v, a + ((b - a) * i) / 30, { loadKg: 40, bodyMassKg: 75, body }).frames, K = shank.from, A = shank.to;
      const inside = (K.x - A.x) * Math.sin(toe) - (K.z - A.z) * Math.cos(toe);
      assert.ok(inside <= most + 0.004, `${v.id} step ${i}: ${inside} > ${most}`);
      assert.ok(K.z > last - 0.008, `${v.id} step ${i}: the knee comes in`);
      last = K.z;
    }
  }
});

test("pull-up: the body moves smoothly through the whole lift, and the chosen posture is still close to the least effort", () => {
  const ex = load("pull-up");
  for (const v of ex.variants) for (const loadKg of [0, 20]) {
    const at = (x, placement = {}) => analyzeMulti(ex, v, x, { loadKg, bodyMassKg: 75, body, placement });
    let last = null;
    for (let x = 0; x <= 100; x++) {
      const { trunk, thigh } = at(x).frames, now = [trunk.from, thigh.to];
      if (last) now.forEach((p, i) => assert.ok(Math.hypot(p.x - last[i].x, p.y - last[i].y) < 0.035, `${v.id} ${loadKg} kg at ${x}%`));
      last = now;
    }
    const cost = (r) => r.joints.reduce((s, j) => s + j.effort ** 2, 0);
    for (const x of [15, 45, 75]) for (const pike of [0, 20, 40]) for (const swing of [0, 0.15]) assert.ok(cost(at(x)) <= cost(at(x, { pike, swing })) * 1.03 + 0.01, `${v.id} ${x}% ${pike} ${swing}`);
  }
});

test("planks: every slider corner gives numbers on the shortest and the longest arms", () => {
  for (const id of ["plank", "side-plank"]) {
    const ex = load(id);
    for (const [height, arms] of [[145, 0.93], [200, 1.08]]) {
      const b = proportionedBody(body, { height, thighShin: 1, trunk: 1, arms });
      for (const v of ex.variants) for (let c = 0; c < 2 ** ex.placement.length; c++) {
        const placement = Object.fromEntries(ex.placement.map((s, i) => [s.key, (c >> i) & 1 ? s.max : s.min]));
        const r = analyzeMulti(ex, v, 0, { loadKg: 0, bodyMassKg: 60, body: b, placement });
        assert.ok(r.joints.every((j) => Number.isFinite(j.effort)), `${v.id} ${height} ${JSON.stringify(placement)}`);
      }
    }
  }
});

test("weight arrows: together the whole load, each plate its share; none without a load", () => {
  for (const id of ["squat", "deadlift", "romanian-deadlift", "split-squat", "hip-thrust"]) {
    const ex = load(id);
    for (const v of ex.variants) {
      const [lo, hi] = liftRange(ex, v, opts), at = (loadKg) => analyzeMulti(ex, v, (lo + hi) / 2, { ...opts, loadKg }).weights;
      close(at(60).reduce((s, w) => s + w.N, 0), 60 * G);
      const dots = analyzeMulti(ex, v, (lo + hi) / 2, opts).scene.filter((p) => p.kind === "dot" && p.cls === "weight");
      for (const w of at(60)) assert.ok(dots.some((d) => Math.hypot(d.c.x - w.at.x, d.c.y - w.at.y, d.c.z - w.at.z) < 0.01), `${v.id}: an arrow beside its plate`);
      assert.ok(at(60)[0].label === (at(60).length > 1 ? "weight 294 N a side" : "weight 589 N"), at(60)[0].label);
      assert.equal(at(0).length, 0);
    }
  }
});

test("plank arrows: the supports carry the drawn weight, and nothing turns about the feet", () => {
  for (const id of ["plank", "side-plank", "copenhagen-plank"]) {
    const ex = load(id);
    for (const v of ex.variants) for (const loadKg of [0, 10]) {
      const [w, a, b] = analyzeMulti(ex, v, 0, { ...opts, loadKg }).arrows;
      close(w.N, a.N + b.N);
      close(w.N * (w.at.x - a.at.x), b.N * (b.at.x - a.at.x));
      if (v.params.support === "knees") assert.ok(w.N < (75 + loadKg) * G && w.N > 0.85 * (75 + loadKg) * G, `${v.id} ${w.N}`); // the lower legs rest on the floor
      else close(w.N, (75 + loadKg) * G); // nothing left out: the side plank once lacked its top arm
      assert.equal(/\+ load/.test(w.label), loadKg > 0);
    }
  }
});
