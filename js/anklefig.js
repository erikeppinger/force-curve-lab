// Ankle close-up (calf raise): lower leg and foot from the side, the ball of the foot fixed on the
// step. Calf muscles with the Achilles tendon to the heel; the weight coming down the leg (seated: from
// the pad on the knees), the step holding it under the ball of the foot, and the lever between the two. The gastrocnemius starts above the knee, the soleus below it.
// Screen frame: metres, ball of the foot at the origin, x towards the toes, y up. Drawing only.

import { figureInsets } from "./figure.js";
import { add, sub, unit, pct, toScreen, surface } from "./closeup.js";
import { PROFILE, tube, footParts, calfMuscles } from "./mannequin.js";

const FRAMES = { // the same at every ankle angle
  standing: { x0: -0.36, x1: 0.27, y0: -0.125, y1: 0.7 },
  seated: { x0: -0.36, x1: 0.27, y0: -0.125, y1: 0.81 }, // room for the weight on the knees
};
const FLAT = { x: -0.14, y: 0.08 }; // ankle from the ball of the foot, foot flat (the exercise's segments.note)
const HEEL = [-0.184, 0.069]; // where the Achilles tendon meets the heel bone

/**
 * Where things lie (pure; exported for the tests), from the joints on the screen. `foot([x, y])`: a
 * point of the flat foot, turned (and scaled) with it about the ball of the foot.
 */
export function ankleLayout({ knee, ankle, ball }) {
  const a = sub(ankle, ball), k = sub(knee, ball);
  const size = Math.hypot(a.x, a.y) / Math.hypot(FLAT.x, FLAT.y);
  const t = Math.atan2(a.y, a.x) - Math.atan2(FLAT.y, FLAT.x), c = Math.cos(t) * size, s = Math.sin(t) * size;
  const foot = ([x, y]) => ({ x: c * x - s * y, y: s * x + c * y });
  return { ankle: a, knee: k, foot, heel: foot(HEEL), up: unit(sub(k, a)) };
}

/** svg, { exercise, variant, result, activation }: analyze's result and muscleActivation's list. */
export function renderAnkleView(svg, { exercise, variant, result, activation }) {
  const turn = toScreen(variant), seated = variant.posture === "seated", FRAME = FRAMES[seated ? "seated" : "standing"];
  const L = ankleLayout({ knee: turn(result.pose.base), ankle: turn(result.pose.mid), ball: turn(result.pose.tip) });
  const { ankle, knee, foot, heel, up } = L;
  const { path, text, rect, joint, force, body, muscleShape } = surface(svg, FRAME);
  const len = Math.hypot(knee.x - ankle.x, knee.y - ankle.y);
  const shin = (f, back) => add(add(ankle, up, f * len), { x: -up.y, y: up.x }, back); // f: 0 ankle … 1 knee; back: towards the calf
  const thigh = seated ? { x: -1, y: 0 } : up;

  // The step under the ball of the foot.
  rect(-0.035, FRAME.y0 + 0.004, FRAME.x1 + 0.035 - 0.004, -FRAME.y0 - 0.004, "ww-step");

  // Leg and foot: the mannequin's parts; the toes stay flat on the step.
  const hip = add(knee, thigh, 0.43), fwd = unit(sub(foot([0, 0]), foot([-0.1, 0]))), down = { x: fwd.y, y: -fwd.x };
  body([tube([hip, knee], PROFILE.thigh), tube([knee, ankle], PROFILE.shank), ...footParts(ankle, fwd, down, { x: 1, y: 0 })]);
  // Bones: thigh, shin, foot to the ball, toe; heel bone.
  path([add(knee, thigh, 0.36), knee, ankle, foot([-0.005, 0.014]), { x: 0.045, y: 0.012 }], "ww-bone", 0.007);
  path([ankle, foot([-0.176, 0.035])], "ww-bone", 0.012, { "stroke-linecap": "round" });

  // Muscles, joined in the Achilles tendon.
  const val = (id) => activation.find((m) => m.id === id)?.value ?? 0;
  const inner = val("gastroc-medial"), outer = val("gastroc-lateral"), sol = val("soleus"), gas = Math.max(inner, outer);
  // The gastrocnemius starts above the knee: with the knee bent its origin comes closer, so it is slack.
  const M = calfMuscles(knee, ankle, heel, thigh), join = M.tendon[1];
  muscleShape(M.soleus, sol, "Soleus", { tendon: M.soleusTendon });
  muscleShape(M.gastroc, gas, `Gastrocnemius (inner head ${pct(inner)}, outer head ${pct(outer)})`, { tendon: M.tendon });
  joint(knee);
  joint(ankle);

  // Seated: the machine's pad on the knees with the plates on it.
  if (seated) {
    rect(knee.x - 0.07, knee.y + 0.063, 0.12, 0.022, "ww-pad");
    for (const [h, w] of [[0.087, 0.16], [0.105, 0.16], [0.123, 0.12]]) rect(knee.x - 0.01 - w / 2, knee.y + h, w, 0.016, "ww-plate");
  }

  // Forces: the weight down the leg, the step holding it under the ball of the foot, the calf at the heel.
  const N = Math.round(result.force.mag);
  const load = seated ? { x: knee.x - 0.01, y: knee.y + 0.21 } : { x: knee.x, y: FRAME.y1 - 0.015 };
  if (N > 0) {
    force(load, add(load, { x: 0, y: -1 }, seated ? 0.055 : 0.075));
    force({ x: 0, y: -0.088 }, { x: 0, y: -0.014 });
  }
  const rope = unit(sub(join, heel)), beside = { x: -0.03, y: 0 };
  if (gas > 0.005 || sol > 0.005) force(add(add(heel, beside), rope, -0.005), add(add(heel, beside), rope, 0.075), true);

  // The lever about the ankle: level from the ankle, where the weight comes down, to the step's line.
  path([{ x: 0, y: 0 }, { x: 0, y: ankle.y + 0.02 }], "line-of-action");
  path([ankle, { x: 0, y: ankle.y }], "ww-lever");

  // Labels.
  const right = 0.012, side = shin(0, -0.06).x;
  text(right, Math.max(ankle.y, 0.045) - 0.004, `lever ${(Math.abs(result.momentArm) * 100).toFixed(1)} cm`);
  text(right, -0.062, `step holds ${N} N`, "force-label");
  if (seated) text(load.x + 0.02, load.y - 0.04, `weight per leg ${N} N`, "force-label");
  else { text(knee.x - 0.075, load.y - 0.03, "weight", "force-label", "end"); text(knee.x - 0.075, load.y - 0.07, `${N} N`, "force-label", "end"); if (!variant.oneSided) text(knee.x - 0.075, load.y - 0.11, "per leg", "force-label", "end"); }
  text(side, knee.y - 0.07, "Gastrocnemius");
  text(side, knee.y - 0.11, `inner ${pct(inner)} · outer ${pct(outer)}`);
  if (seated) text(side, knee.y - 0.15, "slack: the knee is bent", "ww-muted");
  text(side, knee.y - (seated ? 0.2 : 0.165), `Soleus ${pct(sol)}`);
  text(heel.x - 0.056, heel.y + 0.075, "calf pulls", "ww-grip-label", "end");
  text(heel.x - 0.056, heel.y + 0.035, "the heel up", "ww-grip-label", "end");
  figureInsets(svg, exercise, variant, result, { x: 468, y: 6, scale: 1.6 }); // the feet turned in or out
}
