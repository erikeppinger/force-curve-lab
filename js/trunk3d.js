// 3D trunk view for the core exercises: every trunk-muscle fascicle of the OpenSim lumbar spine
// model (Christophy et al. 2012, MIT licence; data/opensim/lumbar-muscles.json, neutral posture)
// around the spine, shaded by the exercise's muscle activations, so the side and diagonal
// muscles (the obliques, the quadratus lumborum) show next to the straight ones. Display only.
// Upright by default; with `exercise.trunk3d.pose: "lumbar"` (back extension) the model bends to the
// solver's lower-back angle (interpolated between the exported postures, data.posed) and is set
// on the solver's pelvis, with the rest of the body (legs, head, arms, pads, hip muscles) drawn
// from the 2D result around it.
//
// exercise.trunk3d.map: { <exercise muscle id>: [lumbar groups, each "group" (both sides) or "group:r" / "group:l"] }
// (lumbar groups: rectus-abdominis, external-oblique, internal-oblique, psoas, iliocostalis,
// longissimus, multifidus, quadratus-lumborum). Model frame = view3d's world: x forward, y up, z right.

import { liftedWeight } from "./bodyfig.js";
import { FULL, modelStrand, muscleBelly, strand, stripRadii } from "./body3d.js";
import { legMusclePaths, LEG_MAP, LEG_MUSCLE_NAMES } from "./legmodel.js";

const NAMES = { "rectus-abdominis": "Rectus abdominis", "external-oblique": "External oblique", "internal-oblique": "Internal oblique", psoas: "Psoas",
  iliocostalis: "Iliocostalis", longissimus: "Longissimus", multifidus: "Multifidus", "quadratus-lumborum": "Quadratus lumborum" };
const WIDTH = { "rectus-abdominis": 0.02, "external-oblique": 0.005, "internal-oblique": 0.005, psoas: 0.005 };

/** Places of a muscle's fascicles in its sheet: from one edge, always on to the nearest one left (per side). */
function sideBySide(list) {
  const mids = list.map(({ path }) => path[Math.floor(path.length / 2)].map((v, i) => (v + path[0][i] + path.at(-1)[i]) / 3)), order = [];
  const d = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  for (const side of new Set(list.map((f) => f.side))) {
    const left = list.map((_, i) => i).filter((i) => list[i].side === side), c = [0, 1, 2].map((k) => left.reduce((s, i) => s + mids[i][k], 0) / left.length);
    let at = c, sign = -1; // the first: the one farthest from the middle
    for (let n = 0; left.length; n++) {
      const i = left.reduce((p, q) => (sign * d(mids[q], at) < sign * d(mids[p], at) ? q : p));
      left.splice(left.indexOf(i), 1);
      order[i] = n; at = mids[i]; sign = 1;
    }
  }
  return order;
}

/** Each lumbar group and side's activation (0–1) from the exercise's muscle activations, or null (not modelled). */
export function trunkValues(exercise, activation, owners = {}) {
  const act = Object.fromEntries(activation.map((m) => [m.id, m.value]));
  const out = {};
  for (const [id, groups] of Object.entries(exercise.trunk3d?.map ?? exercise.lumbarModel?.map ?? {})) {
    if (act[id] == null) continue;
    for (const spec of groups) {
      const [g, side] = spec.split(":");
      for (const s of side ? [side] : ["r", "l"]) {
        const key = `${g}_${s}`;
        if (out[key] == null || act[id] > out[key]) owners[key] = id; // the exercise muscle it is shaded by
        out[key] = Math.max(out[key] ?? 0, act[id]);
      }
    }
  }
  return out;
}

/** A path resampled to n points evenly along its length (so postures with a wrap point more or less still blend). */
function resample(path, n) {
  if (path.length === n) return path;
  const d = [0];
  for (let i = 1; i < path.length; i++) d.push(d[i - 1] + Math.hypot(...path[i].map((v, k) => v - path[i - 1][k])));
  const total = d.at(-1) || 1;
  return Array.from({ length: n }, (_, j) => {
    const t = (total * j) / (n - 1);
    let i = 1;
    while (i < d.length - 1 && d[i] < t) i++;
    const f = (t - d[i - 1]) / ((d[i] - d[i - 1]) || 1);
    return path[i].map((v, k) => path[i - 1][k] + (v - path[i - 1][k]) * f);
  });
}

/** Paths and bodies with the lumbar spine at `flexDeg` (model sign: negative = flexion), blended between the exported postures. */
export function posedTrunk(data, flexDeg, twistDeg = 0) {
  // A twist (the axe chop; `data.twisted`, the model's axial_rotation coordinate) or a flexion pose.
  const twist = Boolean(twistDeg && data.twisted?.length);
  const P = twist ? data.twisted : data.posed, deg = twist ? twistDeg : flexDeg;
  if (!P?.length) return { paths: data.paths, bodies: data.bodies };
  const x = Math.max(P[0].deg, Math.min(P.at(-1).deg, deg));
  let i = 1;
  while (i < P.length - 1 && P[i].deg < x) i++;
  const [p0, p1] = [P[i - 1], P[i]], t = (x - p0.deg) / (p1.deg - p0.deg || 1);
  const mix = (a, b) => a.map((v, k) => v + (b[k] - v) * t);
  const paths = Object.fromEntries(Object.entries(data.paths).map(([g, list]) => [g, list.map((fas, j) => {
    const n = fas.path.length;
    const [a, b] = [resample(p0.paths[g][j], n), resample(p1.paths[g][j], n)];
    return { ...fas, path: a.map((q, k) => mix(q, b[k])) };
  })]));
  const bodies = Object.fromEntries(Object.keys(p0.bodies).map((k) => [k, mix(p0.bodies[k], p1.bodies[k])]));
  return { paths, bodies };
}

/**
 * Where the 2D result sits in the 3D world and which way the body's axes point there.
 * plane "sagittal" (a side-view result: 2D x, y = world x, y; the body's right = world +z) or
 * "frontal" (a front-view result such as the side plank: 2D x → world −z, y → y, the body's front
 * towards the viewer, +x). up: the trunk's direction in the 2D frame (pelvis → head).
 */
export function bodyFrame(plane, up) {
  if (plane === "frontal") {
    const W = (p, d = 0) => ({ x: d, y: p.y, z: -p.x });
    // Lying on the left side: the body's right side up, its front towards the viewer.
    return { W, Y: { x: 0, y: up.y, z: -up.x }, Z: { x: 0, y: up.x, z: up.y }, X: { x: 1, y: 0, z: 0 } };
  }
  const W = (p, d = 0) => ({ x: p.x, y: p.y, z: d });
  // Front = the trunk's direction turned a quarter clockwise (face down on a bench, belly to the floor in a plank).
  return { W, Y: { x: up.x, y: up.y, z: 0 }, Z: { x: 0, y: 0, z: 1 }, X: { x: up.y, y: -up.x, z: 0 } };
}

const plus = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });

/**
 * Primitives for js/view3d.js: the spine, a faint pelvis and ribcage, and every fascicle.
 * `place` (optional) = { flexDeg: lumbar flexion (°, + = flexed), at: L5/S1 in the 2D frame
 * (metres), up: the trunk's direction there (pelvis → head), top: where the trunk ends (scales the
 * model to the body), plane: "sagittal" | "frontal" (see bodyFrame), result: the multi-joint result
 * (the rest of the body), arms: "folded" (across the chest) or as the result draws them }.
 */
export function trunkScene3d(data, exercise, activation, place, tag = null) {
  const prims = [];
  const posed = place ? posedTrunk(data, -(place.flexDeg ?? 0), place.twist ?? 0) : { paths: data.paths, bodies: data.bodies };
  // `place.ribYaw` (degrees, + = to the right): the rib cage turned on beyond the model's own twist.
  // The model twists only its lumbar levels (its rib cage turns 7.5° at the full coordinate); the
  // rest of a trunk twist happens in the thoracic spine, which is one rigid body here. Points above
  // L1 (on the rib cage) are turned by it about the spine, blended in over 6 cm. Display only.
  const yawAt = (() => {
    const yaw = ((place?.ribYaw ?? 0) * Math.PI) / 180;
    if (!yaw) return (q) => q;
    const o = posed.bodies.lumbar5, yL1 = posed.bodies.lumbar1[1];
    return ([x, y, z]) => {
      const a = yaw * Math.max(0, Math.min(1, (y - yL1) / 0.06)), dx = x - o[0], dz = z - o[2];
      return [o[0] + dx * Math.cos(a) - dz * Math.sin(a), y, o[2] + dx * Math.sin(a) + dz * Math.cos(a)];
    };
  })();
  // Model → world: the model's axes onto the body's (front, up, right), scaled so its trunk
  // (L5 → thorax point, upright) matches the body's, its L5 on the solver's L5.
  let X = ([x, y, z]) => ({ x, y, z });
  let F = null;
  if (place) {
    // `place.frame`: a ready 3D frame ({ X, Y, Z, at, trunk }) for scenes that aren't a side or front view (the Pallof press, seen from above).
    F = place.frame ?? bodyFrame(place.plane, place.up);
    const o = data.bodies.lumbar5, at = place.frame ? place.frame.at : F.W(place.at);
    const trunkLen = place.frame ? place.frame.trunk : place.top ? Math.hypot(place.top.x - place.at.x, place.top.y - place.at.y) : null;
    const k = trunkLen ? trunkLen / Math.hypot(data.bodies.thorax[0] - o[0], data.bodies.thorax[1] - o[1]) : 1;
    X = ([x, y, z]) => plus(plus(plus(at, F.X, (x - o[0]) * k), F.Y, (y - o[1]) * k), F.Z, (z - o[2]) * k);
  }
  const X0 = X;
  X = (q) => X0(yawAt(q));
  const L = (a, b, w, cls, extra) => prims.push({ kind: "line", a: X(a), b: X(b), w, cls, ...extra });
  const B = posed.bodies;
  const spine = ["sacrum", "lumbar5", "lumbar4", "lumbar3", "lumbar2", "lumbar1", "thorax"].map((k) => B[k]).filter(Boolean);
  for (let i = 1; i < spine.length; i++) L(spine[i - 1], spine[i], 0.025, "body", { bone: true, part: "spine" });
  // The torso's top (ribcage) and the pelvis as faint bars, so the muscles have something to attach to.
  const top = B.torso, pel = B.pelvis;
  if (top) L([top[0] + 0.02, top[1] + 0.12, top[2] - 0.13], [top[0] + 0.02, top[1] + 0.12, top[2] + 0.13], 0.015, "body back", { part: "ribs" });
  if (pel) L([pel[0] + 0.02, pel[1] + 0.02, pel[2] - 0.12], [pel[0] + 0.02, pel[1] + 0.02, pel[2] + 0.12], 0.015, "body back", { part: "pelvis" });
  const owners = {}, values = trunkValues(exercise, activation, owners);
  // The overview (view3d.js, `tag`): the fascicles of an exercise muscle belong to its group, wide enough to close to one shape; the rest is left out.
  for (const [g, list] of Object.entries(posed.paths)) {
    let order;
    for (const [k, f] of list.entries()) {
      const v = values[`${g}_${f.side}`];
      const owner = exercise.muscles?.find((m) => m.id === owners[`${g}_${f.side}`]);
      const title = `${NAMES[g] ?? g} (${f.side === "r" ? "right" : "left"})${owner && owner.name !== NAMES[g] ? ` · part of ${owner.name}` : ""}: ${v == null ? "not modelled here" : `${Math.round(v * 100)}%`}`;
      const w = WIDTH[g] ?? 0.003;
      if (tag) {
        const [cls, tags] = tag(owners[`${g}_${f.side}`], f.side === "r" ? 0 : 1) ?? [], r = Math.max(w, 0.006);
        if (!cls) continue;
        const st = strand(`${g} ${f.side}`, (order ??= sideBySide(list))[k], f.path.map(X), () => r, [0, 1], 6); // the fascicles of a muscle side by side: one sheet
        for (let i = 1; i < f.path.length; i++) L(f.path[i - 1], f.path[i], 2 * r, cls, { ...tags, model: true, radii: [r, r], strands: [st] });
        continue;
      }
      for (let i = 1; i < f.path.length; i++) {
        L(f.path[i - 1], f.path[i], w, v == null ? "tendon-idle" : "muscle-base", { title, model: true });
        if (v != null) L(f.path[i - 1], f.path[i], w, "muscle-on", { opacity: v, title });
      }
    }
  }
  if (place?.result) prims.push(...bodyAround(place.result, exercise, activation, F, place));
  if (place?.result?.legs3d) prims.push(...legsAround(place.result, exercise, activation, F, place));
  return prims;
}

/** "Hip lever" for a joint's row id ("hip", "shoulder-ext"); a single joint's is just "lever". */
export const leverName = (id) => { const w = id.split("-")[0]; return w === "joint" ? "lever" : `${{ rotation: "Trunk", lumbar: "Lower back" }[w] ?? w[0].toUpperCase() + w.slice(1)} lever`; };
/** Joints with their levers, over everything: [{ id, momentArm, at, foot, dir: the load's direction }] in 3D. */
export function leverLines(joints) {
  return joints.flatMap(({ id, momentArm, at, foot, dir }) => {
    const l = Math.hypot(dir.x, dir.y, dir.z) || 1, u = { x: dir.x / l, y: dir.y / l, z: dir.z / l }, small = !(momentArm > 0.005), top = true, chain = true;
    return [{ kind: "dot", c: at, r: 0.022, cls: "joint", top, chain },
      ...(small ? [] : [{ kind: "line", a: plus(foot, u, -0.12), b: plus(foot, u, 0.12), w: 0.006, cls: "line-of-action", top, chain }]),
      { kind: "line", a: at, b: small ? at : foot, w: 0.012, cls: `moment-arm ma-${id}`, top, chain, ...(small ? { small, opacity: 0 } : {}), label: `${leverName(id)} ${Math.round(momentArm * 100)} cm` }];
  });
}

/**
 * The multi-joint result's body outside the trunk, in 3D: legs on both sides (the body's right
 * and left, F.Z), arms, the head, pads, bench and floor, and the muscles drawn on the thighs.
 */
function bodyAround(r, exercise, activation, F, place) {
  const out = [];
  const P = (p, side = 0) => plus(F.W(p), F.Z, side); // side: towards the body's right
  const A = (p, d) => F.W(p, d); // across the 2D plane (equipment width, the floor)
  const line = (a, b, w, cls, extra) => out.push({ kind: "line", a, b, w, cls, ...extra });
  const HIP = 0.09, SH = 0.19, PAD = 0.14;
  const pts = [];
  // Seen from the front (side plank) the legs lie on each other: at the hips a hip's width apart,
  // at the feet the lower one on the floor and the upper one on it.
  const legSide = (p, s) => {
    if (place.plane !== "frontal") return s;
    const h = Math.max(0, p.y - 0.05), low = -Math.min(HIP, h);
    return s < 0 ? low : low + 0.1 + 0.08 * Math.min(1, h / 0.2);
  };
  for (const d of r.draw) {
    if (d.leg && r.legs3d) { pts.push(d.a, d.b); continue; } // drawn by legsAround
    if (d.circle) { out.push({ kind: "dot", c: P(d.circle), r: d.r, cls: d.cls, part: "head" }); pts.push(d.circle); continue; }
    pts.push(d.a, d.b);
    // The trunk itself: a see-through outline, so the model's muscles show inside it.
    if (d.trunk) { line(P(d.a), P(d.b), d.w * 1.15, "body ghost", { part: "torso" }); continue; }
    if (d.one) { line(P(d.a), P(d.b), d.w, d.cls, { part: "pelvis" }); continue; } // a part the 2D figure already shows whole
    for (const [s, side] of [[HIP, "R"], [-HIP, "L"]]) line(P(d.a, legSide(d.a, s)), P(d.b, legSide(d.b, s)), d.w, s > 0 ? d.cls : `${d.cls} back`, { part: `leg${side}` });
  }
  if (place.arms === "folded") {
    // Arms folded across the chest: elbows out to the sides, each hand on the other shoulder's side.
    for (const { from, to } of r.arms ?? []) for (const s of [SH, -SH]) {
      const e = P({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, s * 1.5);
      line(P(from, s), e, 0.07, s > 0 ? "body" : "body back", { part: `arm${s}` });
      line(e, P(to, -s * 0.3), 0.06, s > 0 ? "body" : "body back", { part: `arm${s}` });
    }
  } else {
    // As the 2D result draws them: one arm entry = both arms alike; two = the lower (support) arm, then the upper one.
    const arms = r.arms ?? [];
    const sides = arms.length === 1 ? [[arms[0], SH], [arms[0], -SH]] : arms.map((a, i) => [a, i === 0 ? -SH : SH - (place.plane === "frontal" ? Math.hypot(a.from.x - arms[0].from.x, a.from.y - arms[0].from.y) : 0)]); // seen from the front, the upper arm's line may already lie on the upper side
    for (const [{ from, to, elbow }, s] of sides) {
      // Front view (side plank): the support arm's forearm points at the viewer, flat on the support.
      if (place.plane === "frontal" && s < 0 && arms.length === 2) {
        line(P(from, 0), P(to, 0), 0.07, "body", { part: "armSupport" });
        line(P(to, 0), plus(P(to, 0), F.X, 0.3), 0.06, "body", { part: "armSupport" });
        pts.push(to);
        continue;
      }
      const e = elbow ?? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      line(P(from, s), P(e, s), 0.07, s > 0 ? "body" : "body back", { part: `arm${s}` });
      line(P(e, s), P(to, s), 0.06, s > 0 ? "body" : "body back", { part: `arm${s}` });
      pts.push(to);
    }
  }
  for (const p of r.props ?? []) {
    const d = p.cls === "pad" ? PAD : 0.22;
    for (const dd of [d, -d]) line(A(p.a, dd), A(p.b, dd), p.w, p.cls);
    if (p.cls === "pad") line(A(p.a, 0), A(p.b, 0), p.w, p.cls);
    pts.push(p.a, p.b);
  }
  for (const l of r.loads ?? []) if (l.kind === "plate") { out.push({ kind: "dot", c: P(l.at), r: 0.13, cls: "weight" }); pts.push(l.at); }
  // The planks: the body's weight and what the supports push up.
  for (const { at, up, label } of r.arrows ?? []) out.push({ kind: "line", a: P(at), b: P({ x: at.x, y: up ? at.y + 0.28 : Math.max(0, at.y - 0.28) }), w: 0.014, cls: "force", top: true, arrow: true, label, labelCls: "force-label", labelAt: "b" });
  out.push(...leverLines((r.joints ?? []).filter((j) => !j.noDraw && j.foot).map((j) => ({ id: j.id, momentArm: j.momentArm, at: P(j.at), foot: P(j.foot), dir: F.W(j.resultant) }))));
  // The floor, where the 2D figure has one.
  if (!r.noFloor) {
    const xs = pts.map((p) => p.x), x0 = Math.min(...xs) - 0.25, x1 = Math.max(...xs) + 0.25;
    out.push({ kind: "poly", pts: [A({ x: x0, y: 0 }, -0.5), A({ x: x1, y: 0 }, -0.5), A({ x: x1, y: 0 }, 0.5), A({ x: x0, y: 0 }, 0.5)], cls: "floor3d" });
  }
  const act = Object.fromEntries(activation.map((m) => [m.id, m.value ?? 0]));
  // Leg muscles the leg model draws (legsAround) get no bar here.
  const modelled = new Set(r.legs3d && exercise.legModel?.geometry ? [...Object.keys(exercise.legModel.map ?? LEG_MAP), ...Object.keys(exercise.legModel.mapLeft ?? {})] : []);
  // The legs' sides: both, or where the 2D figure holds both legs (a front view), once.
  const legSides = r.legs3d ? [...new Set(r.legs3d.map((l) => l.side * HIP))] : [HIP, -HIP];
  for (const m of exercise.muscles.filter((x) => x.draw && r.segs[x.draw.seg] && x.draw.seg !== "trunk" && !modelled.has(x.id))) {
    const [from, to] = r.segs[m.draw.seg];
    const l = Math.hypot(to.x - from.x, to.y - from.y) || 1, u = { x: (to.x - from.x) / l, y: (to.y - from.y) / l }, n = { x: -u.y, y: u.x };
    // Half the 2D figure's offset in its plane, and as much out to the side: on the limb's outer
    // front or back, so a prone body (plank) doesn't hide the front of its thighs against the floor.
    const off = (m.draw.offset ?? 0) / 2;
    const at = (t) => ({ x: from.x + u.x * t + n.x * off, y: from.y + u.y * t + n.y * off });
    const v = act[m.id] ?? 0, title = `${m.name}: ${Math.round(v * 100)}%`;
    for (const s of legSides) {
      const [s0, s1] = m.draw.along.map((q) => legSide(at(q), s) + Math.sign(s) * Math.abs(off));
      const tags = { title, top: 0.05, radii: stripRadii(m.draw.w), m: m.id, side: s > 0 ? 0 : 1 };
      line(P(at(m.draw.along[0]), s0), P(at(m.draw.along[1]), s1), m.draw.w, "muscle-base", tags);
      line(P(at(m.draw.along[0]), s0), P(at(m.draw.along[1]), s1), m.draw.w, "muscle-on", { ...tags, opacity: v });
    }
  }
  return out;
}

/**
 * The legs of a result with `legs3d` ([{hip, knee, ankle, toe?, side, left}] in the 2D frame; side
 * × the hip half-width towards the body's right; no toe = the foot points forward): each leg drawn
 * and, with the exercise's `legModel` loaded, its muscles along the Rajagopal et al. 2016 paths
 * (js/legmodel.js), shaded by the exercise muscle they belong to (`legModel.map`, `mapLeft` for a
 * left leg doing other work: the Copenhagen plank's lower leg). A left leg is a right one in a world
 * mirrored about the body's mid-plane. Display only.
 */
function legsAround(r, exercise, activation, F, place) {
  const out = [], HIP = 0.09;
  const line = (a, b, w, cls, extra) => out.push({ kind: "line", a, b, w, cls, ...extra });
  const legs = r.legs3d.map((l) => {
    // `foot`: the foot's (or, on the knees, the knee's) distance from the middle where it isn't under the hip; `back`: a shin that long pointing back, square to the drawing.
    const P = (p, z = HIP) => plus(F.W(p), F.Z, l.side * z), d = (p) => Math.hypot(p.x - l.hip.x, p.y - l.hip.y), out = l.foot ?? HIP;
    const H = P(l.hip), K = P(l.knee, HIP + (out - HIP) * Math.min(1, d(l.knee) / (d(l.ankle) || 1))), A = l.back ? plus(K, F.X, -l.back) : P(l.ankle, out);
    const toe = l.back ? plus(A, F.X, -0.14) : l.toe ? P(l.toe, out) : plus(A, F.X, 0.16), heel = l.toe || l.back ? A : plus(A, F.X, -0.05);
    return { ...l, H, K, A, toe, heel };
  });
  for (const { H, K, A, toe, heel, left } of legs) {
    const cls = left ? "body back" : "body", part = left ? "legL" : "legR";
    line(H, K, 0.14, cls, { part }); line(K, A, 0.1, cls, { part }); line(heel, toe, 0.06, cls, { part });
  }
  const geo = exercise.legModel?.geometry;
  if (!geo) return out;
  // The mid-plane: between the hips, square to the body's right (F.Z).
  const n = F.Z, c = legs.reduce((s, l) => plus(s, l.H, 1 / legs.length), { x: 0, y: 0, z: 0 });
  const dotN = (p) => p.x * n.x + p.y * n.y + p.z * n.z;
  const mirP = (p) => plus(p, n, -2 * (dotN(p) - dotN(c)));
  const trunkTo = place.top ? F.W(place.top) : plus(F.W(place.at), F.Y, 0.5);
  const act = Object.fromEntries(activation.map((m) => [m.id, m.value ?? 0]));
  for (const l of legs) {
    const M = l.left ? mirP : (p) => p;
    // In the mirrored world the left leg is a right one: points mirror, the body's right stays F.Z.
    const frames = {
      trunk: { from: M(F.W(place.at)), to: M(trunkTo) }, pelvis: { from: M(F.W(place.at)), to: M(trunkTo), lateral: n },
      thigh: { from: M(l.H), to: M(l.K), lateral: n }, shank: { from: M(l.K), to: M(l.A) }, foot: { from: M(l.A), to: M(l.toe) },
    };
    const paths = legMusclePaths(geo, frames);
    if (!paths) continue;
    const map = (l.left ? exercise.legModel.mapLeft : null) ?? exercise.legModel.map ?? LEG_MAP;
    const owner = {};
    for (const m of exercise.muscles) for (const nm of map[m.id] ?? []) owner[nm] = m;
    for (const { name, fmax, lopt, pts } of paths) {
      const short = name.replace(/_r$/, ""), m = owner[short], w = 0.006 + 0.00022 * Math.sqrt(fmax);
      const own = LEG_MUSCLE_NAMES[short] ?? short, Own = own[0].toUpperCase() + own.slice(1);
      const side = l.left ? "left" : "right";
      const title = m ? `${Own} (${side}) · part of ${m.name}: ${Math.round((act[m.id] ?? 0) * 100)}%` : `${Own} (${side}, not estimated here)`;
      const q = pts.map(M);
      const strands = m && [modelStrand(short, q, fmax, lopt, FULL)];
      if (m) for (const s of muscleBelly(short, q, fmax, lopt)) {
        const tags = { title, model: true, radii: s.radii, fan: s.fan, m: m.id, side: l.left ? 1 : 0, strands };
        line(s.a, s.b, s.w, "muscle-base", tags);
        line(s.a, s.b, s.w, "muscle-on", { ...tags, opacity: act[m.id] ?? 0 });
      } else {
        for (let i = 1; i < q.length; i++) {
          line(q[i - 1], q[i], w * 0.5, "muscle-idle", { title, model: true });
        }
      }
    }
  }
  return out;
}

const BALL_LEG = { knee: { x: -0.24, y: -0.477 }, ankle: { x: -0.67, y: -0.477 } };
const rotZ = (th) => (p) => ({ x: p.x * Math.cos(th) - p.y * Math.sin(th), y: p.x * Math.sin(th) + p.y * Math.cos(th), z: p.z });
const mapPrims = (prims, T) => {
  const turned = new Map(); // strands are shared by the pieces of one muscle
  const strand = (s) => { if (!turned.has(s)) turned.set(s, { ...s, st: s.st.map((q) => ({ ...q, p: T(q.p) })), tendons: s.tendons.map((t) => t.map(T)) }); return turned.get(s); };
  return prims.map((p) => (p.kind === "line" ? { ...p, a: T(p.a), b: T(p.b), ...(p.strands ? { strands: p.strands.map(strand) } : {}) } : p.kind === "dot" ? { ...p, c: T(p.c) } : { ...p, pts: p.pts.map(T) }));
};

/**
 * Single-joint core exercises (crunch: `trunk3d.pose` "curl"; leg raise: "chain"): the lumbar model
 * on the body built from the exercise's 2D posture shapes and moving chain, in the exercise frame
 * (x towards the belly, y towards the head), then turned so the variant's gravity points down. In
 * the crunch the model bends by the curl angle (the whole curl as lumbar bend, a simplification:
 * a real crunch curls the upper back most); in the leg raise the trunk stays straight.
 */
export function trunkChainScene3d(data, exercise, variant, result, activation, gravity, tag = null) {
  const curl = exercise.trunk3d.pose === "curl";
  const { base, mid, tip } = result.pose;
  const out = [];
  const W = (p, z = 0) => ({ x: p.x, y: p.y, z });
  const line = (a, b, w, cls, extra) => out.push({ kind: "line", a, b, w, cls, ...extra });
  const HIP = 0.09, SH = 0.19;
  const P2 = ([x, y]) => ({ x, y });
  const boards = [];
  // The still body: wide pieces (pelvis, trunk) as a see-through outline, limbs on both sides
  // (arms above the hips, legs below), equipment as two rails.
  for (const sh of exercise.postures?.[variant.posture] ?? []) {
    if (sh.shape === "circle") { out.push({ kind: "dot", c: W(P2(sh.at)), r: sh.r, cls: sh.class ?? "body", ...(sh.class ? {} : { part: "head" }) }); continue; }
    let a = P2(sh.from), b = P2(sh.to);
    // On the ball: hips on it, shins upright, feet flat on the floor (as the 2D figure, bodyfig.js).
    if (variant.posture === "ball" && sh.w === 0.12) b = BALL_LEG.knee;
    if (variant.posture === "ball" && sh.w === 0.1) { a = BALL_LEG.knee; b = BALL_LEG.ankle; }
    if (sh.class === "equipment") {
      // Lying on the floor: the floor plane replaces the 2D floor line. Hanging: the bar runs across. Benches: two rails.
      if (variant.posture === "floor" || variant.posture === "lying") continue;
      if (variant.posture === "hanging") { const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; line(W(m, -0.45), W(m, 0.45), 0.035, "equipment"); continue; }
      // Benches: a long piece is the padded board (on two legs, added once the scene is turned),
      // a short one a roller across the legs.
      if (Math.hypot(b.x - a.x, b.y - a.y) > 0.5) {
        out.push({ kind: "poly", pts: [W(a, -0.16), W(b, -0.16), W(b, 0.16), W(a, 0.16)], cls: "plate3d bench3d" });
        boards.push([a, b]);
      } else {
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        line(W(m, -0.2), W(m, 0.2), 0.08, "equipment");
      }
      continue;
    }
    if (sh.w >= 0.18) { line(W(a), W(b), sh.w * 1.15, "body ghost", { part: "torso" }); continue; }
    const s = Math.min(a.y, b.y) > 0.3 ? SH : HIP;
    for (const z of [s, -s]) line(W(a, z), W(b, z), sh.w, z > 0 ? "body" : "body back", { part: `limb${z > 0 ? "R" : "L"}${s}` });
    // The feet at the end of the shins: flat on the floor, or square to the shin (hooked on the decline bench).
    if (s === HIP && sh.w < 0.115) {
      const l = Math.hypot(b.x - a.x, b.y - a.y) || 1, u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l };
      const t = variant.posture === "decline" ? { x: -u.y, y: u.x } : { x: 0, y: -1 }, d = variant.posture === "decline" ? u : { x: -1, y: 0 };
      const at = (k) => ({ x: b.x + t.x * k + d.x * 0.05, y: b.y + t.y * k + d.y * 0.05 });
      for (const z of [s, -s]) line(W(at(-0.05), z), W(at(0.17), z), 0.06, z > 0 ? "body" : "body back", { part: `limb${z > 0 ? "R" : "L"}${s}`, seg: "foot" });
    }
  }
  // The moving chain: the curling upper trunk (outline + head) or the legs.
  const SD = exercise.segments.draw;
  if (curl) {
    line(W(base), W(mid), 0.23, "body ghost", { part: "torso" }); // as thick as the dressed trunk, so it lies on the floor
    // Arms crossed on the chest, or the hands behind the head.
    const l = Math.hypot(mid.x - base.x, mid.y - base.y) || 1, up = { x: (mid.x - base.x) / l, y: (mid.y - base.y) / l }, fw = { x: up.y, y: -up.x };
    const at = (u, f) => ({ x: mid.x + up.x * u + fw.x * f, y: mid.y + up.y * u + fw.y * f });
    for (const s of [1, -1]) {
      const o = { part: s > 0 ? "armR" : "armL" }, cls = s > 0 ? "body" : "body back";
      const [E, H] = variant.id === "floor-head" ? [W(at(0.12, 0.05), s * 0.42), W(at(0.2, -0.07), s * 0.07)] : [W(at(-0.2, 0.13), s * 0.25), W(at(-0.07, 0.17 + s * 0.012), -s * 0.09)];
      line(W(mid, s * SH), E, 0.07, cls, { ...o, seg: "upperArm" }); line(E, H, 0.06, cls, { ...o, seg: "forearm" });
    }
    const h = SD?.head ? { x: mid.x + (tip.x - mid.x) * SD.head.at, y: mid.y + (tip.y - mid.y) * SD.head.at } : tip;
    out.push({ kind: "dot", c: W(h), r: SD?.head?.r ?? 0.11, cls: "body", part: "head" });
  } else {
    for (const z of [HIP, -HIP]) {
      const o = { part: `leg${z > 0 ? "R" : "L"}`, chain: true }, cls = z > 0 ? "body" : "body back";
      line(W(base, z), W(mid, z), SD?.w?.[0] ?? 0.14, cls, o);
      line(W(mid, z), W(tip, z), SD?.w?.[1] ?? 0.1, cls, o);
    }
    // The feet, toes to the front of the shins; the hip flexors along the leg model's paths.
    const l0 = Math.hypot(tip.x - mid.x, tip.y - mid.y) || 1, d0 = { x: (tip.x - mid.x) / l0, y: (tip.y - mid.y) / l0 }, ankle = { x: tip.x - d0.x * 0.05, y: tip.y - d0.y * 0.05 };
    for (const z of [HIP, -HIP]) line(W(ankle, z), W({ x: tip.x - d0.y * 0.15, y: tip.y + d0.x * 0.15 }, z), 0.06, z > 0 ? "body" : "body back", { part: `leg${z > 0 ? "R" : "L"}`, chain: true, seg: "foot" });
    const legs3d = [1, -1].map((side) => ({ hip: base, knee: mid, ankle, toe: { x: ankle.x - d0.y * 0.16, y: ankle.y + d0.x * 0.16 }, side, left: side < 0 }));
    const F = bodyFrame("sagittal", { x: 0, y: 1 }), modelled = exercise.legModel?.geometry ? Object.keys(exercise.legModel.map) : [];
    out.push(...legsAround({ legs3d }, exercise, activation, F, { at: base, top: { x: 0, y: 0.52 } }).filter((p) => !/(^| )body( |$)/.test(p.cls)).map((p) => ({ ...p, chain: true })));
    // Muscles drawn on the legs without it, shaded by their effort.
    const act = Object.fromEntries(activation.map((m) => [m.id, m.value ?? 0]));
    const segs = { proximal: [base, mid], distal: [mid, tip] };
    for (const m of exercise.muscles.filter((x) => x.draw && segs[x.draw.seg] && x.draw.along && !modelled.includes(x.id))) {
      const [from, to] = segs[m.draw.seg];
      const l = Math.hypot(to.x - from.x, to.y - from.y) || 1, u = { x: (to.x - from.x) / l, y: (to.y - from.y) / l }, n = { x: -u.y, y: u.x };
      const at = (t) => ({ x: from.x + u.x * t + n.x * (m.draw.offset ?? 0), y: from.y + u.y * t + n.y * (m.draw.offset ?? 0) });
      const v = act[m.id] ?? 0, title = `${m.name}: ${Math.round(v * 100)}%`;
      for (const z of [HIP, -HIP]) {
        const tags = { title, top: 0.05, chain: true, radii: stripRadii(m.draw.w), m: m.id, side: z > 0 ? 0 : 1 };
        line(W(at(m.draw.along[0]), z), W(at(m.draw.along[1]), z), m.draw.w, "muscle-base", tags);
        line(W(at(m.draw.along[0]), z), W(at(m.draw.along[1]), z), m.draw.w, "muscle-on", { ...tags, opacity: v });
      }
    }
  }
  // The lumbar model: on the pivot (crunch) or 10 cm above the hip (leg raise), trunk along +y.
  const place = curl
    ? { flexDeg: result.angle ?? 0, at: W(base), up: { x: 0, y: 1 }, top: mid, plane: "sagittal" }
    : { flexDeg: 0, at: { x: 0, y: 0.1 }, up: { x: 0, y: 1 }, top: { x: 0, y: 0.52 }, plane: "sagittal" };
  const all = [...trunkScene3d(data, exercise, activation, place, tag), ...out];
  // Turn the scene so gravity points down (lying: the back on the floor), and add the floor.
  const g = gravity ?? { x: 0, y: -1 };
  // No gravity in the plane: leave the scene (and the bench legs below) unturned.
  const R = Math.hypot(g.x, g.y) > 1e-9 ? rotZ(Math.atan2(-1, 0) - Math.atan2(g.y, g.x)) : (p) => p;
  const turned = mapPrims(all, R);
  // What the trunk (or the legs) weighs, at its centre of mass, and its lever about the joint, as in the 2D figure.
  if (Math.hypot(g.x, g.y) > 1e-9 && result.limbs?.length) {
    const lifted = liftedWeight(result), c = R(W(lifted.at)), j = R(W(base)), foot = { x: c.x, y: j.y, z: 0 }, what = exercise.segments.massLabel ?? "limb";
    const top = (a, b, w, cls, extra) => turned.push({ kind: "line", a, b, w, cls, top: true, chain: true, ...extra });
    top({ ...c, y: Math.max(c.y, j.y) + 0.05 }, { ...c, y: Math.min(c.y, j.y) - 0.25 }, 0.006, "line-of-action");
    turned.push({ kind: "dot", c, r: 0.014, cls: "mq-com", top: true, chain: true });
    top(c, { ...c, y: c.y - 0.22 }, 0.014, "force", { arrow: true, label: `${what}${result.force.mag > 0 ? " + load" : ""} ${Math.round(lifted.N)} N`, labelCls: "force-label", labelAt: "b" });
    if (Math.abs(c.x - j.x) > 0.005) top(j, foot, 0.012, "moment-arm ma-joint", { label: `lever ${Math.round(Math.abs(c.x - j.x) * 100)} cm` });
  }
  if (variant.posture === "hanging") return turned;
  // The floor under the still body, not the moving legs: it stays put through the lift (as in the 2D figure).
  const ys = turned.filter((p) => !p.chain).flatMap((p) => (p.kind === "line" ? [p.a.y - p.w / 2, p.b.y - p.w / 2] : p.kind === "dot" ? [p.c.y - p.r] : p.pts.map((q) => q.y)));
  const xs = turned.flatMap((p) => (p.kind === "line" ? [p.a.x, p.b.x] : p.kind === "dot" ? [p.c.x] : p.pts.map((q) => q.x)));
  const y0 = Math.min(...ys) - 0.005, x0 = Math.min(...xs) - 0.2, x1 = Math.max(...xs) + 0.2;
  // Bench legs: from a fifth and four fifths along each board down to the floor, both sides.
  const legs = boards.flatMap(([a, b]) => [0.2, 0.8].flatMap((t) => [0.12, -0.12].map((z) => {
    const q = R(W({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, z));
    return { kind: "line", a: q, b: { x: q.x, y: y0, z: q.z }, w: 0.04, cls: "equipment" };
  })));
  return [{ kind: "poly", pts: [[x0, -0.6], [x1, -0.6], [x1, 0.6], [x0, 0.6]].map(([x, z]) => ({ x, y: y0, z })), cls: "floor3d" }, ...legs, ...turned];
}

/**
 * The Pallof press (`trunk3d.pose` "standing"): the solver's top view (x the right side, y forward)
 * stood up: an upright body (or half kneeling) with the lumbar model straight on it, the arms from
 * the shoulders to the hands at the solver's hand height, and the cable level to its anchor.
 */
export function pallofScene3d(data, exercise, variant, result, activation, body, tag = null) {
  const L = body.lengths, P = variant.params ?? {};
  const kneel = /kneel/.test(variant.id);
  const hipY = kneel ? L.thigh + 0.05 : L.ankleHeight + L.shank + L.thigh;
  const l5Y = hipY + body.trunkParts.l5s1, sY = hipY + L.trunk, hY = l5Y + (P.handHeight ?? 0.35);
  const T = (p, h) => ({ x: p.y, y: h, z: p.x }); // top view → world: forward = 2D y, the right side = 2D x
  const out = [];
  const line = (a, b, w, cls, extra) => out.push({ kind: "line", a, b, w, cls, ...extra });
  const HIP = 0.09;
  // Legs: standing, or half kneeling (front thigh level, back knee on the floor).
  for (const [z, front] of [[HIP, true], [-HIP, false]]) {
    const o = { part: `leg${z > 0 ? "R" : "L"}` }, cls = z > 0 ? "body" : "body back";
    const hip = { x: 0, y: hipY, z };
    if (!kneel) {
      const knee = { x: 0, y: hipY - L.thigh, z }, ankle = { x: 0, y: L.ankleHeight, z };
      line(hip, knee, 0.14, cls, o); line(knee, ankle, 0.1, cls, o); line({ x: -L.heel, y: 0.03, z }, { x: L.footFront, y: 0.03, z }, 0.06, cls, o);
    } else if (front) {
      const knee = { x: L.thigh, y: L.ankleHeight + L.shank, z }, ankle = { x: L.thigh, y: L.ankleHeight, z };
      line(hip, knee, 0.14, cls, o); line(knee, ankle, 0.1, cls, o); line({ x: L.thigh - L.heel, y: 0.03, z }, { x: L.thigh + L.footFront, y: 0.03, z }, 0.06, cls, o);
    } else {
      const knee = { x: 0, y: 0.05, z };
      line(hip, knee, 0.14, cls, o); line(knee, { x: -L.shank, y: 0.05, z }, 0.1, cls, o);
    }
  }
  line({ x: 0, y: hipY, z: 0 }, { x: 0, y: sY, z: 0 }, 0.3 * 1.15, "body ghost", { part: "torso" });
  out.push({ kind: "dot", c: { x: 0, y: sY + 0.22, z: 0 }, r: 0.11, cls: "body", part: "head" });
  for (const { from, to, elbow } of result.arms ?? []) {
    const s = T(from, sY), e = T(elbow ?? { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, (sY + hY) / 2), h = T(to, hY);
    const cls = from.x > 0 ? "body" : "body back", part = `arm${from.x > 0 ? "R" : "L"}`;
    line(s, e, 0.07, cls, { part }); line(e, h, 0.06, cls, { part });
  }
  for (const p of result.props ?? []) {
    if (p.cls === "cable") line(T(p.a, hY), T(p.b, hY), 0.012, "cable");
    else { const c = T({ x: (p.a.x + p.b.x) / 2, y: (p.a.y + p.b.y) / 2 }, 0); line(c, { ...c, y: hY + 0.4 }, 0.06, "equipment"); out.push({ kind: "dot", c: { ...c, y: hY + 0.4 }, r: 0.04, cls: "equipment" }); } // the dot: seen from above
  }
  out.push(...leverLines(result.joints.filter((j) => !j.noDraw).map((j) => ({ id: j.id, momentArm: j.momentArm, at: T(j.at, hY), foot: T(j.foot, hY), dir: { x: j.resultant.y, y: 0, z: j.resultant.x } }))));
  out.push({ kind: "poly", pts: [[-0.8, -1.7], [1.0, -1.7], [1.0, 0.6], [-0.8, 0.6]].map(([x, z]) => ({ x, y: 0, z })), cls: "floor3d" });
  const frame = { X: { x: 1, y: 0, z: 0 }, Y: { x: 0, y: 1, z: 0 }, Z: { x: 0, y: 0, z: 1 }, at: { x: 0, y: l5Y, z: 0 }, trunk: L.trunk - body.trunkParts.l5s1 };
  return [...trunkScene3d(data, exercise, activation, { frame, flexDeg: 0 }, tag), ...out];
}
