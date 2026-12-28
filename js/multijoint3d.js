// 3D statics for lifts where feet or hands leave the side-view plane: stance width, toes in
// or out, knees tracking in or out, grip width, elbow flare.
//
// World frame: x forward (the way a standing lifter faces), y up, z to the lifter's right;
// metres. Lying and seated lifters are the standing body turned, never mirrored, so z is
// always their right. The right limb is analysed; the left is its mirror image. Each joint's
// moment is split into anatomical components (joint axes in the style of Grood & Suntay,
// projected with dot products):
//   hip:      extension, adduction (+) / abduction (−), external (+) / internal (−) rotation
//   knee:     extension, valgus (+) / varus (−) — carried mostly by ligaments
//   ankle:    plantarflexion
//   shoulder: horizontal adduction, flexion, external (+) / internal (−) rotation
//   elbow:    extension, sideways (+ hand pushed in / − out) — carried mostly by ligaments
// Values are per limb and positive when that muscle group (or structure) must resist.
// Pure functions only — imported by the browser UI and by node tests.

import { elbowPoint, trunkBack } from "./body3d.js";
import { backShapes, gripShapes } from "./holdshapes.js";
import { G, interp } from "./physics.js";

export const v3 = (x, y, z) => ({ x, y, z });
export const add3 = (a, b, k = 1) => v3(a.x + b.x * k, a.y + b.y * k, a.z + b.z * k);
export const sub3 = (a, b) => v3(a.x - b.x, a.y - b.y, a.z - b.z);
export const dot3 = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross3 = (a, b) => v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
export const len3 = (a) => Math.sqrt(dot3(a, a));
export const unit3 = (a) => { const l = len3(a) || 1; return v3(a.x / l, a.y / l, a.z / l); };
export const mirror = (p) => v3(p.x, p.y, -p.z);
const neg3 = (a) => v3(-a.x, -a.y, -a.z);
export const lerp3 = (a, b, t) => add3(a, sub3(b, a), t);
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const angleBetween3 = (a, b) => deg(Math.acos(Math.max(-1, Math.min(1, dot3(unit3(a), unit3(b))))));
const Z = v3(0, 0, 1); // the right side
const UP = v3(0, 1, 0);
const weight = (at, kg) => ({ at, f: v3(0, -kg * G, 0) });

/** Σ (p − about) × F over point forces: the external moment vector about a point. */
export function moment3(about, forces) {
  return forces.reduce((M, { at, f }) => add3(M, cross3(sub3(at, about), f)), v3(0, 0, 0));
}
/** Σ F over point forces (the arm's: `moments.armForce`, for tools/mobl-cuff.mjs). */
const sumF = (forces) => forces.reduce((t, { f }) => add3(t, f), v3(0, 0, 0));

/**
 * Middle joint (knee or elbow) of a two-link chain from `base` to `end`: in the plane of the
 * base–end line and `ref` (e.g. the foot, so the knee tracks over the toes), then turned about
 * that line by `turnDeg` towards the outside (+z).
 */
export function placeMid(base, end, l1, l2, ref, turnDeg = 0) {
  const e = unit3(sub3(end, base));
  let p = unit3(sub3(ref, add3(v3(0, 0, 0), e, dot3(ref, e))));
  let q = unit3(cross3(e, p));
  if (q.z < 0) q = neg3(q);
  const k = rad(turnDeg);
  p = unit3(add3(add3(v3(0, 0, 0), p, Math.cos(k)), q, Math.sin(k)));
  const d = Math.min(len3(sub3(end, base)), l1 + l2 - 1e-9);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  return add3(add3(base, e, along), p, Math.sqrt(Math.max(0, l1 * l1 - along * along)));
}


/**
 * The knee of a leg standing on foot A (toes along `f`, horizontal) with the hip at H: in the plane of hip, ankle and
 * `ref`, but never further inside the line over the toes than on a straight standing leg. (Below about 110° of bend with
 * the feet wider than the hips that plane tips inwards, which let the knees fall in at the bottom of every squat.)
 * `turnDeg`: knees out (+) or in (−) from there.
 */
export function kneeOver(H, A, { thigh, shank }, f, ref, turnDeg = 0) {
  const out = v3(-f.z, 0, f.x), inside = (K) => -dot3(sub3(K, A), out);
  const most = Math.max(0, ((A.z - H.z) * f.x * shank) / (thigh + shank)) + 1e-9;
  const at = (turn) => placeMid(H, A, thigh, shank, ref, turn);
  if (inside(at(0)) <= most) return at(turnDeg);
  let lo = 0, hi = 90;
  for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (inside(at(m)) > most) lo = m; else hi = m; }
  // Phased in from 40° to 80° of bend: a nearly straight leg lines up between hip and foot, whichever way it turns.
  const d = len3(sub3(H, A)), bend = deg(Math.acos(Math.max(-1, Math.min(1, (d * d - thigh * thigh - shank * shank) / (2 * thigh * shank)))));
  return at(hi * Math.max(0, Math.min(1, (bend - 40) / 40)) + turnDeg);
}

/** Distance from a joint to a force's line of action, and the foot of the perpendicular. */
const toLine = (j, at, dir) => {
  const foot = add3(at, dir, dot3(sub3(j, at), dir));
  return { foot, momentArm: len3(sub3(j, foot)) };
};

/**
 * A posture correction for one joint's strength (e.g. elbow flexion with the arm overhead and
 * the palms down, or plantarflexion with the knee bent): `factor`, `points` by the joint's angle
 * (or by the angle of the joint named in `by`), or `grid` by the shoulder's angle
 * (s.shoulderAngle) × the joint's angle, bilinear, held flat outside the grid.
 */
export function jointScaleAt(spec, s, joints = {}) {
  if (!spec) return 1;
  // Two-joint muscles: `by` names the other joint whose angle sets the factor; `direction`
  // limits it to one torque sign (e.g. only the knee flexors, which are the hamstrings).
  if (spec.direction === "negative" && !(s.torque < 0)) return 1;
  if (spec.direction === "positive" && !(s.torque >= 0)) return 1;
  if (spec.factor != null) return spec.factor;
  if (spec.points) return interp(spec.points, spec.by ? joints[spec.by].angle : s.angle);
  const { shoulder: sa, elbow: ea, values } = spec.grid;
  const at = (axis, v) => {
    const t = Math.min(Math.max(v, axis[0]), axis.at(-1));
    let i = 0;
    while (i < axis.length - 2 && t > axis[i + 1]) i++;
    return [i, (t - axis[i]) / (axis[i + 1] - axis[i])];
  };
  const [i, u] = at(sa, s.shoulderAngle), [k, w] = at(ea, s.angle);
  const v = (a, b) => values[a][b];
  return (1 - u) * ((1 - w) * v(i, k) + w * v(i, k + 1)) + u * ((1 - w) * v(i + 1, k) + w * v(i + 1, k + 1));
}

/**
 * Static optimisation for one force statics can't decide (e.g. how hard the feet push sideways):
 * the value in [lo, hi] (a friction limit) that minimises the sum of squared efforts of the
 * exercise's muscle groups. `jointsAt(value)` returns the solver's joint components.
 */
/** Sum of squared efforts over an exercise's (active) joints, for joints as solvers return them. */
export function effortCost(exercise, js, variant = {}) {
  return exercise.joints.filter((j) => !j.passive).reduce((sum, j) => {
    const t = js[j.id].torque;
    const neg = t < 0 && j.negative;
    const curve = neg && j.negative.points ? j.negative.points : j.strength.points;
    const cap = interp(curve, js[j.id].angle) * (neg ? j.negative.peakTorqueNm : j.peakTorqueNm) * jointScaleAt(exercise.jointScale?.[j.id], js[j.id], js) * jointScaleAt(variant.jointScale?.[j.id], js[j.id], js);
    return sum + (t < 0 && !j.negative ? 0 : (t / cap) ** 2);
  }, 0);
}

export function leastEffort(exercise, jointsAt, lo = -0.6, hi = 0.6, variant = {}) {
  const cost = (value) => effortCost(exercise, jointsAt(value), variant);
  // Coarse scan first (the cost can have more than one dip, e.g. when the elbow follows the push),
  // then a ternary search around the best grid point.
  const N = 24, step = (hi - lo) / N;
  let best = 0, bestCost = cost(lo);
  for (let i = 1; i <= N; i++) { const ci = cost(lo + i * step); if (ci < bestCost) { best = i; bestCost = ci; } }
  // Golden-section search: one new cost evaluation per step.
  let a = Math.max(lo, lo + (best - 1) * step), b = Math.min(hi, lo + (best + 1) * step);
  const r = (Math.sqrt(5) - 1) / 2;
  let c = b - r * (b - a), d = a + r * (b - a), fc = cost(c), fd = cost(d);
  for (let i = 0; i < 30; i++) {
    if (fc < fd) { b = d; d = c; fd = fc; c = b - r * (b - a); fc = cost(c); }
    else { a = c; c = d; fc = fd; d = a + r * (b - a); fd = cost(d); }
  }
  return (a + b) / 2;
}

/**
 * Leg components from the external moments on the distal side of each joint.
 * `back` is the trunk's direction (hip → shoulder), `line` the main force's line for moment arms.
 */
function legComponents({ H, K, A, f, back, Mhip, Mknee, Mankle, knee, line }) {
  const dT = unit3(sub3(K, H)), dS = unit3(sub3(A, K));
  const eFlex = unit3(cross3(dT, dS)); // knee flexion axis
  const eAbd = unit3(cross3(dT, Z)); // turning about it moves the knee outwards
  const eValgus = unit3(cross3(eFlex, dS)); // turning about it moves the ankle outwards
  const eDorsi = unit3(cross3(f, neg3(dS))); // toes towards the shin
  const hipFlex = 180 - angleBetween3(back, dT);
  return {
    joints: {
      hip: { at: H, angle: hipFlex, torque: dot3(Mhip, Z), ...toLine(H, line.at, line.dir) },
      knee: { at: K, angle: knee, torque: dot3(Mknee, eFlex), ...toLine(K, line.at, line.dir) },
      ankle: { at: A, angle: 90 - angleBetween3(dS, f), torque: dot3(Mankle, eDorsi), ...toLine(A, line.at, line.dir) },
      "hip-frontal": { at: H, angle: hipFlex, torque: dot3(Mhip, eAbd) },
      "hip-rotation": { at: H, angle: hipFlex, torque: -dot3(Mhip, dT) },
      "knee-frontal": { at: K, angle: knee, torque: dot3(Mknee, eValgus) },
    },
    frames: {
      thigh: { from: H, to: K, anterior: unit3(cross3(dT, eFlex)), lateral: unit3(cross3(dT, cross3(Z, dT))) },
      shank: { from: K, to: A, anterior: unit3(cross3(dS, eFlex)), lateral: unit3(cross3(dS, cross3(Z, dS))) },
      foot: { from: A, to: add3(A, f, 0.1) }, // for the leg model's ankle muscles (js/legmodel.js)
    },
  };
}

/** Frame for muscles on a segment in the side view's plane: anterior = its front (Z × direction). */
const sideFrame = (from, to) => ({ from, to, anterior: unit3(cross3(Z, unit3(sub3(to, from)))), lateral: Z });

/** Frame for muscles drawn on the trunk (pelvis → shoulders), as the limb frames. */
const trunkFrame = (pelvis, S) => {
  const d = unit3(sub3(S, pelvis));
  return { from: pelvis, to: S, anterior: v3(d.y, -d.x, 0), lateral: Z };
};

// ---------- holding (isometric) loads ----------

/**
 * What the trunk and hands hold still while the lift moves: the back extensors' moment at L5/S1
 * and at mid-back (sagittal: everything above that point, with any bar on the back or in the
 * hands), the load in each hand (grip), and with `hang` (straight arms holding the load) the
 * shoulder extension moment per arm that keeps the bar from swinging forward (lats, rear
 * delts). `loads`: external forces on the body above the hips ({ at, f }, both sides);
 * `hands`: the right and left hand's load ({ at, f }) if held in the hands. No strength norms
 * yet: torques only.
 */
export function holding({ pelvis, back, upperBack = back, S, loads = [], hands = [], elbows, armCom, head: drawnHead, hang = false, kg, body }) {
  const L = body.lengths, T = body.trunkParts, m = body.mass;
  const l5 = add3(pelvis, back, T.l5s1);
  const mid = add3(pelvis, back, L.trunk / 2);
  const head = weight(add3(S, upperBack, 0.13), T.head * kg);
  const upper = weight(lerp3(mid, S, 0.5), T.upperTrunk * kg);
  const middle = weight(lerp3(l5, mid, 0.7), T.middleTrunk * kg);
  const arms = armCom ? [weight(armCom, 2 * (m.upperArm + m.forearmHand) * kg)] : [];
  const ext = (about, fs) => -moment3(about, fs).z; // + = the extensors must hold the trunk up
  // Their shapes in the figure (js/holdshapes.js), made only when they are drawn.
  const post = (d) => v3(-d.y, d.x, 0); // behind the trunk, in the side view
  const shapes = () => backShapes({ S, mid, hips: pelvis, up: unit3(upperBack), post: post(unit3(upperBack)), postLow: post(unit3(back)), right: Z, ...(drawnHead ? { neckUp: unit3(sub3(drawnHead, S)), neckPost: post(unit3(sub3(drawnHead, S))) } : {}) }); // `head`: where it is drawn, if out of line (resting on the floor)
  const out = [
    { id: "lower-back", name: "Lower back (L5/S1, whole trunk)", torque: ext(l5, [head, upper, middle, ...arms, ...loads, ...hands]),
      note: "Back extensors holding the trunk at the lumbosacral joint: the moment of everything above it (both sides together).",
      negative: "the load pulls the trunk back: abdominals hold it", shape: () => shapes().lower() },
    { id: "upper-back", name: "Upper back (mid-back, whole trunk)", torque: ext(mid, [head, upper, ...arms, ...loads, ...hands]),
      note: "Thoracic extensors holding the upper trunk at mid-back (they keep the back from rounding further).",
      negative: "the load pulls the upper trunk back: abdominals hold it", shape: () => shapes().upper() },
    // The head held in line with the trunk (neutral neck, an assumption: looking up or down
    // changes it), about the base of the neck at shoulder level.
    { id: "neck", name: "Neck (extensors)", torque: ext(S, [head]),
      note: "Neck extensors (splenius, semispinalis, upper trapezius) holding the head in line with the trunk as it leans forward.",
      negative: "the trunk leans back: the neck flexors hold the head", shape: () => shapes().neck() },
  ];
  if (hands.length) {
    // The arms: shoulders at ±shoulderHalfWidth, bent when the hands are close (goblet squat).
    const arms = hands.map((h, i) => {
      const side = Math.sign(h.at.z || 1), from = add3(S, Z, side * L.shoulderHalfWidth), elbow = elbows?.[i] ?? elbowPoint(from, h.at, v3(-0.4, -1, 0), [L.upperArm, L.forearm]);
      return { side, from, elbow, to: h.at };
    });
    out.push({ id: "grip", name: "Grip", kgPerHand: len3(hands[0].f) / G, note: "The load each hand holds: the finger flexors hold it isometrically.", shape: () => gripShapes(arms.map(({ side, elbow, to }) => ({ side, from: elbow, to }))) });
    if (hang) {
      const right = hands.find((h) => h.at.z >= 0) ?? hands[0];
      const armW = weight(lerp3(S, right.at, 0.45), (m.upperArm + m.forearmHand) * kg);
      const Sr = add3(S, Z, L.shoulderHalfWidth);
      out.push({ id: "shoulders", name: "Shoulders (lats, rear delts)", torque: ext(Sr, [armW, { at: v3(right.at.x, right.at.y, Sr.z), f: right.f }]),
        shape: () => shapes().lats(arms.map(({ side, from, elbow }) => ({ side, from, dir: unit3(sub3(elbow, from)) }))),
        note: "Per arm: keeping the straight arm and the bar from swinging forward; 0 when the bar hangs under the shoulders.",
        negative: "the bar is behind the shoulders: the front of the shoulder holds it" });
      // The hanging arm and its half of the bar pull each shoulder blade: along the trunk towards
      // the hips (upper trapezius, levator scapulae: a shrug held) and, with the trunk leaning,
      // away from the back (rhomboids, middle trapezius).
      const pull = add3(armW.f, right.f);
      const along = -dot3(pull, unit3(upperBack)), away = len3(add3(pull, unit3(upperBack), along));
      out.push({ id: "shoulder-blades", name: "Shoulder blades (trapezius, rhomboids)", kgPerSide: len3(pull) / G,
        note: `Per side: the hanging arm and half the bar pull the shoulder blade, ${(along / G).toFixed(1)} kg towards the hips (upper trapezius, levator scapulae) and ${(away / G).toFixed(1)} kg away from the back (rhomboids, middle trapezius).`,
        shape: () => shapes().traps() });
    }
  }
  return out;
}

// ---------- drawing helpers (primitives for js/view3d.js) ----------
const L3 = (a, b, w, cls) => ({ kind: "line", a, b, w, cls });
/**
 * The hips: a 16 cm bar between the hip joints, shortened to 75% so its round ends stay inside the
 * trunk's outline (the joints are 9 cm either side of the midline; the trunk is drawn 30 cm wide).
 */
export const HIP_BAR = 0.75;
const hipBar = (a, b) => { const m = lerp3(a, b, 0.5); return L3(lerp3(m, a, HIP_BAR), lerp3(m, b, HIP_BAR), 0.16, "body"); };
const dot = (c, r, cls) => ({ kind: "dot", c, r, cls });
const both = (p) => [p, mirror(p)];

/** Both legs, feet included, from the right leg's points. */
/**
 * Both shoulder blades on the back of the ribcage (display only), so the shoulder-blade sliders
 * show: a triangle (corner at the shoulder, top and bottom corners of the inner edge) with the
 * spine of the shoulder blade across it. `top`: the trunk's axis at shoulder level; `back`, `belly`:
 * the trunk's directions; `fwd`: how far the shoulders sit forward of neutral (m, + = reached
 * forward / protracted, − = squeezed back). Reaching forward slides the blades out and round the
 * ribs, squeezing brings their inner edges in towards the spine. `lift` (m, + = raised towards
 * the head, − = pulled down) moves them along the trunk with the shoulders (pull-up, pulldown).
 * `turn` (radians, + = upward rotation) turns them about the corner at the shoulder, the bottom
 * corner swinging out and round the ribs, as when the arms go overhead.
 */
function scapulaPrims(top, back, belly, fwd, lift = 0, turn = 0) {
  // Corners as (along the trunk, sideways from the spine measured round the ribs). The inner edge
  // about 7 cm from the spine, moving out and in by as much as the shoulder moves forward and
  // back; the corner at the shoulder stays at the trunk's side.
  const inner = Math.max(0.03, 0.07 + fwd);
  const RC = 0.2; // the upper back's curve sideways, for the way round the ribs
  // On the ribs: 1 cm under the back of the body as it is drawn (body3d.js).
  const at = (h, w, s) => { const z = RC * Math.sin(w / RC); return add3(add3(add3(top, back, h + lift), belly, 0.01 - trunkBack(-(h + lift) / 0.52, z)), Z, s * z); };
  const c = Math.cos(turn), sn = Math.sin(turn), L0 = [-0.04, 0.14];
  const turned = ([h, w]) => { const dh = h - L0[0], dw = w - L0[1]; return [L0[0] + dh * c + dw * sn, L0[1] + dw * c - dh * sn]; };
  return [1, -1].flatMap((s) => {
    const [lat, sup, inf] = [L0, [-0.02, inner], [-0.19, Math.min(0.14, inner + 0.02)]].map(turned).map(([h, w]) => at(h, w, s));
    const spineIn = lerp3(sup, inf, 0.2);
    return [{ kind: "poly", pts: [lat, sup, inf], cls: "scapula3d" }, L3(spineIn, lerp3(lat, sup, 0.15), 0.012, "scapula-spine")];
  });
}

function legPrims(H, K, A, heel, toes) {
  return [false, true].flatMap((left) => {
    const t = left ? mirror : (p) => p;
    const cls = left ? "body back" : "body";
    return [L3(t(H), t(K), 0.14, cls), L3(t(K), t(A), 0.1, cls), L3(t(heel), t(toes), 0.06, cls), dot(t(toes), 0.022, `toe${left ? " back" : ""}`)];
  });
}

// ---------- solvers ----------

/**
 * Leg press (driver: knee flexion). Hips fixed in the seat, both feet on the plate, which moves
 * along its rail and pushes along the rail (no sideways grip between plate and feet).
 * Placement: footHeight (m up the plate from the hips' line), halfWidth (each foot from the
 * midline, m), toeOut (degrees, + = out), kneeTrack (degrees, + = knees out of the toe line).
 */
export function legPress3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const P = { ...v.params, ...placement };
  const L = body.lengths, m = body.mass, c = body.com;
  const a = rad(P.railAngle);
  const u = v3(Math.cos(a), Math.sin(a), 0); // rail: away from the seat
  const vp = v3(-Math.sin(a), Math.cos(a), 0); // up the plate
  const mid = v3(0, 0.45, 0);
  const H = add3(mid, Z, L.hipHalfWidth);

  // Ankle: slide along the rail until hip→ankle matches the knee angle (law of cosines).
  const D = Math.sqrt(L.thigh ** 2 + L.shank ** 2 + 2 * L.thigh * L.shank * Math.cos(rad(x)));
  const dz = P.halfWidth - L.hipHalfWidth;
  const s2 = D * D - P.footHeight ** 2 - dz * dz;
  const A = add3(add3(add3(mid, vp, P.footHeight), Z, P.halfWidth), u, Math.sqrt(Math.max(0, s2)));
  const f = unit3(add3(add3(v3(0, 0, 0), vp, Math.cos(rad(P.toeOut))), Z, Math.sin(rad(P.toeOut)))); // heel → toes
  const K = placeMid(H, A, L.thigh, L.shank, f, P.kneeTrack);

  const plate = add3(A, u, L.ankleHeight);
  const cop = add3(plate, f, L.midfoot);
  const Fmag = (loadKg * G * Math.sin(a)) / 2;
  const push = { at: cop, f: add3(v3(0, 0, 0), u, -Fmag) };
  const footW = weight(add3(A, f, L.midfoot), m.foot * kg);
  const shankW = weight(lerp3(A, K, c.shank), m.shank * kg);
  const thighW = weight(lerp3(K, H, c.thigh), m.thigh * kg);
  const back = v3(-Math.sin(rad(P.backRecline)), Math.cos(rad(P.backRecline)), 0);
  const Mhip = moment3(H, [push, footW, shankW, thighW]);
  const Mknee = moment3(K, [push, footW, shankW]);
  const Mankle = moment3(A, [push, footW]);
  const { joints, frames } = legComponents({ H, K, A, f, back, Mhip, Mknee, Mankle, knee: x, line: { at: cop, dir: u } });

  const S = add3(mid, back, L.trunk);
  const seatOut = v3(-back.y, back.x, 0);
  const plateCentre = add3(add3(mid, vp, 0.05), u, dot3(sub3(plate, mid), u) + 0.015);
  const rail = [add3(add3(mid, vp, -0.3), u, 0.25), add3(add3(mid, vp, -0.3), u, 1.25)];
  const seat = [add3(add3(mid, seatOut, 0.12), back, -0.05), add3(add3(mid, seatOut, 0.12), back, 0.8)];
  return {
    joints, frames: { ...frames, trunk: trunkFrame(mid, S) },
    moments: { hip: Mhip, knee: Mknee, ankle: Mankle },
    scene: [
      { kind: "poly", pts: [[-0.32, -0.45], [0.38, -0.45], [0.38, 0.45], [-0.32, 0.45]].map(([up, side]) => add3(add3(plateCentre, vp, up), Z, side)), cls: "plate3d" },
      ...[-0.5, 0.5].map((z) => L3(add3(rail[0], Z, z), add3(rail[1], Z, z), 0.02, "equipment")),
      ...[-0.25, 0.25].map((z) => L3(add3(seat[0], Z, z), add3(seat[1], Z, z), 0.05, "equipment")),
      L3(mid, S, 0.3, "body"), dot(add3(S, back, 0.22), 0.11, "body"), hipBar(mirror(H), H),
      ...legPrims(H, K, A, add3(plate, f, -L.heel), add3(plate, f, L.footFront)),
      // Hands on the handles beside the seat.
      ...[1, -1].flatMap((s) => {
        const h = add3(add3(add3(mid, back, 0.08), seatOut, 0.02), Z, s * 0.29);
        return [L3(add3(S, Z, s * L.shoulderHalfWidth), h, 0.07, s > 0 ? "body arm" : "body arm back"), L3(add3(h, back, -0.07), add3(h, back, 0.07), 0.03, "handle-bar")];
      }),
    ],
    forces: both(cop).map((at) => ({ at, dir: neg3(u) })),
    info: s2 >= 0 ? [] : [{ warn: true, text: "The feet can't reach the plate at this knee angle with this placement." }],
  };
}

/**
 * The load's own weight for the figure: an arrow down from each plate or dumbbell, the value on the
 * right one. The levers are those of the floor's push, which carries this weight and the body's.
 */
function hangingWeight(points, loadKg) {
  const N = (loadKg * G) / points.length;
  return loadKg > 0 ? points.map((at, i) => ({ at, N, label: i ? undefined : `weight ${Math.round(N)} N${points.length > 1 ? " a side" : ""}` })) : [];
}

/**
 * Squat (driver: knee flexion). Feet flat at the stance width and toe angle; the knee tracks
 * over the toes (turned by kneeTrack); the shin tilts forward by shinPerKnee × knee angle, as in
 * the side-view squat; the trunk leans until the centre of mass of body + load is over the
 * mid-foot. Each foot carries half the weight. How hard the feet push sideways against the
 * floor is not fixed by statics (the two feet can push apart or together through the body).
 * sidePush = the floor's inward push as a fraction of the vertical one; "auto" picks the value
 * (within friction, |ratio| ≤ 0.6) that minimises the sum of squared efforts of the leg's muscle
 * groups — static optimisation. Joint torques follow from the foot side.
 */
/** Side-view angle of the thigh from straight down (0 standing, 90° level), hip → knee. */
const thighAngle = (H, K) => Math.atan2(K.x - H.x, H.y - K.y);
/** Shin lean the squat allows before the trunk takes over (weight-bearing lunge test, young adults: Bennell et al. 1998). */
const SHIN_MAX = rad(50);
// The typical body's trunk lean by thigh angle, per set-up (proportioned bodies follow it).
const squatTables = new WeakMap();
function typicalTrunkByThigh(ex, v, P, loadKg, kg, body) {
  const key = JSON.stringify([v.id, P, loadKg, kg]);
  let byKey = squatTables.get(body);
  if (!byKey) squatTables.set(body, (byKey = new Map()));
  if (!byKey.has(key)) {
    const pts = [];
    // Only while the thigh angle keeps growing: in a wide stance it folds back in the side view
    // past about 130° knee, and the folded part would give two trunk leans for one thigh angle.
    for (let x = 0; x <= 160; x += 1) {
      const q = squatPose(v, P, x, loadKg, kg, body);
      if (pts.length && q.thigh <= pts[pts.length - 1][0]) break;
      pts.push([q.thigh, q.tk]);
    }
    byKey.set(key, pts);
  }
  const pts = byKey.get(key);
  return (th) => {
    if (th <= pts[0][0]) return pts[0][1];
    for (let i = 1; i < pts.length; i++) if (th <= pts[i][0]) { const [a, b] = [pts[i - 1], pts[i]]; return a[1] + ((b[1] - a[1]) * (th - a[0])) / (b[0] - a[0] || 1); }
    return pts[pts.length - 1][1];
  };
}

/**
 * The squat's posture at knee angle x: hips, knees, trunk lean (tk) and the balance. The typical
 * body follows the variant's rule (shin lean = shinPerKnee × knee angle) and leans the trunk to
 * balance. A body with other proportions (`body.typical`, from proportionedBody) keeps the typical
 * body's trunk lean for the same thigh angle and lets the shin lean as far as balance needs, as
 * Demers et al. 2018 measured (thigh ÷ shin changed knee and ankle angles, not hip flexion; Lee et
 * al. 2025: longer thighs, knees further forward); beyond SHIN_MAX the trunk leans instead.
 */
function squatPose(v, P, x, loadKg, kg, body, ex) {
  const L = body.lengths, m = body.mass, c = body.com;
  const toe = rad(P.toeOut);
  const f = v3(Math.cos(toe), 0, Math.sin(toe)); // heel → toes, on the floor
  const A = v3(0, L.ankleHeight, P.halfWidth);
  const D = Math.sqrt(L.thigh ** 2 + L.shank ** 2 + 2 * L.thigh * L.shank * Math.cos(rad(x)));
  const dz = L.hipHalfWidth - P.halfWidth;
  const R = Math.sqrt(Math.max(1e-9, D * D - dz * dz));
  // Hips at ±hipHalfWidth; find how far back they sit so the shin tilt matches the rule.
  const legAt = (psi) => {
    const H = v3(A.x + R * Math.sin(psi), A.y + R * Math.cos(psi), L.hipHalfWidth);
    const K = kneeOver(H, A, L, f, f, P.kneeTrack);
    const s = sub3(K, A);
    return { H, K, tilt: Math.atan2(s.x, Math.hypot(s.y, s.z)) }; // forward lean of the shin (side view), whatever the stance width
  };
  const balanceX = A.x + f.x * L.midfoot;
  const armsKg = 2 * (m.upperArm + m.forearmHand) * kg;
  const legsKg = 2 * (m.thigh + m.shank + m.foot) * kg;
  // Centre of mass of the whole body + load, for a leg posture and trunk lean.
  const upperFor = ({ H, K }) => {
    const pelvis = v3(H.x, H.y, 0);
    const legsX = (2 * kg * (m.thigh * lerp3(K, H, c.thigh).x + m.shank * lerp3(A, K, c.shank).x + m.foot * balanceX)) / legsKg;
    return (tk) => {
      const back = v3(Math.sin(tk), Math.cos(tk), 0);
      const S = add3(pelvis, back, L.trunk);
      const n = v3(back.y, -back.x, 0); // forward of the trunk line
      const bar = add3(add3(pelvis, back, P.barAlong * L.trunk), n, P.barOut);
      const trunkCom = add3(pelvis, back, c.headTrunk * L.trunk);
      const armCom = lerp3(S, bar, 0.45);
      const total = legsKg + m.headTrunk * kg + armsKg + loadKg;
      const comX = (legsKg * legsX + m.headTrunk * kg * trunkCom.x + armsKg * armCom.x + loadKg * bar.x) / total;
      return { back, S, bar, trunkCom, armCom, comX, total, pelvis };
    };
  };
  const shinFor = (target) => {
    let lo = rad(-85), hi = rad(45);
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (legAt(mid).tilt < target) lo = mid; else hi = mid; }
    return legAt((lo + hi) / 2);
  };
  // Trunk lean that balances a given leg posture.
  const balanceTrunk = (leg) => {
    const upper = upperFor(leg);
    let tlo = rad(-20), thi = rad(89);
    const ok = (upper(tlo).comX - balanceX) * (upper(thi).comX - balanceX) <= 0;
    for (let i = 0; i < 60; i++) { const mid = (tlo + thi) / 2; if (upper(mid).comX < balanceX) tlo = mid; else thi = mid; }
    return { U: upper((tlo + thi) / 2), tk: (tlo + thi) / 2, ok };
  };
  const ruleTarget = rad(P.shinPerKnee * x);
  let leg = null, trunk = null, target = ruleTarget;
  if (body.typical && ex) {
    // Other proportions: the typical trunk lean for this thigh angle, the shin leaning to balance it.
    const tkOf = typicalTrunkByThigh(ex, v, P, loadKg, kg, body.typical);
    const off = (psi) => { const l = legAt(psi); const t = tkOf(thighAngle(l.H, l.K)); return { l, t, d: upperFor(l)(t).comX - balanceX }; };
    let lo = rad(-85), hi = rad(45);
    const a = off(lo), b = off(hi);
    if (a.d * b.d <= 0) {
      for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if ((off(mid).d < 0) === (a.d < 0)) lo = mid; else hi = mid; }
      const r = off((lo + hi) / 2);
      if (r.l.tilt <= Math.max(SHIN_MAX, ruleTarget)) { leg = r.l; trunk = { U: upperFor(r.l)(r.t), tk: r.t, ok: true }; target = r.l.tilt; }
    }
    // The ankle can't go that far (or no balance that way): the shin at its limit, the trunk balancing.
    if (!leg) target = Math.max(SHIN_MAX, ruleTarget);
  }
  if (!leg) { leg = shinFor(target); trunk = balanceTrunk(leg); }
  const { H, K, tilt } = leg;
  return { A, f, H, K, tilt, target, shinOk: Math.abs(tilt - target) < rad(3), balanceX, ...trunk, thigh: thighAngle(H, K) };
}

export function squat3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const P = { ...v.params, ...placement };
  const L = body.lengths;
  const { A, f, H, K, U, ok, balanceX, shinOk } = squatPose(v, P, x, loadKg, kg, body, ex);
  const pelvis = U.pelvis;

  // Per leg, from the foot up: floor push W/2 at the mid-foot, then segment weights.
  const cop = add3(v3(A.x, 0, A.z), f, L.midfoot);
  const leg = legFromFloor(ex, P, { H, K, A, f, cop, Fy: (U.total * G) / 2, back: U.back, kneeAngle: x, kg, body, variant: v });
  const { grf, dir, Mhip, Mknee, Mankle, joints, frames, ratio, contact } = leg;
  // What the thigh–calf contact takes off the knee (per leg), and how far the shin leans.
  const contactInfo = contact ? [{ text: `Thigh–calf contact: the thigh rests on the calf with ${Math.round(len3(contact.f))} N per leg (${Math.round((100 * len3(contact.f)) / (kg * G))}% of body weight), taking ${Math.round(len3(cross3(sub3(contact.at, K), contact.f)))} Nm off each knee's extensors.` }] : [];
  const shinTilt = deg(Math.atan2(K.x - A.x, K.y - A.y));
  const ankleInfo = shinTilt > 50
    ? [{ warn: true, text: `The shin leans ${Math.round(shinTilt)}° forward: more than most ankles allow with the heels down (lunge test: about 50° in young adults, 41–42° in athletes). Real lifters raise their heels, wear lifting shoes or lean the trunk further.` }]
    : shinTilt > 40 ? [{ text: `The shin leans ${Math.round(shinTilt)}° forward: near the limit with the heels down (lunge test: about 50° in young adults, 41–42° in athletes).` }] : [];

  const shoulder = add3(U.S, Z, L.shoulderHalfWidth); // scales with the body (proportions)
  // Hands on the bar outside the shoulders, elbows down and back; in the front rack at the shoulders, elbows forward; a goblet between both hands.
  const front = v.loadShape !== "dumbbell" && dot3(sub3(U.bar, U.S), v3(1, 0, 0)) > 0.05;
  const hand = add3(U.bar, Z, v.loadShape === "dumbbell" ? 0.06 : front ? 0.26 : 0.4);
  // Front rack: the bar lies on the front of the deltoids, above the shoulder joints; the shoulders come a little forward, the
  // hand is bent back under the bar (so elbow → grip is shorter than elbow → fist) and the elbow points ahead. By eye, drawing only: the statics use neither.
  const rackShoulder = add3(shoulder, v3(U.back.y, -U.back.x, 0), 0.04);
  const armFrom = front ? rackShoulder : shoulder;
  const elbow = front ? elbowPoint(rackShoulder, hand, v3(1, -0.2, 0), [L.upperArm, 0.79 * L.forearm])
    : v.loadShape === "dumbbell" ? elbowPoint(shoulder, hand, v3(-0.4, -1, 0), [L.upperArm, L.forearm]) : undefined;
  const loadPrims = v.loadShape === "dumbbell"
    ? [dot(U.bar, 0.07, "weight")]
    : [L3(add3(U.bar, Z, -0.7), add3(U.bar, Z, 0.7), 0.03, "equipment"), ...both(add3(U.bar, Z, 0.62)).map((p) => dot(p, 0.13, "weight"))];
  return {
    joints, frames: { ...frames, trunk: trunkFrame(pelvis, U.S) },
    moments: { hip: Mhip, knee: Mknee, ankle: Mankle },
    balance: { x: balanceX, com: U.comX, ok },
    scene: [
      { kind: "poly", pts: [[-0.5, -0.6], [0.7, -0.6], [0.7, 0.6], [-0.5, 0.6]].map(([px, pz]) => v3(px, 0, pz)), cls: "floor3d" },
      L3(pelvis, U.S, 0.3, "body"), dot(add3(U.S, U.back, 0.22), 0.11, "body"), hipBar(mirror(H), H),
      L3(mirror(shoulder), shoulder, 0.1, "body"),
      ...[false, true].map((left) => ({ ...(left ? L3(mirror(armFrom), mirror(hand), 0.07, "body arm back") : L3(armFrom, hand, 0.07, "body arm")), elbow: elbow && (left ? mirror(elbow) : elbow) })),
      ...legPrims(H, K, A, add3(v3(A.x, 0.01, A.z), f, -L.heel), add3(v3(A.x, 0.01, A.z), f, L.footFront)),
      ...loadPrims,
    ],
    weights: v.loadShape === "dumbbell" ? hangingWeight([U.bar], loadKg) : hangingWeight(both(add3(U.bar, Z, 0.62)), loadKg),
    forces: [{ at: cop, dir }, { at: mirror(cop), dir: mirror(dir) }, ...(contact ? [{ at: contact.at, dir: unit3(contact.f) }, { at: mirror(contact.at), dir: mirror(unit3(contact.f)) }] : [])],
    grf: grf.f,
    sidePush: ratio,
    thighCalfN: contact ? len3(contact.f) : 0,
    // Bar on the back (or the front rack): the trunk holds it; a goblet dumbbell is in the hands.
    holding: holding({ pelvis, back: U.back, S: U.S, armCom: U.armCom, kg, body,
      ...(v.loadShape === "dumbbell" ? { hands: [hand, mirror(hand)].map((h) => weight(h, loadKg / 2)), elbows: [elbow, mirror(elbow)] } : { loads: [weight(U.bar, loadKg)] }) }),
    info: [...(ok ? [sidePushInfo(leg)] : [{ warn: true, text: "Can't balance: no trunk angle keeps the centre of mass over the mid-foot here." }]), ...contactInfo, ...ankleInfo,
      ...(shinOk ? [] : [{ warn: true, text: "This stance can't reach this depth with the set shin lean: the posture shown isn't reachable, so its numbers aren't meaningful." }]),
      ...(joints.hip?.angle > 140 ? [{ warn: true, text: `The hips would have to bend ${Math.round(joints.hip.angle)}°: more than almost any hip bends (passive hip flexion in adult men: 120° on average, 90–150°). Lean the shins further.` }] : [])],
  };
}

/**
 * Elbow on the circle of positions that fit both arm segments, chosen so that in the front view
 * it sits `offsetZ` outside (+) or inside (−) the hand ("elbows stacked under the bar" = 0). Of
 * the two such points it takes the one with the smaller component along `front` (the bench
 * passes "up": elbows below the bar), or with `front` = "under" the one that puts the forearm
 * closest to vertical under the hand (press); the pulls pass "backwards" for elbows in front. Returns the closest point if the offset can't be reached.
 */
export function elbowUnderHand(S, hand, l1, l2, offsetZ, front, toFeet = null) {
  const e = unit3(sub3(hand, S));
  const d = Math.min(len3(sub3(hand, S)), l1 + l2 - 1e-9);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const p0 = unit3(cross3(e, Z)), q0 = unit3(cross3(e, p0));
  const C = add3(S, e, along);
  const at = (th) => add3(add3(C, p0, h * Math.cos(th)), q0, h * Math.sin(th));
  const target = hand.z + offsetZ;
  const N = 720, th = (i) => (i * 2 * Math.PI) / N;
  const cands = [];
  for (let i = 0; i < N; i++) {
    const g0 = at(th(i)).z - target, g1 = at(th(i + 1)).z - target;
    if (g0 * g1 <= 0) {
      let lo = th(i), hi = th(i + 1);
      for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if ((at(lo).z - target) * (at(mid).z - target) <= 0) hi = mid; else lo = mid; }
      cands.push(at((lo + hi) / 2));
    }
  }
  if (!cands.length) {
    let best = 0;
    for (let i = 1; i < N; i++) if (Math.abs(at(th(i)).z - target) < Math.abs(at(th(best)).z - target)) best = i;
    return { E: at(th(best)), ok: Math.abs(at(th(best)).z - target) < 0.02 };
  }
  if (front === "under") { // forearm closest to vertical under the hand
    const off = (a) => Math.hypot(a.x - hand.x, a.z - hand.z) - 1e-3 * (hand.y - a.y);
    cands.sort((a, b) => off(a) - off(b));
  } else {
    // The smaller component along `front` first (the elbow below the bar). With `toFeet` (bench):
    // also towards the feet, since near lockout on an incline both candidates lie close to the
    // bench plane and "lower" alone could pick the one beside the head.
    const key = (a) => dot3(a, front) - (toFeet ? dot3(a, toFeet) : 0);
    cands.sort((a, b) => key(a) - key(b));
  }
  return { E: cands[0], ok: true };
}

/**
 * Elbow as close to the push line as the arm allows: on the circle of positions that fit both arm
 * segments, the point (below the hand) closest to the line through the hand along `dir` (default
 * vertical), i.e. the smallest elbow moment arm. "Elbows under the bar" as a coaching cue. `up`:
 * the side the elbow may not be on (the push-up passes down: elbows above the hands on the floor).
 */
export function elbowNearestUnder(S, hand, l1, l2, dir = UP, up = UP) {
  const e = unit3(sub3(hand, S));
  const d = Math.min(len3(sub3(hand, S)), l1 + l2 - 1e-9);
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const p0 = unit3(cross3(e, Z)), q0 = unit3(cross3(e, p0));
  const C = add3(S, e, along);
  const at = (th) => add3(add3(C, p0, h * Math.cos(th)), q0, h * Math.sin(th));
  const u = unit3(dir);
  const cost = (E) => { const r = sub3(E, hand); return (dot3(r, up) > 0 ? 1e9 : 0) + len3(sub3(r, add3(v3(0, 0, 0), u, dot3(r, u)))); };
  let best = 0;
  const N = 720;
  for (let i = 1; i < N; i++) if (cost(at((i * 2 * Math.PI) / N)) < cost(at((best * 2 * Math.PI) / N))) best = i;
  let lo = ((best - 1) * 2 * Math.PI) / N, hi = ((best + 1) * 2 * Math.PI) / N;
  for (let k = 0; k < 60; k++) { // golden-section refine
    const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
    if (cost(at(m1)) < cost(at(m2))) hi = m2; else lo = m1;
  }
  return { E: at((lo + hi) / 2), ok: true };
}

/**
 * A pressing arm (bench press, push-up): shoulder S, elbow { E, ok } and hand, in the trunk's frame
 * (`toFeet` along the trunk, `front` the chest's normal: the way the hands push away from it; Z
 * the right side). Segment weights, the elbow's axes and the angles the strength curves use.
 */
// ---------- shoulder blades in the push-up ----------

// Scapular internal rotation in a push-up (Suprak et al. 2013, self-selected elbows, mean of 16)
// at elbow flexion 105°, 95° … 35°, minus the standing value with the arm at the side (41.1°,
// Ludewig et al. 2009): the shoulder blade turns forward round the ribs ("protraction") as the
// elbows straighten. Outside the measured range the end values hold.
const PUSHUP_IR = { elbow: [105, 95, 85, 75, 65, 55, 45, 35], ir: [44.50, 46.91, 48.87, 51.00, 52.93, 55.03, 57.29, 59.54], rest: 41.1 };

/** The shoulder blade's turn forward (degrees, beyond standing) at an elbow flexion in degrees. */
export function pushUpProtraction(elbowDeg) {
  const { elbow: e, ir, rest } = PUSHUP_IR;
  if (elbowDeg >= e[0]) return ir[0] - rest;
  if (elbowDeg <= e[e.length - 1]) return ir[ir.length - 1] - rest;
  let i = 0; while (elbowDeg < e[i + 1]) i++;
  return ir[i] + ((ir[i + 1] - ir[i]) * (e[i] - elbowDeg)) / (e[i] - e[i + 1]) - rest;
}

// Shoulder joint from the collarbone's inner end (sternoclavicular joint) in the Stanford-VA
// model (Holzbaur et al. 2005) with the arm at the side: 14.45 cm out, 2.39 cm back; the shoulder
// joint 17.0 cm from the midline. Scaled to the body's shoulder width.
const SC_TO_GH = { out: 0.1445, back: 0.0239, ghHalf: 0.170 };

/**
 * Where the shoulder joint moves when the shoulder blade turns forward `p` degrees: the collarbone
 * carries it round the sternoclavicular joint (about the trunk's long axis), taking the shoulder
 * blade's turn on the ribs as the collarbone's (an estimate: the joint between collarbone and
 * shoulder blade turns a little too). Returns the shift from the standing position.
 */
export function protractedShoulder(p, L, front) {
  const k = L.shoulderHalfWidth / SC_TO_GH.ghHalf;
  const r = Math.hypot(SC_TO_GH.out, SC_TO_GH.back) * k, a0 = Math.atan2(SC_TO_GH.back, SC_TO_GH.out), a = a0 - rad(p);
  return add3(add3(v3(0, 0, 0), Z, r * (Math.cos(a) - Math.cos(a0))), front, r * (Math.sin(a0) - Math.sin(a)));
}

function pressArm(S, { E, ok }, hand, { toFeet, front }, kg, body) {
  const m = body.mass, c = body.com;
  const dU = unit3(sub3(E, S)), dF = unit3(sub3(hand, E));
  return {
    E, ok, dU, dF,
    foreW: weight(lerp3(E, hand, c.forearmHand), m.forearmHand * kg),
    upperW: weight(lerp3(S, E, c.upperArm), m.upperArm * kg),
    eFlex: unit3(cross3(dU, dF)), // elbow flexion axis
    eSide: unit3(cross3(unit3(cross3(dU, dF)), dF)), // turning about it moves the hand inwards
    horizAdd: deg(Math.atan2(dot3(dU, front), dot3(dU, Z))), // 0 = out to the side, 90 = in front of the chest
    elbowFlex: angleBetween3(dU, dF),
    elevation: angleBetween3(dU, toFeet), // upper arm from the trunk's long axis: 0 = by the side, 90 = straight out
  };
}

/**
 * Shoulder and elbow components of a push `{ at: hand, f }` on the hand (the bar's in the bench
 * press, the floor's in the push-up), with the arm's own weight, in the trunk's frame.
 */
function pressJoints(arm, S, push, { toFeet, front }) {
  const { E, foreW, upperW, dU, eFlex, eSide, horizAdd, elbowFlex, elevation } = arm;
  const Mel = moment3(E, [push, foreW]);
  const Msh = moment3(S, [push, foreW, upperW]);
  const line = { at: push.at, dir: unit3(neg3(push.f)) };
  return {
    Mel, Msh, joints: {
      "shoulder-h": { at: S, angle: horizAdd, torque: dot3(Msh, toFeet), ...toLine(S, line.at, line.dir) },
      "shoulder-flex": { at: S, angle: elevation, torque: -dot3(Msh, Z) },
      // About the chest's normal: a push with a part along the trunk (the bar's weight on an
      // incline, the floor's under hands set towards the head) swings the arm along the body,
      // which the abductors (deltoid) hold. Zero on a flat bench.
      "shoulder-abd": { at: S, angle: elevation, torque: dot3(Msh, front) },
      "shoulder-rotation": { at: S, angle: horizAdd, torque: -dot3(Msh, dU) },
      elbow: { at: E, angle: elbowFlex, torque: dot3(Mel, eFlex), ...toLine(E, line.at, line.dir) },
      "elbow-side": { at: E, angle: elbowFlex, torque: dot3(Mel, eSide) },
    },
  };
}

/**
 * Bench press (driver: bar height, 0 = on the chest, 100 = arms locked out). Shoulders fixed on
 * the bench; both hands on a rigid bar at the grip width; the bar moves in a straight line from
 * the touch point to lockout over the shoulders. The elbow is placed relative to the hand in
 * the front view (elbowOut: + outside, − inside; see elbowUnderHand), or with elbowOut "auto" as
 * close under the hand as the arm allows (elbowNearestUnder); the flare angle follows.
 * chestDepth (optional): bar on the chest above the shoulder joints, e.g. raised by an arch.
 * Each hand pushes up with half the bar. Whether the hands also pull the bar apart or squeeze
 * it isn't fixed by statics: barSpread = the bar's sideways push on each hand as a fraction of
 * the vertical one (+ = hands pull the bar apart, so it pushes them inwards); "auto" = least
 * effort, as for the squat's floor push.
 */
export function bench3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const P = { ...v.params, ...placement };
  const L = body.lengths;
  const t = rad(P.incline ?? 0); // head end raised
  const rot = (p) => v3(p.x * Math.cos(t) + p.y * Math.sin(t), -p.x * Math.sin(t) + p.y * Math.cos(t), p.z);
  const mid = v3(0, 0.6, 0);
  const toFeet = rot(v3(1, 0, 0)), front = rot(UP);
  // Shoulder blades (sliders, default 0): pulled back into the bench (scapRetract) and up towards
  // the head (+) or down (−) (scapElevate). They move the shoulder joints; the chest, and so the
  // bar's touch point, stays put. Lockout stays over the (moved) shoulders.
  const midS = add3(add3(mid, front, -(P.scapRetract ?? 0)), toFeet, -(P.scapElevate ?? 0));
  const S = add3(midS, Z, L.shoulderHalfWidth);
  const dz = P.gripHalf - L.shoulderHalfWidth;
  const reach = Math.sqrt(Math.max(0, (L.upperArm + L.forearm) ** 2 - dz * dz)) * 0.985;
  const touch = add3(mid, rot(v3(P.touch, P.chestDepth ?? L.chestDepth, 0)));
  const lockout = add3(midS, UP, reach);
  const k = x / 100;
  const hand = v3(touch.x + (lockout.x - touch.x) * k, touch.y + (lockout.y - touch.y) * k, P.gripHalf);
  const Fv = (loadKg * G) / 2;
  // The arm's posture. "auto" puts the elbow under the bar for a vertical push (the coaching cue);
  // it deliberately doesn't follow the sideways push, which would let the least-effort search
  // pick extreme spreads by refolding the arm.
  const arm = pressArm(S, P.elbowOut === "auto"
    ? elbowNearestUnder(S, hand, L.upperArm, L.forearm)
    : elbowUnderHand(S, hand, L.upperArm, L.forearm, P.elbowOut, front, toFeet), hand, { toFeet, front }, kg, body);
  const solveAt = (spread) => {
    const bar = { at: hand, f: v3(0, -Fv, -spread * Fv) };
    return { bar, ...pressJoints(arm, S, bar, { toFeet, front }) };
  };
  const auto = P.barSpread === "auto";
  const spread = auto ? leastEffort(ex, (r) => solveAt(r).joints, -0.6, 0.6, v) : P.barSpread ?? 0;
  const { bar, Mel, Msh, joints } = solveAt(spread);
  const { E, ok, dU, dF, eFlex } = arm;
  const abduction = angleBetween3(dU, toFeet); // upper arm from the trunk's long axis
  const forearmTilt = deg(Math.atan2(hand.z - E.z, dot3(sub3(hand, E), front))); // front view, + = hand outside the elbow
  const flare = deg(Math.atan2(dot3(dU, Z), dot3(dU, toFeet))); // top view: 0 = along the body

  const hips = add3(mid, toFeet, L.trunk);
  const head = add3(mid, toFeet, -0.22);
  const benchTop = add3(mid, front, -0.13);
  const benchEnds = [add3(benchTop, toFeet, -0.4), add3(benchTop, toFeet, 0.75)];
  const knee = (left) => v3(hips.x + 0.42, hips.y + 0.12, left ? -0.13 : 0.13);
  const foot = (left) => v3(hips.x + 0.5, 0.04, left ? -0.16 : 0.16);
  return {
    joints,
    frames: {
      upperArm: { from: S, to: E, anterior: unit3(cross3(dU, eFlex)), lateral: unit3(cross3(dU, cross3(Z, dU))) },
      forearm: { from: E, to: hand, anterior: unit3(cross3(dF, eFlex)), lateral: unit3(cross3(dF, cross3(Z, dF))) },
      // The pectoralis' origins on the chest surface (right side; mirrored for the left): the collarbone's
      // inner half, and the breastbone at the shoulder line and lower down. Display only.
      chest: { points: [add3(add3(mid, sub3(S, mid), 0.45), front, 0.09), add3(add3(add3(mid, Z, 0.02), front, 0.11), toFeet, 0.04), add3(add3(add3(mid, Z, 0.02), front, 0.11), toFeet, 0.2)] },
      trunk: { from: hips, to: mid, anterior: front, lateral: Z },
    },
    moments: { shoulder: Msh, elbow: Mel, armForce: sumF([bar, arm.foreW, arm.upperW]) },
    scene: [
      { kind: "poly", pts: [[-0.4, -0.13], [0.75, -0.13], [0.75, 0.13], [-0.4, 0.13]].map(([a, b]) => add3(add3(benchTop, toFeet, a), Z, b)), cls: "plate3d bench3d" },
      ...[-0.25, 0.6].map((a) => L3(add3(benchTop, toFeet, a), v3(add3(benchTop, toFeet, a).x, 0, 0), 0.04, "equipment")),
      L3(mid, hips, 0.3, "body"), dot(head, 0.11, "body"), L3(mirror(S), S, 0.12, "body"),
      // The shoulder blades on the bench, squeezed together and moved along the body by the sliders.
      ...scapulaPrims(mid, neg3(toFeet), front, -(P.scapRetract ?? 0), P.scapElevate ?? 0),
      ...[false, true].flatMap((left) => [L3(add3(hips, Z, left ? -0.1 : 0.1), knee(left), 0.14, left ? "body back" : "body"), L3(knee(left), foot(left), 0.1, left ? "body back" : "body")]),
      ...[false, true].flatMap((left) => {
        const tf = left ? mirror : (p) => p, cls = left ? "body back" : "body";
        return [L3(tf(S), tf(E), 0.07, cls), L3(tf(E), tf(hand), 0.06, cls)];
      }),
      L3(v3(hand.x, hand.y, -0.75), v3(hand.x, hand.y, 0.75), 0.03, "equipment"),
      ...both(v3(hand.x, hand.y, 0.66)).map((p) => dot(p, 0.12, "weight")),
      { kind: "line", a: v3(touch.x, touch.y, P.gripHalf), b: v3(lockout.x, lockout.y, P.gripHalf), w: 0.006, cls: "line-of-action" },
    ],
    forces: [{ at: hand, dir: unit3(bar.f) }, { at: mirror(hand), dir: mirror(unit3(bar.f)) }],
    flare,
    barSpread: spread,
    abduction, forearmTilt,
    info: [{ text: `Elbow flare (upper arm from the body, seen from above): ${Math.round(flare)}°. Upper arm ${Math.round(abduction)}° from the trunk; forearm tilted ${Math.abs(Math.round(forearmTilt))}° ${forearmTilt >= 0 ? "with the hand outside" : "with the elbow outside"} (front view).` },
      ...(Math.abs(spread) > 0.005 ? [{ text: `Hands ${spread > 0 ? "pull the bar apart" : "squeeze the bar inwards"} with ${Math.round(Math.abs(spread) * 100)}% of the vertical force${auto ? " (least-effort estimate)" : ""}.` }] : []),
      ...(ok ? [] : [{ warn: true, text: "The elbows can't sit that far from the hands at this bar height; shown as close as the arm allows." }]),
      ...(flare < 0 ? [{ warn: true, text: "The upper arm runs inside the shoulder line here: it would press into the ribs, so real elbows stay further out." }] : [])],
  };
}

/**
 * Push-up (driver: body height, 0 = the chest just off the hands' surface, 100 = arms locked
 * out). The body is a straight beam from the toes (or the knees, the lower legs resting on the
 * floor) to the shoulders, turning about the toes; the hands stay put on the floor (`handFwd`:
 * how far ahead of the shoulders, towards the head, they sit at lockout; `gripHalf` from the
 * middle), on a box `handHeight` high, the feet on one `feetHeight` high. Both supports push
 * straight up; the hands' share follows from the moments about the toes, as in the plank. Each
 * hand's push then works on the arm as the bar does in the bench press, in the trunk's frame
 * (`pressJoints`), so the arm's components are the bench press's. Whether the hands also push the
 * floor apart or together isn't fixed by statics: `handSpread`, as the bench's barSpread ("auto" =
 * least effort). The lower back and the hips hold the beam straight, as in the plank. Static: the
 * measured peaks while moving are a few % higher (Donkers et al. 1993).
 */
export function pushUp3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const P = { ...v.params, ...placement };
  const L = body.lengths, m = body.mass, c = body.com, tp = body.trunkParts;
  const knees = P.support === "knees";
  const feetY = P.feetHeight ?? 0, handY = P.handHeight ?? 0;
  const base = v3(0, feetY + (knees ? 0.05 : L.footFront), 0); // the knee, or the ankle over the toes
  const toe = v3(base.x, feetY, 0); // where the beam rests
  const len = (knees ? 0 : L.shank) + L.thigh + L.trunk;
  // The hand lies flat, the wrist bent back: the forearm reaches the wrist (PALM short of the grip
  // point the other lifts use), WRIST_UP above the surface, and the floor pushes at the palm's
  // centre, PALM ahead of the wrist (fingers towards the head). Both estimates.
  const PALM = 0.06, WRIST_UP = 0.03, fore = L.forearm - PALM;
  const dz = P.gripHalf - L.shoulderHalfWidth;
  const reach = Math.sqrt(Math.max(0, (L.upperArm + fore) ** 2 - dz * dz)) * 0.985;
  const fwd = Math.max(-0.7 * reach, Math.min(0.7 * reach, P.handFwd ?? 0));
  const beamAt = (y) => { const b = Math.asin(Math.max(-1, Math.min(1, (y - base.y) / len))); return { b, u: v3(Math.cos(b), Math.sin(b), 0) }; };
  // Lockout: the straight arms reach the wrists, `fwd` ahead of the shoulders (towards the head;
  // 0 = straight under them, as Donkers et al. 1993 and Suprak et al. 2011 placed them).
  // The shoulder blades are turned forward at lockout (`pushUpProtraction`), so the shoulder joints
  // sit that much nearer the floor than the shoulder line: the body stops higher.
  const topShift = (y) => { const { u: uu } = beamAt(y); return protractedShoulder(pushUpProtraction(0), L, v3(uu.y, -uu.x, 0)); };
  let topY = handY + WRIST_UP + Math.sqrt(reach ** 2 - fwd ** 2);
  for (let i = 0, y0 = topY; i < 4; i++) topY = y0 - topShift(topY).y;
  const wrist = v3(base.x + len * Math.cos(beamAt(topY).b) + topShift(topY).x + fwd, handY + WRIST_UP, P.gripHalf);
  const hand = v3(wrist.x + PALM, handY, wrist.z); // where the floor pushes
  // Bottom: the chest (chestDepth in front of the shoulder line) 5 cm above the hands' surface.
  const chestY = (y) => y - Math.cos(beamAt(y).b) * L.chestDepth;
  let lo = base.y - len, hi = topY;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (chestY(mid) < handY + (P.depth ?? 0.05)) lo = mid; else hi = mid; }
  const botY = Math.min(topY, hi);
  const { b: beta, u } = beamAt(botY + ((topY - botY) * x) / 100);
  const toFeet = neg3(u), front = v3(u.y, -u.x, 0); // front: the chest's normal, towards the floor
  const frame = { toFeet, front };
  const K = knees ? base : add3(base, u, L.shank);
  const H = add3(K, u, L.thigh), mid = add3(H, u, L.trunk), L5 = add3(H, u, tp.l5s1);
  // Shoulder blades: they slide round the ribs as measured (`pushUpProtraction`, by elbow angle),
  // and the slider (`scapRetract`) draws them together further at the bottom, back at lockout.
  const extra = -(P.scapRetract ?? 0) * (1 - x / 100);
  // Elbows: "auto" as close above the wrist as the arm allows (the floor's push is vertical), else
  // `elbowOut` outside (+) or inside (−) the wrist in the trunk's front view, as in the bench press.
  const armAt = (S) => pressArm(S, P.elbowOut === "auto"
    ? elbowNearestUnder(S, wrist, L.upperArm, fore, UP, neg3(UP))
    : elbowUnderHand(S, wrist, L.upperArm, fore, P.elbowOut, front, toFeet), wrist, frame, kg, body);
  const shoulderAt = (p) => add3(add3(add3(mid, Z, L.shoulderHalfWidth), protractedShoulder(p, L, front)), front, extra);
  let protraction = pushUpProtraction(180), S = shoulderAt(protraction), arm = armAt(S);
  for (let i = 0; i < 3; i++) { protraction = pushUpProtraction(arm.elbowFlex); S = shoulderAt(protraction); arm = armAt(S); }
  arm.foreW = weight(lerp3(arm.E, wrist, (c.forearmHand * L.forearm) / fore), m.forearmHand * kg); // forearm + hand, as far from the elbow as when gripping
  // Weights (both sides; the knee push-up's lower legs rest on the floor and aren't listed).
  const lowerTrunkAt = add3(H, u, 0.04); // pelvis, below L5/S1 (as the plank's)
  const upperKg = (m.headTrunk - tp.lowerTrunk) * kg;
  const upperAt = add3(H, u, (m.headTrunk * c.headTrunk * L.trunk - tp.lowerTrunk * 0.04) / (m.headTrunk - tp.lowerTrunk));
  const legs = knees
    ? [weight(lerp3(K, H, c.thigh), 2 * m.thigh * kg)]
    : [weight(v3(base.x + 0.02, (base.y + feetY) / 2, 0), 2 * m.foot * kg), weight(lerp3(base, K, c.shank), 2 * m.shank * kg), weight(lerp3(K, H, c.thigh), 2 * m.thigh * kg)];
  const plate = add3(lerp3(H, mid, 0.5), front, -0.12); // on the back
  const trunkW = [weight(lowerTrunkAt, tp.lowerTrunk * kg), weight(upperAt, upperKg), ...(loadKg > 0 ? [weight(plate, loadKg)] : [])];
  const armsW = [arm.upperW, arm.foreW, ...[arm.upperW, arm.foreW].map((w) => ({ at: mirror(w.at), f: w.f }))];
  const all = [...legs, ...trunkW, ...armsW];
  const W = -all.reduce((t, w) => t + w.f.y, 0);
  const handsR = all.reduce((t, w) => t - w.f.y * (w.at.x - toe.x), 0) / (hand.x - toe.x); // moments about the toes
  const toeR = W - handsR;
  const Fv = handsR / 2;
  const toeF = { at: toe, f: v3(0, toeR, 0) };
  // The beam held straight: the moment of the legs' end about L5/S1 (whole trunk) and the hips (per
  // leg), + = the abdominals / hip flexors hold it from sagging (the toes push the legs' end up).
  const sag = (about, fs) => -moment3(about, fs).z;
  const lumbar = { at: L5, angle: 0, torque: sag(L5, [toeF, ...legs, trunkW[0]]), noDraw: true };
  const hip = { at: H, angle: 0, torque: sag(H, [toeF, ...legs]) / 2, noDraw: true };
  const solveAt = (spread) => {
    const r = pressJoints(arm, S, { at: hand, f: v3(0, Fv, -spread * Fv) }, frame);
    return { ...r, joints: { ...r.joints, lumbar, hip } };
  };
  const auto = P.handSpread === "auto";
  const spread = auto ? leastEffort(ex, (r) => solveAt(r).joints, -0.6, 0.6, v) : P.handSpread ?? 0;
  const { Mel, Msh, joints } = solveAt(spread);
  const push = { at: hand, f: v3(0, Fv, -spread * Fv) };
  const { E, ok, dU } = arm;
  const flare = deg(Math.atan2(dot3(dU, Z), dot3(dU, toFeet))); // top view: 0 = along the body
  const head = add3(mid, u, 0.22);
  // A box under the hands or feet: its top and four legs.
  const box = (at, w, d, h) => h > 0
    ? [{ kind: "poly", pts: [[-d, -w], [d, -w], [d, w], [-d, w]].map(([a, b]) => v3(at.x + a, h, b)), cls: "plate3d bench3d" },
      ...[-1, 1].flatMap((s) => [-1, 1].map((t) => L3(v3(at.x + s * (d - 0.03), h, t * (w - 0.03)), v3(at.x + s * (d - 0.03), 0, t * (w - 0.03)), 0.04, "equipment")))]
    : [];
  const footTip = add3(base, front, -0.02);
  const shapes = () => backShapes({ S: mid, mid: add3(mid, toFeet, L.trunk / 2), hips: add3(mid, toFeet, L.trunk), up: u, post: neg3(front), right: Z });
  return {
    joints,
    frames: {
      upperArm: { from: S, to: E, anterior: unit3(cross3(dU, arm.eFlex)), lateral: unit3(cross3(dU, cross3(Z, dU))) },
      forearm: { from: E, to: wrist, anterior: unit3(cross3(arm.dF, arm.eFlex)), lateral: unit3(cross3(arm.dF, cross3(Z, arm.dF))) },
      hand: { from: wrist, to: add3(hand, v3(1, 0, 0), 0.04) }, // the flat hand, bent back at the wrist (js/armmodel.js bends the wrist muscles' ends onto it)
      chest: { points: [add3(add3(mid, sub3(S, mid), 0.45), front, 0.09), add3(add3(add3(mid, Z, 0.02), front, 0.11), toFeet, 0.04), add3(add3(add3(mid, Z, 0.02), front, 0.11), toFeet, 0.2)] },
      trunk: { from: H, to: mid, anterior: front, lateral: Z },
      thigh: { from: add3(H, Z, L.hipHalfWidth), to: add3(K, Z, L.hipHalfWidth), anterior: front, lateral: Z }, // the right leg, where the scene draws it
    },
    moments: { shoulder: Msh, elbow: Mel, armForce: sumF([push, arm.foreW, arm.upperW]) },
    // For tests: the whole body's balance and the hip from the trunk's side.
    check: { weight: W, toeR, handsR, hipFromTrunk: -sag(H, [...trunkW, ...armsW, push, { at: mirror(hand), f: mirror(push.f) }]) / 2 },
    scene: [
      { kind: "poly", pts: [[Math.min(hand.x, toe.x) - 0.35, -0.6], [Math.max(hand.x, toe.x) + 0.35, -0.6], [Math.max(hand.x, toe.x) + 0.35, 0.6], [Math.min(hand.x, toe.x) - 0.35, 0.6]].map(([a, b]) => v3(a, 0, b)), cls: "floor3d" },
      ...box(v3(hand.x, 0, 0), P.gripHalf + 0.12, 0.2, handY), ...box(v3(toe.x, 0, 0), 0.3, 0.2, feetY),
      L3(H, mid, 0.3, "body"), dot(head, 0.11, "body"), L3(mirror(S), S, 0.12, "body"), hipBar(mirror(add3(H, Z, L.hipHalfWidth)), add3(H, Z, L.hipHalfWidth)),
      ...[false, true].flatMap((left) => {
        const t = left ? mirror : (p) => p, cls = left ? "body back" : "body";
        const hz = (p) => t(add3(p, Z, L.hipHalfWidth));
        return [L3(hz(H), hz(K), 0.14, cls), ...(knees ? [L3(hz(K), hz(add3(K, v3(-1, 0, 0), L.shank)), 0.1, cls)] : [L3(hz(K), hz(base), 0.1, cls), L3(hz(base), hz(v3(footTip.x, feetY + 0.02, 0)), 0.06, cls)]),
          L3(t(S), t(E), 0.07, cls), L3(t(E), t(wrist), 0.06, cls), L3(t(wrist), t(add3(hand, v3(1, 0, 0), 0.04)), 0.05, cls)];
      }),
    ],
    forces: [{ at: hand, dir: unit3(push.f) }, { at: mirror(hand), dir: mirror(unit3(push.f)) }, { at: toe, dir: UP }],
    flare,
    handSpread: spread,
    balance: null,
    reactions: { toes: toeR, hands: handsR, weight: W },
    // The lumbar spine model straight on the body (front = towards the floor, up = towards the head).
    lumbarPlace: { frame: { X: front, Y: u, Z, at: L5, trunk: L.trunk - tp.l5s1 }, flexDeg: 0, twist: 0, ribYaw: 0 },
    holding: [
      { id: "neck", name: "Neck (extensors)", torque: tp.head * kg * G * 0.13 * Math.abs(u.x),
        note: "Neck extensors (splenius, semispinalis, upper trapezius) holding the head in line with the trunk, face down.",
        shape: () => shapes().neck() },
      { id: "shoulder-blades", name: "Shoulder blades (serratus anterior)", kgPerSide: Fv / G - (m.upperArm + m.forearmHand) * kg,
        note: "Per arm: the serratus anterior holds the ribcage up between the shoulder blades: what the hand pushes, less the arm's own weight.",
        // From the ribs at the side of the chest to the shoulder blade's inner edge on the back.
        shape: () => shapes().serratus() },
    ],
    info: [{ text: `The body is tilted ${Math.round(deg(beta))}° from horizontal. The hands carry ${Math.round((100 * handsR) / W)}% of the weight, the ${knees ? "knees" : "toes"} the rest.` },
      { text: `Elbow flare (upper arm from the body, seen from above): ${Math.round(flare)}°; upper arm ${Math.round(arm.elevation)}° from the trunk.` },
      { text: `Shoulder blades turned ${Math.round(protraction)}° forward round the ribs (measured push-ups, Suprak et al. 2013)${P.scapRetract ? `, drawn ${Math.round(-extra * 100)} cm further back` : ""}.` },
      ...(Math.abs(spread) > 0.005 ? [{ text: `Hands ${spread > 0 ? "push the floor apart" : "pull the floor together"} with ${Math.round(Math.abs(spread) * 100)}% of the vertical force${auto ? " (least-effort estimate)" : ""}.` }] : []),
      // Towards lockout the straightening arm draws the elbows in: expected, so not a warning.
      ...(ok ? [] : [{ text: "The elbows come in as far as the straightening arm needs." }]),
      ...(flare < 0 ? [{ warn: true, text: "The upper arm runs inside the shoulder line here: it would press into the ribs, so real elbows stay further out." }] : [])],
  };
}

/**
 * Overhead press (driver: bar height, 0 = resting in front of the shoulders, 100 = arms locked
 * out overhead). Standing or seated, trunk upright, shoulder joints fixed. Both hands push
 * straight up with half the load; with a bar they may also pull it apart (`barSpread`, as in the
 * bench), with dumbbells there is nothing to push against, so they can't. The hands move in a
 * straight line from the start (`touchFront` in front of and `touchUp` above the shoulder line)
 * to lockout over the shoulders.
 * Shoulder components in the body frame: flexion (about the side-to-side axis), abduction
 * (about the front-to-back axis) and rotation (about the upper arm). Their angle is the arm's
 * elevation: 0° = by the side, 180° = straight up.
 */
export function press3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const P = { ...v.params, ...placement };
  const L = body.lengths, m = body.mass, c = body.com;
  const seated = P.stance === "seated";
  const hipY = seated ? 0.5 : L.ankleHeight + L.shank + L.thigh;
  const mid = v3(0, hipY + L.trunk, 0);
  const k = x / 100;
  // No shoulder-blade slider here: lifting the shoulder joints (a shrug) moves the whole hand path
  // with them and leaves every torque unchanged; its real effect, the shoulder blade's upward
  // rotation, needs a shoulder-blade model.
  const S = add3(mid, Z, L.shoulderHalfWidth);
  const FRONT = v3(1, 0, 0), DOWN = v3(0, -1, 0);
  const dz = P.gripHalf - L.shoulderHalfWidth;
  const reach = Math.sqrt(Math.max(0, (L.upperArm + L.forearm) ** 2 - dz * dz)) * 0.985;
  const start = add3(add3(mid, FRONT, P.touchFront), UP, P.touchUp);
  const lockout = add3(mid, UP, reach);
  const hand = v3(start.x + (lockout.x - start.x) * k, start.y + (lockout.y - start.y) * k, P.gripHalf);
  // Of the two elbow positions that fit, take the one that puts the forearm closest to vertical
  // under the hand. Choosing the lower one instead flips sides where both are about level.
  // "auto": as close under the hand as the arm allows (as the bench's): the elbows go out to the
  // sides when the hand can't be reached with the elbow straight under it (behind the neck).
  const { E, ok } = P.elbowOut === "auto" ? elbowNearestUnder(S, hand, L.upperArm, L.forearm) : elbowUnderHand(S, hand, L.upperArm, L.forearm, P.elbowOut, "under");

  const Fv = (loadKg * G) / 2;
  const foreW = weight(lerp3(E, hand, c.forearmHand), m.forearmHand * kg);
  const upperW = weight(lerp3(S, E, c.upperArm), m.upperArm * kg);
  const dU = unit3(sub3(E, S)), dF = unit3(sub3(hand, E));
  const eFlex = unit3(cross3(dU, dF));
  const eSide = unit3(cross3(eFlex, dF));
  const elev = angleBetween3(dU, DOWN);
  const elbowFlex = angleBetween3(dU, dF);
  const dumbbells = v.loadShape === "dumbbell";
  const solveAt = (spread) => {
    const push = { at: hand, f: v3(0, -Fv, -spread * Fv) };
    const Mel = moment3(E, [push, foreW]);
    const Msh = moment3(S, [push, foreW, upperW]);
    const line = { at: hand, dir: unit3(neg3(push.f)) };
    return {
      push, Mel, Msh, joints: {
        "shoulder-flex": { at: S, angle: elev, torque: -dot3(Msh, Z), ...toLine(S, line.at, line.dir) },
        "shoulder-abd": { at: S, angle: elev, torque: dot3(Msh, FRONT) },
        "shoulder-rotation": { at: S, angle: elev, torque: -dot3(Msh, dU) },
        elbow: { at: E, angle: elbowFlex, torque: dot3(Mel, eFlex), ...toLine(E, line.at, line.dir) },
        "elbow-side": { at: E, angle: elbowFlex, torque: dot3(Mel, eSide) },
      },
    };
  };
  const auto = !dumbbells && P.barSpread === "auto";
  const spread = dumbbells ? 0 : auto ? leastEffort(ex, (r) => solveAt(r).joints, -0.6, 0.6, v) : P.barSpread ?? 0;
  const { push, Mel, Msh, joints } = solveAt(spread);

  const hips = v3(0, hipY, 0);
  const head = add3(mid, UP, 0.24);
  const legs = seated
    ? [false, true].flatMap((left) => {
      const t = left ? mirror : (p) => p, cls = left ? "body back" : "body";
      const H = v3(0, hipY, 0.1), K = v3(L.thigh, hipY, 0.12), A = v3(L.thigh, L.ankleHeight, 0.13);
      return [L3(t(H), t(K), 0.14, cls), L3(t(K), t(A), 0.1, cls), L3(t(v3(A.x - L.heel, 0.02, 0.13)), t(v3(A.x + L.footFront, 0.02, 0.13)), 0.06, cls)];
    })
    : legPrims(v3(0, hipY, 0.1), v3(0, L.ankleHeight + L.shank, 0.1), v3(0, L.ankleHeight, 0.1), v3(-L.heel, 0.02, 0.1), v3(L.footFront, 0.02, 0.1));
  const load = dumbbells
    ? both(hand).flatMap((h) => [L3(add3(h, Z, -0.1), add3(h, Z, 0.1), 0.025, "equipment"), dot(add3(h, Z, -0.09), 0.07, "weight"), dot(add3(h, Z, 0.09), 0.07, "weight")])
    : [L3(v3(hand.x, hand.y, -0.75), v3(hand.x, hand.y, 0.75), 0.03, "equipment"), ...both(v3(hand.x, hand.y, 0.66)).map((p) => dot(p, 0.12, "weight"))];
  return {
    joints,
    frames: {
      upperArm: { from: S, to: E, anterior: unit3(cross3(dU, eFlex)), lateral: unit3(cross3(dU, cross3(Z, dU))) },
      forearm: { from: E, to: hand, anterior: unit3(cross3(dF, eFlex)), lateral: unit3(cross3(dF, cross3(Z, dF))) },
      trunk: trunkFrame(v3(0, hipY, 0), mid),
    },
    moments: { shoulder: Msh, elbow: Mel, armForce: sumF([push, foreW, upperW]) },
    scene: [
      { kind: "poly", pts: [[-0.5, -0.5], [0.6, -0.5], [0.6, 0.5], [-0.5, 0.5]].map(([px, pz]) => v3(px, 0, pz)), cls: "floor3d" },
      ...(seated ? [
        { kind: "poly", pts: [[-0.2, -0.18], [0.25, -0.18], [0.25, 0.18], [-0.2, 0.18]].map(([px, pz]) => v3(px, hipY - 0.07, pz)), cls: "plate3d bench3d" },
        { kind: "poly", pts: [[hipY - 0.07, -0.18], [mid.y, -0.18], [mid.y, 0.18], [hipY - 0.07, 0.18]].map(([py, pz]) => v3(-0.17, py, pz)), cls: "plate3d bench3d" },
        L3(v3(0, hipY - 0.07, 0), v3(0, 0, 0), 0.04, "equipment"),
      ] : []),
      ...legs,
      L3(hips, mid, 0.3, "body"), dot(head, 0.11, "body"), L3(mirror(S), S, 0.12, "body"),
      ...[false, true].flatMap((left) => {
        const tf = left ? mirror : (p) => p, cls = left ? "body back" : "body";
        return [L3(tf(S), tf(E), 0.07, cls), L3(tf(E), tf(hand), 0.06, cls)];
      }),
      ...load,
      { kind: "line", a: v3(start.x, start.y, P.gripHalf), b: v3(lockout.x, lockout.y, P.gripHalf), w: 0.006, cls: "line-of-action" },
    ],
    forces: [{ at: hand, dir: unit3(push.f) }, { at: mirror(hand), dir: mirror(unit3(push.f)) }],
    barSpread: spread,
    info: [{ text: `Upper arm raised ${Math.round(elev)}° from the side.` },
      ...(dumbbells ? [{ text: "Dumbbells: no bar to push against, so the hands push straight up (the bar-spread setting is ignored)." }] : []),
      ...(!dumbbells && Math.abs(spread) > 0.005 ? [{ text: `Hands ${spread > 0 ? "pull the bar apart" : "squeeze the bar inwards"} with ${Math.round(Math.abs(spread) * 100)}% of the vertical force${auto ? " (least-effort estimate)" : ""}.` }] : []),
      // Near lockout a straight arm can't put the elbow under a wide hand; that's expected, not a warning.
      ...(ok || elbowFlex < 30 ? [] : [{ warn: true, text: "The elbows can't sit that far from the hands at this bar height; shown as close as the arm allows." }])],
  };
}

// ---------- axe chop (cable woodchop) ----------

/**
 * Axe chop (cable woodchop) in 3D: x forward, y up, z the right side; the cable comes from the
 * left (`params.pulley`: forward, side, height in metres, or height "hands" for a level cable at
 * the hands). Driver: the shoulders' turn, degrees: negative = towards the cable (the start),
 * positive = away. The trunk stays upright and turns about the vertical. Standing, the pelvis takes
 * `params.pelvisShare` of the turn on the hips (seated, none).
 * `params.grip` "arms": straight arms, the hands together in front of the shoulders at full reach;
 * `params.lift` [start, end] (diagonal chops) raises or lowers them from the horizontal, degrees,
 * linearly over the variant's turn: high-to-low starts high on the cable's side and ends low on the
 * other, low-to-high the reverse. Without `lift` the hands stay at `handHeight` above L5/S1.
 * "ball": a gym ball held against the chest at hand height (diameter `placement.ball`), the cable
 * wound round its front to the right hand on the far side; it leaves the ball tangentially.
 * Joints: the twist about the spine (the cable's moment about the vertical through L5/S1), the same
 * twist through both hips (standing), the lower back's side-bend and front–back moments (in the
 * trunk's frame, about L5/S1; an upward pull in front of the body tips the trunk back), and per arm
 * the shoulders' up–down moment (half the pull each): positive = the cable lifts the arms (the
 * extensors hold), negative = it pulls them down (the flexors hold).
 */
export function chop3d(ex, v, x, { loadKg, body, placement }) {
  const P = { ...v.params, ...placement };
  const L = body.lengths, sh = L.shoulderHalfWidth;
  const seated = P.pelvisShare == null;
  const pelvisTurn = seated ? 0 : x * P.pelvisShare, trunkTurn = x - pelvisTurn;
  const turnDir = (degrees) => { const a = (degrees * Math.PI) / 180; return { fwd: v3(Math.cos(a), 0, Math.sin(a)), right: v3(-Math.sin(a), 0, Math.cos(a)) }; };
  const { fwd, right } = turnDir(x);
  const hipY = seated ? 0.5 : L.ankleHeight + L.shank + L.thigh;
  const l5 = v3(0, hipY + body.trunkParts.l5s1, 0), mid = v3(0, hipY + L.trunk, 0);
  const handY = l5.y + P.handHeight;
  const F = loadKg * G;
  const reach = Math.sqrt((L.upperArm + L.forearm) ** 2 - sh * sh) - 0.005;
  const [lo, hi] = v.angleRange ?? ex.angleRange;
  // Arm elevation from the horizontal: from `lift` along the turn, else level with handHeight.
  const lift = P.lift ? P.lift[0] + (P.lift[1] - P.lift[0]) * ((x - lo) / (hi - lo)) : (Math.asin(Math.max(-1, Math.min(1, (handY - mid.y) / reach))) * 180) / Math.PI;
  const la = (lift * Math.PI) / 180;
  const pulleyY = P.pulley.height === "hands" ? (P.lift ? mid.y : handY) : P.pulley.height;
  const anchor = v3(P.pulley.forward, pulleyY, P.pulley.side);
  const scene = [], arc = [];
  let at, hand, ball = null;
  if (P.grip === "ball") {
    // Horizontal: the ball's centre at hand height, a radius in front of the chest; the cable from
    // the anchor touches it on the far tangent (further from the spine) and wraps to the right hand.
    const r = Number(P.ball ?? 0.65) / 2, C = add3(v3(0, handY, 0), fwd, P.chest + r);
    const dC = v3(anchor.x - C.x, 0, anchor.z - C.z), dl = len3(dC), u = unit3(dC);
    const al = Math.acos(Math.min(1, r / dl));
    const turnY = (w, a) => v3(w.x * Math.cos(a) - w.z * Math.sin(a), 0, w.x * Math.sin(a) + w.z * Math.cos(a));
    at = [al, -al].map((a) => add3(C, turnY(u, a), r)).reduce((m, p) => (Math.hypot(p.x, p.z) > Math.hypot(m.x, m.z) ? p : m));
    hand = add3(C, right, r);
    // The wrap round the ball's outer side from where the cable touches it to the right hand.
    const angOf = (p) => Math.atan2(p.z - C.z, p.x - C.x);
    const a0 = angOf(at), a1 = angOf(hand);
    const span = (((a1 - a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    for (let i = 0; i <= 12; i++) { const a = a0 + (span * i) / 12; arc.push(v3(C.x + r * Math.cos(a), C.y, C.z + r * Math.sin(a))); }
    ball = { C, r };
  } else {
    hand = add3(add3(mid, fwd, reach * Math.cos(la)), v3(0, 1, 0), reach * Math.sin(la));
    at = hand;
  }
  const d = unit3(sub3(anchor, at)), pull = { at, f: v3(d.x * F, d.y * F, d.z * F) };
  // Moments of the pull about L5/S1, in the world and the trunk's frame.
  const M = cross3(sub3(at, l5), pull.f);
  const twist = M.y; // about the vertical: positive turns the shoulders back towards the cable
  const fH = Math.hypot(pull.f.x, pull.f.z);
  // For the drawing: the twist's lever, horizontal, from the spine to the cable's line at its height.
  const dH = fH > 1e-9 ? v3(pull.f.x / fH, 0, pull.f.z / fH) : v3(1, 0, 0);
  const axisAt = v3(0, at.y, 0), foot = add3(at, dH, -dot3(v3(at.x, 0, at.z), dH));
  // Shoulders: per arm, half the pull at the hand about the shoulder, up–down component (about the
  // trunk's side-to-side axis). The ball: the pull on the ball, taken at its centre.
  const S = [add3(mid, right, sh), add3(mid, right, -sh)];
  const grip = ball ? ball.C : hand;
  const shoulderM = (s) => dot3(cross3(sub3(grip, s), v3(pull.f.x / 2, pull.f.y / 2, pull.f.z / 2)), right);
  const flexAngle = 90 + lift; // shoulder flexion: arms level = 90°
  const joints = {
    rotation: { at: axisAt, angle: trunkTurn, torque: twist, momentArm: fH > 1e-9 ? Math.abs(twist) / fH : 0, foot },
    sidebend: { at: l5, angle: 0, torque: Math.abs(dot3(M, fwd)), noDraw: true },
    flexion: { at: l5, angle: 0, torque: -dot3(M, right), noDraw: true },
    shoulders: { at: S[0], angle: flexAngle, torque: shoulderM(S[0]), noDraw: true },
  };
  if (!seated) joints.hips = { at: v3(0, hipY, 0), angle: pelvisTurn, torque: twist, noDraw: true };

  // Scene: floor, legs (seated: on a bench), pelvis turned by its share, the trunk as a see-through
  // outline (the lumbar model's muscles show inside it), shoulders turned, arms (straight, or bent
  // round the ball), the cable to its pulley.
  const pv = turnDir(pelvisTurn);
  const hipC = v3(0, hipY, 0);
  const hipR = add3(hipC, pv.right, L.hipHalfWidth), hipL = add3(hipC, pv.right, -L.hipHalfWidth);
  scene.push({ kind: "poly", pts: [[-0.6, -1.7], [0.8, -1.7], [0.8, 0.6], [-0.6, 0.6]].map(([px, pz]) => v3(px, 0, pz)), cls: "floor3d" });
  // Legs: the feet stay put (forward, hip-width) while the pelvis turns above them.
  const legOf = (hp, z) => seated
    ? { H: hp, K: v3(L.thigh, hipY, z), A: v3(L.thigh, L.ankleHeight, z) }
    : { H: hp, K: v3(0, L.ankleHeight + L.shank, z), A: v3(0, L.ankleHeight, z) };
  const legs = [legOf(hipR, 0.1), legOf(hipL, -0.1)];
  legs.forEach(({ H, K, A }, i) => {
    const cls = i === 0 ? "body" : "body back", part = i === 0 ? "legR" : "legL";
    scene.push({ ...L3(H, K, 0.14, cls), part }, { ...L3(K, A, 0.1, cls), part }, { ...L3(v3(A.x - L.heel, 0.02, A.z), v3(A.x + L.footFront, 0.02, A.z), 0.06, cls), part });
  });
  if (seated) scene.push({ kind: "poly", pts: [[-0.2, -0.2], [0.3, -0.2], [0.3, 0.2], [-0.2, 0.2]].map(([px, pz]) => v3(px, hipY - 0.07, pz)), cls: "plate3d bench3d" },
    L3(v3(0.05, hipY - 0.07, 0), v3(0.05, 0, 0), 0.04, "equipment"));
  scene.push({ ...L3(hipL, hipR, 0.16, "body"), part: "torso" }, { ...L3(hipC, mid, 0.3 * 1.15, "body ghost"), part: "torso" },
    { ...L3(S[1], S[0], 0.12, "body"), part: "torso" }, { ...dot(add3(mid, v3(0, 1, 0), 0.24), 0.11, "body"), part: "head" });
  // Arms: straight to the handle, or round the ball (elbows out and down). The left arm mirrors the
  // right one in the trunk's mid-plane (the hold is symmetric to the trunk).
  const reflect = (p) => add3(p, right, -2 * dot3(v3(p.x, 0, p.z), right)); // across the trunk's mid-plane (through the spine)
  const handR = hand, handL = ball ? add3(ball.C, right, -ball.r) : hand;
  const elbowR = ball ? placeMid(S[0], handR, L.upperArm, L.forearm, add3(right, v3(0, -1, 0), 0.6)) : add3(S[0], unit3(sub3(handR, S[0])), L.upperArm);
  const elbowL = ball ? reflect(elbowR) : add3(S[1], unit3(sub3(handL, S[1])), L.upperArm);
  for (const [s, e, h, cls, part] of [[S[0], elbowR, handR, "body", "armR"], [S[1], elbowL, handL, "body back", "armL"]]) {
    scene.push({ ...L3(s, e, 0.07, cls), part }, { ...L3(e, h, 0.06, cls), part });
  }
  if (ball) {
    scene.push(dot(ball.C, ball.r, "ball"));
    for (let i = 1; i < arc.length; i++) scene.push(L3(arc[i - 1], arc[i], 0.008, "cable"));
  }
  scene.push(L3(at, anchor, 0.008, "cable"), dot(anchor, 0.04, "pulley"), L3(v3(anchor.x, 0, anchor.z - 0.05), v3(anchor.x, Math.max(anchor.y, 2.1), anchor.z - 0.05), 0.06, "equipment"));
  // Frames for the muscle models: the trunk (thorax, turned with the shoulders) for the arm model,
  // the pelvis (turned by its share) for the leg model; right limbs here, the left ones in
  // `framesLeft` (their own positions: the feet don't follow the turn, so no simple mirror).
  const armFrames = (s, e, h) => {
    const dU = unit3(sub3(e, s)), dF = unit3(sub3(h, e));
    const front = (bone) => unit3(add3(v3(0, 1, 0), bone, -bone.y)); // the biceps' side: up, square to the bone
    return { upperArm: { from: s, to: e, anterior: front(dU), lateral: unit3(cross3(dU, front(dU))) }, forearm: { from: e, to: h, anterior: front(dF), lateral: unit3(cross3(dF, front(dF))) } };
  };
  const legFrames = ({ H, K, A }) => ({ thigh: { from: H, to: K }, shank: { from: K, to: A }, foot: { from: A, to: add3(A, v3(1, 0, 0), 0.1) } });
  const trunk = { from: hipC, to: mid, anterior: fwd, forward: fwd, lateral: right };
  const pelvis = { from: hipC, to: mid, anterior: pv.fwd, lateral: pv.right };
  const { upperArm, forearm } = armFrames(S[0], elbowR, handR);
  const left = armFrames(S[1], elbowL, handL);
  // The lumbar model on the pelvis at L5/S1: its own twist (the model's coordinate, − = to the right)
  // carries about a sixth of the trunk's turn in the lumbar spine; the rib cage turns on for the rest.
  const tw = Math.max(-45, Math.min(45, -trunkTurn));
  const twisted = ex.lumbarModel?.data?.twisted ?? [];
  const k = twisted.length ? twisted.findIndex((p) => p.deg >= tw) : -1;
  const modelYaw = k > 0 ? twisted[k - 1].torsoYaw + ((twisted[k].torsoYaw - twisted[k - 1].torsoYaw) * (tw - twisted[k - 1].deg)) / (twisted[k].deg - twisted[k - 1].deg) : k === 0 ? twisted[0].torsoYaw : 0;
  return {
    joints,
    frames: { trunk, pelvis, upperArm, forearm, ...legFrames(legs[0]) },
    framesLeft: { trunk, pelvis, upperArm: left.upperArm, forearm: left.forearm, ...legFrames(legs[1]) },
    lumbarPlace: { frame: { X: pv.fwd, Y: v3(0, 1, 0), Z: pv.right, at: l5, trunk: L.trunk - body.trunkParts.l5s1 }, flexDeg: 0, twist: tw, ribYaw: trunkTurn - modelYaw },
    scene,
    forces: [{ at, dir: d }],
    ...(ball ? { ball } : {}),
    pull, hand, anchor,
    info: [{ text: `The cable's line passes ${Math.round(joints.rotation.momentArm * 100)} cm from the spine${ball ? ` (ball ${Math.round(ball.r * 200)} cm)` : ""}${P.lift ? `; the arms ${lift >= 0 ? `${Math.round(lift)}° above` : `${Math.round(-lift)}° below`} level` : ""}. ${seated ? "Seated: the trunk does all of the turn." : `Standing: the hips take ${Math.round(P.pelvisShare * 100)}% of the turn${Math.round(x) ? ` (here ${Math.round(Math.abs(pelvisTurn))}° of ${Math.round(Math.abs(x))}°)` : ""}, the trunk the rest.`}` }],
  };
}

// ---------- lower-body lifts in 3D beyond the squat ----------

/**
 * One leg loaded from the floor up: the floor pushes at `cop` with `Fy` up and ratio·Fy sideways
 * (+ = the right foot pushed inwards, i.e. the foot pushes outwards), plus the leg's own weights.
 * The ratio is P.sidePush, or the least-effort one when that is "auto" (the default).
 */
/**
 * Thigh–calf contact in deep knee flexion (exercise `thighCalf`: { points: [knee angle, force per
 * leg as a share of body weight], at: distance down the calf from the knee, metres }): the back of
 * the thigh presses on the calf, pushing the shank away from the thigh, perpendicular to it. It
 * takes part of the knee's extension moment; the equal and opposite push on the thigh acts at
 * the same spot, so the pair cancels at the hip. Measured in body-weight squats, so it follows the
 * knee angle and body mass only, not the bar.
 */
function thighCalfForce(spec, { H, K, A, kneeAngle, kg }) {
  if (!spec) return null;
  const share = interp(spec.points, kneeAngle);
  if (!(share > 0)) return null;
  const sDir = unit3(sub3(A, K)), t = sub3(H, K);
  const n = unit3(sub3(add3(v3(0, 0, 0), sDir, dot3(t, sDir)), t)); // away from the thigh, perpendicular to the shank
  return { at: add3(K, sDir, spec.at), f: add3(v3(0, 0, 0), n, share * kg * G) };
}

function legFromFloor(ex, P, { H, K, A, f, cop, Fy, back, kneeAngle, kg, body, variant }) {
  const m = body.mass, c = body.com, L = body.lengths;
  const footW = weight(add3(A, f, L.midfoot), m.foot * kg);
  const shankW = weight(lerp3(A, K, c.shank), m.shank * kg);
  const thighW = weight(lerp3(K, H, c.thigh), m.thigh * kg);
  const contact = thighCalfForce(ex.thighCalf, { H, K, A, kneeAngle, kg });
  const solveAt = (ratio) => {
    const grf = { at: cop, f: v3(0, Fy, -ratio * Fy) };
    const dir = unit3(grf.f);
    const Mankle = moment3(A, [grf, footW]);
    const Mknee = moment3(K, [grf, footW, shankW, ...(contact ? [contact] : [])]);
    const Mhip = moment3(H, [grf, footW, shankW, thighW]);
    return { grf, dir, Mhip, Mknee, Mankle, ...legComponents({ H, K, A, f, back, Mhip, Mknee, Mankle, knee: kneeAngle, line: { at: cop, dir } }) };
  };
  const auto = P.sidePush === "auto" || P.sidePush == null;
  const ratio = auto ? leastEffort(ex, (r) => solveAt(r).joints, -0.6, 0.6, variant) : P.sidePush;
  return { ...solveAt(ratio), ratio, auto, contact };
}

const sidePushInfo = (leg) => ({ text: `Feet push ${leg.ratio >= 0 ? "outwards" : "inwards"} against the floor with ${Math.round(Math.abs(leg.ratio) * 100)}% of the vertical force${leg.auto ? " (least-effort estimate)" : ""}.` });
const footPrims = (A, f, L) => [add3(v3(A.x, 0.01, A.z), f, -L.heel), add3(v3(A.x, 0.01, A.z), f, L.footFront)];
const DOWN = v3(0, -1, 0);

/** Bisection for g(t) = 0 on [lo, hi]; ok = false if g doesn't change sign. */
function bisect(g, lo, hi, n = 60) {
  const glo = g(lo), ghi = g(hi);
  const ok = glo * ghi <= 0;
  const up = glo < ghi;
  for (let i = 0; i < n; i++) { const mid = (lo + hi) / 2; if ((g(mid) < 0) === up) lo = mid; else hi = mid; }
  return { t: (lo + hi) / 2, ok };
}

const BAR_R = 0.015; // bar radius, as in the side view
/**
 * The bar from straight arms (length `arm`) hanging from the shoulders S, kept in front of the
 * legs: the front of the shin (5 cm in front of the ankle–knee line) or thigh (7 cm in front of
 * the knee–hip line) at the bar's height, in the side view. If hanging straight down would put the
 * bar inside, the arms swing forward on their circle until it just touches. Same rule as the 2D
 * hinge (multijoint.js hang/legFront).
 */
function hangClear(S, arm, A, K, H) {
  const front = (y) => {
    const at = (p, q, half) => p.x + ((q.x - p.x) * (y - p.y)) / (q.y - p.y || 1e-9) + half;
    if (y <= A.y) return -Infinity;
    if (y <= K.y) return at(A, K, 0.05 + BAR_R);
    if (y <= H.y) return at(K, H, 0.07 + BAR_R);
    return -Infinity;
  };
  let bar = v3(S.x, S.y - arm, 0);
  for (let i = 0; i < 30; i++) {
    const fx = front(bar.y);
    if (bar.x >= fx - 1e-6) break;
    const dx = Math.min(arm, fx - S.x);
    bar = v3(S.x + dx, S.y - Math.sqrt(arm * arm - dx * dx), 0);
  }
  return bar;
}

/**
 * Hip hinge in 3D: Romanian / stiff-legged deadlift (driver: hip flexion). Both feet flat at
 * `halfWidth` from the midline, toes turned `toeOut`, knees `kneeTrack` out of the toe line.
 * Knee flexion = kneeBase + kneePerHip · hip flexion; the hips move back (the shins tilt) until
 * the centre of mass of body + load is over the mid-foot. The bar hangs under the shoulders, or
 * with P.clearShins (a straight bar from the floor) the straight arms swing forward just enough
 * for the bar to pass in front of the shins and thighs (side view: the bar spans both legs).
 * With the feet under the hips, toes forward and no sideways push it matches the side-view hinge.
 */
export function hinge3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const L = body.lengths, m = body.mass, c = body.com;
  const P = { halfWidth: L.hipHalfWidth, toeOut: 0, kneeTrack: 0, ...v.params, ...placement };
  const toe = rad(P.toeOut);
  const f = v3(Math.cos(toe), 0, Math.sin(toe));
  const A = v3(0, L.ankleHeight, P.halfWidth);
  const kneeFlex = Math.max(0, P.kneeBase + P.kneePerHip * x); // a negative base: the knees only start bending past some hip flexion
  const D = Math.sqrt(L.thigh ** 2 + L.shank ** 2 + 2 * L.thigh * L.shank * Math.cos(rad(kneeFlex)));
  const dz = L.hipHalfWidth - P.halfWidth;
  const R = Math.sqrt(Math.max(1e-9, D * D - dz * dz));
  const balanceX = A.x + f.x * L.midfoot;
  const armsKg = 2 * (m.upperArm + m.forearmHand) * kg;
  const pose = (psi) => {
    const H = v3(A.x + R * Math.sin(psi), A.y + R * Math.cos(psi), L.hipHalfWidth);
    const K = kneeOver(H, A, L, f, f, P.kneeTrack);
    const dT = unit3(sub3(K, H));
    // Trunk lean that gives this hip flexion, measured in the side view (signed, as in 2D).
    const thighLean = Math.atan2(-dT.x, -dT.y); // knee → hip, from vertical, + = forward
    const tk = thighLean + rad(x);
    const back = v3(Math.sin(tk), Math.cos(tk), 0);
    const pelvis = v3(H.x, H.y, 0);
    // Back rounding (P.spineFlex, degrees): the lower half of the trunk follows the pelvis, the upper
    // half bends forward by spineFlex, which lowers the shoulders and brings them forward.
    const rnd = rad(P.spineFlex ?? 0);
    const upperBack = v3(Math.sin(tk + rnd), Math.cos(tk + rnd), 0);
    const midBack = add3(pelvis, back, L.trunk / 2);
    const S = add3(midBack, upperBack, L.trunk / 2);
    const bar = P.clearShins ? hangClear(S, L.upperArm + L.forearm, A, K, H) : v3(S.x, S.y - (L.upperArm + L.forearm), 0);
    const trunkCom = c.headTrunk <= 0.5 ? add3(pelvis, back, c.headTrunk * L.trunk) : add3(midBack, upperBack, (c.headTrunk - 0.5) * L.trunk);
    const armCom = lerp3(S, bar, 0.45);
    const items = [[lerp3(K, H, c.thigh), 2 * m.thigh * kg], [lerp3(A, K, c.shank), 2 * m.shank * kg], [v3(balanceX, 0, 0), 2 * m.foot * kg],
      [trunkCom, m.headTrunk * kg], [armCom, armsKg], [bar, loadKg]];
    const total = items.reduce((s, [, k]) => s + k, 0);
    const comX = items.reduce((s, [p, k]) => s + p.x * k, 0) / total;
    return { H, K, back, upperBack, midBack, pelvis, S, bar, comX, total };
  };
  const bal = bisect((psi) => pose(psi).comX - balanceX, rad(-60), rad(40));
  const Q = pose(bal.t);
  const cop = add3(v3(A.x, 0, A.z), f, L.midfoot);
  const leg = legFromFloor(ex, P, { H: Q.H, K: Q.K, A, f, cop, Fy: (Q.total * G) / 2, back: Q.back, kneeAngle: angleBetween3(sub3(Q.K, Q.H), sub3(A, Q.K)), kg, body, variant: v });
  const shoulder = add3(Q.S, Z, L.shoulderHalfWidth);
  const hand = add3(Q.bar, Z, L.shoulderHalfWidth + 0.03);
  return {
    joints: leg.joints, frames: { ...leg.frames, trunk: trunkFrame(Q.pelvis, Q.midBack) }, // the lower half (rounding bends the upper)
    moments: { hip: leg.Mhip, knee: leg.Mknee, ankle: leg.Mankle },
    balance: { x: balanceX, com: Q.comX, ok: bal.ok },
    scene: [
      { kind: "poly", pts: [[-0.5, -0.6], [0.7, -0.6], [0.7, 0.6], [-0.5, 0.6]].map(([px, pz]) => v3(px, 0, pz)), cls: "floor3d" },
      L3(Q.pelvis, Q.midBack, 0.3, "body"), L3(Q.midBack, Q.S, 0.3, "body"), dot(add3(Q.S, Q.upperBack, 0.22), 0.11, "body"), hipBar(mirror(Q.H), Q.H),
      L3(mirror(shoulder), shoulder, 0.1, "body"), L3(mirror(shoulder), mirror(hand), 0.07, "body arm back"), L3(shoulder, hand, 0.07, "body arm"),
      ...legPrims(Q.H, Q.K, A, ...footPrims(A, f, L)),
      L3(add3(Q.bar, Z, -0.7), add3(Q.bar, Z, 0.7), 0.03, "equipment"), ...both(add3(Q.bar, Z, 0.62)).map((p) => dot(p, PLATE_R, "weight")),
    ],
    weights: hangingWeight(both(add3(Q.bar, Z, 0.62)), loadKg),
    forces: [{ at: cop, dir: leg.dir }, { at: mirror(cop), dir: mirror(leg.dir) }],
    grf: leg.grf.f, sidePush: leg.ratio,
    parts: { bar: Q.bar, S: Q.S },
    holding: holding({ pelvis: Q.pelvis, back: Q.back, upperBack: Q.upperBack, S: Q.S, armCom: lerp3(Q.S, Q.bar, 0.45), hang: true, kg, body,
      hands: [{ at: add3(Q.bar, Z, 0.2), f: v3(0, (-loadKg * G) / 2, 0) }, { at: add3(Q.bar, Z, -0.2), f: v3(0, (-loadKg * G) / 2, 0) }] }),
    info: [
      ...(bal.ok ? [sidePushInfo(leg)] : [{ warn: true, text: "Can't balance: no shin angle keeps the centre of mass over the mid-foot here." }]),
      // Hanging bar (RDL) lowered to the floor: standard 45 cm plates touch down at a bar height of 22.5 cm.
      ...(!P.clearShins && loadKg > 0 && Q.bar.y <= PLATE_R ? [{ text: "The plates (45 cm) are on the floor here: any deeper and the bar rests on them." }] : []),
    ],
  };
}
const PLATE_R = 0.225;

/**
 * Split squat in 3D (driver: front-knee flexion). Front (right) foot flat at `frontWidth` from
 * the midline, rear (left) foot on a bench or the floor at `rearWidth` on the other side. Both
 * contacts push straight up. Balance needs the centre of mass over the line between them, so the
 * pelvis shifts sideways (towards the front foot when that carries more); the weight then splits
 * by where the centre of mass sits along that line. Torques are for the front leg.
 */
export function split3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const L = body.lengths, m = body.mass, c = body.com;
  const P = { frontWidth: L.hipHalfWidth, rearWidth: L.hipHalfWidth, toeOut: 0, kneeTrack: 0, ...v.params, ...placement };
  const toe = rad(P.toeOut);
  const f = v3(Math.cos(toe), 0, Math.sin(toe));
  const A = v3(0, L.ankleHeight, P.frontWidth);
  const Rr = v3(P.rearFoot.x, P.rearFoot.y, -P.rearWidth);
  const D = Math.sqrt(L.thigh ** 2 + L.shank ** 2 + 2 * L.thigh * L.shank * Math.cos(rad(x)));
  const tk = rad(P.trunkLean), back = v3(Math.sin(tk), Math.cos(tk), 0);
  const cop1 = add3(v3(A.x, 0, A.z), f, L.midfoot), cop2 = v3(Rr.x, 0, Rr.z);
  const armsKg = 2 * (m.upperArm + m.forearmHand) * kg;
  let lastPsi = null;
  const pose = (s) => {
    const hz = s + L.hipHalfWidth;
    const R = Math.sqrt(Math.max(1e-9, D * D - (hz - A.z) ** 2));
    const legAt = (psi) => {
      const H = v3(A.x + R * Math.sin(psi), A.y + R * Math.cos(psi), hz);
      const K = placeMid(H, A, L.thigh, L.shank, f, P.kneeTrack);
      const sh = sub3(K, A);
      return { H, K, tilt: Math.atan2(sh.x * f.x + sh.z * f.z, sh.y) };
    };
    // Warm start: the hip's position barely moves with the pelvis shift, so search near the last answer first.
    const gPsi = (psi) => legAt(psi).tilt - rad(P.shinPerKnee * x);
    let near = lastPsi != null ? bisect(gPsi, lastPsi - 0.03, lastPsi + 0.03, 30) : { ok: false };
    if (!near.ok) near = bisect(gPsi, rad(-85), rad(45), 42);
    lastPsi = near.t;
    const { H, K } = legAt(near.t);
    const pelvis = v3(H.x, H.y, s);
    const Hr = add3(pelvis, Z, -L.hipHalfWidth);
    const Kr = placeMid(Hr, Rr, L.thigh, L.shank, DOWN);
    const S = add3(pelvis, back, L.trunk);
    const n = v3(back.y, -back.x, 0);
    const bar = P.load === "hang" ? v3(S.x, S.y - (L.upperArm + L.forearm), s) : add3(add3(pelvis, back, P.barAlong * L.trunk), n, P.barOut);
    const items = [[lerp3(K, H, c.thigh), m.thigh * kg], [lerp3(A, K, c.shank), m.shank * kg], [add3(A, f, L.midfoot), m.foot * kg],
      [lerp3(Kr, Hr, c.thigh), m.thigh * kg], [lerp3(Rr, Kr, c.shank), m.shank * kg], [Rr, m.foot * kg],
      [add3(pelvis, back, c.headTrunk * L.trunk), m.headTrunk * kg], [lerp3(S, bar, 0.45), armsKg], [bar, loadKg]];
    const total = items.reduce((t, [, k]) => t + k, 0);
    const com = v3(items.reduce((t, [p, k]) => t + p.x * k, 0) / total, 0, items.reduce((t, [p, k]) => t + p.z * k, 0) / total);
    const W = total * G, along = (com.x - cop1.x) / (cop2.x - cop1.x);
    return { H, K, Hr, Kr, pelvis, S, bar, total, com, W, F1: W * (1 - along), F2: W * along, along, reach: len3(sub3(Rr, Hr)) <= L.thigh + L.shank };
  };
  // Sideways balance (moments about the front-back axis): the vertical contact forces, the
  // weight, and a sideways push ρ·F1 on the front foot (+ = inwards) that the rear contact
  // returns (−ρ·F1 at its height, so the pair also tips the body). ρ = 0: the centre of mass
  // is over the line between the contacts.
  const rearY = Rr.y > 0.2 ? Rr.y - 0.04 : 0; // rear foot on a bench: its top; on the floor: the toes
  const tipping = (Q, rho) => -cop1.z * Q.F1 - cop2.z * Q.F2 + Q.com.z * Q.W + rearY * rho * Q.F1;
  const poses = new Map();
  const poseAt = (sv) => { let q = poses.get(sv); if (!q) poses.set(sv, (q = pose(sv))); return q; };
  // Secant search for the pelvis shift (the tipping moment is nearly linear in it); bisection
  // as the fallback when it doesn't converge inside ±0.3 m.
  // Start from the linear estimate: tipping = T0(s) + ρ·T1(s), both nearly straight lines in s.
  const P0 = poseAt(0), P1 = poseAt(0.1);
  const t0 = tipping(P0, 0), t1 = tipping(P1, 0), b0 = tipping(P0, 1) - t0, b1 = tipping(P1, 1) - t1;
  const shiftFor = (rho) => {
    const g = (sv) => tipping(poseAt(sv), rho);
    const ga0 = t0 + rho * b0, gb0 = t1 + rho * b1;
    const guess = Math.abs(gb0 - ga0) > 1e-12 ? (-ga0 * 0.1) / (gb0 - ga0) : 0.05;
    let a = Math.max(-0.3, Math.min(0.3, guess)), b = a + 0.002, ga = g(a), gb = g(b);
    for (let i = 0; i < 12 && Math.abs(gb) > 1e-7 * poseAt(b).W; i++) {
      const next = b - (gb * (b - a)) / (gb - ga);
      if (!Number.isFinite(next) || Math.abs(next) > 0.3) return bisect(g, -0.3, 0.3, 40);
      [a, ga, b] = [b, gb, next];
      gb = g(b);
    }
    return Math.abs(gb) <= 1e-6 * poseAt(b).W ? { t: b, ok: true } : bisect(g, -0.3, 0.3, 40);
  };
  const solveFor = (rho) => {
    const sol = shiftFor(rho);
    const Q = poseAt(sol.t);
    const leg = legFromFloor(ex, { sidePush: rho }, { H: Q.H, K: Q.K, A, f, cop: cop1, Fy: Q.F1, back, kneeAngle: x, kg, body, variant: v });
    return { sol, Q, leg };
  };
  const auto = P.sidePush === "auto" || P.sidePush == null;
  const rho = auto ? leastEffort(ex, (r) => solveFor(r).leg.joints, -0.6, 0.6, v) : P.sidePush;
  const { sol, Q, leg: leg0 } = solveFor(rho);
  const leg = { ...leg0, ratio: rho, auto };
  const W = Q.W, frontR = Q.F1;
  const ok = sol.ok && Q.reach && Q.along >= 0 && Q.along <= 1;
  const sh = add3(Q.S, Z, L.shoulderHalfWidth);
  const loadPrims = P.load === "hang"
    ? [dot(add3(Q.bar, Z, L.shoulderHalfWidth + 0.04), 0.07, "weight"), dot(add3(Q.bar, Z, -L.shoulderHalfWidth - 0.04), 0.07, "weight")]
    : [L3(add3(Q.bar, Z, -0.7), add3(Q.bar, Z, 0.7), 0.03, "equipment"), dot(add3(Q.bar, Z, 0.62), 0.13, "weight"), dot(add3(Q.bar, Z, -0.62), 0.13, "weight")];
  const handZ = L.shoulderHalfWidth + 0.04;
  return {
    joints: leg.joints, frames: { ...leg.frames, trunk: trunkFrame(Q.pelvis, Q.S) }, asymmetric: true, // the rear leg differs: draw muscles on the front leg only
    moments: { hip: leg.Mhip, knee: leg.Mknee, ankle: leg.Mankle },
    balance: { x: cop1.x, com: Q.com.x, ok },
    shares: { front: frontR / W }, pelvisShift: sol.t, com: Q.com, contacts: [cop1, cop2],
    sidePush: rho, frontal: { F1: Q.F1, F2: Q.F2, W, rearY, tipping: tipping(Q, rho) },
    // Dumbbells hang from straight arms (grip, shoulder blades); a bar sits on the back. Both sides
    // alike: the trunk's own sideways shift is left out.
    holding: holding({ pelvis: Q.pelvis, back, S: Q.S, armCom: lerp3(Q.S, Q.bar, 0.45), kg, body,
      ...(P.load === "hang"
        ? { hang: true, hands: [1, -1].map((s) => ({ at: add3(Q.bar, Z, s * handZ), f: v3(0, (-loadKg * G) / 2, 0) })) }
        : { loads: [weight(Q.bar, loadKg)] }) }),
    scene: [
      { kind: "poly", pts: [[-0.9, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.9, 0.5]].map(([px, pz]) => v3(px, 0, pz)), cls: "floor3d" },
      ...(Rr.y > 0.2 ? [{ kind: "poly", pts: [[-0.25, -0.18], [0.03, -0.18], [0.03, 0.18], [-0.25, 0.18]].map(([px, pz]) => v3(Rr.x + px, Rr.y - 0.04, Rr.z + pz)), cls: "plate3d bench3d" },
        L3(v3(Rr.x - 0.1, Rr.y - 0.04, Rr.z), v3(Rr.x - 0.1, 0, Rr.z), 0.04, "equipment")] : []),
      L3(Q.Hr, Q.Kr, 0.13, "body back"), L3(Q.Kr, Rr, 0.1, "body back"),
      L3(Q.pelvis, Q.S, 0.3, "body"), dot(add3(Q.S, back, 0.22), 0.11, "body"), hipBar(Q.Hr, Q.H),
      L3(add3(sh, Z, -2 * L.shoulderHalfWidth), sh, 0.1, "body"),
      L3(add3(sh, Z, -2 * L.shoulderHalfWidth), add3(Q.bar, Z, P.load === "hang" ? -handZ : -0.4), 0.07, "body arm back"),
      L3(sh, add3(Q.bar, Z, P.load === "hang" ? handZ : 0.4), 0.07, "body arm"),
      L3(Q.H, Q.K, 0.14, "body"), L3(Q.K, A, 0.1, "body"), L3(...footPrims(A, f, L), 0.06, "body"),
      ...loadPrims,
      { kind: "line", a: cop1, b: cop2, w: 0.006, cls: "line-of-action" },
    ],
    weights: hangingWeight([1, -1].map((s) => add3(Q.bar, Z, s * (P.load === "hang" ? handZ : 0.62))), loadKg), // about the bar: the body shifts sideways,
    forces: [{ at: cop1, dir: leg.dir }],
    grf: leg.grf.f,
    info: [{ text: `Front leg carries ${Math.round((100 * frontR) / W)}% of the weight, the rear foot the rest. Pelvis shifted ${Math.abs(Math.round(sol.t * 100))} cm ${sol.t >= 0 ? "towards the front foot's side" : "towards the rear foot's side"} to balance.` }, sidePushInfo(leg),
      ...(ok ? [] : [{ warn: true, text: Q.reach ? "The centre of mass can't be brought over the line between the feet here." : "The rear foot is out of reach at this depth." }])],
  };
}

const HIP_ON_FLOOR = 0.1; // m: the hip joint's height with the buttocks on the floor
/** The hip thrust's posture for a trunk tilted `beta` down from the shoulders to the hips. */
function thrustPose(v, { body, placement }) {
  const L = body.lengths, P = { halfWidth: L.hipHalfWidth, toeOut: 0, kneeTrack: 0, ...v.params, ...placement };
  const toe = rad(P.toeOut), f = v3(Math.cos(toe), 0, Math.sin(toe));
  const Sm = v3(P.shoulder.x, P.shoulder.y, 0), A = v3(P.feetAt, L.ankleHeight, P.halfWidth);
  const pose = (beta) => {
    const e = v3(Math.cos(beta), -Math.sin(beta), 0); // shoulder → hip
    const pelvis = add3(Sm, e, L.trunk);
    const H = add3(pelvis, Z, L.hipHalfWidth);
    const K = kneeOver(H, A, L, f, add3(UP, f), P.kneeTrack); // knees up, over the toes
    const d = sub3(K, H);
    return { e, pelvis, H, K, flex: deg(Math.atan2(e.x * d.y - e.y * d.x, e.x * d.x + e.y * d.y)) };
  };
  return { P, f, Sm, A, pose };
}
/** The hip flexion at which the hips come to rest on the floor (degrees): as far down as this set-up goes. */
export function thrustFloor(v, { body, placement }) {
  const { P, pose } = thrustPose(v, { body, placement });
  return pose(Math.asin(Math.min(1, Math.max(-1, (P.shoulder.y - HIP_ON_FLOOR) / body.lengths.trunk)))).flex;
}

/**
 * Hip thrust / glute bridge in 3D (driver: hip flexion). Shoulders on the bench (or floor) at
 * `shoulder`, feet flat at `feetAt` in front, `halfWidth` from the midline, toes `toeOut`,
 * knees `kneeTrack` out of the toe line. Bench and feet push up (moment balance gives the split);
 * the feet may also push sideways (sidePush, least effort by default). Torques per leg.
 * With the feet under the hips, toes forward and no sideways push it matches the side view.
 */
export function hipThrust3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const L = body.lengths, m = body.mass, c = body.com;
  const { P, f, Sm, A, pose } = thrustPose(v, { body, placement });
  const sol = bisect((b) => pose(b).flex - x, rad(-60), rad(70));
  const { e, pelvis, H, K } = pose(sol.t);
  const reach = len3(sub3(A, H)) <= L.thigh + L.shank;
  const n = v3(-e.y, e.x, 0);
  const bar = add3(pelvis, n, 0.12);
  const armCom = lerp3(Sm, bar, 0.5);
  const midfoot = add3(v3(A.x, 0, A.z), f, L.midfoot);
  const items = [[lerp3(pelvis, Sm, c.headTrunk), m.headTrunk * kg], [lerp3(K, H, c.thigh), 2 * m.thigh * kg], [lerp3(A, K, c.shank), 2 * m.shank * kg],
    [v3(midfoot.x, 0.04, 0), 2 * m.foot * kg], [armCom, 2 * (m.upperArm + m.forearmHand) * kg], [bar, loadKg]];
  const total = items.reduce((s, [, k]) => s + k, 0), W = total * G;
  const comX = items.reduce((s, [p, k]) => s + p.x * k, 0) / total;
  const shoulderR = (W * (comX - midfoot.x)) / (Sm.x - midfoot.x);
  const feetR = W - shoulderR;
  const aboveFloor = H.y >= HIP_ON_FLOOR;
  const ok = shoulderR >= 0 && feetR >= 0 && sol.ok && reach && aboveFloor;
  const leg = legFromFloor(ex, P, { H, K, A, f, cop: midfoot, Fy: feetR / 2, back: unit3(neg3(e)), kneeAngle: angleBetween3(sub3(K, H), sub3(A, K)), kg, body, variant: v });
  const shoulder = add3(Sm, Z, L.shoulderHalfWidth);
  const headOn = (h) => (Sm.y > 0.2 ? h : v3(h.x, Math.max(0.1, h.y), h.z)); // lying on the floor: the head rests on it
  const hand = add3(bar, Z, 0.3);
  return {
    joints: leg.joints, frames: { ...leg.frames, trunk: trunkFrame(pelvis, Sm) },
    moments: { hip: leg.Mhip, knee: leg.Mknee, ankle: leg.Mankle },
    reactions: { shoulder: shoulderR, feet: feetR, weight: W },
    // The trunk bridges from the bench to the hips: the bench's push on the shoulders and the upper
    // body's weight bend it at L5/S1 (the back extensors hold it, or the abdominals when it turns
    // the other way). The hands only steady the bar.
    holding: holding({ pelvis, back: neg3(e), S: Sm, armCom, head: headOn(add3(Sm, e, -0.22)), kg, body, loads: [{ at: Sm, f: v3(0, shoulderR, 0) }] }),
    scene: [
      { kind: "poly", pts: [[-0.7, -0.5], [0.7, -0.5], [0.7, 0.5], [-0.7, 0.5]].map(([px, pz]) => v3(px, 0, pz)), cls: "floor3d" },
      ...(Sm.y > 0.2 ? [{ kind: "poly", pts: [[-0.45, -0.25], [0.02, -0.25], [0.02, 0.25], [-0.45, 0.25]].map(([px, pz]) => v3(Sm.x + px, Sm.y - 0.1, pz)), cls: "plate3d bench3d" },
        L3(v3(Sm.x - 0.2, Sm.y - 0.1, 0), v3(Sm.x - 0.2, 0, 0), 0.04, "equipment")] : []),
      L3(Sm, pelvis, 0.3, "body"), dot(headOn(add3(Sm, e, -0.22)), 0.11, "body"), hipBar(mirror(H), H),
      L3(mirror(shoulder), shoulder, 0.1, "body"), L3(mirror(shoulder), mirror(hand), 0.07, "body arm back"), L3(shoulder, hand, 0.07, "body arm"),
      ...legPrims(H, K, A, ...footPrims(A, f, L)),
      L3(add3(bar, Z, -0.7), add3(bar, Z, 0.7), 0.03, "equipment"), ...both(add3(bar, Z, 0.62)).map((p) => dot(p, 0.2, "weight")),
    ],
    weights: hangingWeight(both(add3(bar, Z, 0.62)), loadKg),
    forces: [{ at: midfoot, dir: leg.dir }, { at: mirror(midfoot), dir: mirror(leg.dir) }],
    grf: leg.grf.f, sidePush: leg.ratio,
    info: [{ text: `The ${Sm.y > 0.2 ? "bench" : "floor"} carries ${Math.round((100 * shoulderR) / W)}% of the weight at the shoulders, the feet the rest.` }, sidePushInfo(leg),
      ...(ok ? [] : [{ warn: true, text: aboveFloor ? "This hip angle can't be reached with this foot position." : "The hips would have to go below the floor: this hip angle is out of range here." }])],
  };
}

// ---------- rows in 3D ----------

/**
 * Arm of a row in 3D (right arm): the hand moves in a straight line from arms straight (hanging,
 * or reaching towards `reachTo`) to the trunk, `gripHalf` from the midline. The elbow bends away
 * from the belly and is turned `flare` degrees outwards about the shoulder–hand line (0 = tucked,
 * in the side view's plane; 90 = straight out to the side).
 */
function rowArm3d({ S, S0 = S, pelvis, back, belly, P, x, reachTo, L, m, c, kg }) {
  const reach = (L.upperArm + L.forearm) * 0.995;
  const dz = P.gripHalf - S.z;
  // The hand's path starts from the shoulder's position at the start of the pull (S0).
  const toward = reachTo ? unit3(v3(reachTo.x - S0.x, reachTo.y - S0.y, 0)) : DOWN;
  const start = add3(add3(S0, Z, dz), toward, Math.sqrt(Math.max(0, reach * reach - dz * dz)));
  const end = add3(add3(add3(v3(pelvis.x, pelvis.y, P.gripHalf), back, P.touchAlong * L.trunk), belly, P.touchOut), v3(0, 0, 0));
  const hand = lerp3(start, end, x / 100);
  const E = placeMid(S, hand, L.upperArm, L.forearm, neg3(belly), P.flare ?? 0);
  const upperW = weight(lerp3(S, E, c.upperArm), m.upperArm * kg);
  const foreW = weight(lerp3(E, hand, c.forearmHand), m.forearmHand * kg);
  return { start, end, hand, E, upperW, foreW };
}

/**
 * Rows in 3D (driver: pull, 0 = arms straight, 100 = hands at the trunk). Three bases:
 * - `mode: "hinge"`: bent-over row standing, hips held at `hipFlex`, knees `kneeBase` +
 *   kneePerHip·hipFlex, shins tilted for balance (centre of mass over the mid-foot); dumbbells or
 *   a bar hang from the hands.
 * - seated (`hipHeight`, `trunkLean`): hips fixed on a seat; `load: "cable"` pulls each hand
 *   towards `pulley` {x, y, z?} with half the stack; the hip extensors hold the trunk.
 * - `chestPad`: the pad carries the trunk (no hip torque); load hangs.
 * Shoulder components in the trunk's frame: extension (about the side-to-side axis, lats),
 * horizontal abduction (about the trunk's long axis, rear delts) and rotation. Torques per arm;
 * hip, knee and ankle per side. With flare 0 and the hands at shoulder width it matches the side view.
 */
export function row3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const L = body.lengths, m = body.mass, c = body.com;
  const P = { gripHalf: L.shoulderHalfWidth, flare: 0, ...v.params, ...placement };
  const cable = P.load === "cable";
  const F = (loadKg * G) / 2;
  const armsKg = 2 * (m.upperArm + m.forearmHand) * kg;
  const trunkAt = (pelvis, tk) => {
    const back = v3(Math.sin(tk), Math.cos(tk), 0), belly = v3(Math.cos(tk), -Math.sin(tk), 0);
    // Shoulder blades (slider scapTravel, default 0): reached forward (protracted, towards the
    // belly side) by half the travel at the start, squeezed back by half at the end.
    const base = add3(add3(pelvis, back, L.trunk), Z, L.shoulderHalfWidth);
    const travel = P.scapTravel ?? 0;
    const S0 = add3(base, belly, travel / 2);
    const S = add3(base, belly, travel * (0.5 - x / 100));
    const pulley = cable ? v3(P.pulley.x, P.pulley.y, P.pulley.z ?? 0) : null;
    const arm = rowArm3d({ S, S0, pelvis, back, belly, P, x, reachTo: pulley, L, m, c, kg });
    const pull = cable ? unit3(sub3(pulley, arm.hand)) : DOWN;
    return { back, belly, S, arm, pull, onHand: { at: arm.hand, f: v3(pull.x * F, pull.y * F, pull.z * F) } };
  };
  let legs = null, T, pelvis, info = [], balance = null;
  if (P.mode === "hinge") {
    const A = v3(0, L.ankleHeight, L.hipHalfWidth), f = v3(1, 0, 0);
    const kneeFlex = P.kneeBase + P.kneePerHip * P.hipFlex;
    const D = Math.sqrt(L.thigh ** 2 + L.shank ** 2 + 2 * L.thigh * L.shank * Math.cos(rad(kneeFlex)));
    const balanceX = A.x + L.midfoot;
    const pose = (psi) => {
      const H = v3(A.x + D * Math.sin(psi), A.y + D * Math.cos(psi), L.hipHalfWidth);
      const K = placeMid(H, A, L.thigh, L.shank, f, 0);
      const dT = unit3(sub3(K, H));
      const tk = Math.atan2(-dT.x, -dT.y) + rad(P.hipFlex);
      const pv = v3(H.x, H.y, 0);
      const t = trunkAt(pv, tk);
      const armCom = lerp3(t.arm.upperW.at, t.arm.foreW.at, m.forearmHand / (m.upperArm + m.forearmHand));
      const items = [[lerp3(K, H, c.thigh), 2 * m.thigh * kg], [lerp3(A, K, c.shank), 2 * m.shank * kg], [v3(balanceX, 0, 0), 2 * m.foot * kg],
        [add3(pv, t.back, c.headTrunk * L.trunk), m.headTrunk * kg], [armCom, armsKg], [t.arm.hand, loadKg]];
      const total = items.reduce((s, [, k]) => s + k, 0);
      return { H, K, pv, tk, t, total, comX: items.reduce((s, [p, k]) => s + p.x * k, 0) / total };
    };
    const bal = bisect((psi) => pose(psi).comX - balanceX, rad(-60), rad(40));
    const Q = pose(bal.t);
    T = Q.t; pelvis = Q.pv;
    const cop = add3(v3(A.x, 0, A.z), f, L.midfoot);
    const leg = legFromFloor(ex, { sidePush: 0 }, { H: Q.H, K: Q.K, A, f, cop, Fy: (Q.total * G) / 2, back: T.back, kneeAngle: kneeFlex, kg, body, variant: v });
    legs = { H: Q.H, K: Q.K, A, f, joints: leg.joints, cop, dir: leg.dir };
    balance = { x: balanceX, com: Q.comX, ok: bal.ok };
    if (!bal.ok) info.push({ warn: true, text: "Can't balance: no shin angle keeps the centre of mass over the mid-foot here." });
  } else {
    pelvis = v3(0, P.hipHeight, 0);
    T = trunkAt(pelvis, rad(P.trunkLean));
  }
  const { S, arm, onHand, back, belly } = T;
  const { E, hand, upperW, foreW } = arm;
  const Msh = moment3(S, [upperW, foreW, onHand]);
  const Mel = moment3(E, [foreW, onHand]);
  const dU = unit3(sub3(E, S)), dF = unit3(sub3(hand, E));
  const eFlex = unit3(cross3(dU, dF));
  const eSide = unit3(cross3(eFlex, dF));
  const line = { at: hand, dir: unit3(neg3(onHand.f)) };
  const shoulderFlex = deg(Math.atan2(dot3(dU, belly), dot3(dU, neg3(back))));
  const joints = {
    shoulder: { at: S, angle: shoulderFlex, torque: Msh.z, ...toLine(S, line.at, line.dir) },
    "shoulder-h": { at: S, angle: shoulderFlex, torque: dot3(Msh, back) },
    "shoulder-rotation": { at: S, angle: shoulderFlex, torque: -dot3(Msh, dU) },
    elbow: { at: E, angle: angleBetween3(dU, dF), torque: -dot3(Mel, eFlex), ...toLine(E, line.at, line.dir) },
    "elbow-side": { at: E, angle: angleBetween3(dU, dF), torque: dot3(Mel, eSide) },
  };
  // Lower back (L5/S1, whole trunk, spine held neutral): holding()'s moment of everything above it
  // (trunk and head, both arms at their centre of mass, the load in both hands), now a joint with
  // a strength, so it leaves the holding list. A chest pad carries the trunk: nothing.
  const armCom = lerp3(upperW.at, foreW.at, m.forearmHand / (m.upperArm + m.forearmHand));
  const hold = P.chestPad ? null : holding({ pelvis, back, S: add3(pelvis, back, L.trunk), armCom: v3(armCom.x, armCom.y, 0), kg, body, hands: [onHand, { at: mirror(onHand.at), f: mirror(onHand.f) }], elbows: [E, mirror(E)] });
  const lowerBack = hold?.find((h) => h.id === "lower-back");
  joints.lumbar = { at: add3(pelvis, back, body.trunkParts.l5s1), angle: 0, torque: lowerBack ? lowerBack.torque : 0, noDraw: true };
  // Hip, knee, ankle: from the legs (bent-over), or the trunk side (seated), or none (chest pad).
  const H = legs ? legs.H : add3(pelvis, Z, L.hipHalfWidth);
  if (legs) Object.assign(joints, { hip: legs.joints.hip, knee: legs.joints.knee, ankle: legs.joints.ankle });
  else {
    const trunkW = weight(add3(pelvis, back, c.headTrunk * L.trunk), (m.headTrunk * kg) / 2);
    const above = [trunkW, upperW, foreW, onHand];
    const Mh = moment3(v3(pelvis.x, pelvis.y, 0), above);
    const R = above.reduce((t, { f }) => add3(t, f), v3(0, 0, 0)), R2 = R.x * R.x + R.y * R.y;
    const K = add3(H, v3(Math.cos(rad(-8)), Math.sin(rad(-8)), 0), L.thigh);
    joints.hip = P.chestPad
      ? { at: H, angle: 180 - angleBetween3(back, sub3(K, H)), torque: 0, momentArm: 0, foot: H }
      : { at: H, angle: 180 - angleBetween3(back, sub3(K, H)), torque: -Mh.z, momentArm: Math.abs(Mh.z) / Math.sqrt(R2), foot: v3(H.x + (Mh.z / R2) * R.y, H.y - (Mh.z / R2) * R.x, H.z) };
  }

  // Scene
  const shoulderL = mirror(S);
  const scene = [{ kind: "poly", pts: [[-0.7, -0.6], [1.5, -0.6], [1.5, 0.6], [-0.7, 0.6]].map(([px, pz]) => v3(px, 0, pz)), cls: "floor3d" }];
  if (legs) scene.push(...legPrims(legs.H, legs.K, legs.A, ...footPrims(legs.A, legs.f, L)));
  else if (!P.chestPad) {
    const K = add3(H, v3(Math.cos(rad(-8)), Math.sin(rad(-8)), 0), L.thigh), A = add3(K, unit3(v3(0.55, -0.83, 0)), L.shank);
    scene.push(...legPrims(H, K, A, ...footPrims(A, v3(1, 0, 0), L)),
      { kind: "poly", pts: [[-0.25, -0.18], [0.25, -0.18], [0.25, 0.18], [-0.25, 0.18]].map(([px, pz]) => v3(px, pelvis.y - 0.07, pz)), cls: "plate3d bench3d" },
      L3(v3(A.x + 0.08, 0, 0), v3(A.x + 0.08, 0.4, 0), 0.04, "equipment"));
  } else {
    const K = v3(H.x + 0.02, H.y - L.thigh, H.z), A = v3(H.x + 0.06, L.ankleHeight, H.z);
    scene.push(...legPrims(H, K, A, ...footPrims(A, v3(1, 0, 0), L)));
    const padC = add3(lerp3(pelvis, add3(pelvis, back, L.trunk), 0.55), belly, 0.16);
    scene.push({ kind: "poly", pts: [[-0.3, -0.16], [0.25, -0.16], [0.25, 0.16], [-0.3, 0.16]].map(([a, b]) => add3(add3(padC, back, a), Z, b)), cls: "plate3d bench3d" });
  }
  scene.push(...scapulaPrims(add3(pelvis, back, L.trunk), back, belly, (P.scapTravel ?? 0) * (0.5 - x / 100)));
  scene.push(L3(pelvis, add3(pelvis, back, L.trunk), 0.3, "body"), dot(add3(add3(pelvis, back, L.trunk), back, 0.22), 0.11, "body"), L3(shoulderL, S, 0.12, "body"),
    L3(S, E, 0.07, "body"), L3(E, hand, 0.06, "body"), L3(shoulderL, mirror(E), 0.07, "body back"), L3(mirror(E), mirror(hand), 0.06, "body back"));
  if (cable) {
    const pulley = v3(P.pulley.x, P.pulley.y, P.pulley.z ?? 0);
    scene.push(L3(hand, pulley, 0.008, "cable"), L3(mirror(hand), mirror(pulley), 0.008, "cable"), L3(hand, mirror(hand), 0.025, "equipment"),
      L3(v3(pulley.x, 0, 0), v3(pulley.x, pulley.y + 0.05, 0), 0.06, "equipment"));
  } else if (v.loadShape === "dumbbell") {
    scene.push(...both(hand).flatMap((h) => [L3(add3(h, Z, -0.1), add3(h, Z, 0.1), 0.025, "equipment"), dot(add3(h, Z, -0.09), 0.07, "weight"), dot(add3(h, Z, 0.09), 0.07, "weight")]));
  } else {
    scene.push(L3(v3(hand.x, hand.y, -0.75), v3(hand.x, hand.y, 0.75), 0.03, "equipment"), ...both(v3(hand.x, hand.y, 0.66)).map((p) => dot(p, 0.2, "weight")));
  }
  scene.push({ kind: "line", a: arm.start, b: arm.end, w: 0.006, cls: "line-of-action" });
  const flareTop = deg(Math.atan2(dot3(dU, Z), Math.abs(dot3(dU, neg3(back))) + 1e-9));
  return {
    joints,
    frames: {
      upperArm: { from: S, to: E, anterior: unit3(cross3(dU, eFlex)), lateral: unit3(cross3(dU, cross3(Z, dU))) },
      forearm: { from: E, to: hand, anterior: unit3(cross3(dF, eFlex)), lateral: unit3(cross3(dF, cross3(Z, dF))) },
      trunk: { from: pelvis, to: add3(pelvis, back, L.trunk), anterior: belly, lateral: Z },
      thigh: legs ? sideFrame(legs.H, legs.K)
        : sideFrame(H, P.chestPad ? v3(H.x + 0.02, H.y - L.thigh, H.z) : add3(H, v3(Math.cos(rad(-8)), Math.sin(rad(-8)), 0), L.thigh)),
    },
    moments: { shoulder: Msh, elbow: Mel, armForce: sumF([upperW, foreW, onHand]) },
    balance,
    scene,
    forces: [{ at: hand, dir: unit3(onHand.f) }, { at: mirror(hand), dir: mirror(unit3(onHand.f)) }],
    parts: { hand, S, E },
    // Trunk held by the back unless a chest pad carries it; the hands hold the weight or the handle.
    ...(hold ? { holding: hold.filter((h) => h.id !== "lower-back") } : {}),
    info: [{ text: `Elbows ${Math.round(Math.abs(flareTop))}° out from the trunk (front view of the upper arm).` },
      ...(P.chestPad ? [{ text: "The pad carries the trunk, so the hips and lower back don't have to hold it (hip torque shown as zero)." }] : []),
      ...info],
  };
}

// ---------- pulling from overhead ----------

/**
 * Lat pulldown and pull-up (driver: pull, 0 = arms straight overhead, 100 = bar at the chest).
 * In the trunk's frame the hands move in a straight line from overhead (along the trunk, `gripHalf`
 * from the midline) to `touchFront` in front of and `touchUp` above the shoulder line.
 * - Pulldown (`hang` not set): seated, trunk leaning back `lean` degrees; each hand is pulled
 *   towards the pulley above with half the stack. The hip holds the trunk (per side).
 * - Pull-up (`hang: true`): the bar holds the body up; each hand gets half of body + added load,
 *   straight up. The body hangs still, so it leans until its centre of mass is under the bar.
 * Elbows "under the bar" (`elbowOut: "auto"`, closest to the pull's line) or at a set sideways
 * offset from the hands. Shoulder components in the trunk's frame: extension (about the
 * side-to-side axis), adduction (about the front-to-back axis) and rotation. Per arm.
 */
const pullChoice = new WeakMap(); // exercise → (set-up → the least-effort legs and swing at 11 positions)
export function pull3d(ex, v, x, { loadKg, bodyMassKg: kg, body, placement }) {
  const L = body.lengths, m = body.mass, c = body.com;
  const P = { elbowOut: "auto", lean: 0, touchUp: 0.05, ...v.params, ...placement };
  const reach = (L.upperArm + L.forearm) * 0.985;
  const hipY = 0.5; // pulldown seat height
  const armKg = (m.upperArm + m.forearmHand) * kg;
  const build = (lean, origin, swing, x) => {
    const up = v3(-Math.sin(lean), Math.cos(lean), 0), front = v3(Math.cos(lean), Math.sin(lean), 0);
    const pelvis = origin;
    const mid = add3(pelvis, up, L.trunk);
    // Shoulder blades (slider scapTravel, default 0): raised by half the travel with the arms
    // overhead at the start, pulled down by half at the end ("packing" the shoulders).
    const travel = P.scapTravel ?? 0;
    const S = add3(add3(mid, up, travel * (0.5 - x / 100)), Z, L.shoulderHalfWidth);
    const dz = P.gripHalf - L.shoulderHalfWidth;
    const start = add3(add3(add3(mid, up, travel / 2), Z, P.gripHalf), up, Math.sqrt(Math.max(0, reach * reach - dz * dz)));
    const end = add3(add3(add3(mid, Z, P.gripHalf), front, P.touchFront), up, P.touchUp);
    // Straight from overhead to the chest in the trunk's frame, bowed forward by `swing` (m) mid-pull:
    // the body swinging behind the bar, as hanging lifters do.
    const hand = add3(lerp3(start, end, x / 100), front, swing * Math.sin((Math.PI * x) / 100));
    return { up, front, pelvis, mid, S, start, end, hand };
  };
  // Hanging: the legs may come forward of the trunk by `pike` (radians; hip flexion with straight
  // legs). The body leans (about the hands) so the centre of mass hangs under the bar; bringing the
  // legs forward lets the trunk lean back, the shoulders sit behind the bar and the forearms stand
  // more upright, at the cost of the hip flexors holding the legs. P.pike = "auto" (default)
  // picks the least-effort pike over every joint, hip included (static optimisation).
  const legDir = (bb, pike) => add3(add3(v3(0, 0, 0), bb.up, -Math.cos(pike)), bb.front, Math.sin(pike));
  const legsKg = 2 * (m.thigh + m.shank + m.foot) * kg;
  const solve = (pike, swing = 0, at = x) => {
  let B, lean = rad(P.lean), F, pullDir, ok = true;
  if (P.hang) {
    // Lean (about the hands) so that the centre of mass is under the bar.
    F = ((kg + loadKg) * G) / 2;
    pullDir = UP;
    const comX = (bb) => {
      const legsAt = add3(bb.pelvis, legDir(bb, pike), 0.45 * (L.thigh + L.shank));
      const items = [[add3(bb.pelvis, bb.up, c.headTrunk * L.trunk), m.headTrunk * kg], [legsAt, legsKg],
        [lerp3(bb.S, bb.hand, 0.45), 2 * armKg], [bb.pelvis, loadKg]];
      return items.reduce((t, [p, k]) => t + p.x * k, 0) / items.reduce((t, [, k]) => t + k, 0) - bb.hand.x;
    };
    const sol = bisect((l) => comX(build(l, v3(0, 0, 0), swing, at)), rad(-40), rad(60));
    lean = sol.t; ok = sol.ok;
    const b0 = build(lean, v3(0, 0, 0), swing, at);
    B = build(lean, v3(-b0.hand.x, 2.25 - b0.hand.y, 0), swing, at); // hands on the bar: 2.25 m up, over the origin
  } else {
    F = (loadKg * G) / 2;
    B = build(lean, v3(0, hipY, 0), 0, at);
    const pulley = v3(B.start.x, B.start.y + 0.6, 0);
    // The cable pulls the bar's middle; the rigid bar passes that direction to each hand.
    pullDir = unit3(sub3(pulley, v3(B.hand.x, B.hand.y, 0)));
    B.pulley = pulley;
  }
  const { S, hand, up, front, pelvis } = B;
  const onHand = { at: hand, f: v3(pullDir.x * F, pullDir.y * F, pullDir.z * F) };
  const { E } = P.elbowOut === "auto"
    ? elbowNearestUnder(S, hand, L.upperArm, L.forearm, pullDir)
    : elbowUnderHand(S, hand, L.upperArm, L.forearm, P.elbowOut, neg3(front)); // elbows in front of the shoulder–hand line: no side flips
  const upperW = weight(lerp3(S, E, c.upperArm), m.upperArm * kg);
  const foreW = weight(lerp3(E, hand, c.forearmHand), m.forearmHand * kg);
  const Msh = moment3(S, [upperW, foreW, onHand]);
  const Mel = moment3(E, [foreW, onHand]);
  const dU = unit3(sub3(E, S)), dF = unit3(sub3(hand, E));
  const eFlex = unit3(cross3(dU, dF)), eSide = unit3(cross3(eFlex, dF));
  const elev = angleBetween3(dU, neg3(up));
  const line = { at: hand, dir: unit3(onHand.f) };
  const joints = {
    "shoulder-ext": { at: S, angle: elev, torque: dot3(Msh, Z), ...toLine(S, line.at, line.dir) },
    "shoulder-add": { at: S, angle: elev, torque: -dot3(Msh, front) },
    "shoulder-rotation": { at: S, angle: elev, torque: -dot3(Msh, dU) },
    elbow: { at: E, angle: angleBetween3(dU, dF), shoulderAngle: elev, torque: -dot3(Mel, eFlex), ...toLine(E, line.at, line.dir) },
    "elbow-side": { at: E, angle: angleBetween3(dU, dF), torque: dot3(Mel, eSide) },
  };
  const H = add3(pelvis, Z, L.hipHalfWidth);
  if (P.hang) {
    // One leg held forward of the trunk: its weight about the hip, held by the hip flexors (−).
    const legAt = add3(H, legDir(B, pike), 0.45 * (L.thigh + L.shank));
    const legW = (legsKg / 2) * G;
    const Mh = -legW * (legAt.x - H.x); // legs in front of the hip: − (the hip flexors hold them)
    joints.hip = { at: H, angle: deg(pike), torque: Mh };
  }
  if (!P.hang) {
    const trunkW = weight(add3(pelvis, up, c.headTrunk * L.trunk), (m.headTrunk * kg) / 2);
    const above = [trunkW, upperW, foreW, onHand];
    const Mh = moment3(v3(pelvis.x, pelvis.y, 0), above);
    const R = above.reduce((t, { f }) => add3(t, f), v3(0, 0, 0)), R2 = R.x * R.x + R.y * R.y;
    joints.hip = { at: H, angle: 90 + deg(Math.asin(-up.x)), torque: -Mh.z, momentArm: Math.abs(Mh.z) / Math.sqrt(R2), foot: v3(H.x + (Mh.z / R2) * R.y, H.y - (Mh.z / R2) * R.x, H.z) };
  }

  const scene = [];
  const head = add3(add3(pelvis, up, L.trunk), up, 0.22);
  if (P.hang) {
    const K = add3(H, legDir(B, pike), L.thigh), A = add3(K, legDir(B, pike), L.shank);
    scene.push(...legPrims(H, K, A, add3(A, front, -L.heel), add3(A, front, L.footFront)),
      L3(v3(hand.x, hand.y + 0.02, -0.7), v3(hand.x, hand.y + 0.02, 0.7), 0.035, "equipment"),
      L3(v3(hand.x, hand.y + 0.02, -0.7), v3(hand.x, 0, -0.7), 0.04, "equipment"), L3(v3(hand.x, hand.y + 0.02, 0.7), v3(hand.x, 0, 0.7), 0.04, "equipment"));
  } else {
    const K = add3(H, v3(1, 0, 0), L.thigh), A = add3(K, DOWN, L.shank - L.ankleHeight);
    scene.push({ kind: "poly", pts: [[-0.6, -0.6], [0.9, -0.6], [0.9, 0.6], [-0.6, 0.6]].map(([px, pz]) => v3(px, 0, pz)), cls: "floor3d" },
      ...legPrims(H, K, A, add3(v3(A.x, 0.01, A.z), v3(1, 0, 0), -L.heel), add3(v3(A.x, 0.01, A.z), v3(1, 0, 0), L.footFront)),
      { kind: "poly", pts: [[-0.2, -0.2], [0.25, -0.2], [0.25, 0.2], [-0.2, 0.2]].map(([px, pz]) => v3(px, hipY - 0.07, pz)), cls: "plate3d bench3d" },
      L3(v3(0, hipY - 0.07, 0), v3(0, 0, 0), 0.04, "equipment"), L3(v3(K.x - 0.05, K.y + 0.1, -0.25), v3(K.x - 0.05, K.y + 0.1, 0.25), 0.06, "equipment"),
      L3(v3(hand.x, hand.y, -P.gripHalf - 0.12), v3(hand.x, hand.y, P.gripHalf + 0.12), 0.03, "equipment"), L3(v3(hand.x, hand.y, 0), B.pulley, 0.008, "cable"),
      L3(B.pulley, v3(0.95, B.pulley.y, 0), 0.05, "equipment"), L3(v3(0.95, B.pulley.y, 0), v3(0.95, 0, 0), 0.06, "equipment"));
  }
  // The blades turn upwards with the arm overhead: the shoulder joint moves about 2.7° per degree of
  // the blade's turn as the arms come down (Braman et al. 2009), so the blade turns elevation ÷ 3.7.
  scene.push(...scapulaPrims(B.mid, up, front, 0, (P.scapTravel ?? 0) * (0.5 - x / 100), rad(elev / 3.7)));
  scene.push(L3(pelvis, add3(pelvis, up, L.trunk), 0.3, "body"), dot(head, 0.11, "body"), L3(mirror(S), S, 0.12, "body"),
    L3(S, E, 0.07, "body"), L3(E, hand, 0.06, "body"), L3(mirror(S), mirror(E), 0.07, "body back"), L3(mirror(E), mirror(hand), 0.06, "body back"),
    { kind: "line", a: B.start, b: B.end, w: 0.006, cls: "line-of-action" });
  return {
    joints,
    frames: {
      upperArm: { from: S, to: E, anterior: unit3(cross3(dU, eFlex)), lateral: unit3(cross3(dU, cross3(Z, dU))) },
      forearm: { from: E, to: hand, anterior: unit3(cross3(dF, eFlex)), lateral: unit3(cross3(dF, cross3(Z, dF))) },
      trunk: { from: pelvis, to: add3(pelvis, up, L.trunk), anterior: front, lateral: Z },
      thigh: sideFrame(H, P.hang ? add3(H, legDir(B, pike), L.thigh) : add3(H, v3(1, 0, 0), L.thigh)),
    },
    moments: { shoulder: Msh, elbow: Mel, armForce: sumF([upperW, foreW, onHand]) },
    // Each hand holds the bar or handle: half the body (pull-up) or of the cable's pull (pulldown).
    holding: [{ id: "grip", name: "Grip", kgPerHand: len3(onHand.f) / G, note: "The load each hand holds: the finger flexors hold it isometrically.",
      shape: () => gripShapes([{ side: 1, from: E, to: hand }, { side: -1, from: mirror(E), to: mirror(hand) }]) }],
    scene,
    forces: [{ at: hand, dir: unit3(onHand.f) }, { at: mirror(hand), dir: mirror(unit3(onHand.f)) }],
    parts: { hand, S, E, lean: deg(lean), F },
    info: [{ text: `Trunk leaning back ${Math.round(-deg(Math.asin(up.x)))}°${P.hang ? ` (so the centre of mass hangs under the bar), legs ${Math.round(deg(pike))}° forward of the trunk${(P.pike ?? "auto") === "auto" ? " (least effort)" : ""}` : ""}; upper arm raised ${Math.round(elev)}° from the side.` },
      ...(P.hang && swing > 0.005 ? [{ text: `The body swings ${Math.round(swing * 100)} cm behind the bar mid-pull${(P.swing ?? "auto") === "auto" ? " (least effort)" : ""}, keeping the forearms more upright.` }] : []),
      ...(ok ? [] : [{ warn: true, text: "No lean puts the centre of mass under the bar here." }])],
  };
  };
  if (!P.hang) return solve(0, 0);
  // Hanging: how far the legs come forward and how far the body swings behind the bar are the
  // lifter's choice; "auto" takes the least-effort pair.
  const autoPike = (P.pike ?? "auto") === "auto", autoSwing = (P.swing ?? "auto") === "auto";
  const pikes = (lo, hi, n) => (autoPike ? Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n) : [rad(+P.pike || 0)]);
  const swings = (lo, hi, n) => (autoSwing ? Array.from({ length: n + 1 }, (_, i) => lo + ((hi - lo) * i) / n) : [+P.swing || 0]);
  if (!autoPike && !autoSwing) return solve(rad(+P.pike || 0), +P.swing || 0);
  const leastEffortAt = (xi) => {
    let best = null;
    const tryAll = (ps, ss) => { for (const pk of ps) for (const sw of ss) { const c = effortCost(ex, solve(pk, sw, xi).joints, v); if (!best || c < best.c) best = { c, pk, sw }; } };
    tryAll(pikes(0, rad(60), 4), swings(0, 0.3, 4));
    tryAll(pikes(Math.max(0, best.pk - rad(10)), Math.min(rad(60), best.pk + rad(10)), 2), swings(Math.max(0, best.sw - 0.04), Math.min(0.3, best.sw + 0.04), 4));
    // Then steps around the best, halved until they are too small to see (0.3°, 1 mm).
    for (let dp = rad(5), ds = 0.02; dp > rad(0.3);) {
      const was = best.c;
      tryAll(autoPike ? [Math.max(0, best.pk - dp), Math.min(rad(60), best.pk + dp)] : [], [best.sw]);
      tryAll([best.pk], autoSwing ? [Math.max(0, best.sw - ds), Math.min(0.3, best.sw + ds)] : []);
      if (!(best.c < was)) { dp /= 2; ds /= 2; }
    }
    return [best.pk, best.sw];
  };
  // Found at 11 positions, once per set-up, and passed through smoothly in between: near the top two
  // postures cost the same, and picking the better one at every position made the body hop there.
  const key = JSON.stringify([v.id, v.params, placement, loadKg, kg, body.lengths, body.mass]);
  if (!pullChoice.has(ex)) pullChoice.set(ex, new Map());
  const memo = pullChoice.get(ex);
  if (!memo.has(key)) {
    if (memo.size >= 64) memo.clear(); // dragged sliders: keep the cache small
    memo.set(key, Array.from({ length: 11 }, (_, i) => leastEffortAt(i * 10)));
  }
  const nodes = memo.get(key), i = Math.max(0, Math.min(9, Math.floor(x / 10))), t = x / 10 - i;
  const [pk, sw] = [0, 1].map((n) => {
    const at = (k) => nodes[Math.max(0, Math.min(10, k))][n], a = at(i), b = at(i + 1), da = (b - at(i - 1)) / 2, db = (at(i + 2) - a) / 2;
    const y = a + t * (da + t * (3 * (b - a) - 2 * da - db + t * (2 * (a - b) + da + db))); // a smooth curve through the 11
    return Math.max(0, Math.min(n ? 0.3 : rad(60), y));
  });
  return solve(pk, sw);
}

// ---------- one-arm pull-up ----------

/**
 * One-arm pull-up / chin-up (driver: pull, 0 = hanging from one straight arm, 100 = hand at the
 * chest). Not half a pull-up: the whole body (and any belt load) hangs from the right hand, so the
 * body settles with its centre of mass under that hand; the solver finds the sideways tilt (the
 * top of the trunk tips away from the arm) and the lean that put it there.
 * - The hang: the arm straight up from the shoulder, plumb under the hand (hanging still).
 * - The top: the hand beside the shoulder at chest height, `reachIn` from it in the plane of the
 *   pull, which the trunk's turn sets (`turn`, degrees): 0 = facing the bar, the hand comes down
 *   beside the head towards the midline (the shoulder adducts, as in a wide pull-up); 90 = turned
 *   side-on, the hand comes down in front of the shoulder (the shoulder extends, as in a chin-up).
 * - `swing` (m): the hand path bowed forward mid-pull, the body swinging behind the bar.
 *   `turn` and `swing` "auto" = least effort (static optimisation): the lifter's free choice.
 * - `girdle`: "active" (shoulder blade pulled down, as skilled climbers hang) or "passive" (blade
 *   hanging up on the ligaments, as novices hang; Kozin et al. 2020). Both pulled down at the top.
 * - `legs`: "straight" (legs held in line with the trunk: the trunk's side-benders hold them) or
 *   "relaxed" (legs hanging plumb from the hips).
 * - `assist` (share of the body weight): the free hand holds the working wrist and pulls on it,
 *   taking that much off the working arm (the bar still holds everything through the right hand).
 * Joints: the working arm (shoulder and elbow components in the trunk's frame, as `pull3d`) and
 * the lower back's side-bend at L5/S1 (everything below it). Right arm analysed; the left side is
 * drawn from its own points and its muscles aren't shaded (`asymmetric`).
 */
const pullOneChoice = new WeakMap(); // exercise → (set-up → the whole pull's least-effort turn and swing)
export function pullOne3d(ex, v, x, opts) {
  const { loadKg, bodyMassKg: kg, body, placement } = opts;
  // The lifter's free choices, turn and swing, are kept through the whole pull (no twisting back
  // and forth mid-pull): "auto" = the pair with the least effort summed over the pull (11
  // positions; a hold: at the held position only), found once per set-up and cached; each
  // position is then solved with it.
  {
    const P0 = { turn: "auto", swing: "auto", ...v.params, ...placement };
    const autoT = P0.turn === "auto", autoS = P0.swing === "auto";
    if (autoT || autoS) {
      const key = JSON.stringify([v.id, v.params, placement, loadKg, kg, body.lengths, body.mass]);
      if (!pullOneChoice.has(ex)) pullOneChoice.set(ex, new Map());
      const memo = pullOneChoice.get(ex);
      if (!memo.has(key)) {
        if (memo.size >= 64) memo.clear(); // dragged sliders: keep the cache small
        const xs = v.hold ? [v.hold.angle] : Array.from({ length: 11 }, (_, i) => i * 10);
        const total = (d, sw) => xs.reduce((sum, xi) => {
          const r = pullOne3d(ex, v, xi, { ...opts, placement: { ...placement, turn: d, swing: sw } });
          return sum + effortCost(ex, r.joints, v);
        }, 0) + 1e-3 * ((90 - d) / 90) ** 2; // a tiny tie-break towards side-on
        let best = null;
        const at = (d, sw) => { const c = total(d, sw); if (!best || c < best.c) best = { c, d, sw }; return c; };
        for (const d of autoT ? [0, 15, 30, 45, 60, 75, 90] : [+P0.turn || 0]) for (const sw of autoS ? [0, 0.1, 0.2, 0.3] : [+P0.swing || 0]) at(d, sw);
        const golden = (f, lo, hi, n) => {
          const g = (Math.sqrt(5) - 1) / 2;
          let a = lo, b = hi, p = b - g * (b - a), q = a + g * (b - a), fp = f(p), fq = f(q);
          for (let i = 0; i < n; i++) {
            if (fp < fq) { b = q; q = p; fq = fp; p = b - g * (b - a); fp = f(p); } else { a = p; p = q; fp = fq; q = a + g * (b - a); fq = f(q); }
          }
        };
        for (let pass = 0; pass < 2; pass++) {
          if (autoT) { const sw = best.sw; golden((d) => at(d, sw), Math.max(0, best.d - 15), Math.min(90, best.d + 15), 10); }
          if (autoS) { const d = best.d; golden((sw) => at(d, sw), Math.max(0, best.sw - 0.1), Math.min(0.3, best.sw + 0.1), 8); }
        }
        memo.set(key, best);
      }
      const { d, sw } = memo.get(key);
      return pullOne3d(ex, v, x, { ...opts, placement: { ...placement, turn: d, swing: sw }, chosen: { turn: autoT, swing: autoS } });
    }
  }
  const L = body.lengths, m = body.mass, c = body.com, tp = body.trunkParts;
  const P = { turn: "auto", swing: "auto", girdle: "active", legs: "straight", assist: 0, reachIn: 0.12, touchUp: 0.05, ...v.params, ...placement };
  const legLen = L.thigh + L.shank;
  const armKg = (m.upperArm + m.forearmHand) * kg, legsKg = 2 * (m.thigh + m.shank + m.foot) * kg;
  const W = (kg + loadKg) * G, assist = Math.max(0, Math.min(0.9, +P.assist || 0)) * kg * G;
  const t = x / 100;
  const lift = (P.girdle === "passive" ? 0.04 : -0.01) * (1 - t) - 0.01 * t; // shoulder blade: + = up towards the ear
  const frame = (turn, tilt, lean) => {
    const f1 = v3(Math.cos(turn), 0, Math.sin(turn)), s1 = v3(-Math.sin(turn), 0, Math.cos(turn)); // turned towards the arm (+z)
    const u2 = add3(add3(v3(0, 0, 0), UP, Math.cos(tilt)), s1, -Math.sin(tilt)); // the top tipped away from the arm
    const side = add3(add3(v3(0, 0, 0), s1, Math.cos(tilt)), UP, Math.sin(tilt));
    const up = add3(add3(v3(0, 0, 0), u2, Math.cos(lean)), f1, -Math.sin(lean)); // leaning back
    const front = add3(add3(v3(0, 0, 0), f1, Math.cos(lean)), u2, Math.sin(lean));
    return { up, front, side };
  };
  const build = (turn, swing, tilt, lean, O = v3(0, 0, 0)) => {
    const { up, front, side } = frame(turn, tilt, lean);
    const mid = add3(O, up, L.trunk);
    const S = add3(add3(mid, side, L.shoulderHalfWidth), up, lift), SL = add3(mid, side, -L.shoulderHalfWidth);
    const start = add3(S, UP, (L.upperArm + L.forearm) * 0.998); // hanging still: the arm straight, plumb under the hand
    const plane = add3(add3(v3(0, 0, 0), front, Math.sin(turn)), side, -Math.cos(turn));
    const end = add3(add3(add3(mid, side, L.shoulderHalfWidth), up, P.touchUp), plane, P.reachIn);
    const hand = add3(lerp3(start, end, t), front, swing * Math.sin(Math.PI * t));
    const hips = [add3(O, side, L.hipHalfWidth), add3(O, side, -L.hipHalfWidth)];
    const legDir = P.legs === "relaxed" ? DOWN : neg3(up);
    const legs = hips.map((H) => ({ H, K: add3(H, legDir, L.thigh), A: add3(H, legDir, legLen) }));
    // The free arm: hanging plumb from its shoulder, or reaching to the working wrist (assisted).
    const wrist = add3(hand, unit3(sub3(S, hand)), 0.06);
    const freeHand = assist > 0 ? wrist : add3(SL, DOWN, L.upperArm + L.forearm);
    const freeElbow = assist > 0 ? placeMid(SL, freeHand, L.upperArm, L.forearm, add3(front, DOWN, 0.5)) : add3(SL, DOWN, L.upperArm);
    return { up, front, side, O, mid, S, SL, start, end, hand, hips, legs, legDir, wrist, freeHand, freeElbow };
  };
  const items = (B) => [
    [add3(B.O, B.up, 0.04), tp.lowerTrunk * kg], [add3(B.O, B.up, (m.headTrunk * c.headTrunk * L.trunk - tp.lowerTrunk * 0.04) / (m.headTrunk - tp.lowerTrunk)), (m.headTrunk - tp.lowerTrunk) * kg],
    ...B.legs.map(({ H }) => [add3(H, B.legDir, 0.45 * legLen), legsKg / 2]),
    [lerp3(B.S, B.hand, 0.45), armKg], [lerp3(B.SL, B.freeHand, 0.45), armKg], [B.O, loadKg],
  ];
  const com = (B) => { const it = items(B), M = it.reduce((s, [, k]) => s + k, 0); return it.reduce((s, [p, k]) => add3(s, p, k / M), v3(0, 0, 0)); };
  // Hanging still: the centre of mass straight under the hand. Tilt for the sideways offset, lean
  // for the front–back one (each by bisection, the tilt inside the lean).
  // Newton steps on (tilt, lean) with a numerical Jacobian (a few builds, smooth in the inputs);
  // nested bisection as the fallback where Newton doesn't settle.
  const settle = (turn, swing) => {
    const sideOf = v3(-Math.sin(turn), 0, Math.cos(turn)), ahead = v3(Math.cos(turn), 0, Math.sin(turn));
    const err = (q, l) => { const B = build(turn, swing, q, l), d = sub3(com(B), B.hand); return [dot3(d, sideOf), dot3(d, ahead)]; };
    let q = rad(20), l = rad(15), ok = false;
    for (let it = 0; it < 12; it++) {
      const e = err(q, l);
      if (Math.abs(e[0]) + Math.abs(e[1]) < 1e-7) { ok = true; break; }
      const h = 1e-4, eq = err(q + h, l), el = err(q, l + h);
      const j11 = (eq[0] - e[0]) / h, j12 = (el[0] - e[0]) / h, j21 = (eq[1] - e[1]) / h, j22 = (el[1] - e[1]) / h, det = j11 * j22 - j12 * j21;
      if (!Number.isFinite(det) || Math.abs(det) < 1e-9) break;
      const dq = (j22 * e[0] - j12 * e[1]) / det, dl = (j11 * e[1] - j21 * e[0]) / det;
      const k = Math.min(1, 0.3 / Math.max(Math.abs(dq), Math.abs(dl))); // at most ~17° a step
      q -= k * dq; l -= k * dl;
    }
    ok = ok && q > rad(-30) && q < rad(60) && l > rad(-40) && l < rad(60);
    if (!ok) {
      const tiltFor = (lean) => bisect((tl0) => err(tl0, lean)[0], rad(-30), rad(60), 24);
      const lb = bisect((ln) => err(tiltFor(ln).t, ln)[1], rad(-40), rad(60), 24), tl = tiltFor(lb.t);
      q = tl.t; l = lb.t; ok = lb.ok && tl.ok;
    }
    const B0 = build(turn, swing, q, l);
    const B = build(turn, swing, q, l, v3(-B0.hand.x, 2.25 - B0.hand.y, -B0.hand.z)); // the hand on the bar at 2.25 m, over the origin
    return { B, tilt: q, lean: l, ok };
  };
  const solveAt = (turn, swing) => {
    const { B, tilt, lean, ok } = settle(turn, swing);
    const { S, hand, up, front, side } = B;
    const onHand = { at: hand, f: v3(0, W - assist, 0) }; // the bar's push less the free hand's pull on the wrist
    // Hanging plumb, every direction of the small bend is as near the bar's line: take the one the pull starts with.
    const go = sub3(B.end, B.start), plumb = Math.hypot(S.x - hand.x, S.z - hand.z) < 5e-4;
    const { E: near } = elbowNearestUnder(plumb ? add3(S, unit3(v3(go.x, 0, go.z)), -2e-3) : S, hand, L.upperArm, L.forearm, UP);
    const E = plumb ? placeMid(S, hand, L.upperArm, L.forearm, sub3(near, S)) : near;
    const upperW = weight(lerp3(S, E, c.upperArm), m.upperArm * kg), foreW = weight(lerp3(E, hand, c.forearmHand), m.forearmHand * kg);
    const Msh = moment3(S, [upperW, foreW, onHand]), Mel = moment3(E, [foreW, onHand]);
    const dU = unit3(sub3(E, S)), dF = unit3(sub3(hand, E));
    const eFlex = unit3(cross3(dU, dF)), eSide = unit3(cross3(eFlex, dF));
    const elev = angleBetween3(dU, neg3(up));
    // Lower back: everything below L5/S1 (pelvis, legs, belt load) about it; the side-bend part is
    // about the trunk's front axis, + = the side-benders on the arm's side hold the legs towards it.
    const l5 = add3(B.O, up, tp.l5s1);
    const below = [weight(add3(B.O, up, 0.04), tp.lowerTrunk * kg), ...B.legs.map(({ H }) => weight(add3(H, B.legDir, 0.45 * legLen), legsKg / 2)), ...(loadKg > 0 ? [weight(B.O, loadKg)] : [])];
    const Ml5 = moment3(l5, below);
    const joints = {
      "shoulder-ext": { at: S, angle: elev, torque: dot3(Msh, side), ...toLine(S, hand, UP) },
      "shoulder-add": { at: S, angle: elev, torque: -dot3(Msh, front) },
      "shoulder-rotation": { at: S, angle: elev, torque: -dot3(Msh, dU) },
      elbow: { at: E, angle: angleBetween3(dU, dF), shoulderAngle: elev, torque: -dot3(Mel, eFlex), ...toLine(E, hand, UP) },
      "elbow-side": { at: E, angle: angleBetween3(dU, dF), torque: dot3(Mel, eSide) },
      "lumbar-side": { at: l5, angle: 0, torque: dot3(Ml5, front), noDraw: true },
    };
    return { B, tilt, lean, ok, E, joints, Msh, Mel, onHand, upperW, foreW, dU, eFlex, elev, turn, swing };
  };
  // Turn and swing are set here (the caller's choice, or the whole pull's least effort above).
  const autoTurn = Boolean(opts.chosen?.turn), autoSwing = Boolean(opts.chosen?.swing);
  const best = { d: +P.turn || 0, sw: +P.swing || 0 };
  best.s = solveAt(rad(best.d), best.sw);
  const R = best.s, turnDeg = best.d;
  const { B, tilt, lean, ok, E, joints, Msh, Mel, onHand, upperW, foreW, dU, eFlex, elev, swing } = R;
  const { S, SL, hand, up, front, side, O } = B;

  const head = add3(add3(O, up, L.trunk), up, 0.22);
  const scene = [L3(v3(hand.x, hand.y + 0.02, -0.7), v3(hand.x, hand.y + 0.02, 0.7), 0.035, "equipment"),
    L3(v3(hand.x, hand.y + 0.02, -0.7), v3(hand.x, 0, -0.7), 0.04, "equipment"), L3(v3(hand.x, hand.y + 0.02, 0.7), v3(hand.x, 0, 0.7), 0.04, "equipment")];
  B.legs.forEach(({ H, K, A }, i) => {
    const cls = i ? "body back" : "body";
    scene.push(L3(H, K, 0.14, cls), L3(K, A, 0.1, cls), L3(add3(A, front, -L.heel), add3(A, front, L.footFront), 0.06, cls));
  });
  scene.push(L3(B.hips[0], B.hips[1], 0.16, "body"), L3(O, add3(O, up, L.trunk), 0.3, "body"), dot(head, 0.11, "body"), L3(SL, S, 0.12, "body"),
    L3(S, E, 0.07, "body"), L3(E, hand, 0.06, "body"), L3(SL, B.freeElbow, 0.07, "body back"), L3(B.freeElbow, B.freeHand, 0.06, "body back"),
    { kind: "line", a: B.start, b: B.end, w: 0.006, cls: "line-of-action" });
  const grip = { id: "grip", name: "Grip (one hand)", kgPerHand: W / G, note: "The working hand holds the whole body (and any belt load) on the bar; with help, the free hand pulls down on its wrist, so the grip still holds it all.",
    shape: () => gripShapes([{ side: 1, from: E, to: hand }]) };
  // The working shoulder blade carries the whole hanging load from the arm to the trunk.
  const blade = { id: "shoulder-blades", name: "Shoulder blade (working side)", kgPerSide: len3(add3(add3(onHand.f, upperW.f), foreW.f)) / G,
    note: P.girdle === "passive" ? "Hanging with the shoulder blade up (passive): the ligaments and capsule round the shoulder carry much of the pull, as novices hang (Kozin et al. 2020); the model can't split ligament from muscle." : "Shoulder blade held down (active): the lower trapezius and lats hold it against the pull, as skilled climbers hang (Kozin et al. 2020).",
    ...(P.girdle === "passive" ? {} : { shape: () => [backShapes({ S: add3(O, up, L.trunk), mid: add3(O, up, L.trunk / 2), hips: O, up, post: neg3(front), right: side }).lowerTrap(1)] }) };
  const tiltDeg = deg(tilt), leanDeg = deg(lean);
  const dF = unit3(sub3(hand, E));
  return {
    joints,
    asymmetric: true,
    frames: {
      upperArm: { from: S, to: E, anterior: unit3(cross3(dU, eFlex)), lateral: unit3(cross3(dU, cross3(side, dU))) },
      forearm: { from: E, to: hand, anterior: unit3(cross3(dF, eFlex)), lateral: unit3(cross3(dF, cross3(side, dF))) },
      trunk: { from: O, to: add3(O, up, L.trunk), anterior: front, lateral: side },
      thigh: { from: B.legs[0].H, to: B.legs[0].K, anterior: front, lateral: side },
    },
    moments: { shoulder: Msh, elbow: Mel, armForce: sumF([upperW, foreW, onHand]) },
    holding: [grip, blade],
    scene,
    forces: [{ at: hand, dir: UP }],
    parts: { hand, S, E, lean: leanDeg, tilt: tiltDeg, turn: turnDeg, swing, F: W - assist },
    check: { com: com(B), hand, weight: W },
    info: [{ text: `Trunk turned ${Math.round(turnDeg)}° towards the arm${autoTurn ? " (kept through the pull: least effort over it)" : ""}, tipped ${Math.round(Math.abs(tiltDeg))}° ${tiltDeg >= 0 ? "away from" : "towards"} it and leaning ${leanDeg >= 0 ? "back" : "forward"} ${Math.round(Math.abs(leanDeg))}°, so the centre of mass hangs under the hand; upper arm raised ${Math.round(elev)}° from the side.` },
      ...(swing > 0.005 ? [{ text: `The body swings ${Math.round(swing * 100)} cm behind the bar mid-pull${autoSwing ? " (least effort over the pull)" : ""}, keeping the forearm more upright.` }] : []),
      ...(assist > 0 ? [{ text: `The free hand pulls on the wrist with ${Math.round(assist / G)} kg, which the working arm doesn't lift.` }] : []),
      ...(ok ? [] : [{ warn: true, text: "No tilt and lean put the centre of mass under the hand here." }])],
  };
}
