// The 2D mannequin: body parts as smooth outlines hung on the joints the statics use, so a figure reads as a
// person in every posture. Pure geometry in metres (closed outlines as point lists; bodyfig.js draws them).
// Outlines and muscle thickness are drawn for an average build, not measured. Where muscles start and end
// follows the OpenSim models in data/opensim (legs: Rajagopal, chest and arm: Stanford-VA, trunk:
// Christophy; tests/mannequin.test.mjs compares them). Joints, angles and levers come from the statics.
// Side view: a segment runs from its proximal to its distal joint, and its front lies to the left of that
// direction (a standing body faces +x). Profiles: [share of the length, front half, back half] in metres.

export const add = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
export const unit = (v) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
/** The front side of a direction. */
export const front = (u) => ({ x: -u.y, y: u.x });

export const PROFILE = {
  upperArm: [[-0.2, 0.024, 0.024], [-0.1, 0.057, 0.046], [0.02, 0.063, 0.054], [0.2, 0.055, 0.052], [0.55, 0.05, 0.046], [0.85, 0.036, 0.038], [1, 0.036, 0.036], [1.08, 0.02, 0.02]],
  forearm: [[-0.08, 0.02, 0.02], [0, 0.036, 0.036], [0.2, 0.043, 0.039], [0.5, 0.034, 0.032], [0.76, 0.024, 0.023], [0.86, 0.03, 0.028], [0.98, 0.036, 0.034], [1.08, 0.022, 0.022]],
  thigh: [[-0.1, 0.05, 0.06], [0, 0.082, 0.096], [0.2, 0.086, 0.09], [0.5, 0.076, 0.072], [0.85, 0.055, 0.053], [1, 0.054, 0.05], [1.08, 0.03, 0.03]],
  shank: [[-0.08, 0.032, 0.032], [0, 0.052, 0.05], [0.12, 0.049, 0.067], [0.3, 0.044, 0.076], [0.55, 0.037, 0.06], [0.78, 0.031, 0.044], [0.94, 0.034, 0.046], [1.04, 0.026, 0.044]],
  // Shoulder joint → hip joint.
  trunk: [[-0.17, 0.035, 0.05], [-0.06, 0.068, 0.088], [0.1, 0.105, 0.108], [0.28, 0.12, 0.108], [0.5, 0.102, 0.086], [0.68, 0.092, 0.08], [0.86, 0.098, 0.102], [1, 0.088, 0.115], [1.12, 0.05, 0.075]],
  neck: [[-0.3, 0.05, 0.06], [0.3, 0.048, 0.054], [1, 0.046, 0.052]],
};

/** A head in profile: [front, up] from its centre (m). */
const HEAD = [[0, 0.122], [0.055, 0.112], [0.086, 0.07], [0.09, 0.028], [0.104, -0.012], [0.09, -0.03], [0.088, -0.062], [0.072, -0.1], [0.03, -0.098], [-0.03, -0.078], [-0.082, -0.045], [-0.1, 0.02], [-0.08, 0.085], [-0.04, 0.115]];
/** A foot in profile, flat on the floor: [towards the toes, up] from the ankle joint (m). */
const FOOT = [[-0.034, 0.04], [-0.046, 0], [-0.058, -0.04], [-0.054, -0.07], [-0.036, -0.08], [0.0, -0.079], [0.05, -0.066], [0.1, -0.075], [0.14, -0.08]];
const FOOT_TOP = [[0.155, -0.052], [0.14, -0.04], [0.095, -0.01], [0.055, 0.022], [0.034, 0.05]];
const TOES = [[0.13, -0.08], [0.2, -0.08], [0.212, -0.068], [0.2, -0.055], [0.14, -0.046]];

/** A point and direction at share s of a polyline's length (extended straight past its ends). */
export function along(axis, s) {
  const seg = axis.slice(1).map((p, i) => Math.hypot(p.x - axis[i].x, p.y - axis[i].y)), total = seg.reduce((a, b) => a + b, 0);
  let d = s * total, i = 0;
  while (i < seg.length - 1 && d > seg[i]) d -= seg[i++];
  const u = unit(sub(axis[i + 1], axis[i]));
  return { p: add(axis[i], u, d), u, total };
}

/** Outline round an axis (polyline) with a profile. */
export function tube(axis, profile) {
  const f = [], b = [];
  for (const [s, wf, wb] of profile) {
    const { p, u } = along(axis, s), n = front(u);
    f.push(add(p, n, wf)); b.push(add(p, n, -wb));
  }
  return [...f, ...b.reverse()];
}

/** A curve from a to b bending towards c (quadratic Bézier), as a polyline. */
export const arc = (a, c, b, n = 12) => Array.from({ length: n + 1 }, (_, i) => mix(mix(a, c, i / n), mix(c, b, i / n), i / n));

/** A muscle belly round a curve: spindle of the given greatest half-width; `peak`: where it is thickest. */
export function belly(axis, half, { peak = 0.5, blunt = 0.7 } = {}) {
  const at = (s) => half * Math.sin(Math.PI * (s < peak ? (0.5 * s) / peak : 0.5 + (0.5 * (s - peak)) / (1 - peak))) ** blunt;
  return tube(axis, Array.from({ length: 11 }, (_, i) => [i / 10, at(i / 10), at(i / 10)]));
}

/** Points given as [forward, up] in a frame at `o` whose up is `up` and whose front is `fwd`. */
export const placed = (pts, o, fwd, up) => pts.map(([x, y]) => add(add(o, fwd, x), up, y));

/** Head and neck: from the base of the neck (between the shoulders) along `up`; the face towards `fwd`. */
export function headAndNeck(base, up, fwd, height = 0.2) {
  const centre = add(base, up, height);
  return { centre, parts: [tube([base, add(centre, up, -0.05)], PROFILE.neck), placed(HEAD, centre, fwd, up)] };
}

/**
 * Foot on its ankle. `fwd`: towards the toes along the sole, `down`: towards the sole. `toes`: the
 * toes' own direction when they stay flat on a step while the foot rises.
 */
export function footParts(ankle, fwd, down, toes = null) {
  const up = { x: -down.x, y: -down.y };
  if (!toes) return [placed([...FOOT, ...TOES.slice(1), ...FOOT_TOP.slice(1)], ankle, fwd, up)];
  const ball = placed([[0.14, -0.08]], ankle, fwd, up)[0];
  return [placed([...FOOT, ...FOOT_TOP], ankle, fwd, up), placed(TOES.map(([x, y]) => [x - 0.14, y + 0.08]), ball, toes, { x: -toes.y, y: toes.x })];
}

/** Where the Achilles tendon meets the heel bone: [towards the toes, up] from the ankle joint, foot flat (m). */
export const ACHILLES = [-0.044, -0.011];

/**
 * Calf muscles in profile, from the joints: the gastrocnemius from the back of the thigh bone just above
 * the knee (belly to mid-shin), the soleus from the upper shin bones (belly further down, about as big),
 * both into the Achilles tendon. `thigh`: knee → hip direction.
 */
export function calfMuscles(knee, ankle, heel, thigh) {
  const u = unit(sub(ankle, knee)), n = front(u), L = Math.hypot(ankle.x - knee.x, ankle.y - knee.y);
  const at = (s, back) => add(add(knee, u, s * L), n, -back);
  const bent = Math.abs(thigh.x * u.x + thigh.y * u.y) < 0.7;
  const origin = bent ? add(add(knee, thigh, 0.03), u, 0.006) : at(-0.065, 0.012);
  return {
    soleus: belly([at(0.1, 0.014), at(0.42, 0.033), at(0.85, 0.034)], 0.02, { peak: 0.45 }),
    gastroc: belly([origin, at(0.02, 0.034), at(0.24, 0.05), at(0.52, 0.045)], bent ? 0.02 : 0.018, { peak: 0.55 }),
    origin, tendon: [at(0.48, 0.046), at(0.65, 0.041), at(0.82, 0.036), heel], soleusTendon: [at(0.8, 0.034), at(0.88, 0.036)],
  };
}

/**
 * Trunk muscles in profile round the trunk's axis (shoulders → hips): the rectus abdominis a thin sheet
 * under the skin from the lower ribs to the pubic bone, the external oblique from the lower ribs down and
 * forward to the iliac crest and the rectus' edge, the spine through the lower back's pivot (at `pivot` of the axis).
 */
export function trunkMuscles(axis, pivot = 0.77) {
  const on = (s, off) => { const q = along(axis, s); return add(q.p, front(q.u), off); };
  const run = (s0, s1, f) => Array.from({ length: 13 }, (_, i) => { const t = i / 12; return on(s0 + (s1 - s0) * t, f(t)); });
  const bulge = (t) => Math.sin(Math.PI * t) ** 0.45;
  const skin = (s) => { const P = PROFILE.trunk, i = Math.max(1, P.findIndex((q) => q[0] >= s)), a = P[i - 1], b = P[i]; return a[1] + ((b[1] - a[1]) * (s - a[0])) / (b[0] - a[0]); };
  const top = 0.31, end = 1, outer = (s) => skin(s) - 0.008 - 0.016 * Math.max(0, (s - 0.8) / 0.2);
  const sheet = (s) => 0.003 + 0.013 * bulge((s - top) / (end - top)); // about 1.5 cm thick
  const spine = (s) => (s > pivot ? -0.02 * ((s - pivot) / (1 - pivot)) : -0.055 * Math.min(1, (pivot - s) / 0.45));
  return {
    rectus: [...run(top, end, (t) => outer(top + (end - top) * t)), ...run(end, top, (t) => { const s = end + (top - end) * t; return outer(s) - sheet(s); })],
    bands: [0.45, 0.56, 0.67].map((s) => [on(s, outer(s) - sheet(s)), on(s, outer(s))]),
    oblique: [...run(0.38, 0.75, (t) => 0.03 + 0.036 * bulge(t)), ...run(0.75, 0.38, (t) => 0.03 - 0.04 * bulge(t))],
    fibres: [-0.002, 0.018, 0.038, 0.056].map((o, i) => [on(0.43 + 0.02 * i, o - 0.012), on(0.66 + 0.015 * i, o + 0.01)]),
    spine: Array.from({ length: 14 }, (_, i) => { const s = (0.93 * i) / 13; return on(s, spine(s)); }),
    ends: { rectus: [on(top, outer(top)), on(end, outer(end))] },
  };
}

/**
 * Muscles of the chest fly seen from the head end, right side: pectoralis from the breastbone to the front
 * of the upper arm 4–5 cm from the shoulder joint, front deltoid from the collarbone to 12 cm down the arm,
 * biceps' short head from the shoulder blade's hook (coracoid) past the elbow, and between the shoulder blades.
 */
export function flyMuscles(mid, sh, elbow, hand) {
  const u = unit(sub(elbow, sh)), n = front(u), k = Math.hypot(elbow.x - sh.x, elbow.y - sh.y) / 0.3;
  const at = (s, off) => add(add(sh, u, s * k), n, off);
  const by = (x, y) => ({ x: mid.x + x, y: mid.y + y }), rel = (x, y) => ({ x: sh.x + x, y: sh.y + y });
  const coracoid = rel(-0.039, 0.017), f = unit(sub(hand, elbow));
  return {
    pec: belly([...arc(by(0.02, 0.083), rel(-0.05, 0.088), at(0.046, 0.014))], 0.0135, { peak: 0.5 }),
    delt: belly(arc(rel(-0.026, 0.043), add(at(0.035, 0.05), n, 0), at(0.12, 0.012)), 0.015, { peak: 0.45 }),
    biceps: belly([at(0.08, 0.024), at(0.18, 0.029), at(0.27, 0.02)], 0.016),
    bicepsTendons: [[coracoid, at(0.03, 0.028), at(0.09, 0.024)], [at(0.26, 0.021), add(add(elbow, f, 0.035 * k), front(f), 0.008)]],
    midBack: belly([by(0.012, -0.082), by(0.05, -0.092), by(0.095, -0.084)], 0.01),
    ends: { pec: [by(0.02, 0.083), at(0.046, 0.014)], delt: [rel(-0.026, 0.043), at(0.12, 0.012)], coracoid },
  };
}

/** The chest seen from the head end, half of it, [out from the middle, front] (m); the shoulder joint is at 0.19. */
const CHEST = [[0, 0.09], [0.05, 0.106], [0.11, 0.108], [0.155, 0.094], [0.19, 0.063], [0.2, 0.005], [0.18, -0.05], [0.13, -0.098], [0.07, -0.112], [0, -0.098]];
export const chestSection = (mid) => [...CHEST, ...CHEST.slice(1, -1).reverse().map(([x, y]) => [-x, y])].map(([x, y]) => ({ x: mid.x + x, y: mid.y + y }));
/** The head from above, face to the front. */
export const headFromAbove = (c) => [[0, 0.113], [0.013, 0.1], [0.045, 0.086], [0.066, 0.05], [0.074, 0.005], [0.07, -0.045], [0.045, -0.085], [0, -0.1], [-0.045, -0.085], [-0.07, -0.045], [-0.074, 0.005], [-0.066, 0.05], [-0.045, 0.086], [-0.013, 0.1]].map(([x, y]) => ({ x: c.x + x, y: c.y + y }));
