// Edge lift in 3D: the ARMS hand (js/handfig3d.js) put into the posture the statics finds on the edge
// (finger.js fingerSet), with the edge itself, the forearm above the hand and the muscle bellies in it.
//
// The ARMS export has one posture per grip, every finger bent alike, so on a straight edge the little
// finger would hang free. Here the fingers take the statics' own
// joints (bone lengths within a few mm of the ARMS hand's), and the points of a muscle's path move with
// the bones next to them. The paths are drawn that way, not solved again: no force comes from them.
//
// ARMS hand frame: x towards the fingers, y to the palm, z towards the thumb. The statics' finger frame:
// metacarpal along −y, palm +x. Drawn upright: the pull down the page, the palm to the right.
import { fingerPose } from "./finger.js";
import { handPrims, tendonOf } from "./handfig3d.js";
import { muscleBelly } from "./body3d.js";

const add = (a, b, s = 1) => a.map((x, i) => x + b[i] * s), sub = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], len = (a) => Math.hypot(...a), unit = (a) => a.map((x) => x / (len(a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mean = (list) => list.reduce((s, p) => add(s, p), [0, 0, 0]).map((x) => x / list.length);
const FINGERS = ["index", "middle", "ring", "little"];
const SKIN = 0.008; // m from the bone's line to the pad's skin, as in the 2D finger figure and pinchBlock
const TIP = 0.004; // the fingertip past the bone's end
const FOREARM = [[0, 0.028, 0.019, 0.003], [0.06, 0.029, 0.024, 0.005], [0.12, 0.036, 0.031, 0.012], [0.18, 0.043, 0.039, 0.019], [0.23, 0.045, 0.043, 0.024], [0.28, 0.043, 0.041, 0.027], [0.3, 0.036, 0.034, 0.028], [0.31, 0.02, 0.02, 0.028]]; // m up from the wrist; half its breadth and depth; how far to the palm side: an outline by eye, round the ARMS paths

/** Every finger's joints on the edge, in the ARMS hand frame: { index: [metacarpal base, MCP, PIP, DIP, tip], … }, plus the pads' contact points and normals. */
export function edgeJoints(posture, set, P, pipDeg) {
  const joints = {}, pads = {}, zMid = set.fingers.find((f) => f.id === "middle").z;
  for (const f of set.fingers) {
    const Ld = f.g.lengths.distal, pose = f.pose ?? { ...fingerPose(f.g, { ...P, contactFromDip: Math.min(Ld, P.contactFromDip ?? Ld / 2) }, pipDeg), turn: 0 };
    const k = pose.turn, L = f.g.lengths.metacarpal, c = Math.cos(k), s = Math.sin(k);
    // Finger frame → hand frame: turned by the cupping, the knuckle a metacarpal from the wrist.
    const dir = (q) => [-(s * q.x + c * q.y), c * q.x - s * q.y, 0];
    const at = (q) => add(add(posture.joints.wrist, dir(q)), [L * c, L * s, f.z - zMid - posture.joints.wrist[2]]);
    joints[f.id] = [posture.joints[f.id][0], at(pose.mcp), at(pose.pip), at(pose.dip), at(pose.tip)];
    const phi = pose.phi.d;
    pads[f.id] = { touches: f.touches, at: at(pose.contact), along: dir({ x: Math.sin(phi), y: -Math.cos(phi) }), palm: dir({ x: Math.cos(phi), y: Math.sin(phi) }) };
  }
  return { joints, pads };
}

/** The frame of a bone a–b: along it, sideways (towards the thumb), and to its palm side. */
const boneFrame = (a, b) => { const x = unit(sub(b, a)), z = unit(add([0, 0, 1], x, -x[2])); return { o: a, x, y: cross(z, x), z, l: len(sub(b, a)) }; };
/** Moves a point with the bones of `from` to those of `to` (joint lists), each bone by how near it is. */
export function follow(from, to) {
  const bones = from.slice(1).map((b, i) => [boneFrame(from[i], b), boneFrame(to[i], to[i + 1])]);
  return (p) => {
    let sum = [0, 0, 0], total = 0;
    for (const [A, B] of bones) {
      const d = sub(p, A.o), u = dot(d, A.x), v = dot(d, A.y), w = dot(d, A.z), past = Math.max(0, -u, u - A.l);
      const n = 1 / (past * past + v * v + w * w + 1e-7) ** 2, k = B.l / A.l;
      sum = add(sum, add(add(add(B.o, B.x, u * k), B.y, v), B.z, w), n); total += n;
    }
    return sum.map((x) => x / total);
  };
}

const segDist = (p, a, b) => { const ab = sub(b, a), t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / (dot(ab, ab) || 1))); return len(sub(p, add(a, ab, t))); };
/** The finger a muscle ends on (its last path point nearest to that finger's bones), or null: thumb and wrist muscles. */
export function fingerOf(posture, path) {
  const J = posture.joints, end = path.at(-1), near = (pts, from) => Math.min(...pts.slice(from + 1).map((b, i) => segDist(end, pts[from + i], b)));
  if (end[0] < J.middle[1][0] - 0.03) return null; // ends at the wrist or the metacarpals' base
  const best = FINGERS.map((f) => [near(J[f], 0), f]).sort((a, b) => a[0] - b[0])[0];
  return best[0] < near(J.thumb, 0) ? best[1] : null;
}

/**
 * Primitives for js/view3d.js. set: fingerSet's result; P: the lift's settings; load: { newton, hang }.
 * hang: body weight on a fixed edge, so the picture stands on its head (the forearm hangs below the edge).
 */
export function edgeScene3d(posture, set, P, pipDeg, load = {}) {
  const { joints, pads } = edgeJoints(posture, set, P, pipDeg), wrist = posture.joints.wrist;
  const J = { ...posture.joints, ...joints };
  // The pull in the hand's frame (finger.js: from the wrist to the pads, the hand tilted sideways by `dev`).
  const e = Math.hypot(set.edge.x, set.edge.y), u = { x: set.edge.x / e, y: set.edge.y / e }, dev = (set.deviationDeg * Math.PI) / 180;
  const down = unit([-u.y * Math.cos(dev), u.x, -u.y * Math.sin(dev)]);
  const side = unit(add([0, 0, 1], down, -down[2])), palm = cross(side, down);
  const flip = load.hang ? -1 : 1;
  const v3 = (p) => { const q = sub(p, wrist); return { x: flip * dot(q, palm), y: -flip * dot(q, down), z: dot(q, side) }; };

  // The forearm hangs in the pull's line, whatever the hand does below it: turned about the wrist, over 3 cm.
  const arm = follow([[-0.35, wrist[1], wrist[2]], wrist], [add(wrist, down, -(0.35 + wrist[0])), wrist]);
  const upper = (p) => { const t = Math.max(0, Math.min(1, (wrist[0] + 0.01 - p[0]) / 0.03)); return t ? add(p, sub(arm(p), p), t) : p; };
  const move = Object.fromEntries(FINGERS.map((f) => [f, follow(posture.joints[f], joints[f])]));
  const muscles = Object.fromEntries(Object.entries(posture.muscles).map(([name, m]) => {
    const f = fingerOf(posture, m.path);
    return [name, { ...m, path: m.path.map((p) => (p[0] > wrist[0] + 0.01 ? (f ? move[f](p) : p) : upper(p))) }];
  }));

  const byId = Object.fromEntries(set.fingers.map((f) => [f.id, f]));
  const valueOf = (name) => { const t = tendonOf(name), f = t && byId[t.finger]; return f ? (f.touches ? Math.min(1, (f.res?.tendons?.[t.tendon] ?? 0) / (f.tmax?.[t.tendon] || 1)) : 0) : null; };
  const prims = handPrims({ joints: J, muscles }, valueOf, { v3, share: "of this finger's maximum", belly: bellies(v3) });
  const rings = FOREARM.map(([h, b, d, y]) => ({ c: v3(add(add(wrist, down, -h), palm, y)), a: { x: 0, y: 0, z: b }, b: { x: d, y: 0, z: 0 } }));
  // On into the palm, down to the knuckles, square to the hand there.
  const knuckles = FINGERS.map((f) => joints[f][1]), row0 = unit(sub(knuckles[0], knuckles[3])), mid = mean(knuckles), out = unit(cross(unit(sub(wrist, mid)), row0));
  const from0 = v3([0, 0, 0]), dir3 = (v, r) => { const q = v3(v.map((x) => x * r)); return { x: q.x - from0.x, y: q.y - from0.y, z: q.z - from0.z }; };
  for (const [t, b, d] of [[0.4, 0.034, 0.014], [0.8, 0.039, 0.012], [1, 0.037, 0.01]]) rings.unshift({ c: v3(add(add(wrist, sub(mid, wrist), t), out, -0.004)), a: dir3(row0, b), b: dir3(out, d) });
  prims.push({ kind: "line", a: rings[0].c, b: rings.at(-1).c, w: 0.09, cls: "body back", part: "forearm", rings });

  // The edge: its top through the touching pads' skin, square to the pads, the lip at the DIP joints' side.
  const on = FINGERS.map((f) => pads[f]).filter((p) => p.touches);
  if (on.length) {
    const c = mean(on.map((p) => p.at)), row = on.length > 1 ? unit(sub(on[0].at, on.at(-1).at)) : side;
    const flat = (v) => unit(add(v, row, -dot(v, row)));
    const along = flat(mean(on.map((p) => p.along))), top = flat(add(mean(on.map((p) => p.palm)), along, -dot(mean(on.map((p) => p.palm)), along)));
    const reach = (v) => FINGERS.filter((f) => pads[f].touches).flatMap((f) => [joints[f][3], joints[f][4]]).map((p) => dot(sub(p, c), v));
    const lip = Math.min(...reach(along)), back = Math.max(...reach(along)) + TIP, sides = on.map((p) => dot(sub(p.at, c), row));
    const R = [Math.min(...sides) - 0.018, Math.max(...sides) + 0.014];
    const box = (A, T) => { const q = (i, j, k) => v3(add(add(add(c, along, A[i]), row, R[j]), top, T[k]));
      return [[[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]], [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]]
        .map((f) => ({ kind: "poly", pts: f.map(([i, j, k]) => q(i, j, k)), cls: "plate3d block3d edge3d", block: true })); };
    // `top` points from the bone to the pad's skin: the wood starts there; behind the fingertips the block goes on past them.
    prims.push(...box([lip, back], [SKIN, SKIN + 0.018]), ...box([back, back + 0.014], [-0.045, SKIN + 0.018]));
    if (load.newton > 0) {
      const a = load.hang ? add(wrist, down, -0.3) : add(add(c, top, SKIN + 0.018), along, (back - lip) / 4);
      prims.push({ kind: "line", a: v3(a), b: v3(add(a, down, load.hang ? -0.06 : 0.06)), w: 0.004, cls: "force", arrow: true, top: true, label: `${load.hang ? "body" : "block"} ${Math.round(load.newton)} N`, labelCls: "ma-force" });
    }
  }
  return prims;
}

/** Muscle bellies as tapered shapes, as thick as their volume makes them (body3d.js muscleBelly); one of each main group is named. */
function bellies(v3) {
  const LABEL = { FDPM: "Deep finger flexors", FDSM: "Superficial finger flexors", EDCM: "Finger extensors" };
  return (name, m, pts, cls, on, title, value) => {
    if (pts.length < 2 || pts[0][0] > -0.1) return null; // the hand's own small muscles stay thin lines
    const named = LABEL[name], pieces = muscleBelly(name, pts.map(v3), m.max, 0.08, 1, 0.008);
    return pieces.flatMap((p, i) => {
      const o = { kind: "line", ...p, title, top: 20, ...(named && i === 0 ? { label: named, labelCls: "muscle-name" } : {}) };
      return value == null ? [{ ...o, cls }] : [{ ...o, cls }, { ...o, label: undefined, cls: on, opacity: value }];
    });
  };
}
