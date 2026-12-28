// 3D figure for a single-joint exercise: the 2D chain (physics.js) placed in its plane on a 3D
// body, so the plane of the movement shows (front raise vs lateral raise, a fly lying vs standing,
// toes in or out). Display only: the statics stay 2D.
//
// exercise.figure3d = { kind: "chain", base: "shoulder" | "knee", plane: "frontal" | "sagittal" |
//   "transverse", both: true (the other limb mirrors the working one), start: "3d" | "2d",
//   yawKey: placement key that turns the plane about the vertical (degrees, + = outwards),
//   cam: { yaw, pitch } the camera to start with }.
// A muscle drawn by `points` (fixed to the trunk) may set `draw.z3d` [z of its first point, z of
// its second] (right side, metres from the midline), so a trapezius runs in towards the neck, and
// `draw.x3d` (metres forward, + / back, −) to lie on the back or the chest.
// A variant may set `oneSided: true` (the other limb rests) or `yaw3d` (degrees).
// The 2D frame's x and y axes are mapped onto the plane at the base joint of a standing body
// (world: x forward, y up, z to the right, as in multijoint3d.js); then the scene is turned so the
// variant's gravity points down (lying, inclined), and stood on the floor.

import { v3, add3, sub3, dot3, cross3, len3, unit3, mirror, HIP_BAR } from "./multijoint3d.js";
import { gravityOf } from "./physics.js";
import { ARM_MAP, proSupOf } from "./armmodel.js";
import { FORCE_WORD } from "./figure.js";
import { stripRadii } from "./body3d.js";
import { backShapes } from "./holdshapes.js";

const rad = (d) => (d * Math.PI) / 180;
const lerp3 = (a, b, t) => add3(a, sub3(b, a), t);

/** Rotation turning unit vector a onto unit vector b (Rodrigues), as a function of points. */
function turnOnto(a, b, flipAxis) {
  const c = dot3(a, b);
  let axis = cross3(a, b);
  const s = len3(axis);
  if (s < 1e-9) {
    if (c > 0) return (p) => p;
    axis = flipAxis; // opposite: half a turn about an axis normal to both
  }
  const k = unit3(axis), ang = s < 1e-9 ? Math.PI : Math.atan2(s, c);
  const cos = Math.cos(ang), sin = Math.sin(ang);
  return (p) => add3(add3(v3(p.x * cos, p.y * cos, p.z * cos), cross3(k, p), sin), k, dot3(k, p) * (1 - cos));
}

/** Plane axes (world) for the 2D frame's x and y: frontal (x out to the right side, y up), sagittal (x forward, y up), transverse (x out to the side, y forward). */
export function planeAxes(plane, yawDeg = 0) {
  const c = Math.cos(rad(yawDeg)), s = Math.sin(rad(yawDeg));
  if (plane === "sagittal") return { ex: v3(c, 0, s), ey: v3(0, 1, 0) }; // + yaw: toes / hand turned out
  if (plane === "transverse") return { ex: v3(s, 0, c), ey: v3(c, 0, -s) };
  return { ex: v3(s, 0, c), ey: v3(0, 1, 0) }; // frontal; + yaw: the plane turned forwards (scapular plane)
}

/**
 * The hand and what it holds, for a variant's grip3d: "supinated" (palm forward / up, handle across
 * the body), "pronated" (palm back / down) or "neutral" (hammer: palm facing in, handle in the
 * plane of the curl). The palm is drawn on the side it faces; a barbell spans both hands.
 */
function grip(variant, chain, t2, m2, both, { line, dot, dir2, Z, type, angleSense }) {
  const l = Math.hypot(t2.x - m2.x, t2.y - m2.y) || 1;
  const u = { x: (t2.x - m2.x) / l, y: (t2.y - m2.y) / l };
  // The forearm's front (flexor) side: the way it turns when the elbow bends.
  const front = unit3(dir2({ x: -u.y * angleSense, y: u.x * angleSense }));
  const g = variant.grip3d;
  const palm = g === "supinated" ? front : g === "pronated" ? v3(-front.x, -front.y, -front.z) : v3(0, 0, -1);
  const handle = g === "neutral" ? front : Z;
  const bar = /Barbell|EZ/.test(variant.equipment ?? "") && type === "gravity";
  for (const [tip, s] of both ? [[chain[2], 1], [mirror(chain[2]), -1]] : [[chain[2], 1]]) {
    const pm = v3(palm.x, palm.y, palm.z * s), h = v3(handle.x, handle.y, handle.z * s);
    // Palm: a short plate beside the handle on the palm side, along the handle.
    const c = add3(tip, pm, 0.03);
    line(add3(c, h, -0.045), add3(c, h, 0.045), 0.03, "body");
    if (!bar && type === "gravity") {
      line(add3(tip, h, -0.09), add3(tip, h, 0.09), 0.025, "equipment");
      dot(add3(tip, h, -0.1), 0.045, "weight");
      dot(add3(tip, h, 0.1), 0.045, "weight");
    }
  }
  if (bar) {
    const t = chain[2];
    line(v3(t.x, t.y, 0.55), v3(t.x, t.y, -0.55), 0.03, "equipment");
    for (const z of [0.5, -0.5]) dot(v3(t.x, t.y, z), 0.11, "weight");
  }
}

/** Everything to draw (scene3d's input) for one analyze() result. */
export function chainScene3d(ex, variant, result, { activation = [], pulley, body } = {}) {
  const F = ex.figure3d;
  const L = body?.lengths ?? { shank: 0.43, thigh: 0.43, trunk: 0.52, upperArm: 0.3, forearm: 0.33, hipHalfWidth: 0.09, shoulderHalfWidth: 0.19, footFront: 0.14, heel: 0.06 };
  const yaw = Number(variant.yaw3d ?? (F.yawKey ? result.placement?.[F.yawKey] ?? variant.params?.[F.yawKey] ?? 0 : 0));
  const { ex: X, ey: Y } = planeAxes(F.plane, yaw);
  const seated = /seated/.test(variant.posture ?? "");
  // Chest on an incline bench: the legs are drawn after the turn, standing on the floor.
  const incline = variant.posture === "incline" || Boolean(variant.outOfPlane);
  const flat = variant.posture === "supine" && F.base === "shoulder"; // on the back on a bench: the legs likewise
  // Body points relative to the base joint (right side).
  // Toes turned in (calf raise): the feet stand further apart so the toes don't meet.
  const toesIn = F.base === "knee" && yaw < 0 ? Math.sin(rad(-yaw)) * (L.footFront + 0.04) : 0;
  const base = F.base === "knee" ? v3(0, 0, L.hipHalfWidth + toesIn) : F.base === "hip" ? v3(0, 0, L.hipHalfWidth) : v3(0, 0, L.shoulderHalfWidth);
  const map2 = (p) => add3(add3(base, X, p.x), Y, p.y);
  const dir2 = (d) => add3(add3(v3(0, 0, 0), X, d.x), Y, d.y);
  const { base: b2, mid: m2, tip: t2 } = result.pose;
  const chain = [b2, m2, t2].map(map2);
  // An elbow bent out of the plane (lateral raise, physics.js "outOfPlane"): the statics see the
  // forearm foreshortened; drawn, it swings forward by length × sin(bend).
  const out = result.bendOutOfPlane ? add3(v3(0, 0, 0), cross3(Y, X), ex.segments.distal * Math.sin(rad(result.bend))) : v3(0, 0, 0);
  chain[2] = add3(chain[2], out);
  const atTip = (p) => Math.hypot(p.x - t2.x, p.y - t2.y) < 1e-9;
  const both = F.both && !variant.oneSided;
  const lines = [];
  const line = (a, b, w, cls, extra) => lines.push({ kind: "line", a, b, w, cls, ...extra });
  const dot = (c, r, cls, extra) => lines.push({ kind: "dot", c, r, cls, ...extra });

  // A dumbbell: handle along h, a plate stack at each end.
  const dumbbell = (c, h) => {
    line(add3(c, h, -0.1), add3(c, h, 0.1), 0.026, "mq-weight-line");
    for (const s of [1, -1]) line(add3(c, h, s * 0.055), add3(c, h, s * 0.1), 0.085, "mq-weight-line");
  };

  // The still body. Arms: shoulder at the base; legs: knee at the base. Each piece belongs to a
  // part (view3d.js draws a part's outline round the whole part, not round each piece).
  const knee = F.base === "knee";
  const hipBase = F.base === "hip";
  const machine = /Machine|Smith/.test(variant.equipment ?? "");
  let S, P, legHip = null, toeDir = null; // the working leg's hip and toes (leg model frames, below)
  const arm = (sh, hand, s, pole) => line(sh, hand, 0.065, s > 0 ? "body arm" : "body arm back", { part: s > 0 ? "armR" : "armL", pole });
  if (hipBase) {
    // The hip at the base (leg extension, leg curl, kickback): the trunk above it in the exercise's
    // frame, the other leg and the arms by posture; the whole scene is turned by gravity below.
    const posture = variant.posture ?? "standing";
    P = v3(0, 0, 0);
    S = v3(0, L.trunk, 0);
    const lHip = v3(0, 0, -L.hipHalfWidth), o = { part: "legL" };
    // The other leg: thigh forward when seated or kneeling on all fours, else straight on.
    const lKnee = add3(lHip, posture === "seated" || posture === "quadruped" ? v3(L.thigh, 0, 0) : v3(0, -L.thigh, 0));
    const lAnkle = add3(lKnee, v3(0, -L.shank, 0));
    if (!both) {
      line(lHip, lKnee, 0.14, "body back", o);
      line(lKnee, lAnkle, 0.1, "body back", o);
    }
    // Arms: hanging by the sides (standing, seated), towards the floor (on all fours), past the head
    // holding the handles (lying face down).
    const reach = L.upperArm + L.forearm, hold = posture === "standing", RAIL = { x: 0.42, y: 0.22 };
    const hand = (s) => posture === "quadruped" ? v3(reach, L.trunk, s * L.shoulderHalfWidth) : posture === "prone" ? v3(0.05, L.trunk + reach * 0.85, s * (L.shoulderHalfWidth + 0.03)) : v3(0, L.trunk - reach, s * (L.shoulderHalfWidth + 0.06));
    for (const s of [1, -1]) arm(v3(0, L.trunk, s * L.shoulderHalfWidth), hold ? v3(RAIL.x, RAIL.y, s * 0.2) : hand(s), s);
    if (hold) { // a rail in front to steady oneself on, on two posts
      line(v3(RAIL.x, RAIL.y, -0.32), v3(RAIL.x, RAIL.y, 0.32), 0.03, "equipment");
      for (const s of [1, -1]) line(v3(RAIL.x, RAIL.y, s * 0.32), v3(RAIL.x, -L.thigh - L.shank - 0.08, s * 0.32), 0.03, "equipment");
    }
    if (posture === "seated") {
      lines.push({ kind: "poly", pts: [[-0.12, -0.3], [L.thigh * 0.8, -0.3], [L.thigh * 0.8, 0.3], [-0.12, 0.3]].map(([x, z]) => v3(x, -0.1, z)), cls: "plate3d bench3d" });
      lines.push({ kind: "poly", pts: [v3(-0.12, -0.08, -0.25), v3(-0.12, L.trunk * 0.9, -0.25), v3(-0.12, L.trunk * 0.9, 0.25), v3(-0.12, -0.08, 0.25)], cls: "plate3d bench3d" }); // backrest
      for (const z of [0.2, -0.2]) { line(v3(-0.1, -0.125, z), v3(L.thigh * 0.78, -0.125, z), 0.05, "pad"); line(v3(-0.145, -0.05, z), v3(-0.145, L.trunk * 0.88, z), 0.05, "pad"); } // the cushions
      line(v3(0.1, -0.15, 0), v3(0.1, -L.shank - 0.08, 0), 0.05, "equipment"); // the seat's post
    }
  } else if (knee) {
    const hip = seated ? v3(-L.thigh, 0, L.hipHalfWidth) : v3(0, L.thigh, L.hipHalfWidth);
    legHip = hip;
    P = v3(hip.x, hip.y, 0);
    S = add3(P, v3(0, L.trunk, 0));
    line(hip, chain[0], 0.14, "body", { part: "legR" });
    const lKnee = mirror(chain[0]);
    line(mirror(hip), lKnee, 0.14, "body back", { part: "legL" });
    if (!both) {
      // The other foot lifted behind the working leg.
      const lAnkle = add3(lKnee, v3(-0.3, -0.3, 0));
      line(lKnee, lAnkle, 0.1, "body back", { part: "legL" });
      line(lAnkle, add3(lAnkle, v3(0.09, -0.17, 0)), 0.07, "body back", { part: "legL" });
    }
    if (seated) {
      // Seat under the thighs, pad across the knees, hands on the pad.
      const pad = (z) => v3(-0.06, 0.11, z);
      line(pad(-0.3), pad(0.3), 0.06, "pad");
      for (const [y, h] of [[0.155, 0.2], [0.185, 0.2], [0.21, 0.15]]) line(v3(-0.06, y, -h), v3(-0.06, y, h), 0.024, "mq-weight-line"); // the plates resting on it
      for (const s of [1, -1]) arm(v3(S.x, S.y, s * L.shoulderHalfWidth), pad(s * 0.24), s);
      lines.push({ kind: "poly", pts: [[-L.thigh - 0.12, -0.25], [-0.15, -0.25], [-0.15, 0.25], [-L.thigh - 0.12, 0.25]].map(([x, z]) => v3(x, -0.09, z)), cls: "plate3d bench3d" });
    } else {
      for (const s of [1, -1]) arm(v3(S.x, S.y, s * L.shoulderHalfWidth), machine ? v3(S.x + 0.05, S.y + 0.07, s * 0.27) : v3(S.x, S.y - L.upperArm - L.forearm, s * (L.shoulderHalfWidth + 0.04)), s, v3(0.7, -1, 0)); // on the machine: holding the shoulder pads
      if (machine) line(v3(S.x, S.y + 0.06, -0.3), v3(S.x, S.y + 0.06, 0.3), 0.07, "pad");
      else dumbbell(v3(S.x, S.y - L.upperArm - L.forearm - 0.02, L.shoulderHalfWidth + 0.04), v3(1, 0, 0));
    }
  } else {
    S = v3(0, 0, 0);
    P = v3(0, -L.trunk, 0);
    for (const s of incline || flat ? [] : [1, -1]) {
      const hip = v3(P.x, P.y, s * L.hipHalfWidth);
      const kn = seated ? add3(hip, v3(L.thigh, 0, 0)) : add3(hip, v3(0, -L.thigh, 0));
      const ankle = add3(kn, v3(0, -L.shank, 0));
      const o = { part: s > 0 ? "legR" : "legL" }, cls = s > 0 ? "body" : "body back";
      line(hip, kn, 0.14, cls, o);
      line(kn, ankle, 0.1, cls, o);
      line(add3(ankle, v3(-L.heel, -0.06, 0)), add3(ankle, v3(L.footFront, -0.06, 0)), 0.06, cls, o);
    }
    if (seated) {
      // The machine's seat, on a post, and its backrest.
      lines.push({ kind: "poly", pts: [[-0.14, -0.2], [0.3, -0.2], [0.3, 0.2], [-0.14, 0.2]].map(([x, z]) => v3(x, P.y - 0.09, z)), cls: "plate3d bench3d" });
      lines.push({ kind: "poly", pts: [[P.y - 0.05, -0.16], [0.08, -0.16], [0.08, 0.16], [P.y - 0.05, 0.16]].map(([y, z]) => v3(-0.15, y, z)), cls: "plate3d bench3d" });
      line(v3(0.02, P.y - 0.09, 0), v3(0.02, P.y - L.shank - 0.08, 0), 0.05, "equipment");
    }
    const lSh = v3(0, 0, -L.shoulderHalfWidth);
    if (!both) arm(lSh, add3(lSh, v3(0, -L.upperArm - L.forearm, 0)), -1);
  }
  const torso = { part: "torso" };
  const hb = L.hipHalfWidth * HIP_BAR; // inside the trunk's outline, as in the 3D lifts
  line(add3(P, v3(0, 0, -hb)), add3(P, v3(0, 0, hb)), 0.16, "body", torso);
  line(P, S, 0.3, "body", torso);
  line(add3(S, v3(0, 0, -L.shoulderHalfWidth)), add3(S, v3(0, 0, L.shoulderHalfWidth)), 0.1, "body", torso);
  dot(add3(S, v3(0, 0.2, 0)), 0.11, "body", torso);

  // The working limb (and its mirror image), joints, muscles. A working leg joins its thigh's part.
  // A foot (knee at the base) is filled out round the ankle→ball line: ankle to heel, and the sole
  // from the heel past the ball to the toe tips, all turned with the ankle; the ankle→ball line
  // alone points 30° down with the foot flat, so it looked flat with the heel dropped.
  let foot = null;
  if (knee) {
    const SOLE = 0.08, TOES = 0.05; // ball and heel below the ankle joint (segments.distal's note); toes past the ball
    const turn = Math.atan2(t2.y - m2.y, t2.x - m2.x) - Math.atan2(-SOLE, L.footFront);
    const c = Math.cos(turn), s = Math.sin(turn);
    const off = sub3(chain[2], map2(t2)); // as the tip (out of plane)
    const at = (x, y) => add3(map2({ x: m2.x + x * c - y * s, y: m2.y + x * s + y * c }), off);
    // The toes bend at the ball: flat on the step when up on the toes, else along the sole.
    const toe = s < 0 ? add3(chain[2], X, TOES) : at(L.footFront + TOES, -SOLE + 0.01);
    foot = { heel: at(-L.heel, -SOLE + 0.02), toe };
  }
  // `seg`: which body piece each line is, for its contours (body3d.js); "inner" lies inside another.
  const [seg1, seg2] = knee ? ["shank", "inner"] : hipBase ? ["thigh", "shank"] : ["upperArm", "forearm"];
  const limb = (pts, ft, cls, part) => {
    line(pts[0], pts[1], 0.075, cls, { bone: true, part, seg: seg1 });
    line(pts[1], pts[2], knee ? 0.07 : 0.06, cls, { bone: true, part, seg: seg2 });
    if (ft) {
      line(pts[1], ft.heel, 0.07, cls, { part, seg: "inner" });
      line(ft.heel, pts[2], 0.06, cls, { part, seg: "foot" });
      line(pts[2], ft.toe, 0.045, cls, { part, seg: "toes" });
    }
  };
  limb(chain, foot, "body", knee || hipBase ? "legR" : "limbR");
  if (both) limb(chain.map(mirror), foot && { heel: mirror(foot.heel), toe: mirror(foot.toe) }, "body back", knee || hipBase ? "legL" : "limbL");
  if (hipBase) {
    // The working foot: across the shin's front (toes forward with the shin hanging down).
    const l = Math.hypot(t2.x - m2.x, t2.y - m2.y) || 1, u = { x: (t2.x - m2.x) / l, y: (t2.y - m2.y) / l }, n = { x: -u.y, y: u.x };
    const at = (k) => add3(chain[2], dir2({ x: n.x * k + u.x * 0.04, y: n.y * k + u.y * 0.04 }));
    toeDir = dir2(n);
    line(at(-0.05), at(0.14), 0.06, "body", { part: "legR" });
    if (both) line(mirror(at(-0.05)), mirror(at(0.14)), 0.06, "body back", { part: "legL" });
  }
  const act = Object.fromEntries(activation.map((m) => [m.id, m.value ?? 0]));
  const segs = { proximal: [b2, m2], distal: [m2, t2] };
  // Muscles the leg model draws along their paths (`legModel.map`, js/legmodel.js via view3d.js)
  // are left out here.
  // Only when this figure gives the leg model its frames (a hip- or knee-based chain, below), else
  // these muscles would be drawn by neither.
  const legReady = (hipBase && toeDir) || (knee && legHip && foot);
  // The arm model (`armModel`, js/armmodel.js): shoulder at the base.
  const armReady = Boolean(ex.armModel?.geometry) && !knee && !hipBase;
  const modelled = new Set([...(ex.legModel?.geometry && legReady ? Object.keys(ex.legModel.map ?? {}) : []),
    ...(armReady ? Object.keys({ ...ARM_MAP, ...ex.armModel.map }) : [])]);
  // The shoulder blade's muscles lie on the trunk's skin, as in the big lifts (holdshapes.js).
  const back = hipBase || knee ? null : backShapes({ S, mid: lerp3(S, P, 0.5), hips: P, up: v3(0, 1, 0), post: v3(-1, 0, 0), right: v3(0, 0, 1) });
  const BLADE = back && { "upper-trapezius": () => back.traps().map((g) => ({ ...g, strands: g.strands.slice(0, 2) })), "lower-trapezius": () => [1, -1].map((q) => ({ ...back.lowerTrap(q), side: q > 0 ? 0 : 1 })), "serratus-anterior": () => back.serratus() };
  for (const m of ex.muscles.filter((x) => x.draw && !modelled.has(x.id))) {
    if (BLADE?.[m.id]) {
      const v = act[m.id] ?? 0, title = `${m.name}: ${Math.round(v * 100)}%`;
      for (const { side, strands } of BLADE[m.id]()) if (both || side === 0) for (const s of strands) for (let i = 1; i < s.st.length; i++) {
        const radii = [s.st[i - 1].r, s.st[i].r], o = { title, top: 50, radii, m: m.id, side, strands: [s] };
        line(s.st[i - 1].p, s.st[i].p, 2 * Math.max(...radii), "muscle-base", o);
        line(s.st[i - 1].p, s.st[i].p, 2 * Math.max(...radii), "muscle-on", { ...o, opacity: v });
      }
      continue;
    }
    const d = m.draw;
    let a, b;
    if (d.points) [a, b] = d.points.map(([x, y]) => ({ x, y }));
    else {
      const [from, to] = segs[d.seg];
      const l = Math.hypot(to.x - from.x, to.y - from.y) || 1;
      const u = { x: (to.x - from.x) / l, y: (to.y - from.y) / l }, n = { x: -u.y, y: u.x };
      const at = (t, o) => ({ x: from.x + u.x * t + n.x * o, y: from.y + u.y * t + n.y * o });
      a = d.origin ? { x: d.origin[0], y: d.origin[1] } : at(d.along[0], d.offset ?? 0);
      b = d.origin ? at(d.insert, d.offset ?? 0) : at(d.along[1], d.offset ?? 0);
    }
    const A = map2(a), B = map2(b), v = act[m.id] ?? 0;
    if (d.z3d) [A.z, B.z] = d.z3d;
    // `x3d`: forward (+) or back (−) off the plane, in metres: a muscle on the back or the chest's side
    // when the arm moves in the frontal plane (the posterior deltoid, the lower trapezius).
    if (d.x3d) { A.x += d.x3d; B.x += d.x3d; }
    const title = `${m.name}: ${Math.round(v * 100)}%`;
    for (const [side, [p, q]] of (both ? [[A, B], [mirror(A), mirror(B)]] : [[A, B]]).entries()) {
      line(p, q, d.w, "muscle-base", { title, top: 50, radii: stripRadii(d.w), m: m.id, side });
      line(p, q, d.w, "muscle-on", { opacity: v, title, top: 50, radii: stripRadii(d.w), m: m.id, side });
    }
  }

  // A pad under the upper arm (preacher curl), as in the 2D figure: a board across both arms.
  let padCentre = null;
  if (variant.proximalSupported) {
    const l = Math.hypot(m2.x - b2.x, m2.y - b2.y) || 1, u = { x: (m2.x - b2.x) / l, y: (m2.y - b2.y) / l };
    const side = { x: -u.y, y: u.x };
    const p0 = map2({ x: b2.x + (m2.x - b2.x) * 0.4 - side.x * 0.05, y: b2.y + (m2.y - b2.y) * 0.4 - side.y * 0.05 });
    const p1 = map2({ x: m2.x + u.x * 0.04 - side.x * 0.05, y: m2.y + u.y * 0.04 - side.y * 0.05 });
    const zs = both ? [-L.shoulderHalfWidth - 0.08, L.shoulderHalfWidth + 0.08] : [L.shoulderHalfWidth - 0.08, L.shoulderHalfWidth + 0.08];
    lines.push({ kind: "poly", pts: [v3(p0.x, p0.y, zs[0]), v3(p1.x, p1.y, zs[0]), v3(p1.x, p1.y, zs[1]), v3(p0.x, p0.y, zs[1])], cls: "plate3d bench3d", top: 0.15 }); // in front of the trunk it leans on
    // The cushion under each upper arm, as the 2D figure's pad.
    for (const z of both ? [L.shoulderHalfWidth, -L.shoulderHalfWidth] : [L.shoulderHalfWidth]) line(v3(p0.x, p0.y, z), v3(p1.x, p1.y, z), 0.06, "pad", { top: 0.15 });
    padCentre = v3((p0.x + p1.x) / 2, (p0.y + p1.y) / 2, (zs[0] + zs[1]) / 2);
  }

  // Load and equipment.
  let column = null; // the cable machine's column stands at the pulley
  const f = result.force, forces = [];
  const joint3 = map2(result.pose.joint);
  const joints = [{ id: "joint", at: joint3, foot: joint3, momentArm: 0 }];
  const type = variant.load?.type;
  if (variant.grip3d) grip(variant, chain, t2, m2, both, { line, dot, dir2, X, Y, Z: v3(0, 0, 1), type, angleSense: ex.angleSense ?? 1 });
  else if (type === "gravity") for (const p of both ? [chain[2], mirror(chain[2])] : [chain[2]]) { if (/Dumbbell/.test(variant.equipment ?? "")) dumbbell(p, unit3(cross3(X, Y))); else dot(p, /Ankle/.test(variant.equipment ?? "") ? 0.055 : 0.09, "weight"); }
  if (type === "cable" || type === "band") {
    const q = map2(pulley ?? variant.load.pulley);
    line(chain[2], q, type === "band" ? 0.014 : 0.008, type === "band" && !(f.mag > 0) ? "band slack" : type);
    if (type === "cable") column = q;
    dot(q, 0.04, type === "band" ? "anchor" : "pulley");
    dot(chain[2], 0.025, "handle");
  }
  if (type === "machine" && f.mag > 0) {
    const at = map2(f.at), n = unit3(dir2({ x: -f.x / f.mag, y: -f.y / f.mag }));
    line(add3(at, n, 0.045), add3(add3(at, n, 0.045), unit3(sub3(chain[2], chain[1])), 0.1), 0.04, "pad");
  }
  if (f.mag > 0) {
    forces.push({ at: add3(map2(f.at), out, atTip(f.at) ? 1 : 0), dir: unit3(dir2({ x: f.x / f.mag, y: f.y / f.mag })), label: `${FORCE_WORD[type] ?? "load"} ${Math.round(f.mag)} N` });
    joints[0] = { id: "joint", at: joint3, foot: map2(result.momentArmFoot), momentArm: Math.abs(result.momentArm) };
  }

  // Turn the scene so the variant's gravity points down (lying, inclined); no gravity in the plane
  // (a horizontal movement): leave the body upright.
  const g = gravityOf(variant);
  // Gravity partly out of the plane (variant `outOfPlane`: a lateral raise chest-down on an incline
  // bench): its rest points forward of the body, so the body leans forward onto the bench.
  const G3 = add3(dir2(g), cross3(Y, X), variant.outOfPlane?.g ?? 0);
  const R = len3(G3) > 1e-9 ? turnOnto(unit3(G3), v3(0, -1, 0), unit3(cross3(X, Y))) : (p) => p;
  const T = (p) => R(p);
  const prims = lines.map((p) => (p.kind === "line" ? { ...p, a: T(p.a), b: T(p.b) } : p.kind === "dot" ? { ...p, c: T(p.c) } : { ...p, pts: p.pts.map(T) }));
  const lying = len3(G3) > 1e-9 && Math.abs(dot3(R(v3(0, 1, 0)), v3(0, 1, 0))) < 0.5;
  // Floor: under the ball of the foot for a closed chain, else under the lowest body point.
  const ys = prims.flatMap((p) => (p.kind === "line" ? [p.a.y - p.w / 2, p.b.y - p.w / 2] : p.kind === "dot" ? [p.c.y - p.r] : p.pts.map((q) => q.y)));
  // A closed chain (calf raise) stands with the balls of the feet on a step, the heels free.
  const STEP = 0.15;
  const ball = T(chain[2]), stepTop = ball.y - 0.03;
  // Incline: the hips on the bench's seat end, thighs down and a little back, shins upright.
  const legs = [];
  if (flat) {
    // Lying on a bench: the thighs level past its end, the shins down, the feet flat on the floor.
    const away = unit3(sub3(T(P), T(S)));
    for (const s of [1, -1]) {
      const hip = T(v3(P.x, P.y, s * L.hipHalfWidth)), kn = add3(hip, away, L.thigh), ankle = add3(kn, v3(0, -L.shank, 0)), o = { part: s > 0 ? "legR" : "legL" }, cls = s > 0 ? "body" : "body back";
      legs.push({ kind: "line", a: hip, b: kn, w: 0.14, cls, ...o }, { kind: "line", a: kn, b: ankle, w: 0.1, cls, ...o },
        { kind: "line", a: add3(add3(ankle, v3(0, -0.06, 0)), away, -L.heel), b: add3(add3(ankle, v3(0, -0.06, 0)), away, L.footFront), w: 0.06, cls, ...o });
      ys.push(ankle.y - 0.09);
    }
    prims.push(...legs);
  }
  if (incline) {
    const back = unit3(v3(T(P).x - T(S).x, 0, 0));
    for (const s of [1, -1]) {
      const hip = T(v3(P.x, P.y, s * L.hipHalfWidth));
      const kn = add3(hip, unit3(add3(v3(0, -1, 0), back, 0.35)), L.thigh);
      const ankle = add3(kn, v3(0, -L.shank, 0));
      const o = { part: s > 0 ? "legR" : "legL" }, cls = s > 0 ? "body" : "body back";
      legs.push({ kind: "line", a: hip, b: kn, w: 0.14, cls, ...o }, { kind: "line", a: kn, b: ankle, w: 0.1, cls, ...o },
        { kind: "line", a: add3(ankle, add3(v3(0, -0.06, 0), back, L.heel)), b: add3(ankle, add3(v3(0, -0.06, 0), back, -L.footFront)), w: 0.06, cls, ...o });
      ys.push(ankle.y - 0.09);
    }
    prims.push(...legs);
  }
  if (hipBase && lying && variant.posture !== "quadruped") ys.push(Math.min(T(P).y, T(S).y) - 0.6); // a bench at its usual height
  const floorY = type === "reaction" ? Math.min(stepTop - STEP, Math.min(...ys) - 0.02) : Math.min(...ys) - 0.02;
  const scene = [{ kind: "poly", pts: [[-0.6, -0.7], [0.8, -0.7], [0.8, 0.7], [-0.6, 0.7]].map(([x, z]) => v3(x, floorY, z)), cls: "floor3d" }];
  if (type === "reaction") {
    const [x0, x1, z] = [ball.x - 0.06, ball.x + 0.25, 0.35];
    const box = (pts) => scene.push({ kind: "poly", pts: pts.map(([x, y, zz]) => v3(x, y, zz)), cls: "plate3d bench3d" });
    box([[x0, stepTop, -z], [x1, stepTop, -z], [x1, stepTop, z], [x0, stepTop, z]]);
    box([[x0, stepTop, -z], [x0, floorY, -z], [x0, floorY, z], [x0, stepTop, z]]);
    box([[x1, stepTop, -z], [x1, floorY, -z], [x1, floorY, z], [x1, stepTop, z]]);
  }
  if (padCentre) { const c = T(padCentre); scene.push({ kind: "line", a: v3(c.x, c.y - 0.03, c.z), b: v3(c.x, floorY, c.z), w: 0.05, cls: "equipment", top: 0.15 }); } // the pad's post
  if (knee && seated) scene.push({ kind: "line", a: T(v3(-L.thigh / 2 - 0.1, -0.1, 0)), b: v3(T(v3(-L.thigh / 2 - 0.1, 0, 0)).x, floorY, 0), w: 0.05, cls: "equipment" }); // the seat's post
  if (incline) {
    // The bench under the chest: a board along the trunk on its front, from below the armpits to the hips, on a post.
    const front = unit3(sub3(R(v3(1, 0, 0)), v3(0, 0, 0))), p0 = T(P), s0 = T(S);
    const at = (t) => add3(add3(s0, sub3(p0, s0), t), front, 0.135);
    const [a, b] = [at(0.12), at(1.1)];
    scene.push({ kind: "poly", pts: [v3(a.x, a.y, -0.15), v3(b.x, b.y, -0.15), v3(b.x, b.y, 0.15), v3(a.x, a.y, 0.15)], cls: "plate3d bench3d" });
    const pad = (z) => scene.push({ kind: "line", a: add3(v3(a.x, a.y, z), front, 0.03), b: add3(v3(b.x, b.y, z), front, 0.03), w: 0.06, cls: "pad" });
    pad(-0.1); pad(0.1); // the cushion's thickness
    const c = at(0.75);
    scene.push({ kind: "line", a: add3(c, front, 0.03), b: v3(c.x, floorY, 0), w: 0.05, cls: "equipment" });
  }
  if (column) { // behind the pulley, seen from the body; from the floor to above it
    const q = T(column), c = T(P), l = Math.hypot(q.x - c.x, q.z - c.z) || 1, x = q.x + ((q.x - c.x) / l) * 0.07, z = q.z + ((q.z - c.z) / l) * 0.07;
    scene.push({ kind: "line", a: v3(x, floorY, z), b: v3(x, Math.max(q.y + 0.12, floorY + 1.9), z), w: 0.05, cls: "equipment" });
  }
  if (lying && variant.posture !== "quadruped") {
    // A bench under the trunk (lying face down on a leg-curl bench: under the thighs too).
    const a = hipBase ? T(v3(0, -L.thigh * 0.8, 0)) : T(P), b = T(S), y = Math.min(a.y, b.y) - 0.125;
    scene.push({ kind: "poly", pts: [[a.x, -0.17], [b.x, -0.17], [b.x, 0.17], [a.x, 0.17]].map(([x, z]) => v3(x, y, z)), cls: "plate3d bench3d" });
    // Its cushion, seen from the side, on two feet.
    for (const z of [0.12, -0.12]) {
      scene.push({ kind: "line", a: v3(a.x, y - 0.025, z), b: v3(b.x, y - 0.025, z), w: 0.05, cls: "pad" });
      for (const t of [0.12, 0.88]) scene.push({ kind: "line", a: v3(a.x + (b.x - a.x) * t, y - 0.05, z), b: v3(a.x + (b.x - a.x) * t, floorY + 0.018, z), w: 0.035, cls: "equipment" });
    }
  }
  // A closed chain is drawn with the ball of the foot fixed (on the step's edge, the floor at
  // y = 0): the body rises and the step stays put, as in the 2D figure.
  const D = type === "reaction" ? v3(-ball.x, -floorY, 0) : v3(0, 0, 0);
  const M = (p) => add3(p, D), moved = new Map(); // a strand is shared by its pieces
  const moveStrand = (s) => { if (!moved.has(s)) moved.set(s, { ...s, st: s.st.map((q) => ({ ...q, p: M(T(q.p)) })), tendons: s.tendons.map((t) => t.map((q) => M(T(q)))) }); return moved.get(s); };
  const move = (p) => (p.kind === "line" ? { ...p, a: M(p.a), b: M(p.b), ...(p.strands ? { strands: p.strands.map(moveStrand) } : {}) } : p.kind === "dot" ? { ...p, c: M(p.c) } : { ...p, pts: p.pts.map(M) });
  // Frames for the leg model: hip at the base (thigh = chain[0..1], shank = chain[1..2]) or the knee
  // at the base (calf raise: thigh from the hip drawn above, shank = chain[0..1], foot to the ball).
  const F3 = (p) => M(T(p));
  const legFrames = hipBase && toeDir ? { thigh: [chain[0], chain[1]], shank: [chain[1], chain[2]], foot: [chain[2], add3(chain[2], toeDir, 0.1)] }
    // The calcaneus' forward axis is the sole (heel → toes), not the ankle → ball line, which points
    // about 30° below it with the foot flat.
    : knee && legHip && foot ? { thigh: [legHip, chain[0]], shank: [chain[0], chain[1]], foot: [chain[1], add3(chain[1], unit3(sub3(foot.toe, foot.heel)), 0.1)] } : null;
  // Frames for the arm model (shoulder at the base: upper arm = chain[0..1], forearm = chain[1..2]),
  // the trunk with its forward direction as turned.
  const armFrames = armReady ? { upperArm: [chain[0], chain[1]], forearm: [chain[1], chain[2]] } : null;
  const frames = legFrames || armFrames ? Object.fromEntries([...Object.entries(legFrames ?? armFrames), ["trunk", [P, S]]].map(([k, [a, b]]) => [k, { from: F3(a), to: F3(b) }])) : {};
  if (armFrames) frames.trunk.forward = R(v3(1, 0, 0));
  if (armFrames && F.plane === "frontal") frames.upperArm.anterior = frames.trunk.forward; // raised out to the side: its front stays in front, also straight overhead
  return {
    scene: [...scene, ...prims].map(move),
    frames,
    ...(armFrames ? { armRotation: { proSup: proSupOf(ex, variant) } } : {}),
    asymmetric: !both,
    // A weight partly out of the plane (`outOfPlane`): the whole of it, straight down.
    forces: forces.map((q) => (type === "gravity" && variant.outOfPlane ? { ...q, at: M(T(q.at)), dir: v3(0, -1, 0), label: `weight ${Math.round((f.mag * len3(G3)) / len3(dir2(g)))} N` } : { ...q, at: M(T(q.at)), dir: R(q.dir) })),
    joints: joints.map((j) => ({ ...j, at: M(T(j.at)), foot: M(T(j.foot)) })),
  };
}
