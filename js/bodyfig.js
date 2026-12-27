// Whole-body 2D figures in one drawing language (calf raise, crunch, chest fly): the mannequin
// (mannequin.js) on the model's joints; muscles from origin to insertion, shaded by effort and named; the
// real equipment; what pulls (blue arrow) and its lever (solid line). `figure2d` in the exercise picks one.
// Screen frame: metres, x right, y up.

import { figureInsets } from "./figure.js";
import { pct, toScreen, surface } from "./closeup.js";
import { PROFILE, add, sub, unit, front, along, tube, arc, headAndNeck, footParts, calfMuscles, trunkMuscles, flyMuscles, ACHILLES, chestSection, headFromAbove, placed } from "./mannequin.js";

const UP = { x: 0, y: 1 }, DOWN = { x: 0, y: -1 }, RIGHT = { x: 1, y: 0 };

/** Two-segment limb: the middle joint between a and b for lengths l1, l2, bent towards `side` (±1). */
function hinge(a, b, l1, l2, side) {
  const d = Math.min(Math.hypot(b.x - a.x, b.y - a.y), l1 + l2 - 1e-6), u = unit(sub(b, a));
  const x = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  return add(add(a, u, x), front(u), side * Math.sqrt(Math.max(0, l1 * l1 - x * x)));
}

const shoulderOf = (hip, up, k) => add(hip, up, 0.52 * k);

// ---------- calf raise ----------

const calf = {
  frame: (v) => (v.posture === "seated" ? { x0: -0.75, x1: 0.62, y0: -0.13, y1: 1.35 } : { x0: -0.62, x1: 0.62, y0: -0.13, y1: 1.9 }),
  draw(d, { variant, result, act }) {
    const turn = toScreen(variant), ball = turn(result.pose.tip), at = (p) => sub(turn(p), ball);
    const knee = at(result.pose.base), ankle = at(result.pose.mid), seated = variant.posture === "seated", one = variant.oneSided;
    const up = unit(sub(knee, ankle)), thigh = seated ? { x: -1, y: 0 } : up;
    const k = Math.hypot(knee.x - ankle.x, knee.y - ankle.y) / 0.43; // a longer or shorter shin: the rest of the body with it
    const hip = add(knee, thigh, 0.43 * k), shoulder = shoulderOf(hip, UP, k);
    // The foot turns about the ball: its flat direction from the ankle's place.
    const a = Math.atan2(-ankle.y, -ankle.x) - Math.atan2(-0.08, 0.14), fwd = { x: Math.cos(a), y: Math.sin(a) }, down = { x: Math.sin(a), y: -Math.cos(a) };
    const heel = placed([ACHILLES], ankle, fwd, { x: -down.x, y: -down.y })[0];
    d.box(-0.035, d.F.y0 + 0.004, 0.45, -d.F.y0 - 0.004, "ww-step");
    d.floor(d.F.y0 + 0.004);
    const hand = seated ? add(knee, { x: -0.17, y: 0.11 }) : one ? add(shoulder, { x: 0.03, y: -0.6 }) : add(shoulder, { x: 0.02, y: 0.09 }); // two legs: holding the bar
    const elbow = seated ? hinge(shoulder, hand, 0.29, 0.27, -1) : add(shoulder, one ? { x: -0.02, y: -0.3 } : { x: 0.09, y: -0.25 });
    if (seated) { // seat under the thighs, pad and plates on the knees
      d.box(hip.x - 0.16, hip.y - 0.155, 0.36, 0.05, "mq-pad"); d.box(hip.x - 0.02, d.F.y0 + 0.004, 0.05, hip.y - 0.155 - d.F.y0, "mq-frame");
    } else if (one) { // the other leg bent up behind
      const k2 = add(hip, { x: 0.05, y: -0.42 }), a2 = add(k2, { x: -0.36, y: -0.2 });
      const u2 = unit(sub(a2, k2));
      d.body([tube([hip, k2], PROFILE.thigh), tube([k2, a2], PROFILE.shank), ...footParts(a2, front(u2), u2)], "far");
    }
    const { parts } = headAndNeck(add(shoulder, UP, 0.05), UP, RIGHT, 0.2);
    d.body([tube([shoulder, hip], PROFILE.trunk), ...parts, tube([hip, knee], PROFILE.thigh), tube([knee, ankle], PROFILE.shank), ...footParts(ankle, fwd, down, RIGHT)]);
    d.bones([hip, knee, ankle], [ankle, { x: 0, y: 0.014 }]);
    const M = calfMuscles(knee, ankle, heel, thigh), gas = Math.max(act("gastroc-medial"), act("gastroc-lateral"));
    d.muscle(M.soleus, act("soleus"), "Soleus", { tendon: M.soleusTendon });
    d.muscle(M.gastroc, gas, "Gastrocnemius", { tendon: M.tendon });
    if (!seated && !one) d.plate(add(shoulder, { x: -0.06, y: 0.1 }), 0.11); // bar on the shoulders
    d.body([tube([shoulder, elbow], PROFILE.upperArm), tube([elbow, hand], PROFILE.forearm)]);
    if (one) d.dumbbell(add(hand, DOWN, 0.02), RIGHT);
    if (seated) { d.box(knee.x - 0.1, knee.y + 0.062, 0.14, 0.03, "mq-pad"); for (const [h, w] of [[0.095, 0.2], [0.12, 0.2], [0.145, 0.15]]) d.box(knee.x - 0.03 - w / 2, knee.y + h, w, 0.022, "ww-plate"); }
    d.joint(knee); d.joint(ankle);
    const N = Math.round(result.force.mag), from = seated ? add(knee, { x: -0.03, y: 0.34 }) : add(hip, { x: 0, y: 0.1 });
    if (N) {
      d.force(from, add(from, DOWN, seated ? 0.15 : 0.22));
      d.force({ x: 0, y: -0.115 }, { x: 0, y: -0.012 });
    }
    d.lever(ankle, { x: 0, y: ankle.y }, [{ x: 0, y: 0 }, { x: 0, y: ankle.y + 0.03 }]);
    const side = 0.13;
    d.text(seated ? from.x + 0.04 : side, from.y - 0.06, `weight${one ? "" : " per leg"} ${N} N`, "force-label");
    d.text(side, knee.y - 0.08, `Gastrocnemius ${pct(gas)}`); d.text(side, knee.y - 0.17, `Soleus ${pct(act("soleus"))}`);
    d.text(0.05, Math.max(ankle.y, 0.05) + 0.02, `lever ${(Math.abs(result.momentArm) * 100).toFixed(0)} cm`);
    d.text(0.03, -0.085, `step holds ${N} N`, "force-label");
  },
  inset: { x: 930, y: 10, scale: 3 },
};

// ---------- crunch ----------

/** Everything the joint has to lift (limbs and a gravity load) as one weight `N` at its common centre of mass `at`. */
export function liftedWeight(result) {
  const all = [...result.limbs.map((l) => ({ at: l.at, N: Math.hypot(l.f.x, l.f.y) })), ...(result.force.mag > 0 ? [{ at: result.force.at, N: result.force.mag }] : [])];
  const N = all.reduce((t, f) => t + f.N, 0);
  return { N, at: all.reduce((t, f) => add(t, f.at, f.N / N), { x: 0, y: 0 }) };
}

const crunch = {
  draw(d, { variant, result, act }) {
    const T = toScreen(variant), P = (x, y) => T({ x, y });
    const { mid, tip } = result.pose, L5 = P(0, 0), hipB = { x: 0, y: -0.12 }, ball = variant.posture === "ball", decline = variant.posture === "decline";
    // The trunk bends evenly from the pelvis to the shoulders.
    const B = [...arc(mid, { x: 0, y: 0.2 }, { x: 0, y: 0 }), hipB], axis = B.map(T);
    const shoulder = T(mid), hip = T(hipB), headUp = unit(sub(T(tip), shoulder)), face = front({ x: -headUp.x, y: -headUp.y });
    const [kneeB, ankleB] = ball ? [{ x: -0.24, y: -0.477 }, { x: -0.67, y: -0.477 }] : decline ? [{ x: 0.3, y: -0.42 }, { x: 0.1, y: -0.79 }] : [{ x: 0.3, y: -0.42 }, { x: -0.035, y: -0.69 }];
    const knee = T(kneeB), ankle = T(ankleB), shin = unit(sub(ankle, knee));
    // Equipment under the body.
    const flat = (x, y0, y1, w, cls) => d.path([P(x, y0), P(x, y1)], cls, w);
    if (ball) { d.disc(P(-0.43, -0.02), 0.315, "mq-ball"); d.floor(P(-0.752, 0).y); }
    else if (decline) {
      flat(-0.142, 0.75, -0.5, 0.05, "mq-pad-line");
      const g = P(-0.17, 0.6), h = P(-0.17, -0.45), f = Math.min(g.y, h.y) - 0.14;
      d.path([h, { x: h.x + 0.04, y: f }], "mq-frame-line", 0.035); d.path([g, { x: g.x, y: f }], "mq-frame-line", 0.035);
      d.path([P(-0.17, -0.45), P(-0.04, -0.86), P(0.17, -0.9), P(0.17, -0.76)], "mq-frame-line", 0.026); d.disc(P(0.17, -0.76), 0.045, "mq-pad"); d.floor(f);
    } else d.floor(P(-0.118, 0).y);
    const legs = [tube([hip, knee], PROFILE.thigh), tube([knee, ankle], PROFILE.shank), ...(decline ? footParts(ankle, front(shin), shin) : footParts(ankle, T({ x: 0, y: -1 }), T({ x: -1, y: 0 })))];
    const { parts } = headAndNeck(add(shoulder, headUp, 0.02), headUp, face, 0.17);
    d.body([tube(axis, PROFILE.trunk), ...parts, ...legs]);
    // Muscles on the trunk, the spine through the pivot.
    const M = trunkMuscles(axis);
    d.path(M.spine, "mq-spine", 0.018);
    d.muscle(M.oblique, act("external-oblique"), "External oblique", { fibres: M.fibres });
    d.muscle(M.rectus, act("rectus-abdominis"), "Rectus abdominis", { fibres: M.bands });
    // Arms: crossed on the chest, or the hands behind the head.
    const behind = variant.id === "floor-head", chest = (s, off) => { const q = along(axis, s); return add(q.p, front(q.u), off); };
    const hand = behind ? add(add(shoulder, headUp, 0.17), face, -0.07) : chest(0.08, 0.15), elbow = behind ? add(add(shoulder, headUp, 0.13), face, 0.2) : chest(0.5, 0.15);
    d.body([tube([shoulder, elbow], PROFILE.upperArm), tube([elbow, hand], PROFILE.forearm)]);
    const load = result.force.mag > 0;
    if (load) d.plate(T(result.force.at), 0.1);
    d.joint(L5);
    // Everything that has to be lifted, at its common centre of mass, and its lever about the lower back.
    const lifted = liftedWeight(result), N = lifted.N, com = T(lifted.at);
    d.disc(com, 0.014, "mq-com");
    d.force(com, add(com, DOWN, 0.2));
    const y = Math.max(shoulder.y, L5.y, com.y) + 0.33;
    d.guide(L5, { x: L5.x, y: y + 0.015 }); d.guide(com, { x: com.x, y: y + 0.015 });
    d.path([{ x: L5.x, y }, { x: com.x, y }], "ww-lever");
    d.text((L5.x + com.x) / 2, y + 0.03, `lever ${Math.round(Math.abs(com.x - L5.x) * 100)} cm`, "", "middle");
    const foot = d.F.y0 + 0.02, row = Math.max(0.1, 0.06 * (d.F.x1 - d.F.x0));
    d.text(com.x, variant.posture === "floor" ? P(-0.118, 0).y - 0.09 : com.y - 0.29, `${load ? "upper body + load" : "upper body"} ${Math.round(N)} N`, "force-label", "middle");
    d.text(d.F.x1 - 0.02, foot + row, `Rectus abdominis ${pct(act("rectus-abdominis"))}`, "", "end");
    d.text(d.F.x1 - 0.02, foot, `External oblique ${pct(act("external-oblique"))}`, "", "end");
  },
  zoomed: (v) => ({ floor: { x0: -0.66, x1: 0.38, y0: -0.5, y1: 0.66 }, decline: { x0: -0.7, x1: 0.34, y0: -0.7, y1: 0.56 }, ball: { x0: -0.66, x1: 0.38, y0: -0.6, y1: 0.6 } })[v.posture],
  frame: (v) => ({ floor: { x0: -0.82, x1: 0.95, y0: -0.4, y1: 0.75 }, decline: { x0: -0.95, x1: 0.95, y0: -0.78, y1: 0.75 }, ball: { x0: -0.82, x1: 0.95, y0: -0.96, y1: 0.75 } })[v.posture],
};

// ---------- chest fly, seen from the head end ----------

const fly = {
  zoomed: () => ({ x0: -0.74, x1: 0.36, y0: -0.6, y1: 0.4 }),
  inset: { x: 1500, y: 1210, scale: 3.8 }, // the pec-deck's cam, below the arm
  frame: (v, pulley) => { const half = Math.max(0.95, v.load.type === "cable" && pulley ? pulley.x + 0.19 + 0.12 : 0); return { x0: -0.19 - half, x1: -0.19 + half, y0: { cable: -0.95, machine: -0.8 }[v.load.type] ?? -0.62, y1: 0.8 }; },
  draw(d, { variant, result, act, pulley }) {
    const mid = { x: -0.19, y: 0 }, { mid: elbow, tip: hand, base: sh } = result.pose;
    const mirror = (p) => ({ x: 2 * mid.x - p.x, y: p.y }), both = [(p) => p, mirror];
    const type = variant.load.type;
    if (variant.posture === "supine") {
      d.box(mid.x - 0.15, -0.185, 0.3, 0.06, "mq-pad"); d.box(mid.x - 0.03, -0.6, 0.06, 0.415, "mq-frame"); d.box(mid.x - 0.17, -0.6, 0.34, 0.025, "mq-frame"); d.floor(-0.6);
    } else if (variant.posture === "seated") d.box(mid.x - 0.2, -0.185, 0.4, 0.06, "mq-pad");
    if (type === "cable") for (const M of both) { d.path([M(hand), M(pulley)], "cable", 0.008); d.disc(M(pulley), 0.04, "pulley"); }
    // Chest and arms, muscles over them.
    d.body([chestSection(mid), ...both.flatMap((M) => [tube([sh, elbow], PROFILE.upperArm).map(M), tube([elbow, hand], PROFILE.forearm).map(M)])]);
    const F = flyMuscles(mid, sh, elbow, hand);
    for (const M of both) {
      const m = (p) => p.map(M);
      // Shoulder blade (seen on edge) and arm bones.
      d.path([{ x: mid.x + 0.09, y: -0.084 }, { x: sh.x - 0.03, y: -0.012 }].map(M), "ww-bone", 0.011);
      d.bones([sh, elbow, hand].map(M)); d.disc(M(sh), 0.021, "mq-bonehead");
      d.muscle(m(F.midBack), act("mid-back"), "Rhomboids, middle trapezius");
      d.muscle(m(F.biceps), act("biceps"), "Biceps (short head)", { tendons: F.bicepsTendons.map(m) });
      d.muscle(m(F.pec), act("pectoralis"), "Pectoralis major");
      d.muscle(m(F.delt), act("anterior-deltoid"), "Front deltoid");
      if (type === "gravity") d.plate(M(hand), 0.07);
      else if (type === "cable") d.disc(M(hand), 0.022, "handle");
    }
    d.disc({ x: mid.x, y: 0.079 }, 0.014, "mq-bonehead"); d.disc({ x: mid.x, y: -0.062 }, 0.022, "mq-bonehead"); // breastbone, spine
    d.body([headFromAbove(add(mid, DOWN, 0.012))], "head");
    const f = result.force, dir = unit(f), N = Math.round(f.mag), wide = d.F.x1 > 0.5;
    if (type === "machine") for (const M of both) { // the pad against the inside of the arm
      const q = add(f.at, dir, -0.062), s = unit(sub(hand, sh));
      d.path([add(q, s, -0.06), add(q, s, 0.06)].map(M), "mq-pad-line", 0.04);
    }
    d.joint(sh);
    // Names bottom left; the row height grows with the frame, so they stay apart on a phone.
    const row = 0.068 * (d.F.x1 - d.F.x0);
    [["biceps", "Biceps"], ["anterior-deltoid", "Front deltoid"], ["pectoralis", "Pectoralis major"]].forEach(([id, name], i) => d.text(d.F.x0 + 0.03, d.F.y0 + 0.05 + i * row, `${name} ${pct(act(id))}`));
    if (!N) return;
    const start = type === "machine" ? f.at : add(f.at, dir, type === "gravity" ? 0.075 : 0.03);
    d.lever(sh, result.momentArmFoot, [add(result.momentArmFoot, dir, -0.06), add(f.at, dir, 0.05)]);
    d.force(start, add(start, dir, 0.17));
    const tipOf = add(start, dir, 0.2), word = { gravity: "weight", cable: "cable pulls", machine: "pad pushes" }[type];
    if (type === "cable") d.text(hand.x, hand.y + 0.07, `${word} ${N} N`, "force-label", "middle"); // above the hand, clear of the lever
    else if (wide) d.text(tipOf.x + (tipOf.x > d.F.x1 - 0.42 ? -0.03 : 0.03), tipOf.y - 0.05, `${word} ${N} N`, "force-label", tipOf.x > d.F.x1 - 0.42 ? "end" : "start");
    d.text(0.05, -0.12, `lever ${(Math.abs(result.momentArm) * 100).toFixed(0)} cm`);
  },
};

const FIGURES = { calf, crunch, fly };

/** Does this exercise have a mannequin figure? */
export const hasBodyFigure = (exercise) => exercise.figure2d in FIGURES;

/** svg, { exercise, variant, result, activation, pulley, zoom }: analyze's result and muscleActivation's list; `zoom` frames the trunk only. */
export function renderBodyFigure(svg, { exercise, variant, result, activation, pulley, zoom = false }) {
  const fig = FIGURES[exercise.figure2d], F = (zoom && fig.zoomed?.(variant)) || fig.frame(variant, pulley);
  const s = surface(svg, F);
  const d = {
    ...s, F, box: s.rect,
    bones: (...lines) => { for (const l of lines) s.path(l, "ww-bone", 0.012); },
    muscle: s.muscleShape,
    floor: (y) => s.path([{ x: F.x0, y }, { x: F.x1, y }], "ww-floor"),
    guide: (a, b) => s.path([a, b], "ww-guide"),
    lever: (a, b, line) => { s.path(line, "line-of-action"); if (Math.hypot(b.x - a.x, b.y - a.y) > 0.004) s.path([a, b], "ww-lever"); },
    plate: (c, r) => { s.disc(c, r, "mq-plate"); s.disc(c, 0.014, "mq-hub"); },
    dumbbell: (c, u) => { s.path([add(c, u, -0.11), add(c, u, 0.11)], "mq-frame-line", 0.028); for (const t of [-1, 1]) s.path([add(c, u, t * 0.085 - 0.02), add(c, u, t * 0.085 + 0.02)], "mq-weight-line", 0.11); },
  };
  const act = (id) => activation.find((m) => m.id === id)?.value ?? 0;
  fig.draw(d, { exercise, variant, result, act, pulley });
  figureInsets(svg, exercise, variant, result, (zoom ? null : fig.inset) ?? { x: (F.x1 - F.x0) * 1000 - 400, y: 10, scale: 4 });
}
