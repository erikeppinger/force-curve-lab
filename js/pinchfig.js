// Pinch lift figure: the block from the front, the thumb pressing one face and the index finger
// (standing for the fingers) the other, each in its posture for this width, with the squeeze on
// each face, the friction holding the block and its weight. With fingers lying along the face (r.face.contact)
// the block's top edge is at the highest finger joint on it and the thumb pad at its own height. Geometry from pincerGeometry
// (js/pincer.js: each digit a planar chain, base at the origin, flexion towards +y, the palm
// side); drawing only.

const NS = "http://www.w3.org/2000/svg";
function el(name, attrs, parent) {
  const n = document.createElementNS(NS, name);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  parent.appendChild(n);
  return n;
}

/**
 * Place a digit so its pad presses the face at x = faceX, the push into the block along `towards`
 * (+1 = to the right), the digit running up from its pad (the hand above the block).
 */
function placeDigit(d, faceX, towards) {
  const t = Math.atan2(0, towards) - Math.atan2(d.volar.y, d.volar.x); // turn the palm side onto the face
  const R = (p) => ({ x: Math.cos(t) * p.x - Math.sin(t) * p.y, y: Math.sin(t) * p.x + Math.cos(t) * p.y });
  let pts = [...d.joints, d.tip].map(R);
  let pad = R(d.pad);
  if (pts[0].y < pad.y) { pts = pts.map((p) => ({ x: p.x, y: 2 * pad.y - p.y })); } // base above the pad
  const shift = { x: faceX - pad.x, y: -pad.y };
  return { pts: pts.map((p) => ({ x: p.x + shift.x, y: p.y + shift.y })), pad: { x: faceX, y: 0 } };
}

const WEIGHT_ARROW = 0.032; // m in the figure

/** Where the digits and the block lie at one width, and the points the frame must hold. */
function layout(r) {
  const G = r.geometry, w = r.widthMm / 1000;
  const face = r.face ?? { contact: null, thumbHeight: 0 };
  const index = placeDigit(G.index, w / 2, -1);
  const thumb0 = placeDigit(G.thumb, -w / 2, 1), th = face.thumbHeight;
  const thumb = { pts: thumb0.pts.map((p) => ({ x: p.x, y: p.y + th })), pad: { x: -w / 2, y: th } };
  // The block's top edge: the highest finger joint on the face (mcp: the knuckle, the web on the
  // edge; pip; dip), else just above the pads (a fingertip pinch).
  const onFace = { mcp: 0, pip: 1, dip: 2 }[face.contact];
  const faceTop = onFace != null ? index.pts[onFace].y : Math.max(0, th) + 0.012;
  const bottom = Math.min(0, th) - 0.05;
  const all = [...thumb.pts, ...index.pts, { x: -w / 2 - 0.02, y: bottom - WEIGHT_ARROW - 0.032 }, { x: w / 2 + 0.02, y: bottom }, { x: 0, y: faceTop }];
  return { w, th, index, thumb, faceTop, bottom, all };
}

/**
 * r: analyzePinch's result; widths: the results across the variant's block widths. The frame holds
 * them all, so the scale stays the same while the width slider moves (else the hand would seem to
 * shrink or grow with the block).
 */
export function renderPinchView(svg, { r, widths = [] }) {
  svg.replaceChildren();
  const { w, th, index, thumb, faceTop, bottom } = layout(r);
  const all = [r, ...widths].flatMap((x) => layout(x).all);
  const x0 = Math.min(...all.map((p) => p.x)) - 0.03, x1 = Math.max(...all.map((p) => p.x)) + 0.03;
  const y0 = Math.min(...all.map((p) => p.y)) - 0.01, y1 = Math.max(...all.map((p) => p.y)) + 0.02;
  const S = 1000; // viewBox units per metre
  svg.setAttribute("viewBox", `0 0 ${((x1 - x0) * S).toFixed(0)} ${((y1 - y0) * S).toFixed(0)}`);
  const rect = svg.getBoundingClientRect();
  // Text keeps one on-screen size: viewBox units per screen pixel, on whichever side is tighter.
  svg.style.setProperty("--k", Math.max(((x1 - x0) * S) / (rect.width || (x1 - x0) * S), ((y1 - y0) * S) / (rect.height || (y1 - y0) * S), 0.2).toFixed(3));
  const px = (p) => ({ x: (p.x - x0) * S, y: (y1 - p.y) * S });
  const defs = el("defs", {}, svg);
  for (const [id, cls] of [["pa", "arrowhead"], ["pa-friction", "pf-friction-head"], ["pa-weight", "pf-weight-head"]]) {
    const mk = el("marker", { id, viewBox: "0 0 10 10", refX: 5, refY: 5, markerWidth: 4, markerHeight: 4, orient: "auto-start-reverse" }, defs);
    el("path", { d: "M0,0 L10,5 L0,10 z", class: cls }, mk);
  }
  const line = (a, b, cls, wM, extra = {}) => { const A = px(a), B = px(b); return el("line", { x1: A.x, y1: A.y, x2: B.x, y2: B.y, class: cls, "stroke-width": wM * S, ...extra }, svg); };
  const text = (p, s, cls, anchor = "middle") => { const q = px(p); const t = el("text", { x: q.x, y: q.y, class: `ef-label ${cls}`, "text-anchor": anchor }, svg); t.textContent = s; return t; };

  // The block, hanging below the pads.
  const A = px({ x: -w / 2, y: faceTop }), B = px({ x: w / 2, y: bottom });
  el("rect", { x: A.x, y: A.y, width: B.x - A.x, height: B.y - A.y, class: "ef-edgeblock" }, svg);
  text({ x: 0, y: bottom + 0.008 }, `${r.widthMm.toFixed(0)} mm`, "ef-small");
  // Digits: skin, bones, joints.
  for (const [d, label] of [[thumb, "Thumb"], [index, r.fingers > 1 ? `Fingers (${r.fingers})` : "Finger"]]) {
    for (let i = 0; i < d.pts.length - 1; i++) line(d.pts[i], d.pts[i + 1], "ef-skin", 0.016);
    for (let i = 0; i < d.pts.length - 1; i++) line(d.pts[i], d.pts[i + 1], "ef-bone", 0.004);
    for (const p of d.pts.slice(0, -1)) { const q = px(p); el("circle", { cx: q.x, cy: q.y, r: 0.0035 * S, class: "ef-joint" }, svg); }
    const top = d.pts.reduce((a, p) => (p.y > a.y ? p : a));
    text({ x: top.x, y: top.y + 0.008 }, label, "ef-name");
  }
  // The forces on the block: the squeeze (into each face, where the thumb presses: the fingers'
  // push lies opposite it), the friction up along each face there, and the weight down. The
  // friction and weight arrows share one scale, so the two up arrows add up to the one down.
  if (r.squeezeN > 0) {
    const L = 0.025;
    line({ x: -w / 2 - L - 0.01, y: th }, { x: -w / 2 - 0.004, y: th }, "ef-force", 0.003, { "marker-end": "url(#pa)" });
    line({ x: w / 2 + L + 0.01, y: th }, { x: w / 2 + 0.004, y: th }, "ef-force", 0.003, { "marker-end": "url(#pa)" });
    const len = (F) => WEIGHT_ARROW * F / r.W;
    const up = (x, F) => line({ x, y: th - len(F) / 2 }, { x, y: th + len(F) / 2 }, "pf-friction", 0.0018, { "marker-end": "url(#pa-friction)" });
    up(-w / 2 + 0.005, r.friction.thumb);
    up(w / 2 - 0.005, r.friction.fingers);
    line({ x: 0, y: bottom }, { x: 0, y: bottom - WEIGHT_ARROW }, "pf-weight", 0.0025, { "marker-end": "url(#pa-weight)" });
    text({ x: 0.009, y: bottom - 0.02 }, `weight ${Math.round(r.W)} N`, "ef-small", "start");
    text({ x: 0, y: bottom - WEIGHT_ARROW - 0.02 }, `friction ${Math.round(r.friction.thumb)} + ${Math.round(r.friction.fingers)} N`, "pf-friction-label");
    text({ x: 0, y: bottom - WEIGHT_ARROW - 0.036 }, `squeeze ${Math.round(r.squeezeN)} N each side`, "ef-share");
  }
}
