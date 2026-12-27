// Figure: body (posture shapes from the exercise JSON), the moving chain, load, cable or
// machine, force vector, moment arm and muscles coloured by estimated activation.
// Everything is defined in the exercise's own frame and rotated so that the variant's
// gravity points down the screen (lying postures appear lying). With no in-plane gravity
// (a top view) nothing is rotated.

import { gravityOf, leanFrame, interp, camOf } from "./physics.js";

const NS = "http://www.w3.org/2000/svg";
const BASE_S = 150; // px per metre
const S = BASE_S;
const MARGIN = 0.25; // m around the drawing

/** What the force arrow is, per load type. */
export const FORCE_WORD = { gravity: "weight", cable: "cable pulls", band: "band pulls", machine: "pad pushes", reaction: "step holds" };

/** Half the drawn thickness of a limb (m, drawing only), by segment name: the outline its muscles stay inside. */
const LIMB = { "Upper arm": 0.056, Forearm: 0.044, Hand: 0.04, Thigh: 0.08, "Lower leg": 0.056, Foot: 0.034 };

/** A muscle's offset and width on a segment, shrunk together so that it stays inside the limb's outline. */
export function insideLimb(d, half) {
  const edge = Math.abs(d.offset ?? 0) + d.w / 2, k = half ? Math.min(1, (half - 0.004) / edge) : 1;
  return { offset: (d.offset ?? 0) * k, w: d.w * k };
}

const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const add = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
const unit = (v) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
const P = ([x, y]) => ({ x, y });

function el(name, attrs, parent) {
  const n = document.createElementNS(NS, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  parent.appendChild(n);
  return n;
}

/** Rotation that takes the variant's gravity to screen-down (identity when gravity is 0). */
export function screenRotation(variant) {
  const g = gravityOf(variant);
  if (Math.hypot(g.x, g.y) < 1e-9) return 0;
  return -Math.PI / 2 - Math.atan2(g.y, g.x);
}

/** Title for the figure card. */
export function viewTitle(exercise, variant, threeD = Boolean(exercise.figure3d) && exercise.figure3d.kind !== "chain") {
  if (threeD) return "3D view (drag to turn)";
  if (variant.viewLabel) return variant.viewLabel;
  return { side: "Side view", front: "Front view", top: "Top view", "3d": "3D view (drag to turn)" }[exercise.view ?? "side"];
}

const postureOf = (exercise, variant) => {
  const all = exercise.postures ?? {};
  return all[variant.posture] ?? Object.values(all)[0] ?? [];
};

/** The variant as drawn: with the body leaning (physics.js leanFrame) gravity turns in its frame. */
const drawnVariant = (variant, pose) => (pose?.gravity ? { ...variant, gravity: pose.gravity } : variant);

/** Posture shapes for a pose; shapes marked `upright` (the legs under a leaning trunk) stay put. */
function shapesFor(exercise, variant, pose) {
  const shapes = postureOf(exercise, variant);
  const spec = exercise.placement?.find((s) => s.lean && (!s.variants || s.variants.includes(variant.id)));
  if (!spec || !pose?.leanDeg) return shapes;
  const L = leanFrame(spec, pose.leanDeg);
  const T = ([x, y]) => { const q = L.point({ x, y }); return [q.x, q.y]; };
  return shapes.map((s) => (!s.upright ? s : s.shape === "seg" ? { ...s, from: T(s.from), to: T(s.to) } : { ...s, at: T(s.at) }));
}

/**
 * Zoomed frame around the moving joint: the moving segment over its whole range plus a stretch
 * of the fixed one, for small joints (wrist, ankle) that are tiny in the whole-body view.
 * Carries its own drawing scale (px per metre) so the picture keeps about the same pixel size.
 */
export function zoomBounds(exercise, variant0, poses) {
  const variant = drawnVariant(variant0, poses[0]);
  const rot = screenRotation(variant);
  const proximalMoves = exercise.movingJoint === "proximal";
  const reach = exercise.segments.distal;
  const pts = [];
  for (const p of poses) {
    const R = rotator(rot, anchorShift(variant, p));
    const joint = proximalMoves ? p.base : p.mid;
    const other = proximalMoves ? p.mid : p.base;
    const len = Math.hypot(other.x - joint.x, other.y - joint.y) || 1;
    const back = { x: joint.x + ((other.x - joint.x) / len) * reach * 0.6, y: joint.y + ((other.y - joint.y) / len) * reach * 0.6 };
    pts.push(R(joint), R(p.tip), R(back));
  }
  const m = Math.max(0.04, reach * 0.45);
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const b = { x0: Math.min(...xs) - m, x1: Math.max(...xs) + m, y0: Math.min(...ys) - m, y1: Math.max(...ys) + m };
  b.scale = 380 / Math.max(b.x1 - b.x0, b.y1 - b.y0);
  return b;
}

/** Bounding box (screen frame, metres) that holds the body, the chain over its whole range and the pulley. */
export function figureBounds(exercise, variant0, poses, pulley0) {
  const variant = drawnVariant(variant0, poses[0]);
  const pulley = poses[0]?.pulley ?? pulley0;
  const rot = screenRotation(variant);
  const pts = [];
  // The body moves with the pose when the drawing is anchored at the foot (anchorShift).
  const anchored = variant.load?.type === "reaction";
  for (const pose of anchored ? poses : [null]) {
    const R = rotator(rot, anchorShift(variant, pose));
    for (const s of shapesFor(exercise, variant, pose ?? poses[0])) {
      if (s.shape === "circle") { const c = R(P(s.at)); pts.push(add(c, { x: s.r, y: s.r }), add(c, { x: -s.r, y: -s.r })); }
      else if (s.shape === "ellipse") { const c = R(P(s.at)); const r = Math.max(s.rx, s.ry); pts.push(add(c, { x: r, y: r }), add(c, { x: -r, y: -r })); }
      else pts.push(R(P(s.from)), R(P(s.to)));
    }
  }
  for (const p of poses) { const R = rotator(rot, anchorShift(variant, p)); pts.push(R(p.base), R(p.mid), R(p.tip)); }
  if (pulley) pts.push(rotator(rot)(pulley));
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs) - MARGIN, x1: Math.max(...xs) + MARGIN, y0: Math.min(...ys) - MARGIN, y1: Math.max(...ys) + MARGIN };
}

function rotator(rot, shift = { x: 0, y: 0 }) {
  const c = Math.cos(rot), s = Math.sin(rot);
  return (p) => ({ x: c * p.x - s * p.y + shift.x, y: s * p.x + c * p.y + shift.y });
}

/**
 * Screen shift for one pose. A closed chain (calf raise: the floor pushes on the ball of the foot)
 * is drawn with the ball of the foot fixed, so the body rises and the floor stays put; the
 * statics' frame stays at the knee. Other loads: no shift.
 */
export function anchorShift(variant, pose) {
  if (variant.load?.type !== "reaction") return { x: 0, y: 0 };
  const t = rotator(screenRotation(variant))(pose.tip);
  return { x: -t.x, y: -t.y };
}

export function renderFigure(svg, { exercise, variant: variant0, result, activation, pulley: pulley0, bounds }) {
  const variant = drawnVariant(variant0, result.pose);
  const pulley = result.pose.pulley ?? pulley0;
  const V = bounds;
  const S = V.scale ?? BASE_S; // px per metre; a zoomed frame brings its own
  const k = S / BASE_S; // overlays (arrows, markers) are divided by this to keep their on-screen size
  const arrow = (k > 2 ? 1.6 : 1) / k; // and the force arrow a bit longer when zoomed in
  svg.setAttribute("viewBox", `0 0 ${((V.x1 - V.x0) * S).toFixed(1)} ${((V.y1 - V.y0) * S).toFixed(1)}`);
  svg.replaceChildren();
  const shift = anchorShift(variant, result.pose);
  const R = rotator(screenRotation(variant), shift);
  const toPx = (p) => { const q = R(p); return { x: (q.x - V.x0) * S, y: (V.y1 - q.y) * S }; };
  const seg = (parent, a, b, cls, widthM, extra = {}) => {
    const A = toPx(a), B = toPx(b);
    return el("line", { x1: A.x, y1: A.y, x2: B.x, y2: B.y, class: cls, "stroke-width": widthM * S, ...extra }, parent);
  };
  const circle = (parent, c, r, cls) => { const C = toPx(c); return el("circle", { cx: C.x, cy: C.y, r: r * S, class: cls }, parent); };
  // Screen-frame helpers (for things that stand on the floor whatever the posture).
  const unrotate = rotator(-screenRotation(variant));
  const fromScreen = (q) => unrotate({ x: q.x - shift.x, y: q.y - shift.y });
  const gravityInPlane = Math.hypot(gravityOf(variant).x, gravityOf(variant).y) > 1e-9;

  const act = Object.fromEntries(activation.map((m) => [m.id, m.value]));
  const { base, mid, tip, joint } = result.pose;
  const shapes = shapesFor(exercise, variant, result.pose);

  // Floor: under the lowest body point, or under the foot for a closed-chain (reaction) load.
  let floorAt = 0;
  if (gravityInPlane && !variant.noFloor) { // `noFloor`: hanging (from a bar), nothing stands on the floor
    const screenYs = shapes.flatMap((s) => (s.shape === "seg" ? [P(s.from), P(s.to)] : [P(s.at)])).map((p) => R(p).y);
    const floorY = variant.load.type === "reaction" ? R(tip).y : Math.min(...screenYs);
    seg(svg, fromScreen({ x: V.x0, y: floorY }), fromScreen({ x: V.x1, y: floorY }), "floor", 0.01);
    if (variant.load.type === "reaction") {
      const t = R(tip);
      seg(svg, fromScreen({ x: t.x - 0.04, y: floorY - 0.05 }), fromScreen({ x: t.x + 0.3, y: floorY - 0.05 }), "equipment", 0.1);
    }
    floorAt = floorY;
  }

  // Body
  for (const s of shapes) {
    const cls = s.class ?? "body";
    if (s.shape === "seg") seg(svg, P(s.from), P(s.to), cls, s.w);
    else if (s.shape === "circle") circle(svg, P(s.at), s.r, cls);
    else if (s.shape === "ellipse") {
      const C = toPx(P(s.at));
      el("ellipse", { cx: C.x, cy: C.y, rx: s.rx * S, ry: s.ry * S, class: cls }, svg);
    }
  }

  // The moving limb's outline (the core exercises draw body parts instead, below).
  const half = exercise.segments.draw ? [] : [0, 1].map((i) => LIMB[exercise.segments.names?.[i]] ?? 0);
  const limb = [[base, mid, half[0]], [mid, tip, half[1]]].filter(([, , h]) => h);
  for (const [a, b, h] of limb) seg(svg, a, b, "limb-edge", 2 * h + 0.014);
  for (const [a, b, h] of limb) seg(svg, a, b, "body", 2 * h);

  // Equipment against the limb
  const proxDir = unit({ x: mid.x - base.x, y: mid.y - base.y });
  const proxSide = { x: -proxDir.y, y: proxDir.x };
  if (variant.proximalSupported) {
    const under = -((half[0] ?? 0) + 0.035);
    const p0 = add(lerp(base, mid, 0.25), proxSide, under);
    const p1 = add(add(mid, proxDir, 0.04), proxSide, under);
    seg(svg, p0, p1, "pad", 0.06);
    if (gravityInPlane) {
      const m = R(lerp(p0, p1, 0.5));
      seg(svg, fromScreen(m), fromScreen({ x: m.x - 0.05, y: floorAt }), "equipment", 0.025);
    }
  }
  if (variant.load.type === "cable") {
    if (gravityInPlane) {
      const q = R(pulley);
      seg(svg, fromScreen({ x: q.x, y: floorAt }), fromScreen({ x: q.x, y: Math.max(q.y, V.y1 - MARGIN) }), "cable-column", 0.05);
    }
    seg(svg, tip, pulley, "cable", 0.008);
    circle(svg, pulley, 0.045, "pulley");
  }
  if (variant.load.type === "band") {
    // Band: drawn thicker when it carries tension, dashed when slack.
    seg(svg, tip, pulley, result.force.mag > 0 ? "band" : "band slack", 0.014);
    circle(svg, pulley, 0.03, "anchor");
  }
  if (variant.load.type === "machine") {
    // Cam at the joint (its shape: the inset), lever along the segment, pad on the side the force pushes from.
    circle(svg, joint, 0.07, "cam");
    const n = unit({ x: -result.force.x, y: -result.force.y });
    const at = result.force.at;
    const u = unit({ x: tip.x - joint.x, y: tip.y - joint.y });
    const out = Math.max(...half, 0.025) + 0.022; // on the limb's surface
    seg(svg, add(joint, n, out + 0.015), add(at, n, out + 0.015), "equipment", 0.025);
    seg(svg, add(add(at, n, out), u, -0.05), add(add(at, n, out), u, 0.05), "pad", 0.04);
  }

  // Limb with muscles (lower layers first)
  // The moving chain: limb bones, or (`segments.draw`, the core exercises) body parts, e.g. the
  // trunk and the head, so a moving trunk reads as a body.
  const SD = exercise.segments.draw;
  if (SD) {
    seg(svg, base, mid, SD.cls ?? "body", SD.w[0]);
    seg(svg, mid, tip, SD.cls ?? "body", SD.w[1]);
    if (SD.head) circle(svg, lerp(mid, tip, SD.head.at), SD.head.r, "body");
  } else {
    seg(svg, base, mid, "bone", half[0] ? 0.02 : 0.06); // a thin bone inside the limb's outline
    seg(svg, mid, tip, "bone", half[1] ? 0.018 : 0.05);
  }
  const segs = { proximal: [base, mid], distal: [mid, tip] };
  const drawn = exercise.muscles.filter((m) => m.draw).sort((a, b) => (a.draw.layer ?? 0) - (b.draw.layer ?? 0));
  for (const m of drawn) {
    const d = m.draw;
    const { offset, w } = d.seg ? insideLimb(d, half[d.seg === "proximal" ? 0 : 1]) : { offset: 0, w: d.w };
    let a, b;
    if (d.points) [a, b] = d.points.map(P);
    else if (d.origin) {
      // Origin fixed on the body (body frame), insertion on the moving segment: the muscle stretches
      // and swings with the limb instead of moving rigidly with it.
      const [from, to] = segs[d.seg];
      const u = unit({ x: to.x - from.x, y: to.y - from.y });
      a = P(d.origin);
      b = add(add(from, u, d.insert), { x: -u.y, y: u.x }, offset);
    } else {
      const [from, to] = segs[d.seg];
      const u = unit({ x: to.x - from.x, y: to.y - from.y });
      const n = { x: -u.y, y: u.x };
      a = add(add(from, u, d.along[0]), n, offset);
      b = add(add(from, u, d.along[1]), n, offset);
    }
    const value = act[m.id] ?? 0;
    const g = el("g", {}, svg);
    seg(g, a, b, "muscle-base", w);
    seg(g, a, b, "muscle-on", w, { "stroke-opacity": value.toFixed(3) });
    el("title", {}, g).textContent = `${m.name}: ${Math.round(value * 100)}%`;
  }
  for (const j of [base, mid]) circle(svg, j, 0.022 / k, "joint");

  // A strap handle (wrist wrench): the handle in the hand, the strap down from its surface to the plates.
  const handleR = variant.load.strap ? result.grip.diameter / 2 : 0;
  if (handleR) {
    const plates = add(result.force.at, unit(result.force), 0.5);
    seg(svg, result.force.at, plates, "strap", 0.008);
    circle(svg, plates, 0.1, "weight");
    circle(svg, tip, handleR, "strap-handle");
  }

  // Hand (wrist exercises): palm and fingers curled round the handle on the palm side, so a palm-up
  // and a palm-down curl look different. exercise.hand.palmSide: +1/−1 along the segment's normal
  // (the side muscle offsets use); exercise.hand.label is printed in the corner.
  if (exercise.hand) {
    const s = exercise.hand.palmSide;
    const u = unit({ x: tip.x - mid.x, y: tip.y - mid.y });
    const n = { x: -u.y * s, y: u.x * s };
    const L = Math.hypot(tip.x - mid.x, tip.y - mid.y);
    const at = (t, off) => add(add(mid, u, t * L), n, off);
    // Fingers: out from the palm side, round the handle at the tip and back underneath.
    const round = handleR + 0.012, around = (deg) => add(add(tip, n, round * Math.cos((deg * Math.PI) / 180)), u, round * Math.sin((deg * Math.PI) / 180));
    const pts = (handleR ? [at(0.35, 0.04), ...[0, 30, 60, 90, 120, 150].map(around)] : [at(0.35, 0.04), at(0.95, 0.045), at(1.3, 0.03), at(1.42, 0), at(1.3, -0.03)]).map(toPx);
    const line = pts.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(" ");
    el("polyline", { points: line, class: "hand-outline", "stroke-width": 0.026 * S, fill: "none" }, svg);
    el("polyline", { points: line, class: "hand-fingers", "stroke-width": 0.016 * S, fill: "none" }, svg);
    const lab = el("text", { x: 8, y: 22, class: "fig-label hand-label" }, svg);
    lab.textContent = variant.handLabel ?? exercise.hand.label;
  }

  // Load at the tip
  if (variant.load.type === "gravity" && result.force.mag > 0 && !handleR) {
    const w = circle(svg, result.force.at, variant.equipment.startsWith("Dumbbell") || variant.equipment.startsWith("Ankle") ? 0.055 : 0.09, "weight");
    if (k > 2) w.setAttribute("opacity", "0.35"); // zoomed: the plate is larger than the hand; keep the hand visible
  } else if (variant.load.type === "cable" || variant.load.type === "band") {
    circle(svg, tip, 0.025, "handle");
  }

  // Line of action, moment arm (from the moving joint) and force vector
  const f = result.force;
  if (f.mag > 0) {
    const u = unit(f);
    seg(svg, add(f.at, u, -0.5 / k), add(f.at, u, 0.5 / k), "line-of-action", 0.006 / k);
    seg(svg, joint, result.momentArmFoot, "moment-arm", 0.012 / k);
    const m = toPx(lerp(joint, result.momentArmFoot, 0.5));
    // Near the right edge (small figures such as the wrist), put the label to the left so it isn't cut off.
    const flip = m.x > (V.x1 - V.x0) * S - 90;
    el("text", { x: flip ? m.x - 6 : m.x + 6, y: m.y - 6, class: "fig-label", "text-anchor": flip ? "end" : "start" }, svg).textContent = `lever ${Math.abs(result.momentArm * 100).toFixed(0)} cm`;
    seg(svg, f.at, add(f.at, u, 0.28 * arrow), "force", 0.014 / k, { "marker-end": "url(#arrow)" });
    const t = toPx(add(f.at, u, 0.33 * arrow));
    el("text", { x: t.x, y: t.y + 4, class: "fig-label force-label", "text-anchor": "middle" }, svg).textContent = `${FORCE_WORD[variant.load.type] ?? "load"} ${Math.round(f.mag)} N`;
  }

  const defs = el("defs", {}, svg);
  const mk = el("marker", { id: "arrow", viewBox: "0 0 10 10", refX: 5, refY: 5, markerWidth: 4, markerHeight: 4, orient: "auto-start-reverse" }, defs);
  el("path", { d: "M0,0 L10,5 L0,10 z", class: "arrowhead" }, mk);

  figureInsets(svg, exercise, variant, result);
}

/**
 * Insets in the figure's top right corner, for the 2D and the 3D figure alike (to the right of
 * the drawing's current viewBox): the feet turned in or out (calf raise), a machine's cam.
 * `place` {x, y, scale}: inside the drawing instead (the close-ups, which have room).
 */
export function figureInsets(svg, exercise, variant, result, place = null) {
  const width = Number(svg.getAttribute("viewBox").split(" ")[2]);
  // Toes in / out (calf raise): both feet from above in the top corner, turned by the slider.
  const footSpec = exercise.placement?.find((s) => s.key === "footAngle" && (!s.variants || s.variants.includes(variant.id)));
  if (footSpec) footInset(svg, place ?? width, Number(result.placement?.footAngle ?? variant.params?.footAngle ?? 0));
  // A machine's cam (leg extension, leg curl ...): its shape and where the belt leaves it now.
  const prof = variant.load.type === "machine" ? camOf(variant.load, result.placement)?.points : null;
  if (prof && result.angle != null) camInset(svg, place ?? width, prof, result.angle, exercise.angleRange ?? [prof[0][0], prof.at(-1)[0]], exercise.angleSense ?? 1);
}

/** Room for a 96 px inset in the figure's top right corner, outside the drawing, or at a place {x, y, scale} in it. */
function insetBox(svg, where) {
  const inside = typeof where === "object";
  if (!inside) {
    const [x, y, w, h] = svg.getAttribute("viewBox").split(" ").map(Number);
    svg.setAttribute("viewBox", `${x} ${y} ${w + 112} ${Math.max(h, 112)}`);
  }
  const g = el("g", { transform: inside ? `translate(${where.x}, ${where.y}) scale(${where.scale})` : `translate(${where + 8}, 8)` }, svg);
  el("rect", { x: 0, y: 0, width: 96, height: 96, rx: 8, class: "inset-box" }, g);
  return g;
}

/**
 * The cam seen side-on, turning with the lever: the belt to the weight stack leaves it at the
 * effective radius r(angle) of the machine's cam profile (joint torque per unit of stack weight),
 * so a resistance that falls with the angle shows as a cam that shrinks under the belt. Shape
 * schematic: real cams are smaller, the stack's pulleys making up the rest.
 */
function camInset(svg, width, prof, angle, [lo, hi], sense) {
  const g = insetBox(svg, width);
  const C = { x: 40, y: 38 }, k = 95; // px per metre of effective radius
  const r = (a) => k * interp(prof, a);
  const at = (a) => { const th = (-sense * (angle - a) * Math.PI) / 180; return { x: C.x + r(a) * Math.cos(th), y: C.y - r(a) * Math.sin(th) }; };
  const pts = [];
  for (let i = 0; i <= 40; i++) pts.push(at(lo + ((hi - lo) * i) / 40));
  el("path", { d: `M${C.x},${C.y} ${pts.map((q) => `L${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(" ")} Z`, class: "inset-cam" }, g);
  const c = at(angle);
  el("line", { x1: C.x, y1: C.y, x2: c.x, y2: c.y, class: "inset-lever" }, g);
  el("line", { x1: c.x, y1: c.y, x2: c.x, y2: 70, class: "inset-belt" }, g);
  el("rect", { x: c.x - 9, y: 70, width: 18, height: 10, rx: 2, class: "inset-stack" }, g);
  el("circle", { cx: C.x, cy: C.y, r: 2.5, class: "inset-axle" }, g);
  const label = el("text", { x: 48, y: 91, class: "fig-label inset-label", "text-anchor": "middle" }, g);
  label.textContent = `cam acts as ${Math.round(interp(prof, angle) * 100)} cm`;
}

/** Two feet seen from above, heels together-ish, each turned out by `deg` (negative = in). */
function footInset(svg, width, deg) {
  // Extra room to the right of the figure, so the inset never covers the leg.
  const g = insetBox(svg, width);
  // One foot outline (heel at the origin, toes towards −y), 50 long, 20 wide at the ball.
  const foot = "M0,0 C-8,0 -9,-12 -8,-24 C-8,-36 -11,-44 -7,-50 C-3,-54 5,-54 8,-49 C11,-42 9,-30 8,-22 C7,-10 7,0 0,0 Z";
  for (const side of [-1, 1]) {
    // Feet about hip width apart, each turned about its middle (toes out: clockwise for the right foot).
    el("path", { d: foot, class: "inset-foot", transform: `translate(${48 + side * 22}, 72) rotate(${side * deg}, 0, -25) scale(${side}, 1)` }, g);
  }
  const label = el("text", { x: 48, y: 91, class: "fig-label inset-label", "text-anchor": "middle" }, g);
  label.textContent = deg === 0 ? "toes forward" : `toes ${deg > 0 ? "out" : "in"} ${Math.abs(deg)}°`;
}

// ---------- multi-joint figure (world frame: x forward, y up, floor at y = 0) ----------

const ARM = 0.63; // shoulder → hand, for drawing the elbow

/** Bounding box over every sampled posture of a multi-joint lift. */
export function multiBounds(samples) {
  const pts = [{ x: 0, y: 0 }];
  for (const r of samples) {
    for (const d of [...r.draw, ...r.props]) {
      if (d.circle) pts.push(add(d.circle, { x: d.r, y: d.r }), add(d.circle, { x: -d.r, y: -d.r }));
      else pts.push(d.a, d.b);
    }
    for (const l of r.loads) pts.push(add(l.at, { x: 0.12, y: 0.12 }), add(l.at, { x: -0.12, y: -0.12 }));
  }
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  return { x0: Math.min(...xs) - MARGIN, x1: Math.max(...xs) + MARGIN, y0: Math.min(...ys) - 0.08, y1: Math.max(...ys) + 0.15 };
}

export function renderMultiFigure(svg, { exercise, result, activation, bounds }) {
  const V = bounds;
  svg.setAttribute("viewBox", `0 0 ${((V.x1 - V.x0) * S).toFixed(1)} ${((V.y1 - V.y0) * S).toFixed(1)}`);
  svg.replaceChildren();
  const toPx = (p) => ({ x: (p.x - V.x0) * S, y: (V.y1 - p.y) * S });
  const seg = (parent, a, b, cls, w, extra = {}) => {
    const A = toPx(a), B = toPx(b);
    return el("line", { x1: A.x, y1: A.y, x2: B.x, y2: B.y, class: cls, "stroke-width": w * S, ...extra }, parent);
  };
  const circle = (c, r, cls) => { const C = toPx(c); el("circle", { cx: C.x, cy: C.y, r: r * S, class: cls }, svg); };

  if (!result.noFloor) seg(svg, { x: V.x0, y: 0 }, { x: V.x1, y: 0 }, "floor", 0.01);
  for (const p of result.props) seg(svg, p.a, p.b, p.cls, p.w);
  if (result.balance) seg(svg, { x: result.balance.x, y: 0 }, { x: result.balance.x, y: V.y1 }, "balance", 0.006);

  // Plates sit beside the body: draw them first, see-through, so the legs stay visible.
  for (const l of result.loads.filter((x) => x.kind === "plate")) circle(l.at, 0.225, "weight plate");

  for (const d of result.draw) {
    if (d.circle) circle(d.circle, d.r, d.cls);
    else seg(svg, d.a, d.b, d.cls, d.w);
  }

  // Muscles on named segments (offset to the counter-clockwise side of the segment's direction).
  const act = Object.fromEntries(activation.map((m) => [m.id, m.value]));
  for (const m of exercise.muscles.filter((x) => x.draw && result.segs[x.draw.seg])) {
    const [from, to] = result.segs[m.draw.seg];
    const u = unit({ x: to.x - from.x, y: to.y - from.y });
    const n = { x: -u.y, y: u.x };
    const a = add(add(from, u, m.draw.along[0]), n, m.draw.offset ?? 0);
    const b = add(add(from, u, m.draw.along[1]), n, m.draw.offset ?? 0);
    const value = act[m.id] ?? 0;
    const g = el("g", {}, svg);
    seg(g, a, b, "muscle-base", m.draw.w);
    seg(g, a, b, "muscle-on", m.draw.w, { "stroke-opacity": value.toFixed(3) });
    el("title", {}, g).textContent = `${m.name}: ${Math.round(value * 100)}%`;
  }

  // Arms (elbow bent behind when the hands are close to the shoulder)
  for (const { from, to, elbow } of result.arms) {
    const d = Math.hypot(to.x - from.x, to.y - from.y);
    if (d >= ARM * 0.98 && !elbow) seg(svg, from, to, "body arm", 0.07);
    else {
      const e = elbow ?? elbowFor(from, to);
      seg(svg, from, e, "body arm", 0.07);
      seg(svg, e, to, "body arm", 0.06);
    }
  }

  for (const l of result.loads) circle(l.at, l.kind === "dumbbell" ? 0.06 : l.kind === "plate" || l.kind === "handle" ? 0.025 : 0.08, "weight");

  // Per joint: moment arm to the line of action of everything on its free side.
  for (const j of result.joints) {
    if (j.noDraw) continue; // holds (planks): the table has the numbers; nothing to draw
    circle(j.at, 0.022, "joint");
    if (j.momentArm < 0.005) continue;
    const R = unit(j.resultant);
    seg(svg, add(j.foot, R, -0.12), add(j.foot, R, 0.12), `line-of-action ma-${j.id}`, 0.006);
    seg(svg, j.at, j.foot, `moment-arm ma-${j.id}`, 0.012);
    const mid = toPx(lerp(j.at, j.foot, 0.5));
    el("text", { x: mid.x + 4, y: mid.y - 6, class: `fig-label ma-label ma-${j.id}` }, svg).textContent = `${Math.round(j.momentArm * 100)} cm`;
  }
}

/** Elbow for drawing an arm of length ARM from shoulder to hand, bent backwards/down. */
function elbowFor(s, h) {
  const d = Math.min(Math.hypot(h.x - s.x, h.y - s.y), ARM - 1e-6);
  const e = unit({ x: h.x - s.x, y: h.y - s.y });
  const a = d / 2, k = Math.sqrt(Math.max(0, (ARM / 2) ** 2 - a * a));
  const n = { x: -e.y, y: e.x };
  const side = n.x < 0 ? 1 : -1; // towards the back (−x)
  return add(add(s, e, a), n, side * k);
}
