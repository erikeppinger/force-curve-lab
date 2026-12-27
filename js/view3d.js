// Hand-rolled 3D view in SVG: orthographic projection, painter's-algorithm depth sort,
// drag (or the view buttons) to turn the camera. No dependencies.
//
// Camera: yaw turns about the vertical (0 = from the lifter's right side, 90 = from the
// front), pitch tilts down (90 = from above).

import { add3, sub3, unit3, v3 } from "./multijoint3d.js";
import { legMusclePaths, LEG_MAP, LEG_MUSCLE_NAMES } from "./legmodel.js";
import { armMusclePaths, ARM_MAP, ARM_MUSCLE_NAMES } from "./armmodel.js";
import { trunkScene3d } from "./trunk3d.js";
import { dressBody, muscleBelly, stripRadii, ringsPath, taperPath } from "./body3d.js";

const NS = "http://www.w3.org/2000/svg";
const S = 150; // px per metre
const rad = (d) => (d * Math.PI) / 180;

export const CAMERAS = { side: { yaw: 0, pitch: 0 }, front: { yaw: 90, pitch: 0 }, top: { yaw: 0, pitch: 90 }, "3d": { yaw: 38, pitch: 22 } };

/** World point → { x, y } on screen (metres, y up) and depth (larger = nearer the camera). */
export function project(p, cam) {
  const cy = Math.cos(rad(cam.yaw)), sy = Math.sin(rad(cam.yaw));
  const X = p.x * cy - p.z * sy;
  const Z = p.x * sy + p.z * cy;
  const cp = Math.cos(rad(cam.pitch)), sp = Math.sin(rad(cam.pitch));
  return { x: X, y: p.y * cp - Z * sp, depth: p.y * sp + Z * cp };
}

function el(name, attrs, parent) {
  const n = document.createElementNS(NS, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  parent.appendChild(n);
  return n;
}

/** Everything to draw for one 3D result: the solver's scene, muscles, forces and moment arms. */
export function scene3d(exercise, result, activation) {
  const prims = [...result.scene];
  const line = (a, b, w, cls, extra) => prims.push({ kind: "line", a, b, w, cls, ...extra });
  // Muscles on the side of the segment the JSON names: the right limb's, mirrored onto the left one
  // (both work alike) unless the lift is asymmetric (split squat: front leg only). Trunk muscles
  // run as a strip on each side of the spine.
  const act = Object.fromEntries(activation.map((m) => [m.id, m.value ?? 0]));
  const neg = (d) => v3(-d.x, -d.y, -d.z);
  const mirrorZ = (p) => v3(p.x, p.y, -p.z);
  // Lifts with a muscle model (`legModel`, `armModel` in the JSON): every model muscle along its
  // path, shaded by the exercise muscle it belongs to; the bars of those muscles are left out.
  // Model muscles no exercise muscle claims are drawn faintly, for orientation.
  const claimed = new Set();
  // The left limb: by default the right one mirrored in the world's mid-plane. A solver whose left
  // limb isn't that mirror (the axe chop: the body turned over planted feet) gives its own frames,
  // `framesLeft`; the model is then run on them in a mirrored world (where the left limb is a right
  // one: sideways axes flip, "lateral"/"right" also change sign) and mirrored back.
  const mirrorFrames = (fr) => Object.fromEntries(Object.entries(fr).map(([k, f]) => [k, Object.fromEntries(Object.entries(f).map(([q, p]) => {
    if (!p || typeof p.x !== "number") return [q, p];
    const m = mirrorZ(p);
    return [q, q === "lateral" || q === "right" ? neg(m) : m];
  }))]));
  const leftPaths = (fn) => (result.framesLeft ? fn(mirrorFrames(result.framesLeft))?.map((m) => ({ ...m, pts: m.pts.map(mirrorZ) })) : null);
  const drawModel = (paths, map, names, strip, left = null) => {
    const owner = {};
    for (const m of exercise.muscles) for (const n of map[m.id] ?? []) { owner[n] = m; claimed.add(m.id); }
    paths.forEach(({ name, fmax, lopt, pts }, idx) => {
      const short = name.replace(strip, ""), m = owner[short], w = 0.006 + 0.00022 * Math.sqrt(fmax);
      const own = names[short] ?? short, Own = own[0].toUpperCase() + own.slice(1);
      const title = m ? `${Own} · part of ${m.name}: ${Math.round((act[m.id] ?? 0) * 100)}%` : `${Own} (not estimated here)`;
      for (const side of result.asymmetric ? [pts] : [pts, left ? left[idx].pts : pts.map(mirrorZ)]) {
        if (m) for (const q of muscleBelly(short, side, fmax, lopt)) {
          line(q.a, q.b, q.w, "muscle-base", { model: true, radii: q.radii, fan: q.fan });
          line(q.a, q.b, q.w, "muscle-on", { opacity: act[m.id] ?? 0, title, model: true, radii: q.radii, fan: q.fan });
        } else for (let i = 1; i < side.length; i++) line(side[i - 1], side[i], w * 0.5, "muscle-idle", { title, model: true });
      }
    });
  };
  const legPaths = exercise.legModel?.geometry ? legMusclePaths(exercise.legModel.geometry, result.frames) : null;
  if (legPaths) drawModel(legPaths, exercise.legModel.map ?? LEG_MAP, LEG_MUSCLE_NAMES, /_r$/, leftPaths((f) => legMusclePaths(exercise.legModel.geometry, f)));
  const armPaths = exercise.armModel?.geometry && result.armRotation ? armMusclePaths(exercise.armModel.geometry, result.frames, result.armRotation) : null;
  if (armPaths) drawModel(armPaths, { ...ARM_MAP, ...exercise.armModel.map }, ARM_MUSCLE_NAMES, /^$/, leftPaths((f) => armMusclePaths(exercise.armModel.geometry, f, result.armRotation))); // the exercise's map adds to the default
  // The lumbar spine model (`lumbarModel`: the axe chop), placed and twisted by the solver (`lumbarPlace`).
  if (exercise.lumbarModel?.data && result.lumbarPlace) prims.push(...trunkScene3d(exercise.lumbarModel.data, exercise, activation, result.lumbarPlace));
  for (const m of exercise.muscles.filter((x) => x.draw3d && result.frames[x.draw3d.seg] && !claimed.has(x.id))) {
    const d = m.draw3d, fr = result.frames[d.seg];
    const dir = unit3(sub3(fr.to, fr.from));
    const off = { anterior: fr.anterior, posterior: neg(fr.anterior), lateral: fr.lateral, medial: neg(fr.lateral) }[d.side];
    const a = add3(add3(fr.from, dir, d.along[0]), off, d.offset);
    const b = add3(add3(fr.from, dir, d.along[1]), off, d.offset);
    // A muscle from the trunk to a limb (`origin`, e.g. the pectoralis from the collarbone and breastbone):
    // a fan of fibres from the origin points to the insertion (`along[1]` on the segment), both sides.
    // `host`: a trunk muscle is drawn with the trunk, not with a limb that happens to pass close by
    // (the upper arm beside the back at the end of a row). Limb muscles near the shoulder keep the
    // nearest body line (the shoulder bar), so they aren't covered by the trunk.
    const own = d.seg === "trunk";
    const host = own ? { a: fr.from, b: fr.to } : null, hostL = own ? { a: mirrorZ(fr.from), b: mirrorZ(fr.to) } : null;
    const ori = d.origin && result.frames[d.origin]?.points;
    if (ori) {
      for (const o of ori) for (const [p, q, h] of result.asymmetric ? [[o, b, host]] : [[o, b, host], [mirrorZ(o), mirrorZ(b), hostL]]) {
        const radii = stripRadii(d.w);
        line(p, q, d.w, "muscle-base", { host: h, radii });
        line(p, q, d.w, "muscle-on", { radii, opacity: act[m.id], title: `${m.name}: ${Math.round(act[m.id] * 100)}%`, host: h });
      }
      continue;
    }
    const trunk = d.seg === "trunk";
    // Trunk muscles: on the back or front, a strip each side of the spine (`spread`); on the side
    // (`lateral`), one strip there and its twin on the other side. A one-sided lift (`asymmetric`)
    // shows the working side (the trunk's +lateral) only.
    const sp = d.spread ?? 0.06, onSide = d.side === "lateral" || d.side === "medial";
    const sides = trunk
      ? (onSide ? [[a, b, host], [add3(a, off, -2 * d.offset), add3(b, off, -2 * d.offset), host]]
        : [[add3(a, fr.lateral, sp), add3(b, fr.lateral, sp), host], [add3(a, fr.lateral, -sp), add3(b, fr.lateral, -sp), host]]).slice(0, result.asymmetric ? 1 : 2)
      : result.asymmetric ? [[a, b, host]] : [[a, b, host], [mirrorZ(a), mirrorZ(b), hostL]];
    for (const [p, q, h] of sides) {
      const radii = stripRadii(d.w);
      line(p, q, d.w, "muscle-base", { host: h, radii });
      line(p, q, d.w, "muscle-on", { radii, opacity: act[m.id], title: `${m.name}: ${Math.round(act[m.id] * 100)}%`, host: h });
    }
  }
  // External forces (the plate, the floor, the bar) and each joint's moment arm to the main one.
  for (const { at, dir, label } of result.forces) {
    line(add3(at, dir, label ? -0.1 : -0.35), add3(at, dir, label ? 0.45 : 0.9), 0.006, "line-of-action", { top: true });
    line(at, add3(at, dir, 0.28), 0.014, "force", { top: true, arrow: true, ...(label ? { label, labelCls: "force-label", labelAt: "b" } : {}) });
  }
  for (const j of result.joints) {
    if (j.noDraw) continue; // rows with nothing to draw (the axe chop's lower back, hips, shoulders)
    if (j.foot && !prims.some((p) => p.kind === "dot" && p.c === j.at)) prims.push({ kind: "dot", c: j.at, r: 0.022, cls: "joint", top: true });
    if (j.momentArm > 0.005) line(j.at, j.foot, 0.012, `moment-arm ma-${j.id}`, { top: true, label: `${j.id === "joint" ? "lever " : ""}${Math.round(j.momentArm * 100)} cm` });
  }
  return prims;
}

/**
 * Screen-space bounds of a set of scenes as this camera sees them: the tightest box round every
 * projected point (lines by half their width, dots by their radius) plus `margin`, at least
 * `MIN_ASPECT` as tall as wide so a lying body doesn't flatten the figure. It changes with the
 * camera, so main.js keeps a frame's size while the figure is being turned (draw3d) and refits
 * when the drag ends.
 */
export const MIN_ASPECT = 0.6;
export function bounds3d(scenes, cam, margin = 0.12) {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  const put = (p, r = 0) => {
    const q = project(p, cam);
    x0 = Math.min(x0, q.x - r); x1 = Math.max(x1, q.x + r);
    y0 = Math.min(y0, q.y - r); y1 = Math.max(y1, q.y + r);
  };
  for (const prims of scenes) {
    for (const p of prims) {
      if (p.kind === "line") { put(p.a, p.w / 2); put(p.b, p.w / 2); }
      else if (p.kind === "dot") put(p.c, p.r);
      else p.pts.forEach((q) => put(q));
    }
  }
  x0 -= margin; x1 += margin; y0 -= margin; y1 += margin;
  const pad = Math.max(0, MIN_ASPECT * (x1 - x0) - (y1 - y0)) / 2;
  return { x0, x1, y0: y0 - pad, y1: y1 + pad };
}

/**
 * Parts for body pieces that don't name one: the trunk (thick lines), the bars across the hips and
 * shoulders (plain "body" lines running sideways, along z) and the head make the torso; other body lines that
 * share an end point and a style (a thigh, its shank and foot) make one limb.
 */
export function autoParts(prims) {
  const bodyCls = (p) => /(^| )body( |$)/.test(p.cls ?? "");
  const out = prims.map((p) => ({ ...p }));
  const free = [];
  for (const p of out) {
    if (p.part || !bodyCls(p)) continue;
    if (p.kind === "dot") { if (p.r >= 0.09 && p.cls === "body") p.part = "torso"; continue; }
    if (p.kind !== "line") continue;
    const d = sub3(p.b, p.a), l = Math.hypot(d.x, d.y, d.z) || 1;
    if (p.cls === "body" && (p.w >= 0.25 || Math.abs(d.z / l) > 0.9)) p.part = "torso";
    else free.push(p);
  }
  // Union-find over shared end points (same style).
  const parent = free.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const same = (u, v) => Math.hypot(u.x - v.x, u.y - v.y, u.z - v.z) < 1e-6;
  for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) {
    const p = free[i], q = free[j];
    if (p.cls === q.cls && [p.a, p.b].some((u) => same(u, q.a) || same(u, q.b))) parent[find(i)] = find(j);
  }
  free.forEach((p, i) => { p.part = `limb${find(i)}`; });
  return out;
}

export function renderView3d(svg, prims, cam, V) {
  svg.setAttribute("viewBox", `0 0 ${((V.x1 - V.x0) * S).toFixed(1)} ${((V.y1 - V.y0) * S).toFixed(1)}`);
  svg.replaceChildren();
  const px = (p) => { const q = project(p, cam); return { x: (q.x - V.x0) * S, y: (V.y1 - q.y) * S, depth: q.depth }; };
  const depthOf = (p) => (p.kind === "line" ? (px(p.a).depth + px(p.b).depth) / 2 : p.kind === "dot" ? px(p.c).depth : p.pts.reduce((s, q) => s + px(q).depth, 0) / p.pts.length);
  // `top`: drawn over the body (true = forces and labels; a number = a smaller lift, e.g. muscles).
  // `part`: body pieces of one part (the trunk with hips, shoulders and head; one limb) are drawn
  // together at the part's mean depth, outlines first and then fills, so the part has an outline
  // round itself but none inside (no stray caps at the hips or knees). A part drawn see-through
  // ("back") gets its opacity as a group, so where its pieces overlap it isn't darker.
  const items = [], parts = new Map();
  for (const p of dressBody(autoParts(prims))) {
    const d = depthOf(p) + (p.top === true ? 100 : p.top || 0);
    if (!p.part) { items.push({ p, d }); continue; }
    let g = parts.get(p.part);
    if (!g) { g = { list: [], sum: 0 }; parts.set(p.part, g); items.push(g); }
    g.list.push({ p, d }); g.sum += d;
  }
  for (const g of parts.values()) g.d = g.sum / g.list.length;
  // Muscles on a body part: drawn with that part, over it where they face the camera, under it on the
  // far side. Sorted on their own they could fall behind the part's mean depth and vanish as the view
  // turned (a muscle on the front of the thigh, behind the leg's average depth seen from the side).
  const isBodyLine = (p) => p.kind === "line" && /(^| )body( |$)/.test(p.cls);
  const closest = (p, q) => {
    const ab = sub3(p.b, p.a), L2 = ab.x * ab.x + ab.y * ab.y + ab.z * ab.z || 1;
    const t = Math.max(0, Math.min(1, ((q.x - p.a.x) * ab.x + (q.y - p.a.y) * ab.y + (q.z - p.a.z) * ab.z) / L2));
    const c = add3(p.a, ab, t);
    return { c, dist: Math.hypot(q.x - c.x, q.y - c.y, q.z - c.z) };
  };
  const onPart = (m) => {
    const mid = { x: (m.a.x + m.b.x) / 2, y: (m.a.y + m.b.y) / 2, z: (m.a.z + m.b.z) / 2 };
    let best = null;
    for (const [name, g] of parts) for (const { p } of g.list) {
      if (!isBodyLine(p) || /ghost/.test(p.cls)) continue;
      const { c, dist } = closest(p, mid);
      // A muscle that names its segment (`host`) goes with the body line along that segment.
      const fit = m.host ? Math.max(closest(p, m.host.a).dist, closest(p, m.host.b).dist) : dist;
      if (m.host ? fit > 0.03 : dist >= p.w / 2 + 0.06) continue;
      // On the camera's side unless its offset from the limb's axis points well away from the camera:
      // a muscle at the limb's visible edge (offset across the view) stays on top.
      if (!best || fit < best.fit) best = { name, fit, front: px(mid).depth - px(c).depth >= -0.3 * dist };
    }
    return best ?? (m.host ? onPart({ ...m, host: null }) : null); // no line along it: the nearest one
  };
  for (let i = items.length - 1; i >= 0; i--) {
    const p = items[i].p;
    if (!p || p.kind !== "line" || p.top === true || !/(^| )(muscle|tendon)-(base|on|idle)( |$)/.test(p.cls)) continue;
    const hit = onPart(p);
    if (!hit) continue;
    const g = parts.get(hit.name);
    (hit.front ? (g.over ??= []) : (g.under ??= [])).push(items[i]);
    items.splice(i, 1);
  }
  items.sort((a, b) => a.d - b.d);
  const isBody = (p) => (p.kind === "line" || p.rings) && /(^| )body( |$)/.test(p.cls);
  const tapers = new Map(); // a muscle's shade shares its base's outline (same `radii`)
  // A broad muscle's strand is a flat sheet: as wide on the screen as it looks from here.
  const flatRadii = (p, A, B) => {
    const l = Math.hypot(B.x - A.x, B.y - A.y) || 1, nx = -(B.y - A.y) / l, ny = (B.x - A.x) / l;
    const across = (v) => { const q = px(add3(p.a, v, 1)); return ((q.x - A.x) * nx + (q.y - A.y) * ny) / S; };
    const k = Math.hypot(across(p.flat.wide), across(p.flat.out));
    return p.radii.map((r) => r * k);
  };
  const taper = (p) => { let d = tapers.get(p.radii); if (!d) { const A = px(p.a), B = px(p.b); tapers.set(p.radii, (d = taperPath(A, B, p.flat ? flatRadii(p, A, B) : p.radii, S))); } return d; };
  const outline = (p) => (p.path ??= ringsPath(p.rings, px)); // the piece's contour, once for its edge and its fill
  const edge = (p, parent, cls = p.cls) => {
    if (p.hidden) return;
    if (p.rings) { el("path", { d: outline(p), class: cls.replace("body", "body-edge"), "stroke-width": 3, "stroke-linejoin": "round" }, parent); return; }
    const A = px(p.a), B = px(p.b);
    el("line", { x1: A.x, y1: A.y, x2: B.x, y2: B.y, class: cls.replace("body", "body-edge"), "stroke-width": p.w * S + Math.min(4, 0.3 * p.w * S) }, parent);
  };
  const labels = []; // written last, and moved to a free place by tidyFigure (main.js)
  const drawn = []; // everything in drawing order, for the x-ray pass below
  const draw = (p, parent, { withEdge = true, cls = p.cls } = {}) => {
    if (p.hidden) return; // a bar inside the trunk: only there for the depth order
    drawn.push({ p, cls });
    if (p.rings || p.radii) {
      if (p.rings && withEdge) edge(p, parent, cls);
      const n = el("path", { d: p.rings ? outline(p) : (p.path ??= taper(p)), class: cls, ...(p.opacity != null ? { "fill-opacity": p.opacity.toFixed(3) } : {}), "stroke-width": p.rings ? 0.7 : 0 }, parent); // a hair of its own colour closes the seams between the rings
      if (p.title) el("title", {}, n).textContent = p.title;
      return;
    }
    if (p.kind === "poly") {
      el("polygon", { points: p.pts.map((q) => { const r = px(q); return `${r.x.toFixed(1)},${r.y.toFixed(1)}`; }).join(" "), class: cls }, parent);
    } else if (p.kind === "dot") {
      const c = px(p.c);
      el("circle", { cx: c.x, cy: c.y, r: p.r * S, class: cls }, parent);
    } else {
      const A = px(p.a), B = px(p.b);
      // Body segments get a darker edge so a limb in front stands out from the one behind it.
      if (withEdge && isBody(p)) edge(p, parent, cls);
      const attrs = { x1: A.x, y1: A.y, x2: B.x, y2: B.y, class: cls, "stroke-width": p.w * S };
      if (p.opacity != null) attrs["stroke-opacity"] = p.opacity.toFixed(3);
      if (p.arrow) attrs["marker-end"] = "url(#arrow)";
      const n = el("line", attrs, parent);
      if (p.title) el("title", {}, n).textContent = p.title;
      if (p.label) {
        labels.push({ p, a: A, b: B });
      }
    }
  };
  for (const it of items) {
    if (it.p) { draw(it.p, svg); continue; }
    const list = it.list.sort((a, b) => a.d - b.d).map((x) => x.p);
    const back = list.every((p) => /(^| )back( |$)/.test(p.cls ?? ""));
    // Its muscles on the far side first (the part then covers them), base before the activation shade.
    const byDepth = (arr) => (arr ?? []).sort((a, b) => a.d - b.d || (/(muscle|tendon)-on/.test(a.p.cls) ? 1 : 0) - (/(muscle|tendon)-on/.test(b.p.cls) ? 1 : 0)).map((x) => x.p);
    for (const p of byDepth(it.under)) draw(p, svg);
    const g = el("g", { class: back ? "part back" : "part" }, svg);
    const own = (p) => (back ? p.cls.replace(/(^| )back( |$)/, "$1").trim() : p.cls);
    for (const p of list) if (isBody(p)) edge(p, g, own(p));
    for (const p of list) draw(p, g, { withEdge: false, cls: own(p) });
    for (const p of byDepth(it.over)) draw(p, svg);
  }
  // X-ray: a muscle that an opaque body piece drawn after it covers (the arm beside the back at the
  // end of a row, the trunk over the buttock) shows through faintly on top, so it never vanishes.
  const covers = (q, P) => {
    if (q.kind === "dot") { const c = px(q.c); return Math.hypot(P.x - c.x, P.y - c.y) < q.r * S; }
    const A = px(q.a), B = px(q.b), ab = { x: B.x - A.x, y: B.y - A.y }, L2 = ab.x * ab.x + ab.y * ab.y || 1;
    const t = Math.max(0, Math.min(1, ((P.x - A.x) * ab.x + (P.y - A.y) * ab.y) / L2));
    return Math.hypot(P.x - A.x - ab.x * t, P.y - A.y - ab.y * t) < (q.w * S) / 2;
  };
  const opaque = (d) => (d.p.kind === "line" || d.p.kind === "dot") && /(^| )body( |$)/.test(d.cls) && !/(^| )(back|ghost)( |$)/.test(d.cls);
  const xray = [];
  drawn.forEach((d, i) => {
    let pts;
    if (d.p.kind === "line" && /(^| )muscle-(base|on)( |$)/.test(d.cls)) {
      const A = px(d.p.a), B = px(d.p.b);
      pts = [0.2, 0.5, 0.8].map((t) => ({ x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t }));
    } else if (d.p.kind === "poly" && /(^| )scapula3d( |$)/.test(d.cls)) {
      // The shoulder blades under a lifter lying on a bench: shown through the body too.
      const Q = d.p.pts.map(px), c = { x: Q.reduce((s, q) => s + q.x, 0) / Q.length, y: Q.reduce((s, q) => s + q.y, 0) / Q.length };
      pts = [c, ...Q.map((q) => ({ x: (q.x + c.x) / 2, y: (q.y + c.y) / 2 }))];
    } else return;
    if (drawn.slice(i + 1).some((q) => opaque(q) && pts.some((P) => covers(q.p, P)))) xray.push(d.p);
  });
  for (const p of xray) draw({ ...p, cls: `${p.cls} xray` }, svg);
  // What the labels keep off: working muscles, forces and levers, and (less strictly) the body.
  const guide = [];
  const along = (p, r, kind) => {
    const A = px(p.a), B = px(p.b), n = Math.max(1, Math.ceil(Math.hypot(B.x - A.x, B.y - A.y) / Math.max(6, r)));
    for (let i = 0; i <= n; i++) guide.push({ x: A.x + ((B.x - A.x) * i) / n, y: A.y + ((B.y - A.y) * i) / n, r, kind });
  };
  if (labels.length) for (const { p, cls } of drawn) {
    if (p.kind === "dot") { if (isBody(p) || /weight/.test(cls)) { const c = px(p.c); guide.push({ x: c.x, y: c.y, r: p.r * S, kind: "body" }); } continue; }
    if (p.kind !== "line") continue;
    if (/(^| )(muscle|tendon)-on( |$)/.test(cls)) { if (p.opacity == null || p.opacity > 0.05) along(p, (p.w * S) / 2, "muscle"); }
    else if (/(^| )(force|moment-arm)( |$)/.test(cls)) along(p, 2, "line");
    else if (isBody(p)) along(p, (p.w * S) / 2, "body");
  }
  // One point per small square and kind: strands and shades of one muscle lie on each other.
  const seen = new Map();
  for (const q of guide) { const id = `${q.kind}${Math.round(q.x / 4)},${Math.round(q.y / 4)}`, o = seen.get(id); if (!o || q.r > o.r) seen.set(id, q); }
  svg.labelGuide = { points: [...seen.values()], labels: labels.map(({ p, a, b }) => {
    const cls = p.labelCls ?? p.cls.split(" ").find((c) => c.startsWith("ma-"));
    const leader = el("line", { x1: 0, y1: 0, x2: 0, y2: 0, class: "label-leader", visibility: "hidden" }, svg);
    const text = el("text", { x: (a.x + b.x) / 2 + 4, y: (a.y + b.y) / 2 - 6, class: `fig-label ma-label ${cls}` }, svg);
    text.textContent = p.label;
    return { text, leader, a, b, id: cls };
  }) };
  const defs = el("defs", {}, svg);
  const mk = el("marker", { id: "arrow", viewBox: "0 0 10 10", refX: 5, refY: 5, markerWidth: 4, markerHeight: 4, orient: "auto-start-reverse" }, defs);
  el("path", { d: "M0,0 L10,5 L0,10 z", class: "arrowhead" }, mk);
}
