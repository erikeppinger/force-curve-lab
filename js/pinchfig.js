// Pinch lift, flat view: the block hanging straight down, seen from the index finger's side, with the hand
// that holds it: fingers on the left face, thumb on the right one, the muscles that press them, and the
// forces on the block (squeeze, friction, weight).
//
// The ARMS hand (non-commercial) in the posture for each width, the same as in the 3D view turned square on,
// blended between the exported widths. Two fingers: the exported hand's thumb lies beside the block, not on
// its face, so here it is bent from its base to the face by eye. Outlines are drawn, not measured.
// Screen frame: metres, x right (0 = the block's middle), y up (0 = the finger pads). Drawing only.

import { add, sub, unit, pct, surface } from "./closeup.js";
import { mix, tube, belly } from "./mannequin.js";
import { blockAxes, hangFrame } from "./handfig3d.js";
import { follow } from "./edgehand3d.js";

const SKIN = 0.008; // m from a finger's bone to its pad's skin (as in handfig3d.js)
const FAR = ["little", "ring", "middle"]; // behind the index finger, the farthest first
const FRAME = { x0: -0.15, x1: 0.15, y0: -0.125, y1: 0.19 };
const flat = (p) => ({ x: p.x, y: p.y });

/** The exported postures either side of a width and how far between them (0–1). */
function between(postures, mm) {
  const keys = Object.keys(postures).sort((a, b) => a.slice(1) - b.slice(1)), at = (k) => +k.slice(1);
  const hi = keys.find((k) => at(k) >= mm) ?? keys.at(-1), lo = keys.findLast((k) => at(k) <= mm) ?? keys[0];
  return { lo, hi, t: at(hi) > at(lo) ? (mm - at(lo)) / (at(hi) - at(lo)) : 0 };
}

/**
 * Where the hand and the block lie at one width (pure; tested). r: analyzePinch's result; postures: the
 * ARMS hand postures (with a `face`: the four-finger ones, the thumb already on its face). Returns { w, top, bottom, press, joints: { index:
 * [base, MCP, PIP, DIP, tip], …, thumb: [base, MP, IP, tip], wrist }, arm (direction of the forearm),
 * muscle(name): its path, or null }.
 */
export function pinchLayout(r, postures) {
  const mm = r.widthMm, w = mm / 1000;
  const { lo, hi, t } = between(postures, mm), fingers = Object.keys(r.shares ?? { index: 1, middle: 1 });
  const [A, B] = [lo, hi].map((k) => {
    const P = postures[k], axes = blockAxes(P, fingers), to = hangFrame(axes, +k.slice(1)), shift = +k.slice(1) / 2000 + SKIN;
    const H = (p) => { const q = to(p); return { ...q, x: q.x + shift }; }; // x from the finger pads' bones while blending
    const arm = sub(H(add3(P.joints.wrist, [-1, 0, 0])), H(P.joints.wrist));
    return { P, H, arm, top: axes.top, press: H(axes.thumb).y, joints: Object.fromEntries(Object.entries(P.joints).map(([n, q]) => [n, n === "wrist" ? H(q) : q.map(H)])) };
  });
  const place = (p) => ({ ...p, x: p.x - w / 2 - SKIN }), blend = (p, q) => place({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, z: p.z + (q.z - p.z) * t });
  const joints = Object.fromEntries(Object.entries(A.joints).map(([n, q]) => [n, n === "wrist" ? blend(q, B.joints[n]) : q.map((p, i) => blend(p, B.joints[n][i]))]));
  // The block reaches up as far as the index finger lies on it (its bone within 5 mm of the pads' line).
  let top = A.top + (B.top - A.top) * t;
  const off = (p) => p.x + w / 2 + SKIN;
  for (let i = 3; i > 0; i--) {
    const [p, q] = [joints.index[i], joints.index[i - 1]];
    if (off(q) > 0.0055) { top = Math.min(top, off(p) >= 0.0055 ? p.y : p.y + ((q.y - p.y) * (0.0055 - off(p))) / (off(q) - off(p))); break; }
  }
  // Muscles: their paths blended like the joints (the ones drawn have equally many points at every width; else the nearer posture's).
  const onFace = Boolean(A.P.face), press = onFace ? A.press + (B.press - A.press) * t : 0;
  const muscle = (name) => {
    const [p, q] = [A, B].map(({ P, H }) => P.muscles[name]?.path.map(H));
    if (!p || !q) return null;
    const pts = p.length === q.length ? p.map((u, i) => blend(u, q[i])) : (t < 0.5 ? p : q).map(place);
    return (moved && THUMB_MUSCLE.test(name) ? pts.map((u) => { const [x, y] = moved([u.x, u.y, u.z]); return { x, y }; }) : pts).map(flat);
  };
  // Two fingers: the thumb from its base to the face, the end bone flat on it, the rest seen foreshortened.
  let moved = null;
  if (!onFace) {
    const old = joints.thumb, long = Math.hypot(old[3].x - old[2].x, old[3].y - old[2].y, old[3].z - old[2].z), x = w / 2 + SKIN, z = old[0].z;
    const ip = { x, y: press + 0.6 * long, z }, tip = { x, y: press - 0.4 * long, z }, across = unit({ x: old[0].y - ip.y, y: ip.x - old[0].x });
    joints.thumb = [old[0], { ...add(mix(old[0], ip, 0.6), across, 0.008), z }, ip, tip];
    const list = (q) => [q.x, q.y, q.z];
    moved = follow([joints.wrist, ...old].map(list), [joints.wrist, ...joints.thumb].map(list));
  }
  return { w, press, top, bottom: Math.min(0, press) - 0.055, joints, arm: unit({ x: A.arm.x + (B.arm.x - A.arm.x) * t, y: A.arm.y + (B.arm.y - A.arm.y) * t }), muscle };
}
const THUMB_MUSCLE = /^(FPL|EPL|EPB|APL|APB|FPB|OPP|ADP)/;
const add3 = (a, b) => a.map((x, i) => x + b[i]);

const FINGER = [[-0.02, 0.0085, 0.0085], [0.1, 0.0092, 0.0092], [0.3, 0.0082, 0.0082], [0.42, 0.0088, 0.0088], [0.6, 0.0076, 0.0078], [0.72, 0.008, 0.0082], [0.9, 0.0076, 0.008], [1, 0.0062, 0.0066], [1.045, 0.002, 0.002]];
const THUMB = [[-0.05, 0.012, 0.012], [0.15, 0.0155, 0.0155], [0.42, 0.012, 0.012], [0.5, 0.0118, 0.0118], [0.62, 0.0098, 0.0098], [0.74, 0.01, 0.01], [0.9, 0.009, 0.009], [1, 0.0068, 0.0068], [1.04, 0.002, 0.002]];
const PALM = [[-0.12, 0.014, 0.014], [0, 0.018, 0.018], [0.4, 0.016, 0.017], [0.85, 0.013, 0.013], [1.08, 0.008, 0.008]];

/** svg; r: analyzePinch's result; activation: muscleActivation's list; postures: the grip's ARMS hand postures. */
export function renderPinchView(svg, { r, activation, postures }) {
  const Q = pinchLayout(r, postures), { w, top, bottom, press, joints: J, arm } = Q;
  const { path, body, muscleShape, text, rect, joint, force } = surface(svg, FRAME);
  // The labels' on-screen size (tidyFigure sets it again): needed here to start each name's line at its end.
  const box = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
  if (box.width) svg.style.setProperty("--k", Math.max(vb.width / box.width, vb.height / (box.height || vb.height)).toFixed(4));
  const wrist = flat(J.wrist), digit = (f) => J[f].map(flat);
  // From the back: the other fingers, forearm and palm, the block, index finger and thumb.
  for (const f of FAR) if (J[f]) body([tube(digit(f), FINGER.map(([s, a, b]) => [s < 0 ? s : 0.45 + 0.55 * s, a, b]).slice(1))], "far");
  const index = digit("index"), thumb = digit("thumb"), end = add(wrist, arm, 0.075);
  const web = [wrist, mix(index[0], index[1], 0.55), index[1], mix(index[1], thumb[1], 0.5), thumb[1], mix(thumb[0], thumb[1], 0.3)];
  body([tube([end, wrist], [[0, 0.022, 0.022], [0.6, 0.019, 0.019], [1.1, 0.017, 0.017]]), tube([wrist, index[1]], PALM), web, tube(thumb, THUMB), tube(index.slice(1), FINGER)]);
  rect(-w / 2, bottom, w, top - bottom, "pf-block");
  path([end, wrist, ...index], "ww-bone", 0.0035); path([wrist, ...thumb], "ww-bone", 0.0035);

  // The muscles that press, along the model's paths; the long flexors' bellies lie in the forearm, so only their tendons show.
  const value = Object.fromEntries(activation.map((m) => [m.id, m.value ?? 0])), named = [];
  const long = (names, id, label, cls) => {
    const p = Q.muscle(names[0]);
    if (!p) return;
    const inHand = p.filter((q) => (q.x - end.x) * arm.x + (q.y - end.y) * arm.y < 0.002);
    for (const [c, o] of [["tendon-base", 1], [cls ?? "tendon-on", value[id]]]) path(inHand, c, 0.0032, { "stroke-opacity": o.toFixed(3), "stroke-linejoin": "round" });
    named.push([label, value[id], inHand[Math.floor(inHand.length * 0.6)]]);
  };
  const short = (parts, id, label) => {
    let at = null;
    for (const [n, half] of parts) { const p = Q.muscle(n); if (p) { muscleShape(belly(p, half), value[id], label); at = mix(p[0], p.at(-1), 0.5); } }
    if (at) named.push([label, value[id], at]);
  };
  long(["FDPI"], "fdp", "Finger flexor");
  long(["FPL"], "fpl", "Thumb flexor");
  short([["ADPt", 0.0055], ["ADPo", 0.0055]], "adductor", "Adductor");
  short([["1stDI_MC1", 0.004], ["1stDI_MC2", 0.004]], "interossei", "Interosseus");
  short([["OPP", 0.0045], ["APB", 0.004], ["FPB", 0.004]], "thenar", "Thenar");
  for (const p of [...index.slice(1, -1), ...thumb.slice(0, -1), wrist]) joint(p);

  // The forces on the block. The two friction arrows and the weight share one scale: up and down add up.
  text(0, bottom + 0.012, `${Math.round(r.widthMm)} mm`, "ww-muted", "middle");
  if (r.squeezeN > 0) {
    const N = Math.round(r.squeezeN), L = 0.038;
    for (const [s, F] of [[-1, r.friction.fingers], [1, r.friction.thumb]]) {
      const x = s * (w / 2 + 0.001), l = (L * F) / r.W;
      force({ x: x + s * 0.044, y: press }, { x: x + s * 0.004, y: press });
      if (F > 0) force({ x: s * (w / 2 - 0.005), y: press - l / 2 }, { x: s * (w / 2 - 0.005), y: press + l / 2 }, true);
      const at = x + s * 0.02, side = s > 0 ? "start" : "end";
      text(at, press - 0.02, `squeeze ${N} N`, "force-label", side);
      text(at, press - 0.038, `friction ${Math.round(F)} N`, "ww-grip-label", side);
    }
    force({ x: 0, y: bottom }, { x: 0, y: bottom - L });
    text(0.012, bottom - 0.026, `weight ${Math.round(r.W)} N`, "force-label");
  }
  text(-w / 2 - 0.021, press + 0.012, r.fingers > 1 ? `${r.fingers} fingers` : "finger", "ww-muted", "end");
  text(w / 2 + 0.021, press + 0.012, "thumb", "ww-muted");
  // Muscle names on the finger side above the hand, with a thin line to each.
  named.sort((a, b) => b[2].y - a[2].y).forEach(([label, v, at], i) => {
    const y = FRAME.y1 - 0.016 - i * 0.019;
    text(FRAME.x0 + 0.004, y, `${label} ${pct(v)}`);
    const b = svg.lastChild.getBBox();
    path([{ x: FRAME.x0 + (b.x + b.width) / 1000 + 0.003, y: y + 0.004 }, at], "pf-leader");
  });
}
