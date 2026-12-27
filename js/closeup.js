// Shared parts of the joint close-ups (js/wristfig.js, js/anklefig.js): a drawing surface in metres
// with force arrows, labels and shaded muscles with their tendons.
// Screen frame: metres, x right, y up. Drawing only.

import { bellyPath } from "./regions.js";
import { screenRotation } from "./figure.js";

const NS = "http://www.w3.org/2000/svg";
const S = 1000; // viewBox units per metre

export function el(name, attrs, parent) {
  const n = document.createElementNS(NS, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  parent.appendChild(n);
  return n;
}
export const add = (a, b, k = 1) => ({ x: a.x + b.x * k, y: a.y + b.y * k });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const unit = (v) => { const l = Math.hypot(v.x, v.y) || 1; return { x: v.x / l, y: v.y / l }; };
export const pct = (v) => `${Math.round(v * 100)}%`;

/** Direction in the exercise's frame → on the screen (the variant's gravity points down). */
export function toScreen(variant) {
  const rot = screenRotation(variant), c = Math.cos(rot), s = Math.sin(rot);
  return (p) => ({ x: c * p.x - s * p.y, y: s * p.x + c * p.y });
}

/** Clears the svg and returns drawing helpers for the frame {x0, x1, y0, y1} in metres. */
export function surface(svg, frame) {
  svg.replaceChildren();
  svg.setAttribute("viewBox", `0 0 ${((frame.x1 - frame.x0) * S).toFixed(0)} ${((frame.y1 - frame.y0) * S).toFixed(0)}`);
  const defs = el("defs", {}, svg);
  for (const [id, cls] of [["ww-pull", "arrowhead"], ["ww-hold", "ww-grip-head"]]) {
    const mk = el("marker", { id, viewBox: "0 0 10 10", refX: 5, refY: 5, markerWidth: 3.6, markerHeight: 3.6, orient: "auto" }, defs);
    el("path", { d: "M0,0 L10,5 L0,10 z", class: cls }, mk);
  }
  const px = (p) => [(p.x - frame.x0) * S, (frame.y1 - p.y) * S];
  const line = (pts) => pts.map((p) => px(p).map((v) => v.toFixed(1)).join(",")).join("L");
  const path = (pts, cls, w, extra = {}) => el("path", { d: `M${line(pts)}`, class: cls, fill: "none", ...(w ? { "stroke-width": w * S } : {}), ...extra }, svg);
  const shape = (pts, cls) => el("path", { d: `M${line(pts)}Z`, class: cls }, svg);
  /** A closed smooth outline through the points (Catmull-Rom). */
  const smooth = (pts, cls) => {
    const q = pts.map(px), n = q.length, f = (v) => v.toFixed(1);
    const seg = q.map((p, i) => { const a = q[(i - 1 + n) % n], b = q[(i + 1) % n], c = q[(i + 2) % n]; return `C${f(p[0] + (b[0] - a[0]) / 6)},${f(p[1] + (b[1] - a[1]) / 6)} ${f(b[0] - (c[0] - p[0]) / 6)},${f(b[1] - (c[1] - p[1]) / 6)} ${f(b[0])},${f(b[1])}`; });
    return el("path", { d: `M${f(q[0][0])},${f(q[0][1])}${seg.join("")}Z`, class: cls }, svg);
  };
  const group = (cls) => el("g", { class: cls }, svg);
  /** Parts of one body layer (smooth outlines): one edge round them all, then the fill. */
  const body = (parts, layer = "") => { const g = group(`mq-body ${layer}`); for (const cls of ["mq-edge", "mq-fill"]) for (const p of parts) g.append(smooth(p, cls)); };
  /** A muscle given by its outline, shaded by v (0..1), with its tendon and a few lines across or along it. */
  const muscleShape = (outline, v, name, { tendon, tendons = tendon ? [tendon] : [], fibres = [] } = {}) => {
    const g = group("mq-muscle");
    for (const t of tendons) for (const [cls, op] of [["tendon-base", 1], ["tendon-on", v]]) g.append(path(t, cls, 0.011, { "stroke-opacity": op.toFixed(3), "stroke-linejoin": "round" }));
    const over = smooth(outline, "ww-muscle-on");
    over.setAttribute("fill-opacity", v.toFixed(3));
    g.append(smooth(outline, "ww-muscle-base"), over, ...fibres.map((l) => path(l, "mq-fibre")));
    el("title", {}, g).textContent = `${name}: ${pct(v)}`;
  };
  const text = (x, y, str, cls = "", anchor = "start") => { const [X, Y] = px({ x, y }); el("text", { x: X, y: Y, class: `fig-label ww-label ${cls}`, "text-anchor": anchor }, svg).textContent = str; };
  const disc = (p, r, cls) => { const [X, Y] = px(p); return el("circle", { cx: X, cy: Y, r: r * S, class: cls }, svg); };
  const rect = (x, y, w, h, cls) => { const [X, Y] = px({ x, y: y + h }); return el("rect", { x: X, y: Y, width: w * S, height: h * S, rx: 3, class: cls }, svg); };
  const joint = (p) => { const [X, Y] = px(p); el("circle", { cx: X, cy: Y, r: 5, class: "joint" }, svg); };
  const force = (from, to, grip = false) => path([from, to], grip ? "ww-grip" : "force", 0, { "marker-end": `url(#${grip ? "ww-hold" : "ww-pull"})` });
  /** A muscle: belly from `from` to `to` (m), then its tendon through `tendon`; shaded by v (0..1). */
  const muscle = ({ from, to, w, v, tendon, title, bend = 0, tendonW = 0.0028 }) => {
    const g = el("g", {}, svg);
    for (const [cls, op] of [["tendon-base", 1], ["tendon-on", v]]) g.append(path([to, ...tendon], cls, tendonW, { "stroke-opacity": op.toFixed(3), "stroke-linejoin": "round" }));
    const d = bellyPath({ from: px(from), to: px(to), belly: [0, 1], w: w * S, bend: bend * S });
    for (const [cls, op] of [["ww-muscle-base", 1], ["ww-muscle-on", v]]) el("path", { d, class: cls, "fill-opacity": op.toFixed(3) }, g);
    el("title", {}, g).textContent = title;
  };
  return { path, shape, smooth, group, body, muscleShape, text, disc, rect, joint, force, muscle };
}
