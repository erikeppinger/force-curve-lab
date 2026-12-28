// The mannequin in 3D (drawing only): the body lines of any 3D scene get the contours of the 2D figures
// (mannequin.js), as rings round their axis. view3d.js draws the rings' outline from any side.
// The lines keep their ends and width, so the scenes, the depth order and the frame work as before.
// Widths across the body (`side`) are drawn for an average build, not measured.

import { PROFILE } from "./mannequin.js";

const add = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k, z: a.z + b.z * k });
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const len = (a) => Math.sqrt(dot(a, a));
const unit = (a) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l, z: a.z / l }; };
const cross = (a, b) => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
/** `v` without its part along the unit vector `u`, or null when they are (nearly) parallel. */
const square = (v, u) => { const w = add(v, u, -dot(v, u)); return len(w) > 0.05 * (len(v) || 1) ? unit(w) : null; };
const dist = (a, b) => len(sub(a, b));

// [share of the length, front half, back half, half-width sideways] (m). Limbs: nearly round.
const withSide = (profile, side) => profile.map(([s, f, b], i) => [s, f, b, typeof side === "function" ? side(s, f, b) : side[i]]);
const round = (s, f, b) => (f + b) / 2;
const SHAPE = {
  upperArm: withSide(PROFILE.upperArm, (s, f, b) => 0.92 * round(s, f, b)),
  forearm: withSide(PROFILE.forearm, (s, f, b) => (s > 0.85 ? 0.75 : 1) * round(s, f, b)),
  thigh: withSide(PROFILE.thigh, (s, f, b) => 0.92 * round(s, f, b)),
  shank: withSide(PROFILE.shank, (s, f, b) => 0.9 * round(s, f, b)),
  // Shoulders → hips; the shoulders themselves belong to the arms.
  trunk: withSide(PROFILE.trunk, [0.055, 0.125, 0.172, 0.165, 0.14, 0.132, 0.158, 0.165, 0.1]),
  // The whole arm in one line (shoulder → hand): both profiles end to end.
  arm: [...PROFILE.upperArm.slice(0, 6).map(([s, f, b]) => [s * 0.476, f, b, 0.92 * round(s, f, b)]), ...PROFILE.forearm.slice(2).map(([s, f, b]) => [0.476 + s * 0.524, f, b, (s > 0.85 ? 0.75 : 1) * round(s, f, b)])],
  // Heel → toes: [share, top, sole, half-width] from the line 2 cm above the sole.
  foot: [[-0.1, 0.012, 0.008, 0.016], [0, 0.045, 0.02, 0.03], [0.25, 0.075, 0.02, 0.032], [0.5, 0.05, 0.018, 0.036], [0.8, 0.022, 0.02, 0.044], [1, 0.006, 0.02, 0.038], [1.08, -0.006, 0.016, 0.02]],
};
/** How far the back's surface lies behind the shoulder–hip line (m): `s` = share of the way down it, `z` = m from the midline. */
export function trunkBack(s, z) {
  const T = SHAPE.trunk, i = Math.max(1, T.findIndex((r, k) => k > 0 && (r[0] >= s || k === T.length - 1))), [p, q] = [T[i - 1], T[i]];
  const t = Math.max(0, Math.min(1, (s - p[0]) / (q[0] - p[0]))), [f, b, w] = [1, 2, 3].map((k) => p[k] + (q[k] - p[k]) * t);
  return (b - f) / 2 + ((f + b) / 2) * Math.sqrt(1 - Math.min(0.95, Math.abs(z) / w) ** 2);
}
// Head and neck: [up from the head's centre, front, back, half-width] (m), the 2D head's profile.
const HEAD = [[-0.15, 0.036, 0.062, 0.056], [-0.105, 0.05, 0.058, 0.054], [-0.1, 0.078, 0.06, 0.05], [-0.062, 0.09, 0.075, 0.064], [-0.03, 0.09, 0.09, 0.073], [-0.012, 0.102, 0.095, 0.076], [0.028, 0.09, 0.1, 0.08], [0.07, 0.086, 0.09, 0.076], [0.105, 0.06, 0.062, 0.052], [0.122, 0.02, 0.025, 0.02]];

/** Rings of a profile on the axis from → to: [{ c, a, b }], centre and the ellipse's two half-axes. `k` scales the thickness. */
function rings(profile, from, to, front, k = 1) {
  const d = sub(to, from), side = cross(unit(d), front);
  return profile.map(([s, f, b, w]) => ({ c: add(add(from, d, s), front, ((f - b) / 2) * k), a: scale(front, ((f + b) / 2) * k), b: scale(side, w * k) }));
}
const scale = (a, k) => ({ x: a.x * k, y: a.y * k, z: a.z * k });

const ARM = [0.3, 0.33]; // upper arm, elbow → grip (m), as in the exercises' arm segments
/** Elbow of an arm from shoulder to hand, bent towards `pole` (a direction); on the straight line when the hand is out of reach. Drawing only. */
export function elbowPoint(shoulder, hand, pole, [l1, l2] = ARM) {
  const d = sub(hand, shoulder), l = Math.max(len(d), Math.abs(l1 - l2) + 1e-6);
  if (l >= l1 + l2) return add(shoulder, d, l1 / (l1 + l2));
  const u = unit(d), k = (l1 * l1 - l2 * l2 + l * l) / (2 * l);
  const n = square(pole, u) ?? square({ x: 1, y: 0, z: 0 }, u) ?? { x: 0, y: 0, z: 1 };
  return add(add(shoulder, u, k), n, Math.sqrt(Math.max(0, l1 * l1 - k * k)));
}

const isBody = (p) => !p.rings && (/(^| )body( |$)/.test(p.cls ?? "")); // `rings`: shaped already (edgehand3d.js)
/** Which body piece a line is: `seg` if the scene names it, else by its width (the scenes share them). */
function segOf(p, trunkEnds = []) {
  if (p.seg) return p.seg;
  if (p.bone) return null;
  const l = dist(p.a, p.b);
  if (p.w >= 0.22) return "trunk";
  if (p.w >= 0.155 && l < 0.25) return "bar"; // the hips, however the pelvis is turned
  if (Math.abs(p.a.z - p.b.z) > 0.9 * l && l < 0.6 && p.w >= 0.095 && !/back/.test(p.cls) && (!trunkEnds.length || trunkEnds.some((e) => dist(mid(p), e) < 0.09))) return "bar"; // across the hips or shoulders
  if (p.w >= 0.115 && p.w < 0.155) return "thigh";
  if (p.w > 0.085 && p.w < 0.115) return "shank";
  if (p.w >= 0.055 && p.w <= 0.075) return "slim"; // arm, forearm or foot
  return null;
}

/** The scene's lines with `rings` on the body pieces it recognises (a new list; the input stays as it is). */
export function dressBody(prims) {
  const out = prims.map((p) => (isBody(p) ? { ...p } : p));
  const body = out.filter(isBody), lines = body.filter((p) => p.kind === "line");
  const ends = lines.filter((p) => segOf(p) === "trunk").flatMap((p) => [p.a, p.b]);
  const seg = new Map(lines.map((p) => [p, segOf(p, ends)]));
  const of = (s) => lines.filter((p) => seg.get(p) === s);
  for (const p of of("inner")) p.hidden = true;
  const trunks = of("trunk"), head = body.find((p) => p.kind === "dot" && p.r >= 0.09 && p.r < 0.14);
  // The trunk: one axis from the shoulders to the hips through all its lines (the back extension and the crunch bend it).
  let front = null, up = null, shoulders = null;
  if (trunks.length && head) {
    const chain = [], left = [...trunks];
    let at = head.c;
    while (left.length) {
      let best = null;
      for (const p of left) for (const [s, e] of [[p.a, p.b], [p.b, p.a]]) { const d = dist(at, s); if (!best || d < best.d) best = { p, s, e, d }; }
      if (!chain.length) chain.push(best.s);
      chain.push(best.e); at = best.e; left.splice(left.indexOf(best.p), 1);
    }
    shoulders = chain[0];
    up = unit(sub(chain[0], chain[1]));
    const bar = of("bar").sort((p, q) => dist(mid(p), shoulders) - dist(mid(q), shoulders))[0];
    const r = bar ? sub(bar.b, bar.a) : { x: 0, y: 0, z: 1 }, right = square(trunks[0].right ?? (r.z < 0 ? scale(r, -1) : r), up) ?? { x: 0, y: 0, z: 1 };
    front = unit(cross(up, right));
    // Rings along the bent axis, each square to it there; all on the first trunk line, the others are covered by it.
    const L = chain.slice(1).map((p, i) => dist(p, chain[i])), total = L.reduce((a, b) => a + b, 0) || 1;
    const dirAt = (s) => { // blended round the bends, so the outline has no kink
      const D = L.map((_, i) => unit(sub(chain[i + 1], chain[i])));
      let d = s * total, i = 0;
      while (i < L.length - 1 && d > L[i]) d -= L[i++];
      return { p: add(chain[i], D[i], d), u: D.length > 1 ? unit(D.reduce((v, q, j) => { const m = (L.slice(0, j).reduce((a, b) => a + b, 0) + L[j] / 2) / total; return add(v, q, Math.exp(-(((s - m) / 0.22) ** 2))); }, { x: 0, y: 0, z: 0 })) : D[i] };
    };
    trunks[0].rings = SHAPE.trunk.map(([s, f, b, w]) => {
      const { p, u } = dirAt(s), n = square(front, u) ?? front, side = cross(u, n);
      return { c: add(p, n, (f - b) / 2), a: scale(n, (f + b) / 2), b: scale(side, w) };
    });
    for (const p of trunks.slice(1)) p.hidden = true;
    for (const p of of("bar")) p.hidden = true; // inside the trunk now; still there for the depth order
  }
  if (head) {
    const u = shoulders ? unit(sub(head.c, shoulders)) : { x: 0, y: 1, z: 0 }, n = square(front ?? { x: 1, y: 0, z: 0 }, u) ?? { x: 1, y: 0, z: 0 };
    head.rings = rings(HEAD, head.c, add(head.c, u), n);
    for (const p of body) if (p.kind === "dot" && p.r < 0.03 && dist(p.c, head.c) < 0.15) p.hidden = true; // a separate nose
  }
  const ahead = front ?? { x: 1, y: 0, z: 0 };
  // Legs: the foot (or the bent knee) shows where their front is.
  const thighs = of("thigh"), shanks = of("shank"), slim = of("slim"), used = new Set();
  const near = (p, q, d = 0.03) => dist(p, q) < d;
  for (const s of shanks) {
    const t = thighs.find((x) => [x.a, x.b].some((q) => near(q, s.a) || near(q, s.b)));
    const flip = t && [t.a, t.b].some((q) => near(q, s.b)); // drawn from the ankle up
    const [K, A] = flip ? [s.b, s.a] : [s.a, s.b], dS = unit(sub(A, K));
    const foot = [...of("foot"), ...slim].find((x) => !used.has(x) && !/arm/.test(`${x.cls} ${x.part ?? ""}`) && dist(x.a, x.b) < 0.32 && Math.min(dist(x.a, A), dist(x.b, A), dist(mid(x), A)) < 0.18 && !(t && x === t));
    let toes = null;
    if (foot) {
      used.add(foot);
      // Heel → toes: the longer end from the ankle is the toes'.
      const [h, e] = dist(foot.a, A) <= dist(foot.b, A) ? [foot.a, foot.b] : [foot.b, foot.a];
      toes = unit(sub(e, h));
      const top = square(sub(A, mid(foot)), toes) ?? square(scale(dS, -1), toes) ?? { x: 0, y: 1, z: 0 };
      // Toes that bend at the ball (up on the toes): their own direction from there.
      const ball = of("toes").find((x) => near(x.a, e, 0.01));
      if (ball) {
        ball.hidden = true;
        const fwd = unit(sub(ball.b, ball.a)), bend = SHAPE.foot.map(([q, ...r]) => [q / 0.75, ...r]), l = dist(h, e);
        foot.rings = [...rings(bend.filter(([q]) => q <= 0.7), h, e, top), ...rings(bend.filter(([q]) => q > 1).map(([q, ...r]) => [(q - 1) * l, ...r]), e, add(e, fwd), square(top, fwd) ?? top)];
      } else foot.rings = rings(SHAPE.foot, h, e, top);
    }
    const thighDir = t ? unit(sub(near(t.b, K) ? t.b : t.a, near(t.b, K) ? t.a : t.b)) : null;
    const knee = thighDir ? sub(thighDir, dS) : null; // points out of a bent knee's front
    const bent = knee && len(knee) > 0.35;
    const n = (toes && square(toes, dS)) || (bent && square(knee, dS)) || square(ahead, dS) || square(up ?? { x: 0, y: 1, z: 0 }, dS) || { x: 1, y: 0, z: 0 };
    s.rings = rings(SHAPE.shank, K, A, n);
    if (t && !t.rings) {
      const [H, K2] = near(t.b, K) ? [t.a, t.b] : [t.b, t.a];
      t.rings = rings(SHAPE.thigh, H, K2, (bent && square(knee, thighDir)) || square(n, thighDir) || square(ahead, thighDir) || n);
    }
  }
  for (const t of thighs) if (!t.rings) { const d = unit(sub(t.b, t.a)); t.rings = rings(SHAPE.thigh, t.a, t.b, square(ahead, d) ?? square(up ?? { x: 0, y: 1, z: 0 }, d) ?? { x: 1, y: 0, z: 0 }); }
  for (const f of of("foot")) if (!f.rings) { const d = unit(sub(f.b, f.a)); f.rings = rings(SHAPE.foot, f.a, f.b, square(f.top ?? { x: 0, y: 1, z: 0 }, d) ?? { x: 1, y: 0, z: 0 }); }
  // Arms: upper arm and forearm share the elbow; a single long line is the whole arm.
  const arms = [...slim.filter((x) => !used.has(x)), ...of("upperArm"), ...of("forearm"), ...of("arm")];
  const toSh = (p) => (shoulders ? dist(p, shoulders) : 0);
  for (const x of arms) {
    const l = dist(x.a, x.b);
    if (l < 0.12 && !/(^| )arm( |$)/.test(x.cls)) continue; // a palm or a stub
    const fwd = (d) => square(ahead, d) ?? square(up ?? { x: 0, y: 1, z: 0 }, d) ?? { x: 0, y: 0, z: 1 };
    let kind = seg.get(x), [a, b] = [x.a, x.b];
    if (kind === "slim") {
      const mate = arms.find((q) => q !== x && dist(q.a, q.b) >= 0.12 && [q.a, q.b].some((e) => near(e, x.a, 0.01) || near(e, x.b, 0.01)));
      if (!mate) {
        kind = "arm"; if (toSh(b) < toSh(a)) [a, b] = [b, a];
        // A hand well within reach (the bar on the back, a handle by the seat): the arm bends at its elbow, downwards and back unless the scene says where (`elbow`).
        if (l < 0.52 && /(^| )arm( |$)/.test(x.cls)) {
          const e = x.elbow ?? elbowPoint(a, b, add({ x: 0, y: -1, z: 0 }, ahead, -0.4));
          x.rings = [[a, e, "upperArm"], [e, b, "forearm"]].flatMap(([p, q, k]) => rings(SHAPE[k], p, q, fwd(unit(sub(q, p)))));
          continue;
        }
      } else {
        const elbow = [x.a, x.b].find((e) => near(e, mate.a, 0.01) || near(e, mate.b, 0.01)), far = elbow === x.a ? x.b : x.a, other = near(mate.a, elbow, 0.01) ? mate.b : mate.a;
        const upper = Math.abs(x.w - mate.w) > 0.003 ? x.w > mate.w : toSh(far) < toSh(other);
        kind = upper ? "upperArm" : "forearm"; [a, b] = upper ? [far, elbow] : [elbow, far];
      }
    }
    x.rings = rings(SHAPE[kind], a, b, fwd(unit(sub(b, a))));
  }
  fitSkin(out);
  if (used.size) out.forEach((p, i) => { if (p.kind === "dot" && /^toe/.test(p.cls ?? "")) out[i] = { ...p, hidden: true }; }); // the foot shows its toes
  return out;
}

const MUSCLE = /(^| )(muscle|tendon)-(base|idle|faint)( |$)/, ACTIVE = /(^| )muscle-(on|hold)( |$)/;
const SKIN = 0.006, GROW = 0.075, SHEET = 0.45; // m of skin over a muscle; most the contour gives way (m); a broad muscle's thickness ÷ its width
/**
 * Muscles and skin fitted to each other (the contours are drawn, a model's muscle paths are data):
 * - model muscles stay where they are and the contour bulges round them (`grow`: metres added in each of
 *   the ring's directions), up to GROW;
 * - strips placed by eye (no `model`) first move in under the skin; the contour covers what still sticks out;
 * - broad muscles lie flat on the body (`flat`: their directions along and across the sheet).
 */
function fitSkin(out) {
  const tubes = out.filter((p) => p.rings && !p.hidden && p.kind === "line").map((p) => p.rings.map((r) => ({ ...r, la: len(r.a) || 1e-6, lb: len(r.b) || 1e-6 })));
  if (!tubes.length) return;
  const spans = tubes.flatMap((R) => R.slice(1).map((r1, k) => {
    const r0 = R[k], d = sub(r1.c, r0.c);
    return { R, i: k + 1, r0, r1, d, dd: dot(d, d) || 1, max: Math.max(r0.la, r0.lb, r1.la, r1.lb) };
  }));
  // Where a point lies in the nearest piece: its rings, the direction out of it, the gap to the surface (− inside).
  // Runs a few thousand times per drawing: pieces too far away to be the nearest are skipped, the last hit is tried first.
  let last = spans[0];
  const locate = (q) => {
    let far = Infinity, best = null, gap = 0, off = 0, t = 0, u = 0, w = 0, la = 0, lb = 0, rad = 0;
    const tryIt = (g) => {
      const { r0, r1, d } = g, c = r0.c, X = q.x - c.x, Y = q.y - c.y, Z = q.z - c.z;
      const T = Math.max(0, Math.min(1, (X * d.x + Y * d.y + Z * d.z) / g.dd));
      const x = X - d.x * T, y = Y - d.y * T, z = Z - d.z * T, vv = x * x + y * y + z * z;
      if (far + g.max > 0 && vv > (far + g.max) ** 2) return;
      const n = T < 0.5 ? r0 : r1, A = r0.la + (r1.la - r0.la) * T, B = r0.lb + (r1.lb - r0.lb) * T;
      const U = (x * n.a.x + y * n.a.y + z * n.a.z) / n.la, W = (x * n.b.x + y * n.b.y + z * n.b.z) / n.lb;
      const O = Math.sqrt(Math.max(0, vv - U * U - W * W)), k = Math.sqrt((U / A) ** 2 + (W / B) ** 2), r = Math.sqrt(U * U + W * W);
      const G = k > 1e-6 ? r * (1 - 1 / k) : -Math.min(A, B), F = G > 0 ? Math.sqrt(G * G + O * O) : O > 0.01 ? O : G;
      if (F < far) { far = F; best = g; gap = G; off = O; t = T; u = U; w = W; la = A; lb = B; rad = r; }
    };
    tryIt(last);
    for (const g of spans) if (g !== last) tryIt(g);
    last = best;
    return { gap, off, R: best.R, i: best.i, t, near: t < 0.5 ? best.r0 : best.r1, u, w, la, lb, rad };
  };
  const outward = (h) => add(scale(h.near.a, h.u / h.near.la / (h.rad || 1)), h.near.b, h.w / h.near.lb / (h.rad || 1));
  const moved = new Map(); // a strip's base and its shade share their ends
  const key = (p) => `${p.a.x},${p.a.y},${p.a.z},${p.b.x},${p.b.y},${p.b.z}`;
  out.forEach((p, i) => {
    if (p.kind !== "line" || p.top === true || !(MUSCLE.test(p.cls) || ACTIVE.test(p.cls))) return;
    const id = key(p);
    let fit = moved.get(id);
    if (!fit) {
      const r = p.w / 2;
      fit = {};
      if (p.fan) {
        const n = square(outward(locate(mid(p))), unit(sub(p.b, p.a)));
        if (n) fit.flat = { wide: unit(cross(unit(sub(p.b, p.a)), n)), out: scale(n, SHEET) };
      }
      const thick = fit.flat ? SHEET : 1;
      if (!p.model) {
        const under = (q) => { const h = locate(q), k = Math.min(0.06, h.gap + r + SKIN); return k > 0 && h.off < 0.03 ? add(q, outward(h), -k) : q; };
        fit.a = under(p.a); fit.b = under(p.b);
      }
      {
        const a = fit.a ?? p.a, b = fit.b ?? p.b, n = Math.max(1, Math.ceil(dist(a, b) / 0.03));
        for (let j = 0; j <= n; j++) {
          const h = locate(add(a, sub(b, a), j / n)), rj = p.radii ? p.radii[Math.round((j / n) * (p.radii.length - 1))] : r;
          const need = Math.min(GROW, h.gap + rj * thick + SKIN);
          if (need <= 0 || h.off > 0.03) continue;
          const ka = Math.hypot(h.u / h.la, h.w / h.lb) || 1, ca = h.u / h.la / ka, sa = h.w / h.lb / ka;
          for (const [ring, share] of [[h.R[h.i - 1], 1 - h.t], [h.R[h.i], h.t]]) {
            const g = (ring.grow ??= new Array(TURN.length).fill(0)), s = need * Math.min(1, share * 2);
            for (let q = 0; q < g.length; q++) { const c = TURN[q][0] * ca + TURN[q][1] * sa; if (c > 0) g[q] = Math.max(g[q], s * Math.min(1, 1.06 * c)); }
          }
        }
      }
      moved.set(id, fit);
    }
    if (fit.flat || fit.a) out[i] = { ...p, ...fit };
  });
  let k = 0;
  for (const p of out) if (p.rings && !p.hidden && p.kind === "line") {
    const R = tubes[k++];
    if (!R.some((r) => r.grow)) continue;
    // Smooth along the piece, so one bulging ring doesn't leave a step.
    p.rings = p.rings.map((r, i) => {
      const near = [R[i - 1]?.grow, R[i]?.grow, R[i + 1]?.grow];
      return near.some(Boolean) ? { ...r, grow: TURN.map((_, q) => Math.max(near[1]?.[q] ?? 0, 0.3 * ((near[0]?.[q] ?? 0) + (near[2]?.[q] ?? 0)))) } : r;
    });
  }
}
const mid = (p) => ({ x: (p.a.x + p.b.x) / 2, y: (p.a.y + p.b.y) / 2, z: (p.a.z + p.b.z) / 2 });

// Free tendons, as shares of a muscle's path: [belly starts, belly ends]. Drawn from general anatomy (the calf as in the 2D figures); the models only give the ends.
const BELLY = { gasmed: [0, 0.52], gaslat: [0, 0.48], soleus: [0, 0.8], BIClong: [0.25, 0.88], BICshort: [0.18, 0.88], TRIlong: [0, 0.8], semiten: [0, 0.6], semimem: [0.2, 0.85], bflh: [0.08, 0.8], bfsh: [0, 0.85], recfem: [0.08, 0.75], grac: [0, 0.65], sart: [0, 0.92], tfl: [0, 0.35], tibant: [0, 0.6], tibpost: [0, 0.65], perlong: [0, 0.55], perbrev: [0, 0.6], edl: [0, 0.6], ehl: [0.1, 0.65], fdl: [0, 0.6], fhl: [0, 0.65], BRD: [0, 0.6], ECRL: [0, 0.45], ECRB: [0, 0.5], ECU: [0, 0.7], FCR: [0, 0.55], FCU: [0, 0.75], PL: [0, 0.45] };

// Broad muscles in several strands: [half-width at the origin (m), path runs tendon → origin]. Together the strands cover the muscle's sheet.
const FAN = { PECM1: [0.024, 1], PECM2: [0.026, 1], PECM3: [0.026, 1], LAT1: [0.02, 1], LAT2: [0.022, 1], LAT3: [0.022, 1], DELT1: [0.018, 1], DELT2: [0.02, 1], DELT3: [0.018, 1], glmax1: [0.024, 0], glmax2: [0.026, 0], glmax3: [0.026, 0], glmed1: [0.018, 0], glmed2: [0.02, 0], glmed3: [0.018, 0] };

/**
 * A model muscle as a belly with tendons: per piece of its path the radii at even steps. The greatest
 * thickness comes from its volume (strength ÷ 60 N/cm² × fibre length) spread over the belly, drawn at 60%
 * so neighbours stay apart. pts: the path; returns [{ a, b, w, radii, fan }] (`fan`: a strand of a broad, flat muscle; step: m between the radii).
 */
export function muscleBelly(name, pts, fmax, lopt = 0.08, k = 1, step = 0.035) {
  const L = pts.slice(1).map((p, i) => dist(p, pts[i])), total = L.reduce((a, b) => a + b, 0) || 1;
  const [s0, s1] = BELLY[name] ?? [0.05, 0.9];
  const volume = (fmax / 6e5) * lopt; // m³
  const R = k * Math.min(0.021, Math.max(0.004, 0.6 * Math.sqrt((1.8 * volume) / (Math.PI * (s1 - s0) * total)))), thin = Math.min(0.0028, R * 0.5);
  const at = (s) => (s <= s0 || s >= s1 ? thin : Math.max(thin, R * Math.sin((Math.PI * (s - s0)) / (s1 - s0)) ** 0.7));
  const fan = FAN[name];
  // Fans: narrow at the tendon, broad where they arise (`end` 1: the path runs from the tendon to the origin).
  const fanAt = (s) => { const t = Math.max(0, Math.min(1, fan[1] ? s : 1 - s)); return 0.004 + (k * fan[0] - 0.004) * Math.min(1, t / 0.75) ** 1.3 * (t > 0.88 ? 1 - 2.5 * (t - 0.88) : 1); };
  let done = 0;
  return L.map((l, i) => {
    const n = Math.max(1, Math.min(step < 0.035 ? 16 : 8, Math.round(l / step))), s = (j) => (done + (l * j) / n) / total;
    const radii = Array.from({ length: n + 1 }, (_, j) => (fan ? fanAt : at)(s(j)));
    done += l;
    return { a: pts[i], b: pts[i + 1], w: 2 * Math.max(...radii), radii, ...(fan ? { fan: true } : {}) };
  });
}
// The overview: strands that form one muscle, in the order they lie side by side, are joined to one sheet.
const SHEETS = [["PECM1", "PECM2", "PECM3"], ["LAT1", "LAT2", "LAT3"], ["INFSP", "TMIN"], ["TRIlong", "TRIlat", "TRImed"], ["BIClong", "BICshort"],
  ["glmax1", "glmax2", "glmax3"], ["glmed1", "glmed2", "glmed3"], ["glmin1", "glmin2", "glmin3"], ["addmagProx", "addmagMid", "addmagDist", "addmagIsch"], ["addbrev", "addlong"],
  ["vaslat", "vasint", "vasmed"], ["semimem", "semiten"], ["gasmed", "gaslat"]];
const STATIONS = 11, RIM = Array.from({ length: 8 }, (_, i) => [Math.cos((Math.PI * i) / 4), Math.sin((Math.PI * i) / 4)]);
/** `n` points evenly along a path of points { x, y, z }, from share `s0` to share `s1` of its length. */
function evenly(pts, n, s0 = 0, s1 = 1) {
  const d = [0];
  for (let i = 1; i < pts.length; i++) d.push(d[i - 1] + dist(pts[i], pts[i - 1]));
  return Array.from({ length: n }, (_, j) => {
    const t = d.at(-1) * (s0 + ((s1 - s0) * j) / (n - 1));
    let i = 1;
    while (i < pts.length - 1 && d[i] < t) i++;
    return add(pts[i - 1], sub(pts[i], pts[i - 1]), d[i] > d[i - 1] ? (t - d[i - 1]) / (d[i] - d[i - 1]) : 0);
  });
}
/** Heads in the overview: fuller than the 60% of the detailed view, so a group closes to one shape. */
export const FULL = 1.45;
/** A strand for the overview's shapes: `sheet` and `order` (its place in it), and stations { p, r } along its belly (`from`–`to`, shares of the path). `radius`: share of the path → m. `tendons`: the path beyond the belly's ends. */
export const strand = (sheet, order, pts, radius, [from, to] = [0, 1], n = STATIONS) => ({
  sheet, order, st: evenly(pts, n, from, to).map((p, i) => ({ p, r: radius(from + ((to - from) * i) / (n - 1)) })),
  tendons: [[0, from], [to, 1]].filter(([a, b]) => b - a > 0.02).map(([a, b]) => evenly(pts, 6, a, b)),
});
/** The strand of a model muscle: a broad muscle's is thin (the sheet between the strands gives the width), the others are bellies as in `muscleBelly`. */
export function modelStrand(name, pts, fmax, lopt, k) {
  const g = SHEETS.findIndex((l) => l.includes(name)), at = { sheet: g < 0 ? name : `sheet${g}`, order: g < 0 ? 0 : SHEETS[g].indexOf(name) };
  if (FAN[name] && g >= 0) return strand(at.sheet, at.order, pts, (s) => 0.004 + 0.007 * Math.sin(Math.PI * Math.min(1, Math.max(0, s))) ** 0.8);
  const L = pts.slice(1).map((p, i) => dist(p, pts[i])), total = L.reduce((a, b) => a + b, 0) || 1, ends = [0];
  for (const l of L) ends.push(ends.at(-1) + l / total);
  const pieces = muscleBelly(name, pts, fmax, lopt, k);
  return strand(at.sheet, at.order, pts, (s) => {
    let i = 0;
    while (i < pieces.length - 1 && ends[i + 1] < s) i++;
    const R = pieces[i].radii, t = Math.max(0, Math.min(1, (s - ends[i]) / (ends[i + 1] - ends[i] || 1))) * (R.length - 1), j = Math.min(R.length - 2, Math.floor(t));
    return R[j] + (R[j + 1] - R[j]) * (t - j);
  }, BELLY[name] ?? [0.05, 0.9]);
}
const HEADS = ["DELT1", "DELT2", "DELT3"];
/** One head of the deltoid: a sheet as far as halfway to its neighbours, so the heads (separate exercise muscles) form one cap. `path(name)`: another head's points on the same side. */
export function deltoidHead(name, path) {
  const i = HEADS.indexOf(name), own = evenly(path(name), STATIONS);
  const half = (k) => { const q = HEADS[k] && path(HEADS[k]); return q ? evenly(q, STATIONS).map((p, j) => scale(add(p, own[j]), 0.5)) : null; };
  return [half(i - 1), own, half(i + 1)].map((p, k) => p && strand(name, k, p, (s) => (k === 1 ? 0.004 + 0.009 * Math.sin(Math.PI * Math.min(1, Math.max(0, s))) ** 0.8 : 0.004))).filter(Boolean);
}
/**
 * SVG paths of a muscle group: { shape, fibres, tendons }. Neighbouring strands of a sheet are joined station by station,
 * single strands are bellies; the fibres are thin lines along (and halfway between) the strands. S: screen units per metre.
 */
export function sheetPath(strands, px, S) {
  const sheets = new Map();
  for (const s of strands) { const l = sheets.get(s.sheet); if (l) l.push(s); else sheets.set(s.sheet, [s]); }
  let shape = "", fibres = "", tendons = "";
  const path = (pts) => `M${pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join("L")}`, line = (pts) => { fibres += path(pts); };
  for (const s of strands) for (const t of s.tendons) tendons += path(t.map(px));
  for (const list of sheets.values()) {
    const L = list.sort((a, b) => a.order - b.order).map(({ st }) => st.map(({ p, r }) => ({ c: px(p), r: r * S })));
    const rim = L.map((st) => st.map(({ c, r }) => RIM.map(([k, l]) => [c.x + r * k, c.y + r * l])));
    for (let j = 0; j < Math.max(1, L.length - 1); j++) {
      const a = rim[j], b = rim[j + 1];
      for (let i = 1; i < a.length; i++) shape += `M${hull(b ? [...a[i - 1], ...a[i], ...b[i - 1], ...b[i]] : [...a[i - 1], ...a[i]]).map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L")}Z`;
      const inner = (st) => st.slice(1, -1).map((q) => q.c);
      line(inner(L[j]));
      if (b) { const u = inner(L[j]), w = inner(L[j + 1]); line(u.map((p, i) => ({ x: (p.x + w[i].x) / 2, y: (p.y + w[i].y) / 2 }))); if (j === L.length - 2) line(w); }
    }
  }
  return { shape, fibres, tendons };
}
/** A muscle drawn as a straight strip of width w: the same strip, tapered at both ends. */
export const stripRadii = (w) => Array.from({ length: 8 }, (_, i) => (w / 2) * Math.max(0.28, Math.sin((Math.PI * i) / 7) ** 0.6));

/** Convex outline of points [x, y] (monotone chain), always turning the same way. */
export function hull(pts) {
  const q = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list) => { const h = []; for (const p of list) { while (h.length > 1 && (h.at(-1)[0] - h.at(-2)[0]) * (p[1] - h.at(-2)[1]) - (h.at(-1)[1] - h.at(-2)[1]) * (p[0] - h.at(-2)[0]) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
  return [...half(q), ...half(q.reverse())];
}
const TURN = Array.from({ length: 14 }, (_, i) => [Math.cos((2 * Math.PI * i) / 14), Math.sin((2 * Math.PI * i) / 14)]);
const pathOf = (outlines) => { let d = ""; for (let i = 1; i < outlines.length; i++) d += `M${hull([...outlines[i - 1], ...outlines[i]]).map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("L")}Z`; return d; };

/** SVG path of a dressed body piece as the camera sees it. px: point → { x, y } on the screen (affine). */
export function ringsPath(list, px) {
  return pathOf(list.map(({ c, a, b, grow }) => {
    const C = px(c), A = px(add(c, a)), B = px(add(c, b)), la = len(a) || 1, lb = len(b) || 1;
    return TURN.map(([k, l], i) => { // `grow`: so many metres further out in this direction (fitSkin)
      const g = grow?.[i] ? 1 + grow[i] / (Math.hypot(k * la, l * lb) || 1) : 1;
      return [C.x + ((A.x - C.x) * k + (B.x - C.x) * l) * g, C.y + ((A.y - C.y) * k + (B.y - C.y) * l) * g];
    });
  }));
}
/** SVG path of a tapered line with radii at even steps (screen units per metre: S): both sides and round ends, in one go. */
export function taperPath(a, b, radii, S) {
  const n = radii.length - 1, l = Math.hypot(b.x - a.x, b.y - a.y), ux = l ? (b.x - a.x) / l : 1, uy = l ? (b.y - a.y) / l : 0;
  let d = "";
  const put = (x, y) => { d += `${d ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`; };
  const cap = (c, r, s) => { for (const [k, q] of CAP) put(c.x + s * r * (ux * k - uy * q), c.y + s * r * (uy * k + ux * q)); };
  if (l < 2 * Math.max(...radii) * S * 0.3) { const r = Math.max(...radii) * S; cap(b, r, 1); cap(a, r, -1); return `${d}Z`; } // seen end-on
  const side = (i, s) => { const r = radii[i] * S * s, x = a.x + ((b.x - a.x) * i) / n, y = a.y + ((b.y - a.y) * i) / n; put(x - uy * r, y + ux * r); };
  for (let i = 1; i < n; i++) side(i, -1);
  cap(b, radii[n] * S, 1);
  for (let i = n - 1; i > 0; i--) side(i, 1);
  cap(a, radii[0] * S, -1);
  return `${d}Z`;
}
const CAP = [-90, -45, 0, 45, 90].map((t) => [Math.cos((t * Math.PI) / 180), Math.sin((t * Math.PI) / 180)]);
