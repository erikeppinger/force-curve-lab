// Multi-joint statics for lifts where several joints move at once (squat, RDL, split squat,
// leg press, hip thrust, bench press).
//
// World frame, sagittal plane: x forward (the way the lifter faces), y up, metres; the floor
// is y = 0. Every posture is the standing body turned and bent, never mirrored, so the
// anatomical rotation senses below hold in every lift.
//
// Two steps per position in the lift:
// 1. A solver turns the driver value (e.g. knee angle) into a posture, using the lift's
//    constraint: centre of mass over the mid-foot, a sled rail, a bar path, fixed contacts.
// 2. Statics: each joint's torque is the moment of every force on one side of the joint.
//    The side is chosen so that all its forces are known.
// Torques are per leg (or per arm), positive when the joint's working muscles must resist.
// Pure functions only — imported by the browser UI and by node tests.

import { G, interp, rangeOf } from "./physics.js";
import { proSupOf } from "./armmodel.js";
import { legPress3d, squat3d, bench3d, pushUp3d, press3d, hinge3d, split3d, hipThrust3d, row3d, pull3d, pullOne3d, chop3d, jointScaleAt, thrustFloor } from "./multijoint3d.js";
export { jointScaleAt };

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const add = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const cross = (r, f) => r.x * f.y - r.y * f.x;
const len = (v) => Math.hypot(v.x, v.y);
const unit = (v) => { const l = len(v) || 1; return { x: v.x / l, y: v.y / l }; };
const ccw = (v) => ({ x: -v.y, y: v.x });
/** Unsigned angle between two vectors, degrees. */
const angleBetween = (a, b) => deg(Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y) / (len(a) * len(b))))));
/** Point `l` along a segment tilted `a` (radians) forward from straight up. */
const up = (from, a, l) => ({ x: from.x + l * Math.sin(a), y: from.y + l * Math.cos(a) });
const weight = (at, kg) => ({ at, f: { x: 0, y: -kg * G } });

/**
 * Counter-clockwise sense of each concentric (working) action, for the segment on the
 * free side of the joint. "distal" = the free side is further from the trunk (e.g. the
 * leg in a leg press); "proximal" = the free side is the trunk side (e.g. everything
 * above the knee in a squat). The proximal sense is the distal one reversed.
 */
const SENSE = { "hip-extension": -1, "knee-extension": 1, "plantarflexion": -1, "shoulder-flexion": 1, "shoulder-extension": -1, "elbow-flexion": 1,
  // Holds with the body as a beam (planks): the free side is the legs' end, and the working
  // muscles keep the middle from sagging (hip flexors, abdominals; side-bend and hip abductors).
  "hip-flexion": 1, "trunk-flexion": 1, "side-bend": 1, "hip-abduction": 1, "trunk-rotation": 1, "trunk-extension": -1,
  // Nordic curl: the body above the knee leans forward, the knee flexors hold it.
  "knee-flexion": -1,
  // Copenhagen plank (front view, lying on the left side, feet towards −x): the top leg's adductors
  // pull its foot down onto the bench; the bottom leg's inner side faces up, so its adductors turn
  // the other way.
  "hip-adduction": 1, "hip-adduction-lower": -1 };
const senseOf = (action, side) => SENSE[action] * (side === "proximal" ? -1 : 1);

/**
 * Torque the working muscles supply, from the forces on the free side:
 * τ = −sense · Σ (p − joint) × F. Also returns the resultant's moment arm and the foot of
 * the perpendicular from the joint onto its line of action (for drawing).
 */
export function jointTorque(at, forces, action, side) {
  let M = 0;
  const R = { x: 0, y: 0 };
  for (const { at: p, f } of forces) {
    M += cross(sub(p, at), f);
    R.x += f.x;
    R.y += f.y;
  }
  const torque = -senseOf(action, side) * M;
  const F2 = R.x * R.x + R.y * R.y;
  const foot = F2 > 1e-12 ? { x: at.x + (M / F2) * R.y, y: at.y - (M / F2) * R.x } : at;
  return { torque, momentArm: F2 > 1e-12 ? Math.abs(M) / Math.sqrt(F2) : 0, foot, resultant: R };
}

/** Knee (or elbow) of a two-link chain from a to b; side +1 puts it counter-clockwise of a→b. */
export function ik2(a, b, l1, l2, side) {
  const d = Math.min(len(sub(b, a)), l1 + l2 - 1e-9);
  const e = unit(sub(b, a));
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  return add(add(a, e, along), ccw(e), side * h);
}

/** Bisection for f(x) = 0 on [lo, hi]; returns { x, ok } (ok = false if no sign change). */
function solve(f, lo, hi) {
  let flo = f(lo), fhi = f(hi);
  if (flo * fhi > 0) return { x: Math.abs(flo) < Math.abs(fhi) ? lo : hi, ok: false };
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2, fm = f(mid);
    if (flo * fm <= 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
  }
  return { x: (lo + hi) / 2, ok: true };
}

const comX = (items) => items.reduce((s, i) => s + i.kg * i.at.x, 0) / items.reduce((s, i) => s + i.kg, 0);

/** Segment weights in kg and the body-part points for a standing-type posture. */
function standingBody(body, bodyKg, A, ts, tt, tk) {
  const L = body.lengths, m = body.mass, c = body.com;
  const K = up(A, ts, L.shank), H = up(K, tt, L.thigh), S = up(H, tk, L.trunk);
  return {
    A, K, H, S,
    shank: { at: lerp(A, K, c.shank), kg: m.shank * bodyKg },
    thigh: { at: lerp(K, H, c.thigh), kg: m.thigh * bodyKg },
    trunk: { at: lerp(H, S, c.headTrunk), kg: m.headTrunk * bodyKg },
    arm: { kg: (m.upperArm + m.forearmHand) * bodyKg }, // one arm; placed by the solver
    foot: { at: { x: A.x + L.midfoot, y: L.ankleHeight / 2 }, kg: m.foot * bodyKg },
  };
}

/** Where the load sits on the trunk: `along` × trunk length from the hip, `out` forward of the trunk line. */
const onTrunk = (H, S, along, out) => {
  const u = unit(sub(S, H));
  return add(add(H, u, along * len(sub(S, H))), { x: u.y, y: -u.x }, out);
};

const BAR_R = 0.015; // bar radius

/** Front edge of the legs at height y (shin below the knee, thigh above), bar radius included. */
function legFront(b, y) {
  const at = (p, q, half) => p.x + ((q.x - p.x) * (y - p.y)) / (q.y - p.y || 1e-9) + half;
  if (y <= b.A.y) return -Infinity;
  if (y <= b.K.y) return at(b.A, b.K, 0.05 + BAR_R);
  if (y <= b.H.y) return at(b.K, b.H, 0.07 + BAR_R);
  return -Infinity;
}

/**
 * Where hands holding a load sit: straight down from the shoulders, unless `clearShins` and that
 * would put the bar inside the legs. Then the straight arms swing forward (a circle around the
 * shoulder) just far enough for the bar to touch the front of the shins or thighs.
 */
function hang(b, arm, clearShins) {
  let bar = { x: b.S.x, y: b.S.y - arm };
  if (!clearShins) return bar;
  for (let i = 0; i < 30; i++) {
    const fx = legFront(b, bar.y);
    if (bar.x >= fx - 1e-6) break;
    const dx = Math.min(arm, fx - b.S.x);
    bar = { x: b.S.x + dx, y: b.S.y - Math.sqrt(arm * arm - dx * dx) };
  }
  return bar;
}

/**
 * Row (driver: pull, 0 = arms hanging straight, 100 = load at the trunk): the hands move in a
 * straight line from under the shoulders to `touchAlong` × trunk length up from the hip and
 * `touchOut` in front of the trunk line (belly side). The elbow bends away from the belly.
 * Returns the hand, elbow, both arm segments (one arm) and the combined centre of mass of both arms.
 */
function rowArm(b, body, P, x, reachTo) {
  const L = body.lengths, m = body.mass, c = body.com, kg = b.arm.kg / (m.upperArm + m.forearmHand);
  // Start: arms straight, hanging (or reaching towards `reachTo`, e.g. a cable's pulley).
  const toward = reachTo ? unit(sub(reachTo, b.S)) : { x: 0, y: -1 };
  const start = add(b.S, toward, (L.upperArm + L.forearm) * 0.995);
  const end = onTrunk(b.H, b.S, P.touchAlong, P.touchOut);
  const hand = lerp(start, end, x / 100);
  const u = unit(sub(b.S, b.H));
  const belly = { x: u.y, y: -u.x }, down = { x: -u.x, y: -u.y }; // trunk axes: front, and towards the hips
  const dot2 = (p, q) => p.x * q.x + p.y * q.y;
  const E = [1, -1].map((side) => ik2(b.S, hand, L.upperArm, L.forearm, side))
    .sort((p, q) => dot2(sub(p, b.S), belly) - dot2(sub(q, b.S), belly))[0]; // elbow away from the belly
  const upper = { at: lerp(b.S, E, c.upperArm), kg: m.upperArm * kg };
  const fore = { at: lerp(E, hand, c.forearmHand), kg: m.forearmHand * kg };
  const com = { x: (upper.at.x * upper.kg + fore.at.x * fore.kg) / (upper.kg + fore.kg), y: (upper.at.y * upper.kg + fore.at.y * fore.kg) / (upper.kg + fore.kg) };
  // Shoulder flexion: the upper arm's angle from the trunk line (pointing to the hips), + towards the belly.
  const ua = sub(E, b.S);
  const shoulderFlex = deg(Math.atan2(dot2(ua, belly), dot2(ua, down)));
  return { hand, E, upper, fore, com, start, end, shoulderFlex, elbowFlex: angleBetween(sub(E, b.S), sub(hand, E)) };
}

function feet(body, A) {
  const L = body.lengths;
  return [{ a: { x: A.x - L.heel, y: 0.01 }, b: { x: A.x + L.footFront, y: 0.01 }, w: 0.05, cls: "body" }];
}

// ---------- solvers: driver value → posture, forces and joint torques ----------

/**
 * Squat (driver: knee flexion) and hip hinge (driver: hip flexion). Both feet flat, bilateral.
 * Balance: the centre of mass of body + load stays over the mid-foot. The squat solves the
 * trunk lean; the hinge solves the shin angle.
 */
function standing(ex, v, x, { loadKg, bodyMassKg: kg, body }) {
  const P = v.params;
  const L = body.lengths;
  const A = { x: 0, y: L.ankleHeight };
  const target = A.x + L.midfoot;
  const hinge = P.mode === "hinge";
  const row = P.load === "row";
  const pose = (free) => {
    let ts, tt, tk;
    if (hinge) { // x = hip flexion (rows: held at hipFlex); the knees bend a little as you hinge
      const hip = row ? P.hipFlex : x;
      const knee = rad(Math.max(0, P.kneeBase + P.kneePerHip * hip));
      ts = free; tt = ts - knee; tk = tt + rad(hip);
    } else { // x = knee flexion; shin angle follows the knee
      ts = rad(P.shinPerKnee * x); tt = ts - rad(x); tk = free;
    }
    const b = standingBody(body, kg, A, ts, tt, tk);
    const arm = row ? rowArm(b, body, P, x) : null;
    const bar = row ? arm.hand
      : P.load === "hang" ? hang(b, L.upperArm + L.forearm, P.clearShins)
      : onTrunk(b.H, b.S, P.barAlong, P.barOut);
    const armCom = row ? arm.com : lerp(b.S, bar, 0.45);
    const items = [b.shank, b.shank, b.thigh, b.thigh, b.trunk, b.foot, b.foot,
      { at: armCom, kg: 2 * b.arm.kg }, { at: bar, kg: loadKg }];
    return { b, bar, arm, armCom, ts, tt, tk, items };
  };
  const sol = hinge
    ? solve((s) => comX(pose(s).items) - target, rad(-30), rad(45))
    : solve((t) => comX(pose(t).items) - target, rad(-20), rad(89));
  const { b, bar, arm, armCom, ts, tt, tk, items } = pose(sol.x);

  // Per leg: half of everything above the hips.
  const aboveHip = [weight(b.trunk.at, b.trunk.kg / 2), weight(armCom, b.arm.kg), weight(bar, loadKg / 2)];
  const aboveKnee = [...aboveHip, weight(b.thigh.at, b.thigh.kg)];
  const aboveAnkle = [...aboveKnee, weight(b.shank.at, b.shank.kg)];
  // Rows: per arm, half the load at the hand.
  const armJoints = row ? {
    shoulder: { at: b.S, angle: arm.shoulderFlex, ...jointTorque(b.S, [weight(arm.upper.at, arm.upper.kg), weight(arm.fore.at, arm.fore.kg), weight(bar, loadKg / 2)], "shoulder-extension", "distal") },
    elbow: { at: arm.E, angle: arm.elbowFlex, ...jointTorque(arm.E, [weight(arm.fore.at, arm.fore.kg), weight(bar, loadKg / 2)], "elbow-flexion", "distal") },
  } : {};
  return {
    joints: {
      hip: { at: b.H, angle: deg(tk - tt), ...jointTorque(b.H, aboveHip, "hip-extension", "proximal") },
      knee: { at: b.K, angle: deg(ts - tt), ...jointTorque(b.K, aboveKnee, "knee-extension", "proximal") },
      ankle: { at: b.A, angle: -deg(ts), ...jointTorque(b.A, aboveAnkle, "plantarflexion", "proximal") },
      ...armJoints,
    },
    segs: { shank: [b.A, b.K], thigh: [b.K, b.H], trunk: [b.H, b.S], arm: [b.S, bar], ...(row ? { upperArm: [b.S, arm.E], forearm: [arm.E, bar] } : {}) },
    draw: [...feet(body, A),
      { a: b.A, b: b.K, w: 0.1, cls: "body" }, { a: b.K, b: b.H, w: 0.14, cls: "body" }, { a: b.H, b: b.S, w: 0.2, cls: "body" },
      { circle: up(b.S, tk, 0.22), r: 0.11, cls: "body" }],
    arms: [{ from: b.S, to: bar, ...(row ? { elbow: arm.E } : {}) }],
    loads: [{ at: bar, kind: v.loadShape ?? "bar" }],
    props: row ? [{ a: arm.start, b: arm.end, cls: "line-of-action", w: 0.006 }] : [],
    balance: { x: target, com: comX(items), ok: sol.ok },
    parts: { trunk: b.trunk, arms: { at: armCom, kg: 2 * b.arm.kg }, load: { at: bar, kg: loadKg }, thigh: b.thigh, shank: b.shank, foot: b.foot },
    info: sol.ok ? [] : [{ warn: true, text: "Can't balance: no trunk or shin angle keeps the centre of mass over the mid-foot here." }],
  };
}

/**
 * Split squat / lunge (driver: front-knee flexion). Front foot flat, rear foot on a bench or
 * the floor. The floor and bench push straight up; how the weight splits between the two
 * contacts follows from where the centre of mass is. Torques are for the front leg.
 */
function split(ex, v, x, { loadKg, bodyMassKg: kg, body }) {
  const P = v.params;
  const L = body.lengths, m = body.mass, c = body.com;
  const A = { x: 0, y: L.ankleHeight };
  const ts = rad(P.shinPerKnee * x), tt = ts - rad(x), tk = rad(P.trunkLean);
  const b = standingBody(body, kg, A, ts, tt, tk);
  const R = P.rearFoot;
  const rearKnee = ik2(b.H, R, L.thigh, L.shank, 1); // rear knee bends towards the floor
  const reach = len(sub(R, b.H)) <= L.thigh + L.shank;
  const bar = P.load === "hang" ? { x: b.S.x, y: b.S.y - (L.upperArm + L.forearm) } : onTrunk(b.H, b.S, P.barAlong, P.barOut);
  const armCom = lerp(b.S, bar, 0.45);
  const rearThigh = { at: lerp(b.H, rearKnee, 1 - c.thigh), kg: m.thigh * kg };
  const rearShank = { at: lerp(rearKnee, R, 1 - c.shank), kg: m.shank * kg };
  const items = [b.shank, b.thigh, b.trunk, b.foot, rearThigh, rearShank, { at: R, kg: m.foot * kg },
    { at: armCom, kg: 2 * b.arm.kg }, { at: bar, kg: loadKg }];
  const W = items.reduce((s, i) => s + i.kg, 0) * G;
  const cop = { x: A.x + L.midfoot, y: 0 };
  const front = (W * (comX(items) - R.x)) / (cop.x - R.x);
  const ok = front >= 0 && front <= W && reach;
  const grf = { at: cop, f: { x: 0, y: front } };
  const below = (extra) => [grf, weight(b.foot.at, b.foot.kg), ...extra];
  return {
    joints: {
      hip: { at: b.H, angle: deg(tk - tt), ...jointTorque(b.H, below([weight(b.shank.at, b.shank.kg), weight(b.thigh.at, b.thigh.kg)]), "hip-extension", "distal") },
      knee: { at: b.K, angle: deg(ts - tt), ...jointTorque(b.K, below([weight(b.shank.at, b.shank.kg)]), "knee-extension", "distal") },
      ankle: { at: b.A, angle: -deg(ts), ...jointTorque(b.A, below([]), "plantarflexion", "distal") },
    },
    segs: { shank: [b.A, b.K], thigh: [b.K, b.H], trunk: [b.H, b.S], arm: [b.S, bar] },
    draw: [
      { a: b.H, b: rearKnee, w: 0.13, cls: "body back" }, { a: rearKnee, b: R, w: 0.1, cls: "body back" },
      ...feet(body, A),
      { a: b.A, b: b.K, w: 0.1, cls: "body" }, { a: b.K, b: b.H, w: 0.14, cls: "body" }, { a: b.H, b: b.S, w: 0.2, cls: "body" },
      { circle: up(b.S, tk, 0.22), r: 0.11, cls: "body" }],
    arms: [{ from: b.S, to: bar }],
    loads: [{ at: bar, kind: v.loadShape ?? "dumbbell" }],
    props: R.y > 0.2 ? [{ a: { x: R.x - 0.25, y: R.y - 0.04 }, b: { x: R.x + 0.08, y: R.y - 0.04 }, w: 0.08, cls: "equipment" },
      { a: { x: R.x - 0.1, y: R.y - 0.08 }, b: { x: R.x - 0.1, y: 0 }, w: 0.04, cls: "equipment" }] : [],
    balance: { x: cop.x, com: comX(items), ok },
    shares: { front: front / W },
    parts: { thigh: b.thigh, shank: b.shank, foot: b.foot },
    grf: { at: cop, front },
    info: [{ text: `Front leg carries ${Math.round((100 * front) / W)}% of the weight, the rear foot the rest.` },
      ...(ok ? [] : [{ warn: true, text: reach ? "Centre of mass is outside the two contacts: this position can't be held." : "The rear foot is out of reach at this depth." }])],
  };
}

/**
 * Hip thrust / glute bridge (driver: hip flexion). Upper back on the bench (or floor), feet
 * flat, bar on the hips. Both contacts push straight up (no friction) and the foot's push is
 * taken at the mid-foot, which makes the reactions solvable from moment balance.
 */
function hipThrust(ex, v, x, { loadKg, bodyMassKg: kg, body }) {
  const P = v.params;
  const L = body.lengths, m = body.mass, c = body.com;
  const S = P.shoulder, A = { x: P.feetAt, y: L.ankleHeight };
  const pose = (beta) => {
    const e = { x: Math.cos(beta), y: -Math.sin(beta) }; // shoulder → hip
    const H = add(S, e, L.trunk);
    const K = ik2(H, A, L.thigh, L.shank, 1);
    const d = unit(sub(K, H));
    return { e, H, K, flex: deg(Math.atan2(cross(e, d), e.x * d.x + e.y * d.y)) };
  };
  const sol = solve((b) => pose(b).flex - x, rad(-60), rad(70));
  const { e, H, K } = pose(sol.x);
  const reach = len(sub(A, H)) <= L.thigh + L.shank;
  const n = { x: -e.y, y: e.x }; // front of the pelvis (up)
  const bar = add(H, n, 0.12);
  const armCom = lerp(S, bar, 0.5);
  const trunk = { at: lerp(H, S, c.headTrunk), kg: m.headTrunk * kg };
  const items = [trunk, { at: lerp(K, H, c.thigh), kg: 2 * m.thigh * kg }, { at: lerp(A, K, c.shank), kg: 2 * m.shank * kg },
    { at: { x: A.x + L.midfoot, y: 0.04 }, kg: 2 * m.foot * kg }, { at: armCom, kg: 2 * (m.upperArm + m.forearmHand) * kg },
    { at: bar, kg: loadKg }];
  const W = items.reduce((s, i) => s + i.kg, 0) * G;
  const cop = { x: A.x + L.midfoot, y: 0 };
  const shoulderR = (W * (comX(items) - cop.x)) / (S.x - cop.x);
  const feetR = W - shoulderR;
  const aboveFloor = H.y - 0.1 >= 0; // the pelvis is ~10 cm deep below the hip joint
  const ok = shoulderR >= 0 && feetR >= 0 && sol.ok && reach && aboveFloor;
  // Per leg: half of everything on the trunk side, including half the bench's push.
  const trunkSide = [{ at: S, f: { x: 0, y: shoulderR / 2 } }, weight(trunk.at, trunk.kg / 2),
    weight(armCom, m.upperArm * kg + m.forearmHand * kg), weight(bar, loadKg / 2)];
  const grf = { at: cop, f: { x: 0, y: feetR / 2 } };
  const footW = weight({ x: A.x + L.midfoot, y: 0.04 }, m.foot * kg);
  const shankW = weight(lerp(A, K, c.shank), m.shank * kg);
  const thighW = weight(lerp(K, H, c.thigh), m.thigh * kg);
  return {
    joints: {
      hip: { at: H, angle: x, ...jointTorque(H, trunkSide, "hip-extension", "proximal") },
      knee: { at: K, angle: angleBetween(sub(K, H), sub(A, K)), ...jointTorque(K, [grf, footW, shankW], "knee-extension", "distal") },
      ankle: { at: A, angle: deg(Math.atan2(A.x - K.x, K.y - A.y)), ...jointTorque(A, [grf, footW], "plantarflexion", "distal") },
    },
    // For tests: the hip torque worked out from the leg side instead must agree.
    check: { hipFromLegs: jointTorque(H, [grf, footW, shankW, thighW], "hip-extension", "distal").torque },
    segs: { shank: [A, K], thigh: [K, H], trunk: [H, S] },
    draw: [...feet(body, A),
      { a: A, b: K, w: 0.1, cls: "body" }, { a: K, b: H, w: 0.14, cls: "body" }, { a: H, b: S, w: 0.2, cls: "body" },
      { circle: add(S, e, -0.22), r: 0.11, cls: "body" }],
    arms: [{ from: S, to: bar }],
    loads: [{ at: bar, kind: v.loadShape ?? "bar" }],
    props: S.y > 0.2 ? [{ a: { x: S.x - 0.45, y: S.y - 0.1 }, b: { x: S.x + 0.02, y: S.y - 0.1 }, w: 0.08, cls: "equipment" },
      { a: { x: S.x - 0.2, y: S.y - 0.14 }, b: { x: S.x - 0.2, y: 0 }, w: 0.04, cls: "equipment" }] : [],
    balance: null,
    reactions: { shoulder: shoulderR, feet: feetR, weight: W },
    info: [{ text: `The ${S.y > 0.2 ? "bench" : "floor"} carries ${Math.round((100 * shoulderR) / W)}% of the weight at the shoulders, the feet the rest.` },
      ...(ok ? [] : [{ warn: true, text: aboveFloor ? "This hip angle can't be reached with this foot position." : "The hips would have to go below the floor: this hip angle is out of range here." }])],
  };
}

/**
 * Seated cable row and chest-supported row (driver: pull, 0 = arms straight, 100 = hands at the
 * trunk). The trunk is held at `trunkLean` (degrees from vertical, + = forward). Load either on a
 * cable to `pulley` (stack weight, the cable pulls the hands towards the pulley) or hanging
 * (`load: "hang"`, dumbbells). Seated: the hips are fixed on a seat and the hip extensors hold the
 * trunk against the cable. `chestPad`: a pad under the chest carries the trunk, so the hip
 * torque isn't needed (shown as zero). Torques per arm; hip per side.
 */
function seatedRow(ex, v, x, { loadKg, bodyMassKg: kg, body }) {
  const P = v.params;
  const L = body.lengths, m = body.mass, c = body.com;
  const H = { x: 0, y: P.hipHeight };
  const lean = rad(P.trunkLean);
  const S = up(H, lean, L.trunk);
  const b = { H, S, arm: { kg: (m.upperArm + m.forearmHand) * kg } };
  const cable = P.load === "cable";
  const arm = rowArm(b, body, P, x, cable ? P.pulley : null);
  const hand = arm.hand;
  const pull = cable ? unit(sub(P.pulley, hand)) : { x: 0, y: -1 };
  const F = (loadKg * G) / 2; // per hand
  const onHand = { at: hand, f: { x: pull.x * F, y: pull.y * F } };
  const upperW = weight(arm.upper.at, arm.upper.kg), foreW = weight(arm.fore.at, arm.fore.kg);
  const trunk = { at: lerp(H, S, c.headTrunk), kg: m.headTrunk * kg };
  // Per side: half the trunk, one arm, one hand's load.
  const aboveHip = [weight(trunk.at, trunk.kg / 2), upperW, foreW, onHand];
  const hip = P.chestPad
    ? { torque: 0, momentArm: 0, foot: H, resultant: { x: 0, y: 0 } }
    : jointTorque(H, aboveHip, "hip-extension", "proximal");
  const K = add(H, { x: Math.cos(rad(-8)), y: Math.sin(rad(-8)) }, L.thigh);
  const seated = !P.chestPad;
  const knee = seated ? K : { x: H.x + 0.02, y: H.y - L.thigh };
  const A = seated ? add(K, unit({ x: 0.55, y: -0.83 }), L.shank) : { x: H.x + 0.06, y: L.ankleHeight };
  const n = { x: Math.cos(lean), y: -Math.sin(lean) }; // the trunk's front (belly side)
  const props = [];
  if (cable) {
    props.push({ a: hand, b: P.pulley, w: 0.008, cls: "cable" });
    props.push({ a: { x: A.x + 0.08, y: 0 }, b: { x: A.x + 0.08, y: 0.4 }, w: 0.04, cls: "equipment" }); // foot plate
    props.push({ a: { x: -0.25, y: H.y - 0.07 }, b: { x: 0.25, y: H.y - 0.07 }, w: 0.06, cls: "equipment" }, { a: { x: 0, y: H.y - 0.07 }, b: { x: 0, y: 0 }, w: 0.04, cls: "equipment" });
  }
  if (P.chestPad) {
    const padC = add(lerp(H, S, 0.55), n, 0.16);
    const u = unit(sub(S, H));
    props.push({ a: add(padC, u, -0.3), b: add(padC, u, 0.25), w: 0.06, cls: "equipment" }, { a: add(padC, u, -0.25), b: { x: add(padC, u, -0.25).x, y: 0 }, w: 0.04, cls: "equipment" });
  }
  props.push({ a: arm.start, b: arm.end, cls: "line-of-action", w: 0.006 });
  return {
    joints: {
      shoulder: { at: S, angle: arm.shoulderFlex, ...jointTorque(S, [upperW, foreW, onHand], "shoulder-extension", "distal") },
      elbow: { at: arm.E, angle: arm.elbowFlex, ...jointTorque(arm.E, [foreW, onHand], "elbow-flexion", "distal") },
      hip: { at: H, angle: 180 - angleBetween(sub(S, H), sub(knee, H)), ...hip },
    },
    segs: { trunk: [H, S], upperArm: [S, arm.E], forearm: [arm.E, hand], thigh: [knee, H] },
    draw: [...feet(body, A), { a: A, b: knee, w: 0.1, cls: "body" }, { a: knee, b: H, w: 0.14, cls: "body" }, { a: H, b: S, w: 0.2, cls: "body" },
      { circle: up(S, lean, 0.22), r: 0.11, cls: "body" }],
    arms: [{ from: S, to: hand, elbow: arm.E }],
    loads: [{ at: hand, kind: cable ? "handle" : v.loadShape ?? "dumbbell" }],
    props: cable ? [...props, { a: { x: P.pulley.x, y: 0 }, b: { x: P.pulley.x, y: P.pulley.y + 0.05 }, w: 0.06, cls: "equipment" }] : props,
    balance: null,
    parts: { trunk, onHand, upperW, foreW },
    info: [...(cable ? [{ text: `The cable pulls ${Math.round(Math.abs(deg(Math.atan2(pull.y, pull.x))))}° ${pull.y < 0 ? "below" : "above"} horizontal here.` }] : []),
      ...(P.chestPad ? [{ text: "The pad carries the trunk, so the hips and lower back don't have to hold it (hip torque shown as zero)." }] : [])],
  };
}

/**
 * Planks (driver: the height of the forearm or hand support, cm; 0 = the floor). The body is a
 * straight beam from the feet (or knees) to the shoulders, held up at the toes (knees) and under
 * the shoulders (upper arms vertical). Front plank: in the side view; side plank (\`params.side\`):
 * the same beam in the body's frontal plane, on one forearm and the edge of the lower foot. The
 * supports push straight up (no friction needed). Each joint's torque is the moment of the legs'
 * end of the beam: the hip (per leg; side plank: the lower hip, carrying both legs) and the lower
 * back at L5/S1 (whole trunk). All horizontal distances shrink with the cosine of the incline,
 * so a raised support makes every torque smaller. Optional plate on the back (mid-trunk).
 */
/**
 * Holding (isometric) load on the neck of a body lying face down (planks, back extension) or on its
 * side: the head held in line with the trunk (neutral neck, an assumption), its centre of mass
 * 13 cm along `dir` (shoulders → head) as in js/multijoint3d.js's holding().
 */
function neckHold(dir, headKg, side = false) {
  return { id: "neck", name: side ? "Neck (side flexors, upper side)" : "Neck (extensors)", torque: headKg * G * 0.13 * Math.abs(dir.x),
    note: side ? "Neck side flexors (upper trapezius, scalenes, sternocleidomastoid) holding the head up in line with the body."
      : "Neck extensors (splenius, semispinalis, upper trapezius) holding the head in line with the trunk, face down." };
}

/**
 * The front plank's sliders: `halfWidth` (each foot, or knee, from the middle), `hipLift` (m, hips above + or below − the
 * straight line from the feet to the shoulders), `spineFlex` (degrees between the lower and the upper half of the trunk,
 * + = rounded) and `reach` (m, the support ahead of the shoulders: the long-lever plank). At their defaults, and in the
 * side plank, the body is one straight beam.
 */
function plank(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const P = { ...v.params, ...placement };
  const L = body.lengths, m = body.mass, c = body.com, tp = body.trunkParts;
  const knees = P.support === "knees";
  const arm = P.hands ? L.upperArm + L.forearm : L.upperArm; // shoulder height above the support
  const base = knees ? { x: 0, y: 0.05 } : { x: 0, y: P.side ? 0.06 : L.footFront }; // knee / ankle above the floor
  const reach = Math.min(P.reach ?? 0, 0.85 * arm), round = rad(P.spineFlex ?? 0);
  // Feet apart: seen from the side the legs are that much shorter.
  const legLen = (knees ? 0 : L.shank) + L.thigh, dz = Math.min(0.6 * legLen, (P.halfWidth ?? L.hipHalfWidth) - L.hipHalfWidth), narrow = Math.sqrt(1 - (dz / legLen) ** 2);
  const most = 0.9 * Math.min(legLen * narrow, L.trunk * Math.cos(round / 2)); // as far as the legs (from the knees: the thighs) reach
  let lift = Math.max(-most, Math.min(most, P.hipLift ?? 0));
  const Sy = x / 100 + Math.sqrt(arm * arm - reach * reach); // the (upper) arm slants when the support is ahead
  // Hips off the line, and the rounded trunk's straight distance: the line from the feet to the shoulders gets shorter.
  const beam = (h) => {
    const legRun = Math.sqrt((legLen * narrow) ** 2 - h * h), len = legRun + Math.sqrt((L.trunk * Math.cos(round / 2)) ** 2 - h * h);
    return { legRun, len, beta: Math.asin(Math.max(-1, Math.min(Math.sin(rad(75)), (Sy - base.y) / len))) }; // up to 75°: a support at shoulder height isn't a plank
  };
  // Sagging stops where the belly meets the floor (hip joints 10 cm up).
  const hipY = (h) => { const q = beam(h); return base.y + q.legRun * Math.sin(q.beta) + h * Math.cos(q.beta); };
  while (lift < 0 && hipY(lift) < 0.1) lift = Math.min(0, lift + 0.005);
  const { legRun, len, beta } = beam(lift);
  const u = { x: Math.cos(beta), y: Math.sin(beta) };
  const A = knees ? null : base;
  const n = { x: -u.y, y: u.x };
  const H = add(add(base, u, legRun), n, lift), S = add(base, u, len);
  const K = knees ? base : lerp(base, H, L.shank / legLen);
  // The trunk's halves: the lower one turned up, the upper one down by half the rounding from the hip–shoulder line.
  const t = unit(sub(S, H)), turn = (d, a) => ({ x: d.x * Math.cos(a) - d.y * Math.sin(a), y: d.x * Math.sin(a) + d.y * Math.cos(a) });
  const low = turn(t, round / 2), up = turn(t, -round / 2), mid = add(H, low, L.trunk / 2);
  const along = (q) => (q <= L.trunk / 2 ? add(H, low, q) : add(mid, up, q - L.trunk / 2));
  const L5 = along(tp.l5s1);
  const toe = knees ? { x: K.x, y: 0 } : { x: A.x, y: 0 };
  const sup = { x: S.x + reach, y: x / 100 };
  // Weights (both legs; side plank: one on the other in the frontal view).
  const lowerTrunkAt = along(0.04); // pelvis, below L5/S1 (estimate)
  const upperKg = (m.headTrunk - tp.lowerTrunk) * kg;
  const upperAt = along((m.headTrunk * c.headTrunk * L.trunk - tp.lowerTrunk * 0.04) / (m.headTrunk - tp.lowerTrunk));
  // Side plank with the upper leg raised: it turns up about the hip and hangs on the upper hip, no longer on the lower leg.
  const raise = P.side ? rad(P.topLeg ?? 0) : 0, up2 = (p) => add(H, turn(sub(p, H), -raise), 1);
  const KT = up2(K), AT = A && up2(A);
  const legsOf = (n, k2, a2, f2) => (knees ? [{ at: lerp(k2, H, c.thigh), kg: n * m.thigh * kg }]
    : [{ at: f2, kg: n * m.foot * kg }, { at: lerp(a2, k2, c.shank), kg: n * m.shank * kg }, { at: lerp(k2, H, c.thigh), kg: n * m.thigh * kg }]);
  const topLeg = raise ? [...legsOf(1, KT, AT, AT), ...(knees ? [{ at: KT, kg: (m.shank + m.foot) * kg }] : [])] : []; // from the knees: its shin (pointing back) comes off the floor too
  const lowLegs = legsOf(raise ? 1 : 2, K, A, A && { x: A.x + 0.02, y: A.y * 0.5 }), legs = [...lowLegs, ...topLeg];
  const armsAt = lerp(S, sup, 0.5);
  const plate = add(mid, { x: -t.y, y: t.x }, 0.12);
  const items = [...legs, { at: lowerTrunkAt, kg: tp.lowerTrunk * kg }, { at: upperAt, kg: upperKg }, { at: armsAt, kg: (P.side ? 1 : 2) * (m.upperArm + m.forearmHand) * kg },
    ...(P.side ? [{ at: add(lerp(H, S, 0.6), n, 0.1), kg: (m.upperArm + m.forearmHand) * kg }] : []), // the top arm, resting along the body (as in the Copenhagen plank)
    ...(loadKg > 0 ? [{ at: plate, kg: loadKg }] : [])];
  const W = items.reduce((t, i) => t + i.kg, 0) * G;
  const supR = (items.reduce((t, i) => t + i.kg * (i.at.x - toe.x), 0) * G) / (sup.x - toe.x);
  const toeR = W - supR;
  const legSide = [{ at: toe, f: { x: 0, y: toeR } }, ...legs.map((l) => weight(l.at, l.kg))];
  const half = (fs) => fs.map((q) => ({ at: q.at, f: { x: q.f.x / 2, y: q.f.y / 2 } }));
  const hipF = P.side ? [{ at: toe, f: { x: 0, y: toeR } }, ...lowLegs.map((l) => weight(l.at, l.kg))] : half(legSide); // front plank: per leg; side plank: the lower hip holds what rests on the lower leg
  const lumbar = jointTorque(L5, [...legSide, weight(lowerTrunkAt, tp.lowerTrunk * kg)], P.side ? "side-bend" : "trunk-flexion", "distal");
  const hip = jointTorque(H, hipF, P.side ? "hip-abduction" : "hip-flexion", "distal");
  const incline = deg(beta);
  const head = add(S, up, 0.22);
  // Bent at the hip: + = flexed (hips up), − = extended (sagging).
  const leg = unit(sub(H, base)), hipAngle = -deg(Math.atan2(cross(leg, low), leg.x * low.x + leg.y * low.y));
  // The support ahead of the shoulders pushes the arms overhead: per arm, the shoulder extensors hold them (less the arm's own weight).
  const armKg = (m.upperArm + m.forearmHand) * kg, shoulderNm = (supR / (P.side ? 1 : 2) - armKg * G / 2) * (sup.x - S.x);
  const what = P.hands ? "hands" : P.side ? "forearm" : "forearms";
  const end = knees ? "knees" : P.side ? "foot" : "toes";
  return {
    joints: {
      lumbar: { at: L5, angle: 0, ...lumbar, noDraw: true },
      hip: { at: H, angle: hipAngle, ...hip, noDraw: true },
    },
    // The 3D view (js/trunk3d.js). Front plank: feet as far apart as the stance. Side plank (the body's left side down): the
    // lower foot on the floor, the upper one on it, or that leg raised; from the knees the shins point back.
    legs3d: P.side
      ? [-1, 1].map((s) => {
        const hip = add(H, n, s * L.hipHalfWidth), foot = knees ? K : A, on = (p, q) => ({ x: p.x, y: Math.max(0.045, p.y - 0.02) + (s > 0 ? q : 0) });
        const end = on(foot, 0.09), knee = knees ? end : lerp(end, hip, L.shank / legLen), spin = (p) => (s > 0 && raise ? add(hip, turn(sub(p, hip), -raise), 1) : p);
        return { hip, knee: spin(knee), ankle: spin(end), side: 0, left: s < 0, ...(knees ? { back: L.shank } : {}) };
      })
      : [1, -1].map((side) => ({ hip: H, knee: K, ankle: knees ? { x: K.x - 0.4, y: 0.06 } : A, toe: knees ? { x: K.x - 0.55, y: 0.03 } : { x: A.x + 0.02, y: 0.01 }, side, foot: L.hipHalfWidth + dz, left: side < 0 })),
    // For tests: the hip torque from the trunk's side must agree.
    check: { weight: W, toeR, supR, hipFromTrunk: jointTorque(H, (P.side ? (q) => q : half)([{ at: sup, f: { x: 0, y: supR } }, ...items.filter((i) => !lowLegs.includes(i)).map((i) => weight(i.at, i.kg))]), P.side ? "hip-abduction" : "hip-flexion", "proximal").torque },
    segs: { trunk: [H, S], thigh: [K, H], ...(A ? { shank: [A, K] } : {}) },
    draw: [...(A ? [P.side ? { a: { x: A.x - 0.04, y: 0.04 }, b: { x: A.x + 0.02, y: A.y + 0.02 }, w: 0.09, cls: "body", leg: true } : { a: { x: A.x - 0.03, y: 0 }, b: { x: A.x + 0.03, y: A.y + 0.03 }, w: 0.07, cls: "body", leg: true }, { a: A, b: K, w: 0.1, cls: "body", leg: true }] : [{ a: { x: K.x - 0.4, y: 0.05 }, b: K, w: 0.1, cls: "body back", leg: true }]),
      { a: K, b: H, w: 0.14, cls: "body", leg: true }, ...(round ? [{ a: H, b: mid, w: 0.24, cls: "body", trunk: true }, { a: mid, b: S, w: 0.24, cls: "body", trunk: true }] : [{ a: H, b: S, w: 0.24, cls: "body", trunk: true }]), { circle: head, r: 0.11, cls: "body" }],
    // Side plank (front view): the supporting upper arm stands straight under the shoulder (the
    // forearm points at the viewer), the top arm rests along the body.
    arms: P.side
      ? [{ from: S, to: { x: sup.x, y: sup.y + 0.03 }, elbow: lerp(S, { x: sup.x, y: sup.y + 0.03 }, 0.5) },
        { from: add(S, n, 0.1), to: add(lerp(H, S, 0.12), n, 0.1), elbow: add(lerp(H, S, 0.55), n, 0.11) }] // along the body's upper side, as in the Copenhagen plank
      : [{ from: S, to: P.hands ? sup : { x: sup.x + 0.28, y: sup.y + 0.03 }, elbow: P.hands ? undefined : { x: sup.x, y: sup.y + 0.03 } }],
    loads: loadKg > 0 ? [{ at: plate, kind: "plate" }] : [],
    // A bench (or box) under the forearms when the support is raised: top and two legs.
    props: x > 0 ? [{ a: { x: sup.x - 0.2, y: sup.y - 0.04 }, b: { x: sup.x + 0.4, y: sup.y - 0.04 }, w: 0.08, cls: "equipment" },
      { a: { x: sup.x - 0.15, y: sup.y - 0.08 }, b: { x: sup.x - 0.15, y: 0 }, w: 0.04, cls: "equipment" }, { a: { x: sup.x + 0.35, y: sup.y - 0.08 }, b: { x: sup.x + 0.35, y: 0 }, w: 0.04, cls: "equipment" }] : [],
    balance: null,
    reactions: { toes: toeR, support: supR, weight: W },
    arrows: beamArrows(items, [{ at: toe, N: toeR, name: end }, { at: sup, N: supR, name: what }], loadKg, knees ? "body above knees" : "body"),
    // The trunk hangs between the shoulder blades on the supporting arm(s): what the support pushes
    // up, less the arm's own weight, the serratus anterior holds against the ribcage.
    holding: [neckHold(up, tp.head * kg, P.side),
      ...(raise ? [{ id: "upper-hip", name: "Upper hip (gluteus medius)", torque: -topLeg.reduce((t, i) => t + i.kg * G * (i.at.x - H.x), 0), note: "Holds the raised leg up against its own weight; the lower hip then holds the body on one leg." }] : []),
      ...(reach && P.side ? [{ id: "shoulders", name: "Shoulder (lats, chest)", torque: shoulderNm, note: "The supporting arm: with the elbow out towards the head the floor pushes the arm further out; the shoulder's adductors hold it. The floor is taken to push straight up.",
        negative: "the elbow is towards the feet: the deltoid holds it" }] : []),
      ...(reach && !P.side ? [{ id: "shoulders", name: "Shoulders (lats, rear delts)", torque: shoulderNm, note: "Per arm: with the support ahead of the shoulders it pushes the arms overhead; the shoulder extensors hold them. The supports are taken to push straight up; real forearms can also pull back by friction, which makes this harder.",
        negative: "the support is behind the shoulders: the front of the shoulder holds it" }] : []),
      { id: "shoulder-blades", name: "Shoulder blades (serratus anterior)", kgPerSide: (P.side ? supR : supR / 2) / G - (m.upperArm + m.forearmHand) * kg,
        note: `Per supporting arm: the serratus anterior holds the ribcage up between the shoulder blades (as at the top of a push-up).` }],
    info: [{ text: `The body is tilted ${Math.round(incline)}° from horizontal. The ${what} ${what === "forearm" ? "carries" : "carry"} ${Math.round((100 * supR) / W)}% of the weight, the ${end} the rest.` },
      ...(lift < -0.005 ? [{ warn: true, text: `The hips hang ${Math.round(-lift * 100)} cm below the line, so the ${P.side ? "trunk bends sideways over the lower hip" : "hips and lower back bend backwards"}. The levers stay almost the same, so sagging doesn't make it easier for the muscles; what the joints and ligaments then carry isn't modelled.` }] : []),
      ...(round > 0.01 ? [{ text: "Rounding the back hardly changes the levers, so the numbers hardly move. In measurements, a plank with the pelvis tucked and the shoulder blades together needs far more abdominal activity (rectus abdominis about 78% of maximum: Oliva-Lozano & Muyor 2020). That is muscle working against muscle, which this model can't compute." }] : [])],
  };
}

/** The outside forces of a body held as a beam, for the figure: its whole weight at the centre of mass, and what each support pushes up. */
function beamArrows(items, supports, loadKg, body = "body") {
  const kg = items.reduce((t, i) => t + i.kg, 0), at = { x: items.reduce((t, i) => t + i.kg * i.at.x, 0) / kg, y: items.reduce((t, i) => t + i.kg * i.at.y, 0) / kg };
  return [{ at, N: kg * G, up: false, name: loadKg > 0 ? `${body} + load` : body }, ...supports.map((s) => ({ ...s, up: true }))]
    .map((q) => ({ ...q, label: `${q.name} ${Math.round(q.N)} N` }));
}

/**
 * Copenhagen plank (Copenhagen adduction; driver: how far the hips have sagged below the straight
 * line, as the top hip's abduction, degrees). Front view, lying on the left side, feet towards −x:
 * the top leg rests on a bench at the ankle (long lever) or the knee (short lever, `contact`), the
 * lower forearm on the floor with the upper arm upright under the shoulder. The bottom leg is held
 * up in line with the trunk, its foot free. Statics: two vertical supports (bench, elbow), the
 * top hip's adductors hold the body up through the top leg (per leg: that hip), the bottom hip's
 * adductors hold the bottom leg up, the trunk's side-benders keep the lower back straight.
 */
function copenhagen(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const P = { contact: "ankle", benchHeight: 0.45, ...v.params, ...placement };
  const L = body.lengths, m = body.mass, c = body.com, tp = body.trunkParts;
  const ankle = P.contact === "ankle";
  const legLen = ankle ? L.thigh + L.shank : L.thigh; // contact → top hip
  const B = { x: 0, y: Number(P.benchHeight) + 0.05 }; // the leg's inner side on the bench pad
  const th = rad(x), hw = L.hipHalfWidth;
  // Leg slope a (down towards the hip); the trunk turns up from the leg's line by the sag. The
  // shoulder sits the upper arm's length above the floor, over the elbow.
  const pose = (a) => {
    const d1 = { x: Math.cos(a), y: -Math.sin(a) }, d2 = { x: Math.cos(th - a), y: Math.sin(th - a) };
    const Ht = add(B, d1, legLen), n2 = { x: -d2.y, y: d2.x };
    const Pc = add(Ht, n2, -hw), S = add(Pc, d2, L.trunk);
    return { d1, d2, n2, Ht, Pc, S };
  };
  const { x: a } = solve((q) => pose(q).S.y - L.upperArm, rad(-40), rad(85));
  const { d1, d2, n2, Ht, Pc, S } = pose(a);
  const E = { x: S.x, y: 0 }, Hb = add(Pc, n2, -hw), L5 = add(Pc, d2, tp.l5s1);
  // Top leg: knee and ankle along the line from the hip back to the bench (long lever: the foot
  // past the bench; short lever: the lower leg straight on past the knee).
  const Kt = add(Ht, d1, -L.thigh), At = add(Kt, d1, -L.shank), toeT = add(At, d1, -0.06);
  // The bottom leg in line with the trunk, unless that would put its foot through the floor: then
  // it is lifted (adducted) until the foot just clears the ground (Ishøi et al.'s lowered position).
  const botLen = L.thigh + L.shank, slopeT = Math.atan2(d2.y, d2.x);
  const slope = Math.min(slopeT, Math.asin(Math.min(1, Math.max(-1, (Hb.y - 0.04) / botLen))));
  const db = { x: Math.cos(slope), y: Math.sin(slope) }, botAdd = deg(slopeT - slope); // bottom hip adducted from the trunk's line
  const Kb = add(Hb, db, -L.thigh), Ab = add(Kb, db, -L.shank);
  const topLeg = [weight(lerp(Kt, Ht, c.thigh), m.thigh * kg), weight(lerp(At, Kt, c.shank), m.shank * kg), weight(add(At, d1, -0.03), m.foot * kg)];
  const botLeg = [weight(lerp(Kb, Hb, c.thigh), m.thigh * kg), weight(lerp(Ab, Kb, c.shank), m.shank * kg), weight(add(Ab, db, -0.03), m.foot * kg)];
  const pelvis = weight(add(Pc, d2, 0.04), tp.lowerTrunk * kg);
  const upperKg = (m.headTrunk - tp.lowerTrunk) * kg;
  const upper = weight(add(Pc, d2, (m.headTrunk * c.headTrunk * L.trunk - tp.lowerTrunk * 0.04) / (m.headTrunk - tp.lowerTrunk)), upperKg);
  const armTop = weight(add(lerp(Pc, S, 0.6), n2, 0.1), (m.upperArm + m.forearmHand) * kg); // resting along the body
  const armLow = weight(lerp(S, E, 0.5), (m.upperArm + m.forearmHand) * kg);
  const plateAt = add(Ht, n2, 0.1); // a plate on the top hip (O'Connor et al. added weight; where is an assumption)
  const plate = loadKg > 0 ? [weight(plateAt, loadKg)] : [];
  const all = [...topLeg, ...botLeg, pelvis, upper, armTop, armLow, ...plate];
  const W = -all.reduce((t, f) => t + f.f.y, 0);
  const benchR = all.reduce((t, f) => t - f.f.y * (f.at.x - E.x), 0) / (B.x - E.x);
  const elbowR = W - benchR;
  const bench = { at: B, f: { x: 0, y: benchR } };
  const topHip = jointTorque(Ht, [bench, ...topLeg], "hip-adduction", "distal");
  const botHip = jointTorque(Hb, botLeg, "hip-adduction-lower", "distal");
  const lumbar = jointTorque(L5, [bench, ...topLeg, ...botLeg, pelvis, ...plate], "side-bend", "distal");
  const head = add(S, d2, 0.22);
  return {
    joints: {
      lumbar: { at: L5, angle: 0, ...lumbar, noDraw: true },
      // The bench's push and the leg's weight nearly cancel, so their resultant's line lies far away:
      // draw the bench's own lever instead (the moment itself is unchanged).
      hip: { at: Ht, angle: x, ...topHip, momentArm: Ht.x - B.x, foot: { x: B.x, y: Ht.y } },
      hipLower: { at: Hb, angle: -botAdd, ...botHip, noDraw: true },
    },
    // For tests: the top hip's moment from the trunk's side must agree.
    check: { weight: W, benchR, elbowR, hipFromTrunk: jointTorque(Ht, [{ at: E, f: { x: 0, y: elbowR } }, ...botLeg, pelvis, upper, armTop, armLow, ...plate], "hip-adduction", "proximal").torque },
    segs: { trunk: [Pc, S], thigh: [Kt, Ht], shank: [At, Kt], thighLow: [Kb, Hb], shankLow: [Ab, Kb] },
    draw: [{ a: Ab, b: Hb, w: 0.12, cls: "body back", leg: true }, { a: add(Ab, db, -0.06), b: Ab, w: 0.07, cls: "body back", leg: true },
      { a: toeT, b: At, w: 0.07, cls: "body", leg: true }, { a: At, b: Kt, w: 0.1, cls: "body", leg: true }, { a: Kt, b: Ht, w: 0.14, cls: "body", leg: true },
      { a: Hb, b: Ht, w: 0.2, cls: "body", one: true }, { a: Pc, b: S, w: 0.24, cls: "body", trunk: true }, { circle: head, r: 0.11, cls: "body" }],
    // The 3D trunk view (js/trunk3d.js): this front view already holds both legs (the top one the
    // right); the feet point forward, square to the legs.
    legs3d: [{ hip: Ht, knee: Kt, ankle: At, side: 0, left: false }, { hip: Hb, knee: Kb, ankle: Ab, side: 0, left: true }],
    arms: [{ from: S, to: { x: E.x, y: E.y + 0.03 }, elbow: lerp(S, { x: E.x, y: E.y + 0.03 }, 0.5) },
      // The top arm lies along the body's upper side, the hand on the hip.
      { from: add(S, n2, 0.1), to: add(lerp(Pc, S, 0.12), n2, 0.1), elbow: add(lerp(Pc, S, 0.55), n2, 0.11) }],
    loads: loadKg > 0 ? [{ at: plateAt, kind: "plate" }] : [],
    props: [{ a: { x: B.x - 0.25, y: B.y - 0.07 }, b: { x: B.x + 0.15, y: B.y - 0.07 }, w: 0.08, cls: "equipment" },
      { a: { x: B.x - 0.2, y: B.y - 0.1 }, b: { x: B.x - 0.2, y: 0 }, w: 0.04, cls: "equipment" }, { a: { x: B.x + 0.1, y: B.y - 0.1 }, b: { x: B.x + 0.1, y: 0 }, w: 0.04, cls: "equipment" }],
    balance: null,
    reactions: { bench: benchR, elbow: elbowR, weight: W },
    arrows: beamArrows(all.map((q) => ({ at: q.at, kg: -q.f.y / G })), [{ at: B, N: benchR, name: "bench" }, { at: E, N: elbowR, name: "forearm" }], loadKg),
    holding: [neckHold(d2, tp.head * kg, true),
      { id: "shoulder-blades", name: "Shoulder blades (serratus anterior)", kgPerSide: elbowR / G - (m.upperArm + m.forearmHand) * kg,
        note: "The supporting arm: the serratus anterior holds the ribcage up between the shoulder blades." }],
    info: [{ text: `${x ? `Hips ${Math.round(x)}° below the straight line. ` : "Body straight. "}The bench carries ${Math.round((100 * benchR) / W)}% of the weight (${Math.round(benchR)} N at the ${ankle ? "ankle" : "knee"}), the forearm the rest.${botAdd > 0.5 ? ` The bottom foot just clears the floor (bottom leg lifted ${Math.round(botAdd)}° from the trunk's line).` : ""}` }],
  };
}

/**
 * Pallof press (driver: reach, % from the hands at the chest to the arms straight in front). Top
 * view: x towards the cable's anchor side, y forward. The cable pulls the hands sideways; the
 * trunk must stop it twisting (cable force × the hands' distance in front of the spine) and
 * bending sideways (the sideways force × the hands' height above L5/S1, \`params.handHeight\`).
 * Both are held about the lower back, whole trunk.
 */
function pallof(ex, v, x, { loadKg, body }) {
  const P = v.params;
  const L = body.lengths;
  const sh = L.shoulderHalfWidth;
  // Hands on the midline: straight arms reach sqrt((upper arm + forearm)² − shoulder half-width²).
  const maxReach = Math.sqrt((L.upperArm + L.forearm) ** 2 - sh * sh) - 0.005;
  const reach = P.chest + (maxReach - P.chest) * (x / 100);
  const hand = { x: 0, y: reach };
  const anchor = P.anchor;
  const d = unit(sub(anchor, hand));
  const F = loadKg * G;
  const pull = { at: hand, f: { x: d.x * F, y: d.y * F } };
  const O = { x: 0, y: 0 };
  const twist = jointTorque(O, [pull], "trunk-rotation", "distal");
  twist.torque = Math.abs(twist.torque);
  const side = Math.abs(pull.f.x) * P.handHeight;
  // Elbows out to the side of the line shoulder → hands (top view).
  const elbow = (sx) => ik2({ x: sx, y: 0 }, hand, L.upperArm, L.forearm, sx > 0 ? -1 : 1);
  return {
    joints: {
      rotation: { at: O, angle: 0, ...twist },
      // The lever is the hands' height above L5/S1, out of this top view: nothing to draw.
      sidebend: { at: O, angle: 0, torque: side, momentArm: P.handHeight, foot: O, resultant: { x: pull.f.x, y: 0 }, noDraw: true },
    },
    segs: { trunk: [{ x: -sh, y: 0 }, { x: sh, y: 0 }] },
    draw: [{ a: { x: -sh, y: 0 }, b: { x: sh, y: 0 }, w: 0.12, cls: "body" }, { circle: { x: 0, y: 0 }, r: 0.1, cls: "body" }],
    arms: [{ from: { x: sh, y: 0 }, to: hand, elbow: elbow(sh) }, { from: { x: -sh, y: 0 }, to: hand, elbow: elbow(-sh) }],
    loads: [{ at: hand, kind: "handle" }],
    props: [{ a: hand, b: anchor, w: 0.008, cls: "cable" }, { a: { x: anchor.x - 0.05, y: anchor.y - 0.15 }, b: { x: anchor.x - 0.05, y: anchor.y + 0.15 }, w: 0.08, cls: "equipment" }],
    balance: null,
    noFloor: true,
    info: [{ text: `Seen from above. The hands are ${Math.round(reach * 100)} cm in front of the spine; the cable pulls ${Math.round(Math.abs(d.x) * 100)}% of its tension sideways.` }],
  };
}

/**
 * Back extension on a Roman chair (driver: the trunk's bend to the legs, degrees; 0 = body
 * straight). The bend is split between the hips and the lower back: \`rounding\` (placement,
 * degrees of lumbar flexion) is taken by the lower back, the rest by the hips, so for the same
 * trunk position a rounded back bends the hips less. The legs are held by the pads (\`params.bench\`:
 * 45 = legs 45° from vertical, 0 = horizontal bench). The hips (per side) carry the moment of
 * everything above them; the lower back (L5/S1, whole trunk) carries the moment of the upper
 * body above it. Plate at the chest (\`params.plate\` "chest") or behind the head.
 */
function backExtension(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const P = { ...v.params, ...placement };
  const L = body.lengths, m = body.mass, c = body.com, tp = body.trunkParts;
  const r = Math.max(-30, Math.min(x + 10, Number(P.rounding ?? 0))); // lumbar flexion, ° (negative: arched)
  const hipFlex = x - r;
  const k = rad(P.bench === 45 ? 45 : 90);
  const d = { x: -Math.sin(k), y: -Math.cos(k) }; // hip → ankle (legs down and back)
  const rot = (u, a) => ({ x: u.x * Math.cos(a) + u.y * Math.sin(a), y: -u.x * Math.sin(a) + u.y * Math.cos(a) }); // clockwise
  const up0 = { x: -d.x, y: -d.y };
  // As in the RDL and deadlift: the rounding bends the trunk above the pelvis, here spread over the
  // lower back (half of it from L5/S1 to mid-back) and the upper back (all of it), so the curve shows.
  const p = rot(up0, rad(hipFlex)), a = rot(up0, rad(hipFlex + r / 2)), q = rot(up0, rad(x)); // pelvis, lower back, upper back
  const legLen = L.thigh + L.shank;
  // Hips high enough that the trunk folded down clears the floor: on the 45° bench the feet stand on
  // the floor, on the horizontal one the legs lie on a bench at hip height.
  const H = { x: 0, y: P.bench === 45 ? L.ankleHeight - d.y * legLen + 0.05 : L.trunk + 0.45 };
  const K = add(H, d, L.thigh), A = add(H, d, legLen);
  const L5 = add(H, p, tp.l5s1);
  const M = add(L5, a, L.trunk / 2 - tp.l5s1); // mid-back
  const S = add(M, q, L.trunk / 2);
  const head = add(S, q, 0.2);
  // Masses (de Leva's trunk parts): the pelvis (lower trunk) below L5/S1; the middle trunk 70% of the
  // way up the lower back, the upper trunk halfway up the upper back, the head 13 cm above the
  // shoulders; arms crossed on the chest.
  const pelvis = { at: add(H, p, 0.04), kg: tp.lowerTrunk * kg };
  const above = [weight(add(L5, a, 0.7 * (L.trunk / 2 - tp.l5s1)), tp.middleTrunk * kg), weight(add(M, q, L.trunk / 4), tp.upperTrunk * kg),
    weight(add(S, q, 0.13), tp.head * kg), weight(add(M, q, 0.06), 2 * (m.upperArm + m.forearmHand) * kg)];
  const plateAt = P.plate === "head" ? add(S, q, 0.18) : add(M, q, 0.85 * L.trunk - L.trunk / 2);
  if (loadKg > 0) above.push(weight(plateAt, loadKg));
  const lumbar = jointTorque(L5, above, "trunk-extension", "proximal");
  const half = (fs) => fs.map((q2) => ({ at: q2.at, f: { x: q2.f.x / 2, y: q2.f.y / 2 } }));
  const hip = jointTorque(H, half([...above, weight(pelvis.at, pelvis.kg)]), "hip-extension", "proximal");
  const n = { x: -d.y, y: d.x }; // the legs' front side (towards the pads)
  const chest = add(M, q, 0.06);
  return {
    joints: {
      hip: { at: H, angle: hipFlex, ...hip },
      lumbar: { at: L5, angle: r, ...lumbar },
    },
    segs: { thigh: [K, H], pelvis: [H, L5], trunk: [L5, M], upperBack: [M, S] },
    legs3d: [1, -1].map((side) => ({ hip: H, knee: K, ankle: A, toe: add(A, n, 0.12), side, left: side < 0 })),
    draw: [{ a: A, b: K, w: 0.1, cls: "body", leg: true }, { a: K, b: H, w: 0.14, cls: "body", leg: true }, { a: { x: A.x - 0.02, y: A.y }, b: add(A, n, 0.12), w: 0.06, cls: "body", leg: true }, // toes towards the legs' front, onto the foot plate
      { a: H, b: L5, w: 0.26, cls: "body", trunk: true }, { a: L5, b: M, w: 0.26, cls: "body", trunk: true }, { a: M, b: S, w: 0.26, cls: "body", trunk: true }, { circle: head, r: 0.11, cls: "body" }],
    arms: [{ from: S, to: chest, elbow: add(lerp(S, chest, 0.5), rot(q, Math.PI / 2), -0.12) }],
    loads: loadKg > 0 ? [{ at: plateAt, kind: "plate" }] : [],
    // Thigh pad on the front of the thighs below the hips, ankle roller behind the calves, frame under the legs.
    props: [{ a: add(add(H, n, 0.12), d, 0.06), b: add(add(H, n, 0.12), d, 0.26), w: 0.09, cls: "pad" }, { a: add(add(A, n, -0.08), d, -0.1), b: add(add(A, n, -0.08), d, -0.16), w: 0.08, cls: "pad" },
      { a: add(add(H, n, 0.2), d, 0.1), b: add(add(A, n, 0.2), d, 0.02), w: 0.035, cls: "equipment" },
      { a: add(add(A, n, 0.2), d, 0.02), b: { x: add(add(A, n, 0.2), d, 0.02).x, y: 0 }, w: 0.04, cls: "equipment" }],
    balance: null,
    holding: [neckHold(q, tp.head * kg)],
    info: [{ text: `Trunk bent ${Math.round(x)}° to the legs: ${Math.round(Math.max(0, hipFlex))}° at the hips, ${r < 0 ? `the lower back arched ${Math.round(-r)}°` : `${Math.round(r)}° in the lower back`}.` }],
  };
}

/**
 * Nordic curl (driver: how far the knees have opened from the start, degrees; 0 = kneeling upright
 * with the thighs square to the lower legs). Knees on a pad, ankles held by a hook or partner; the
 * body above the knees leans forward as one piece and the knee flexors (hamstrings) lower it. The
 * lower legs may rise towards the ankles (`slope`, degrees): the thighs then start leaning back by
 * that much, so the same lean comes with the knees straighter. `hipFlex` (placement, degrees) bends
 * the trunk further forward than the thighs. Per leg: the knee (moments of everything above it)
 * and the hip; the lower back (L5/S1) for the whole trunk.
 */
function nordic(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const P = { slope: 0, hipFlex: 0, ...v.params, ...placement };
  const L = body.lengths, m = body.mass, c = body.com, tp = body.trunkParts;
  const s = rad(P.slope), h = Number(P.hipFlex);
  const lean = x - P.slope; // thighs from vertical, + = forward
  const dir = (a) => ({ x: Math.sin(rad(a)), y: Math.cos(rad(a)) });
  const K = { x: 0, y: 0.1 }; // knee on a pad
  const shank = { x: -Math.cos(s), y: Math.sin(s) }; // knee → ankle, rising by the slope
  const A = add(K, shank, L.shank);
  // The feet: toes pointing down and back, at 45° to the lower leg (tucked under, the heel up
  // against the hook), 14 cm from the ankle to the toes.
  const down = { x: -shank.y, y: shank.x }; // square to the lower leg, towards the board
  const toe = add(add(A, shank, 0.1), down, 0.1);
  const t = dir(lean), q = dir(lean + h);
  const H = add(K, t, L.thigh);
  const L5 = add(H, q, tp.l5s1), M = add(H, q, L.trunk / 2), S = add(H, q, L.trunk), head = add(S, q, 0.2);
  // Masses (de Leva): thighs (centre 59.1% up from the knee), pelvis below L5/S1, the middle and
  // upper trunk, the head 13 cm above the shoulders, the arms along the body with the elbows a
  // little bent (as Šarabon et al. had them): their centre about 0.3 m below the shoulders.
  const thighs = weight(lerp(K, H, c.thigh), 2 * m.thigh * kg);
  const pelvis = weight(add(H, q, 0.04), tp.lowerTrunk * kg);
  const front = { x: q.y, y: -q.x }; // the chest's side
  const elbow = add(add(S, q, -L.upperArm), front, 0.03), hand = add(add(elbow, q, 0.12), front, 0.28);
  // Drawn near the bottom: the hands on the floor, not through it (the forearms' mass stays where it was).
  const eD = { x: elbow.x, y: Math.max(0.1, elbow.y) }, lF = Math.hypot(hand.x - elbow.x, hand.y - elbow.y), yH = Math.max(0.03, hand.y);
  const caught = { from: S, elbow: eD, to: hand.y < 0.03 ? { x: eD.x + Math.sqrt(Math.max(0, lF ** 2 - (eD.y - yH) ** 2)), y: yH } : hand };
  const above = [weight(add(L5, q, 0.7 * (L.trunk / 2 - tp.l5s1)), tp.middleTrunk * kg), weight(add(M, q, L.trunk / 4), tp.upperTrunk * kg),
    weight(add(S, q, 0.13), tp.head * kg), weight(lerp(S, elbow, c.upperArm), 2 * m.upperArm * kg), weight(lerp(elbow, hand, c.forearmHand), 2 * m.forearmHand * kg)];
  const vestAt = add(add(M, q, 0.15), front, 0.1);
  if (loadKg > 0) above.push(weight(vestAt, loadKg)); // a plate held to the chest
  const half = (fs) => fs.map((f) => ({ at: f.at, f: { x: f.f.x / 2, y: f.f.y / 2 } }));
  const knee = jointTorque(K, half([thighs, pelvis, ...above]), "knee-flexion", "proximal");
  const hip = jointTorque(H, half([pelvis, ...above]), "hip-extension", "proximal");
  const lumbar = jointTorque(L5, above, "trunk-extension", "proximal");
  // The hook holds each ankle down with the knee's moment over the lower leg (its own weight aside).
  const hook = Math.max(0, knee.torque) / L.shank;
  return {
    joints: {
      knee: { at: K, angle: 90 - x, ...knee },
      hip: { at: H, angle: h, ...hip },
      lumbar: { at: L5, angle: 0, ...lumbar },
    },
    segs: { shank: [K, A], thigh: [K, H], pelvis: [H, L5], trunk: [L5, M], upperBack: [M, S] },
    draw: [{ a: K, b: A, w: 0.1, cls: "body", leg: true }, { a: A, b: toe, w: 0.06, cls: "body", leg: true }, // foot, toes down and back to the floor
      { a: K, b: H, w: 0.14, cls: "body", leg: true }, { a: H, b: L5, w: 0.26, cls: "body", trunk: true }, { a: L5, b: M, w: 0.26, cls: "body", trunk: true }, { a: M, b: S, w: 0.26, cls: "body", trunk: true }, { circle: head, r: 0.11, cls: "body" }],
    // The 3D trunk view (js/trunk3d.js): both legs alike, side by side (side: × the hip half-width).
    legs3d: [1, -1].map((side) => ({ hip: H, knee: K, ankle: A, toe, side, left: side < 0 })),
    arms: [caught],
    loads: loadKg > 0 ? [{ at: vestAt, kind: "plate" }] : [],
    // Knee pad, the board under the lower legs (sloped), the ankle hook above the heels.
    props: [{ a: add(K, { x: 0.08, y: -0.05 }), b: add(K, { x: -0.12, y: -0.05 }), w: 0.06, cls: "pad" },
      { a: add(add(K, shank, -0.05), down, 0.068), b: add(add(A, shank, 0.1), down, 0.068), w: 0.035, cls: "equipment" },
      { a: add(add(A, shank, 0.03), down, -0.08), b: add(add(A, shank, -0.05), down, -0.08), w: 0.06, cls: "pad" }],
    balance: null,
    holding: [neckHold(q, tp.head * kg)],
    check: { hookPerLeg: hook, lean },
    info: [{ text: `Thighs ${Math.round(Math.abs(lean))}° ${lean >= 0 ? "forward of" : "back from"} vertical${h ? `, the trunk bent ${Math.round(h)}° further at the hips` : ""}; knees bent ${Math.round(90 - x)}°. The ankle hook holds each heel down with about ${Math.round(hook)} N.` }],
  };
}

const SOLVERS = { backExtension, nordic, copenhagen, plank, pallof, chop: chop3d, standing, split, hipThrust, seatedRow, legPress3d, squat3d, bench3d, pushUp3d, press3d, hinge3d, split3d, hipThrust3d, row3d, pull3d, pullOne3d };

/** Full analysis at one driver value: posture, forces and per-joint torque, capacity and effort. */
/**
 * The body with your proportions (data/body.json `proportions`): `height` in cm scales every length
 * (the default body is `referenceHeightCm`); `thighShin` splits the same leg length into thigh ÷ shin;
 * `trunk` scales hip → shoulder and gives the difference to the legs (the height stays); `arms` scales
 * the upper arm and forearm. Masses stay fractions of body mass. Typical values give the body itself.
 */
export function proportionedBody(body, p = {}) {
  const ref = body.proportions?.referenceHeightCm ?? 175, L0 = body.lengths;
  const { height = ref, thighShin = L0.thigh / L0.shank, trunk = 1, arms = 1 } = p;
  if (height === ref && Math.abs(thighShin - L0.thigh / L0.shank) < 1e-9 && trunk === 1 && arms === 1) return body;
  const k = height / ref;
  const L = Object.fromEntries(Object.entries(L0).map(([n, v]) => [n, v * k]));
  const leg = L.thigh + L.shank + L.trunk * (1 - trunk);
  L.trunk *= trunk;
  L.thigh = (leg * thighShin) / (1 + thighShin);
  L.shank = leg / (1 + thighShin);
  L.upperArm *= arms;
  L.forearm *= arms;
  return { ...body, lengths: L, typical: body }; // typical: the squat keeps its trunk lean by thigh angle (squatPose)
}

export function analyzeMulti(exercise, variant, x, opts) {
  const r = SOLVERS[exercise.solver](exercise, variant, x, opts);
  const scale = (opts.strengthPct ?? 100) / 100;
  // Two-sided components (e.g. hip adductors / abductors) use the `negative` group's strength
  // when the torque is negative; `passive` ones (knee valgus) have no muscle capacity.
  const raw = r.joints;
  // A joint the solver leaves out for this variant (the axe chop's hips, seated) isn't listed.
  r.joints = exercise.joints.filter((j) => raw[j.id]).map((j) => {
    const s = raw[j.id];
    if (j.passive) return { ...j, ...s, capacity: null, effort: null };
    const neg = s.torque < 0 && j.negative;
    // Variant corrections (grip, arm overhead) and exercise-wide ones (two-joint muscles).
    const posture = jointScaleAt(variant.jointScale?.[j.id], s, raw) * jointScaleAt(exercise.jointScale?.[j.id], s, raw);
    const curve = neg && j.negative.points ? j.negative.points : j.strength.points; // the other direction may have its own curve
    const capacity = interp(curve, s.angle) * (neg ? j.negative.peakTorqueNm : j.peakTorqueNm) * scale * posture;
    return { ...j, ...s, capacity, effort: (neg ? -s.torque : Math.max(0, s.torque)) / capacity, strengthScale: posture };
  });
  // Holding loads with a rough norm (body.holdingStrength: lower back, grip) get an effort too.
  const norms = opts.body?.holdingStrength ?? {};
  if (r.holding) r.holding = r.holding.map((h) => {
    const n = norms[h.id];
    if (!n) return h;
    const cap = (n.nm ?? n.kgPerHand) * scale;
    return { ...h, capacity: cap, effort: (n.nm != null ? Math.max(0, h.torque) : h.kgPerHand) / cap };
  });
  // The arm model's forearm rotation for this variant's grip (js/armmodel.js, drawing only).
  // `trunkRatio`: the rib cage and shoulder blade scale with the trunk, not with the arms (the
  // "Arms" proportion lengthens the arm alone).
  if (exercise.armModel) {
    const L = opts.body?.lengths, T = opts.body?.typical?.lengths;
    r.armRotation = { proSup: proSupOf(exercise, variant), trunkRatio: L && T ? (L.shoulderHalfWidth / T.shoulderHalfWidth) / (L.upperArm / T.upperArm) : 1 };
  }
  return r;
}

/** The driver's range for a set-up and body: the variant's own, in the hip thrust only as far down as the hips meet the floor (whole degrees). */
export function liftRange(exercise, variant, opts) {
  const [lo, hi] = rangeOf(exercise, variant);
  return exercise.solver === "hipThrust3d" && opts?.body ? [lo, Math.max(lo + 1, Math.min(hi, Math.floor(thrustFloor(variant, opts))))] : [lo, hi];
}

/** Sample analyzeMulti() across the driver's range, its end included. */
export function sampleMulti(exercise, variant, opts, step = 2.5) {
  const [lo, hi] = liftRange(exercise, variant, opts);
  const out = [];
  for (let a = lo; a <= hi + 1e-9; a += step) out.push({ angle: a, ...analyzeMulti(exercise, variant, a, opts) });
  if (hi - out.at(-1).angle > 0.01) out.push({ angle: hi, ...analyzeMulti(exercise, variant, hi, opts) });
  return out;
}
