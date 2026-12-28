// Muscle paths over wrapping surfaces, as OpenSim does: shared by the hip model (js/hipmodel.js),
// the 3D leg drawings (js/legmodel.js) and the arm drawings (js/armmodel.js). No imports, so any
// of them can use it.

const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
const along = (o, d, k) => ({ x: o.x + d.x * k, y: o.y + d.y * k, z: o.z + d.z * k });

/** OpenSim's `quadrant` ("+x", "-y", "x" ...) as a test on a point's (x, y, z) in the surface's frame. */
function sideTest(quadrant) {
  const q = !quadrant || quadrant === "all" ? null : quadrant.length === 1 ? `+${quadrant}` : quadrant;
  if (!q) return () => true;
  const k = { x: 0, y: 1, z: 2 }[q[1]], s = q[0] === "-" ? -1 : 1;
  return (p) => s * p[k] > 0;
}

/**
 * The way round a circle (radius r, centre at the origin) from P to S in 2D: tangent off P, along
 * the arc, tangent onto S. `ok(angle)` says whether the arc's middle is on the allowed side; the
 * shorter allowed way wins (or the shorter one if neither is). Null when P or S is inside.
 */
function arcWay(P, S, r, ok) {
  const dp = Math.hypot(P[0], P[1]), ds = Math.hypot(S[0], S[1]);
  if (dp <= r || ds <= r) return null;
  const tp = Math.atan2(P[1], P[0]), ts = Math.atan2(S[1], S[0]);
  const ap = Math.acos(r / dp), as = Math.acos(r / ds);
  const mod = (x) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const lp = Math.sqrt(dp * dp - r * r), ls = Math.sqrt(ds * ds - r * r);
  const ways = [1, -1].map((s) => {
    const a1 = tp + s * ap, a2 = ts - s * as;
    const arc = mod(s * (a2 - a1));
    return { s, a1, arc, lp, len: lp + r * arc + ls };
  });
  const good = ways.filter((w) => ok(w.a1 + (w.s * w.arc) / 2));
  return (good.length ? good : ways).reduce((m, w) => (w.len < m.len ? w : m));
}

/**
 * How far a path has gone round (0 straight on, 1 all the way) for a drawing (`soft`): by how far the cut C
 * (surface = 1) lies on the quadrant's side. The model goes from straight through the bone to right round it as
 * the line passes the middle, a jump of centimetres on the screen; here it takes the first third of the radius.
 */
function around(quadrant, C, soft) {
  if (!soft) return 1;
  const q = !quadrant || quadrant === "all" ? null : quadrant.length === 1 ? `+${quadrant}` : quadrant;
  const x = q ? (q[0] === "-" ? -1 : 1) * (C[{ x: 0, y: 1, z: 2 }[q[1]]] ?? 1) : Math.hypot(...C); // any side: by the distance from the middle, where the shorter way changes sides
  const t = Math.max(0, Math.min(1, x / 0.35));
  return t * t * (3 - 2 * t);
}
/** From the straight line a → b (at the share k of its length) towards the point p on the surface, by w. */
const mix = (a, b, k, p, w) => { const q = along(a, sub(b, a), k); return w >= 1 ? p : along(q, sub(p, q), w); };

/** The point of the line P → S (2D or 3D arrays) closest to the origin. */
function closest(P, S) {
  const d = P.map((v, i) => S[i] - v);
  const dd = d.reduce((s, v) => s + v * v, 0) || 1;
  const t = Math.max(0, Math.min(1, -P.reduce((s, v, i) => s + v * d[i], 0) / dd));
  return P.map((v, i) => v + t * d[i]);
}
/** The line P → S cuts a circle / sphere of radius r: its closest point, or null. */
function cut(P, S, r) {
  const C = closest(P, S);
  return Math.hypot(...C) < r ? C : null;
}
/**
 * For a drawing: an end (P, S) just inside the surface (radius 1) is moved onto it, instead of the path
 * going straight from one step to the next. Returns the share left of the way round: 1 on the surface,
 * 0 from 15% of the radius inside. `short`: and only for a short way round (1 up to 70°, 0 from 125°).
 */
const short = (held, arc) => { const t = Math.max(0, Math.min(1, (arc - 1.2) / 1)); return held < 1 ? held * (1 - t * t * (3 - 2 * t)) : 1; };
function lift(ends) {
  let w = 1;
  for (const q of ends) {
    const d = Math.hypot(...q), t = Math.max(0, Math.min(1, (1 - d) / 0.15));
    if (d >= 1.0001) continue;
    w *= 1 - t * t * (3 - 2 * t);
    if (d > 0) for (let i = 0; i < q.length; i++) q[i] *= 1.0001 / d;
  }
  return w;
}

/**
 * Wrap a straight segment a → b over a cylinder (centre `c`, axes `ax` = [x, y, z] with z along the
 * cylinder, radius `r`, OpenSim's `quadrant`): in the cylinder's frame the path runs tangent to the
 * circle, along the arc and tangent off again; along the axis it rises evenly over the unrolled
 * length. It wraps only where the line cuts the cylinder on the side its quadrant allows, as
 * OpenSim does (a line that misses it, or cuts it on the other side, stays straight; checked against
 * OpenSim's lengths in tests/legmodel.test.mjs). Returns the points to insert between a and b, or null.
 * `soft`: for drawings, see `around`.
 * `keep` ([x, y] in the cylinder's frame): the path stays on that side even when the line has moved past
 * the axis, so a muscle can't flip through the bone in a very deep bend (js/legmodel.js, KEEP).
 */
export function wrapOverCylinder(a, b, { c, ax, r, quadrant, keep, soft }) {
  const toCyl = (p) => { const d = sub(p, c); return [dot(d, ax[0]), dot(d, ax[1]), dot(d, ax[2])]; };
  const fromCyl = (q) => along(along(along(c, ax[0], q[0]), ax[1], q[1]), ax[2], q[2]);
  const P = toCyl(a), S = toCyl(b);
  const allowed = keep ? (p) => p[0] * keep[0] + p[1] * keep[1] > 0 : sideTest(quadrant);
  let C = cut(P.slice(0, 2), S.slice(0, 2), r);
  if (!C && keep) { // the line passes the bone on the wrong side: still round it
    C = closest(P.slice(0, 2), S.slice(0, 2));
    const ends = [P, S].some((q) => Math.hypot(C[0] - q[0], C[1] - q[1]) < 1e-9);
    if (ends || allowed(C) || Math.hypot(...C) > 2 * r) return null;
  }
  if (!C || (!keep && !allowed([...C, 0]))) return null;
  let held = 1;
  if (soft && !keep) {
    const ends = [P, S].map((q) => [q[0] / r, q[1] / r]);
    held = lift(ends);
    if (held <= 0) return null;
    [P, S].forEach((q, i) => { q[0] = ends[i][0] * r; q[1] = ends[i][1] * r; });
  }
  if (keep) for (const q of [P, S]) { const d = Math.hypot(q[0], q[1]); if (d > 0 && d <= r) { q[0] *= (r * 1.0001) / d; q[1] *= (r * 1.0001) / d; } } // an end inside: from the surface
  const best = arcWay(P, S, r, (ang) => allowed([Math.cos(ang), Math.sin(ang), 0]));
  if (!best) return null;
  const n = Math.max(1, Math.ceil(best.arc / 0.3)), w = keep ? 1 : short(held, best.arc) * around(quadrant, C.map((x) => x / r), soft);
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const ang = best.a1 + (best.s * best.arc * i) / n;
    const k = (best.lp + (r * best.arc * i) / n) / best.len;
    pts.push(mix(a, b, k, fromCyl([r * Math.cos(ang), r * Math.sin(ang), P[2] + (S[2] - P[2]) * k]), w));
  }
  return pts;
}

/**
 * Wrap a → b over an ellipsoid (centre `c`, axes `ax`, semi-axes `radii`; a sphere has three equal
 * ones) under the same rule as the cylinder: only where the line cuts it on the allowed side. The
 * path runs in the plane through both points that holds the surface's outward direction where the
 * line cuts deepest (as OpenSim does; for a sphere this is the plane through the centre): over the
 * ellipse that plane cuts from the ellipsoid, tangent on, along it, tangent off. A plane through
 * the centre instead would tip sideways on a long, thin ellipsoid (the elbow's, across the
 * epicondyles) and send the path round its far end. Worked in the ellipsoid stretched into a unit
 * sphere, where the ellipse becomes a circle (stretching keeps planes and tangents); checked
 * against OpenSim's lengths and shapes (docs/model-limits.md). Returns the points to insert between
 * a and b, or null.
 */
export function wrapOverEllipsoid(a, b, { c, ax, radii }, quadrant, soft = false) {
  const toUnit = (p) => { const d = sub(p, c); return [0, 1, 2].map((i) => dot(d, ax[i]) / radii[i]); };
  const fromUnit = (q) => along(along(along(c, ax[0], q[0] * radii[0]), ax[1], q[1] * radii[1]), ax[2], q[2] * radii[2]);
  const P = toUnit(a), S = toUnit(b);
  const allowed = sideTest(quadrant);
  const C = cut(P, S, 1);
  if (!C || !allowed(C)) return null;
  const held = soft ? lift([P, S]) : 1;
  if (held <= 0) return null;
  const crossA = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const dotA = (u, v) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  const unitA = (u) => { const l = Math.hypot(...u); return l > 1e-12 ? u.map((x) => x / l) : null; };
  // The plane: through P and S, holding the real surface normal at M (the deepest cut, pushed out
  // to the surface). A real point is c + Σ axᵢ·rᵢ·uᵢ, so the real normal at M is Σ axᵢ·Mᵢ/rᵢ, and a
  // real direction Σ axᵢ·vᵢ appears in the unit frame as vᵢ/rᵢ: the normal's image is Mᵢ/rᵢ².
  const cl = Math.hypot(...C);
  const M = cl > 1e-9 ? C.map((x) => x / cl) : null;
  const d = S.map((x, i) => x - P[i]);
  // The plane's normal in the unit frame: across the path direction and the normal's image.
  let N = M ? unitA(crossA(d, M.map((x, i) => x / (radii[i] * radii[i])))) : null;
  if (!N) N = unitA(crossA(P, S)); // the line runs through the centre: fall back to the plane through it
  if (!N) return null;
  // That plane cuts the unit sphere in a circle: centre c0 (the plane's nearest point to the
  // origin), radius rho.
  const off = dotA(N, P), c0 = N.map((x) => x * off), rho = Math.sqrt(Math.max(0, 1 - off * off));
  if (rho < 1e-9) return null;
  const rel = (q) => q.map((x, i) => x - c0[i]);
  const e1 = unitA(rel(P));
  if (!e1) return null;
  const e2 = crossA(N, e1);
  const in2 = (q) => [dotA(rel(q), e1), dotA(rel(q), e2)];
  const at = (ang) => c0.map((x, i) => x + rho * (Math.cos(ang) * e1[i] + Math.sin(ang) * e2[i]));
  const best = arcWay(in2(P), in2(S), rho, (ang) => allowed(at(ang)));
  if (!best) return null;
  const k = Math.max(1, Math.ceil(best.arc / 0.25)), w = short(held, best.arc) * around(quadrant, C, soft);
  const pts = [];
  for (let i = 0; i <= k; i++) pts.push(mix(a, b, (best.lp + (rho * best.arc * i) / k) / best.len, fromUnit(at(best.a1 + (best.s * best.arc * i) / k)), w));
  return pts;
}
