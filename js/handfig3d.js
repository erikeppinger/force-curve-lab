// 3D hand view for the edge lift: bones and every muscle's path from the ARMS hand model
// (data/opensim/arms-hand.json, NON-COMMERCIAL licence: the view says so), at the grip's preset
// posture. The flexor tendons the edge-lift statics computes (FDP, FDS per finger) are coloured by
// their tension ÷ that finger's maximum; the other muscles are drawn grey (not modelled).
//
// Hand frame (export, right-handed): x along the middle metacarpal towards the fingers, y to the
// palm, z towards the thumb. Drawn with the fingers pointing right (x), back of the hand up.

// Turned 180° about the finger axis (y → −y, z → −z): back of the hand up, no mirroring.
const v3 = ([x, y, z]) => ({ x, y: -y, z: -z });
const SLIP = { I: "index", M: "middle", R: "ring", L: "little" };

/** The muscle's finger and tendon for the app's statics ("FDPI" → index fdp), or null. */
export function tendonOf(name) {
  const m = /^(FDP|FDS)([IMRL])$/.exec(name);
  return m ? { finger: SLIP[m[2]], tendon: m[1].toLowerCase() } : null;
}

/** Display name of an ARMS muscle (abbreviation as in the model, with a plain name for the main ones). */
const NAMES = { FDP: "Deep finger flexor (FDP)", FDS: "Superficial finger flexor (FDS)", EDC: "Finger extensor (EDC)", LUM: "Lumbrical", FPL: "Long thumb flexor (FPL)",
  ECRL: "Wrist extensor ECRL", ECRB: "Wrist extensor ECRB", ECU: "Wrist extensor ECU", FCR: "Wrist flexor FCR", FCU: "Wrist flexor FCU", PL: "Palmaris longus" };
export const nameOf = (n) => { const k = Object.keys(NAMES).find((p) => n.startsWith(p)); return k ? `${NAMES[k]}${n.length > k.length ? ` ${n.slice(k.length)}` : ""}` : n; };

/**
 * Primitives for js/view3d.js. `posture`: the ARMS export's posture (joints, muscles); `valueOf(name)`:
 * each ARMS muscle's activation 0–1, or null when the statics don't model it; `to`: hand frame → view.
 */
export function handScene3d(posture, valueOf, to = v3) {
  const prims = handPrims(posture, valueOf, { v3: to, share: "of its maximum" });
  const w = posture.joints.wrist;
  // Forearm stub (clipped by the frame): three lines side by side, as wide as the model's tendons run there.
  for (const z of [-0.014, 0, 0.01]) prims.push({ kind: "line", a: to([w[0] - 0.08, w[1] + 0.005, w[2] + z]), b: to([w[0], w[1] + 0.005, w[2] + z]), w: 0.05, cls: "body back", part: "hand" });
  return prims;
}

/** The hand's bones and muscle paths. v3: hand frame → view; share: what a value is a share of; belly(name, muscle, points, cls, clsOn, title, value): its own drawing of a muscle's belly, or null. */
export function handPrims(posture, valueOf, { v3, share: of, belly: ownBelly }) {
  const prims = [];
  const L = (a, b, w, cls, extra) => prims.push({ kind: "line", a: v3(a), b: v3(b), w, cls, ...extra });
  const J = posture.joints;
  // Bones: metacarpals and phalanges as body lines, thinner towards the tips; the thumb likewise.
  // See-through ("back"), so the tendons and muscles on the far side show from every angle.
  for (const f of ["index", "middle", "ring", "little"]) {
    const p = J[f];
    L(J.wrist, p[0], 0.012, "body back", { bone: true });
    for (let i = 0; i + 1 < p.length; i++) L(p[i], p[i + 1], [0.016, 0.014, 0.012, 0.011][i] ?? 0.011, "body back", { bone: true });
  }
  for (let i = 0; i + 1 < J.thumb.length; i++) L(J.thumb[i], J.thumb[i + 1], 0.018, "body back", { bone: true });
  L(J.wrist, J.thumb[0], 0.014, "body back", { bone: true });
  // Muscles along their model paths: the belly from the origin, then the tendon (its length from
  // the model, measured back from the insertion), drawn thinner and in its own colour (the finger
  // flexors' as in the 2D finger figure: FDP, FDS); both shaded by the muscle's force (a tendon
  // carries its muscle's force).
  for (const [name, m] of Object.entries(posture.muscles)) {
    const t = tendonOf(name);
    const value = valueOf(name);
    const share = value == null ? "not modelled (path only)" : `${Math.round(value * 100)}% ${of}`;
    const [belly, tendon] = splitPath(m.path, m.tendon ?? 0);
    const draw = (pts, w, base, on, title) => {
      for (let i = 1; i < pts.length; i++) {
        L(pts[i - 1], pts[i], w, value == null ? `${base}-idle` : `${base}-base`, { title, top: 20 });
        if (value != null) L(pts[i - 1], pts[i], w, on, { opacity: value, title, top: 20 });
      }
    };
    const title = `${nameOf(name)}, muscle: ${share}`, own = ownBelly?.(name, m, belly, value == null ? "muscle-idle" : "muscle-base", "muscle-on", title, value);
    if (own) prims.push(...own);
    else draw(belly, t ? 0.0045 : 0.0035, "muscle", "muscle-on", title);
    draw(tendon, t ? 0.0025 : 0.002, "tendon", t ? `tendon-on tendon-${t.tendon}` : "tendon-on", `${nameOf(name)}, tendon: ${value == null ? "not modelled (path only)" : `carries ${share}`}`);
  }
  return prims;
}

/** A muscle path split `tendon` metres back from its insertion: [belly points, tendon points] (sharing the split point). */
export function splitPath(path, tendon) {
  let left = tendon;
  for (let i = path.length - 1; i > 0; i--) {
    const a = path[i - 1], b = path[i], l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (l >= left) {
      const c = b.map((x, k) => x + ((a[k] - x) * left) / (l || 1));
      return [[...path.slice(0, i), c], [c, ...path.slice(i)]];
    }
    left -= l;
  }
  return [[], path]; // all tendon
}

/**
 * A muscle path kept inside the drawn fingers and thumb: the model's tendons run up to 13 mm from the
 * phalanges' axes (they bow across the thumb's joints), farther than the drawn skin. Points beside a
 * phalanx move straight towards its axis, to at most `most` metres; the palm and forearm stay as they are.
 * Drawing only: the model's lever arms are untouched.
 */
export function insideSkin(path, joints, most = 0.0065) {
  const bones = ["index", "middle", "ring", "little"].flatMap((f) => [1, 2, 3].map((i) => [joints[f][i], joints[f][i + 1]])).concat([[joints.thumb[1], joints.thumb[2]], [joints.thumb[2], joints.thumb[3]]]);
  return path.map((p) => {
    let best = null;
    for (const [a, b] of bones) {
      const u = sub(b, a), L2 = dot(u, u), t = dot(sub(p, a), u) / L2;
      if (t < -0.35 || t > 1.1) continue;
      const c = add(a, mul(u, t)), d = Math.hypot(...sub(p, c));
      if (!best || d < best.d) best = { c, d };
    }
    return best && best.d > most && best.d < 0.016 ? add(best.c, mul(sub(p, best.c), most / best.d)) : p;
  });
}

/** The skin between the thumb and the index finger (the web) and between the metacarpals (the palm), as lines side by side. */
export function palmPrims(J, to) {
  const prims = [], at = (a, b, t) => add(a, mul(sub(b, a), t)), L = (a, b, w) => prims.push({ kind: "line", a: to(a), b: to(b), w, cls: "body back", part: "hand" });
  const rays = ["index", "middle", "ring", "little"].map((f) => J[f]), [base, mp] = J.thumb, [mc, knuckle, pip] = J.index;
  for (let i = 0; i < 3; i++) for (const t of [0.25, 0.4, 0.55, 0.7, 0.85, 1]) L(at(rays[i][0], rays[i][1], t), at(rays[i + 1][0], rays[i + 1][1], t), 0.013);
  // The web's free edge sags towards the wrist: its outer lines bend at their middle.
  const N = 9;
  for (let i = 0; i <= N; i++) {
    const s = i / N, a = s < 0.75 ? at(mc, knuckle, 0.2 + (0.8 * s) / 0.75) : at(knuckle, pip, (0.15 * (s - 0.75)) / 0.25), b = at(base, mp, 0.15 + 0.8 * s);
    const m = add(at(a, b, 0.5), mul(sub(at(mc, base, 0.5), at(a, b, 0.5)), 0.22 * s));
    L(a, m, 0.011); L(m, b, 0.011);
  }
  return prims;
}

/**
 * Pinch lift: the whole-hand model's activations (pincer.js pinchHand: thumb muscles by their ARMS
 * names, FDP_index, FDS_index, EXT_index ...) on the ARMS muscles; the finger extensor estimate is
 * shown on the EDC slip. Muscles the model leaves out are null (drawn grey).
 */
export function pinchValueOf(act) {
  return (name) => {
    if (!act) return null;
    const m = /^(FDP|FDS|EDC)([IMRL])$/.exec(name);
    const key = m ? `${m[1] === "EDC" ? "EXT" : m[1]}_${SLIP[m[2]]}` : name;
    return act[key] == null ? null : Math.max(0, Math.min(1, act[key]));
  };
}

const sub = (a, b) => a.map((x, i) => x - b[i]), add = (a, b) => a.map((x, i) => x + b[i]), mul = (a, s) => a.map((x) => x * s);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const PAD = 0.008; // soft tissue between a pad's bone point and the block (half of tools/arms_pinch_span.py's 16 mm)

/**
 * The block's own axes in the hand frame: c (a point on the finger pads' bones), n (across the block,
 * from the fingers' face to the thumb's), up (along the faces), e (along the row of fingers), top
 * (the block's top edge above c) and the finger and thumb pads. From the posture's own `face`
 * (exported with the four-finger contact postures: the fingers lie along it), else fitted to the
 * pads (60% along each distal phalanx), facing as the first finger's pad does (square to its distal
 * phalanx, in its bending plane), running along the knuckles, the top edge at the DIP joints.
 */
export function blockAxes(posture, fingers = ["index", "middle"]) {
  const J = posture.joints;
  const pads = fingers.map((f) => { const [, , , d, t] = J[f]; return add(d, mul(sub(t, d), 0.6)); });
  const th = J.thumb, thumb = add(th.at(-2), mul(sub(th.at(-1), th.at(-2)), 0.6));
  if (posture.face) {
    const F = posture.face, n = unit(F.n), up = unit(F.up);
    return { c: F.point, n, up, e: unit(cross(up, n)), top: F.top, pads, thumb };
  }
  const [, , m, d, t] = J[fingers[0]], ax = unit(sub(t, d));
  let n = unit(cross(cross(unit(sub(d, m)), ax), ax));
  if (dot(n, sub(m, t)) < 0) n = mul(n, -1); // the palm side: back towards the curl
  const c = mul(pads.reduce(add), 1 / pads.length);
  const e = unit(sub(J[fingers[0]][1], J[fingers.at(-1)][1])); // along the knuckles
  n = unit(sub(n, mul(e, dot(n, e))));
  if (dot(sub(thumb, c), n) < 0) n = mul(n, -1);
  let up = cross(n, e);
  if (dot(sub(J.middle[1], c), up) < 0) up = mul(up, -1); // towards the knuckles
  return { c, n, up, e, top: Math.min(...fingers.map((f) => dot(sub(J[f][3], c), up))), pads, thumb };
}

/**
 * Hand frame → the hanging block's frame (m): x across the block (0 = its middle, the fingers' face on
 * the left, the thumb's on the right), y up along the faces (0 = the finger pads), z towards the
 * viewer on the index finger's side. A pure turn and shift: a right hand stays one.
 */
export function hangFrame(axes, widthMm) {
  const { c, n, up } = axes, z = cross(n, up);
  return (p) => { const d = sub(p, c); return { x: dot(d, n) - PAD - widthMm / 2000, y: dot(d, up), z: dot(d, z) }; };
}

/**
 * The block between the thumb pad and the pads of `fingers`: a see-through box `widthMm` wide on
 * `blockAxes`; the thumb's face lies `widthMm` across from the fingers'. It runs along the row (past
 * the thumb if it sits beyond the index). `to`: hand frame → view.
 */
export function pinchBlock(posture, widthMm, fingers = ["index", "middle"], to = v3) {
  const { c, n, up, e, top, pads, thumb } = blockAxes(posture, fingers);
  const along = [...pads, thumb].map((p) => dot(sub(p, c), e));
  const N = [PAD, PAD + widthMm / 1000], E = [Math.min(...along) - 0.012, Math.max(...along) + 0.012], U = [Math.min(0, dot(sub(thumb, c), up)) - 0.055, top];
  const corner = (i, j, k) => to(add(c, add(mul(n, N[i]), add(mul(e, E[j]), mul(up, U[k])))));
  const faces = [[[0, 0, 0], [0, 1, 0], [0, 1, 1], [0, 0, 1]], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]], [[0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]],
    [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]];
  return faces.map((fc) => ({ kind: "poly", pts: fc.map(([i, j, k]) => corner(i, j, k)), cls: "plate3d block3d", block: true }));
}

/** The pinch block and the hand holding it, the block hanging straight down, with the forces on it (r: analyzePinch's result). */
export function pinchScene3d(model, widthMm, fingers, r, valueOf) {
  const posture = { ...model, muscles: Object.fromEntries(Object.entries(model.muscles).map(([n, m]) => [n, { ...m, path: insideSkin(m.path, model.joints) }])) };
  const axes = blockAxes(posture, fingers), to = hangFrame(axes, widthMm), w = widthMm / 1000;
  const hand = handScene3d(posture, valueOf, to).map((p) => (p.cls === "body back" ? { ...p, part: "hand" } : p)); // one outline round the bones, palm and web
  const prims = [...palmPrims(posture.joints, to), ...hand, ...pinchBlock(posture, widthMm, fingers, to)];
  if (!(r?.squeezeN > 0)) return prims;
  const block = prims.filter((p) => p.block).flatMap((p) => p.pts), z = block.reduce((s, p) => s + p.z, 0) / block.length, bottom = Math.min(...block.map((p) => p.y));
  const y = Math.min(to(axes.thumb).y, axes.top - 0.008), arrow = (a, b, cls, label) => prims.push({ kind: "line", a, b, w: 0.004, cls, arrow: cls === "force" ? true : "friction", top: true, ...(label ? { label, labelCls: cls === "force" ? "force-label" : "pf-friction-label" } : {}) });
  for (const [s, F, who] of [[-1, r.friction.fingers, "fingers"], [1, r.friction.thumb, "thumb"]]) {
    arrow({ x: s * (w / 2 + 0.045), y, z }, { x: s * (w / 2), y, z }, "force", `${who} squeeze ${Math.round(r.squeezeN)} N`);
    const l = (0.04 * F) / r.W;
    if (F > 0) arrow({ x: s * (w / 2 - 0.004), y: y - l / 2, z }, { x: s * (w / 2 - 0.004), y: y + l / 2, z }, "pf-friction");
  }
  arrow({ x: 0, y: bottom, z }, { x: 0, y: bottom - 0.04, z }, "force", `weight ${Math.round(r.W)} N`);
  return prims;
}
