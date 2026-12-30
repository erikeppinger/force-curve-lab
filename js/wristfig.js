// Wrist close-up (wrist curls, reverse curls, wrist wrench): forearm and hand from the side, looking
// along the handle. Muscles with their tendons, fingers and thumb round the handle, the load where
// it pulls and its lever about the wrist. The wrist wrench adds the strap wound over the handle, which
// turns it, and the grip's friction that holds it.
// Screen frame: metres, wrist at the origin, x right, y up (gravity down). Drawing only.

import { add, sub, unit, pct, toScreen, surface } from "./closeup.js";

// One frame per posture, the same at every wrist angle and handle size.
const FRAMES = {
  wrench: { x0: -0.17, x1: 0.21, y0: -0.32, y1: 0.2 },
  hanging: { x0: -0.17, x1: 0.21, y0: -0.225, y1: 0.2 },
  seated: { x0: -0.19, x1: 0.2, y0: -0.225, y1: 0.16 },
};
const FLOOR = -0.243;
const SKIN = 0.009; // half a finger's thickness (m)
const FINGER = 0.095, THUMB = 0.055; // lengths that wrap the handle (m), an average hand (drawing only)
const BAR = 0.028; // a dumbbell's, bar's or cable handle's thickness (m; drawing only)

/**
 * Where things lie (pure; exported for the tests), from the joints on the screen (elbow, wrist, tip =
 * the middle of the grip) and the palm's side (the exercise's hand.palmSide: ±1 along the segments'
 * normal). `at(φ, d)`: a point round the handle, φ = 0 at the knuckles, 90° at the far end, 180° on the
 * palm's side, 270° towards the wrist. `arm`: wrist → elbow; `nArm`, `n`: palm side of forearm and hand.
 */
export function wristLayout({ elbow, wrist, tip, palm, diameter }) {
  const R = diameter / 2, centre = sub(tip, wrist), arm = unit(sub(elbow, wrist)), u = unit(centre);
  const normal = (v) => ({ x: -v.y * palm, y: v.x * palm });
  const n = normal(u), nArm = normal({ x: -arm.x, y: -arm.y });
  const at = (deg, d = R) => { const a = (deg * Math.PI) / 180; return add(add(centre, n, -d * Math.cos(a)), u, d * Math.sin(a)); };
  // Thin handles: the fingers close until they meet the thumb.
  const wrap = (length, most) => Math.min(most, ((length / (R + SKIN)) * 180) / Math.PI);
  return { u, n, arm, nArm, R, centre, at, fingers: [5, 5 + wrap(FINGER, 175)], thumb: [265, 265 - wrap(THUMB, 80)] };
}

/** svg, { exercise, variant, result, activation }: analyze's result and muscleActivation's list. */
export function renderWristView(svg, { exercise, variant, result, activation }) {
  const palm = exercise.hand.palmSide, flex = palm > 0, g = result.grip, wrench = Boolean(variant.load.strap);
  const turn = toScreen(variant);
  const { base, mid, tip } = result.pose;
  const scr = (p) => turn(sub(p, mid)); // exercise frame → screen, about the wrist
  const wrist = { x: 0, y: 0 };
  const W = wristLayout({ elbow: scr(base), wrist, tip: scr(tip), palm, diameter: wrench ? g.diameter : BAR });
  const { u, n, arm, nArm, R, centre, at } = W;
  const seated = Math.abs(arm.x) > 0.7;
  const FRAME = FRAMES[wrench ? "wrench" : seated ? "seated" : "hanging"];

  const { path, shape, text, disc, rect, joint, force, muscle: drawMuscle } = surface(svg, FRAME);
  const arc = (from, to, d) => Array.from({ length: 25 }, (_, i) => at(from + ((to - from) * i) / 24, d));
  const onArm = (along, side) => add(add(wrist, arm, along), nArm, side); // along the forearm, towards the palm's side

  // Behind the hand: the thigh the forearm rests on, the far plate, the cable.
  if (seated) path([{ x: Math.sign(arm.x) * 0.3, y: -0.07 }, { x: Math.sign(arm.x) * 0.075, y: -0.07 }], "ww-thigh", 0.085);
  const pull = unit(turn(result.force)), fAt = scr(result.force.at), cable = ["cable", "band"].includes(variant.load.type);
  if (cable) path([centre, add(centre, pull, 0.6)], "cable", 0.004);
  else if (!wrench) disc(centre, /^Barbell/.test(variant.equipment) ? 0.062 : 0.048, "ww-far-plate");

  // Forearm, back of the hand, ball of the thumb, thumb, fingers.
  const knuckle = at(W.fingers[0], R + SKIN + 0.002);
  shape([onArm(0.24, -0.037), onArm(0.24, 0.037), onArm(0, 0.025), onArm(0, -0.025)], "ww-skin-fill");
  path([wrist, wrist], "ww-skin", 0.05);
  path([wrist, knuckle], "ww-skin", 0.03);
  path([add(wrist, n, 0.006), at(258, R + 0.012)], "ww-skin", 0.036);
  path(arc(W.thumb[0], W.thumb[1], R + SKIN), "ww-skin", 2 * SKIN);
  path(arc(W.fingers[0], W.fingers[1], R + SKIN + 0.001), "ww-skin", 2 * SKIN);
  // Bones: forearm, hand, the three finger bones.
  const joints = [0, 0.45, 0.75, 1].map((f) => at(W.fingers[0] + f * (W.fingers[1] - W.fingers[0]), R + SKIN + 0.002));
  path([onArm(0.24, 0), wrist, ...joints], "ww-bone", 0.004);

  // Muscles: the wrist's on the side they pull, the finger flexors on the palm side; tendons to the
  // hand and round the fingers. Shaded by the largest activation of each group.
  const value = (fingers) => Math.max(0, ...activation.filter((m) => Boolean(m.grip) === fingers).map((m) => m.value));
  const muscle = (off, w, v, tendon, title) => drawMuscle({ from: onArm(0.2, off), to: onArm(0.045, off * 0.8), w, v, tendon, title });
  const wristV = value(false), fingerV = value(true);
  // The reverse curls don't estimate the finger flexors' grip on a bar: drawn idle, without a number.
  const fingersKnown = flex || wrench;
  const wristLabel = `${flex ? "Wrist flexors" : "Wrist extensors"} ${pct(wristV)}`, fingerLabel = fingersKnown ? `Finger flexors ${pct(fingerV)}` : "Finger flexors (grip, not estimated)";
  muscle(0.01, 0.016, fingerV, [add(wrist, n, 0.007), at(W.fingers[0] - 14, R + 0.004), ...arc(W.fingers[0], W.fingers[1] - 6, R + 0.004)], fingerLabel);
  muscle(palm * 0.025, 0.018, wristV, flex ? [add(wrist, n, 0.017), add(add(wrist, n, 0.013), u, 0.02)] : [add(wrist, n, -0.014), add(add(wrist, n, -0.012), u, 0.022)], wristLabel);
  joint(wrist);

  // Muscle labels: above a level forearm, beside a hanging one.
  if (seated) {
    text(FRAME.x0 + 0.008, FRAME.y1 - 0.02, exercise.hand.label, "ww-muted");
    text(FRAME.x0 + 0.008, 0.075, wristLabel);
    if (fingersKnown) text(FRAME.x0 + 0.008, 0.052, fingerLabel);
  } else {
    text(0.043, 0.15, wristLabel);
    if (fingersKnown) text(flex ? 0.043 : -0.043, 0.115, fingerLabel, "", flex ? "start" : "end");
  }

  disc(centre, R, "ww-handle");
  if (wrench) return wrenchLoad();

  // The load: a force arrow from the handle, its line, and the lever about the wrist.
  const N = Math.round(result.force.mag), from = add(fAt, pull, R + 0.024), to = add(from, pull, 0.045);
  force(from, to);
  const word = cable ? "cable pulls" : "weight", mark = add(from, pull, cable ? 0.06 : 0.03); // a cable's lever label sits by the handle
  const leftSide = pull.x > 0.25; // a cable going right: its label on the left
  text(mark.x + (leftSide ? -0.022 : 0.012), mark.y - 0.004, `${word} ${N} N`, "force-label", leftSide ? "end" : "start");
  const foot = scr(result.momentArmFoot), lever = `lever ${(Math.abs(result.momentArm) * 100).toFixed(1)} cm`;
  if (Math.abs(pull.x) < 0.02) {
    // Straight down: a dimension line under the hand, between the wrist and the weight's line.
    const y = FRAME.y0 + 0.032;
    path([wrist, { x: 0, y: y - 0.006 }], "ww-guide");
    path([fAt, { x: fAt.x, y: y - 0.006 }], "line-of-action");
    if (Math.abs(fAt.x) > 0.002) path([{ x: 0, y }, { x: fAt.x, y }], "ww-lever");
    text(fAt.x / 2, y - 0.022, lever, "", "middle");
  } else {
    path([add(foot, pull, -0.02), add(fAt, pull, 0.02)], "line-of-action");
    path([wrist, foot], "ww-lever");
    // Beyond the lever's far end, away from the wrist.
    const out = add(foot, unit(foot), 0.012), right = foot.x >= 0;
    text(out.x, out.y, lever, "", right ? "start" : "end");
  }

  function wrenchLoad() {
    const strapX = fAt.x;
    // The strap over the handle and down to the plates (standing on the floor when too heavy).
    const round = (r, a0, step) => Array.from({ length: 21 }, (_, i) => { const w = ((a0 - step * i) * Math.PI) / 180; return { x: centre.x + r * Math.cos(w), y: centre.y + r * Math.sin(w) }; });
    const lifted = result.effort <= 1 && g.effort <= 1, bottom = FLOOR + (lifted ? 0.014 : 0);
    path([...round(R, 150, 7.5), { x: strapX, y: bottom + 0.04 }], "ww-strap", 0.005);
    for (const [h, w] of [[0, 0.1], [0.016, 0.1], [0.032, 0.07]]) rect(strapX - w / 2, bottom + h, w, 0.014, "ww-plate");
    path([{ x: FRAME.x0 + 0.01, y: FLOOR }, { x: FRAME.x1 - 0.01, y: FLOOR }], "ww-floor");
    // The strap's pull and its turning of the handle; the grip's friction against it.
    const top = Math.min(centre.y, -0.02) - 0.02;
    force({ x: strapX, y: top }, { x: strapX, y: top - 0.055 });
    path(round(0.55 * R, 150, 12), "force", 0, { "marker-end": "url(#ww-pull)" });
    // Against the turn: anticlockwise on the screen; φ runs that way when the palm faces the strap.
    for (const [p, q] of [[W.fingers[0] + 22, W.fingers[1] - 14], [W.thumb[1] + 12, W.thumb[0] - 12]]) path(flex ? arc(p, q, R + SKIN) : arc(q, p, R + SKIN), "ww-grip", 0, { "marker-end": "url(#ww-hold)" });
    // The lever about the wrist: from the wrist to the strap's line.
    path([{ x: strapX, y: centre.y }, { x: strapX, y: 0.012 }], "line-of-action");
    if (Math.abs(strapX) > 0.004) path([wrist, { x: strapX, y: 0 }], "ww-lever");
    text(Math.max(strapX, 0.03) + 0.008, 0.004, `lever ${(Math.abs(strapX) * 100).toFixed(1)} cm${strapX < -0.0005 ? " (other way)" : ""}`);
    // The strap's label: beside it on the right, or on the left when the hand is curled far over.
    const left = strapX > 0.07, words = `${lifted ? "strap pulls" : "to lift:"} ${Math.round(result.force.mag)} N`;
    text(strapX + (left ? -0.015 : flex ? 0.03 : 0.02), top - 0.045, words, "force-label", left ? "end" : "start");
    text(FRAME.x0 + 0.01, FLOOR - 0.022, "↻ the strap turns the handle", "force-label");
    text(FRAME.x0 + 0.01, FLOOR - 0.044, `↺ your grip ${lifted ? "holds it" : "has to hold it"} (${pct(g.effort)} of its strength)`, "ww-grip-label");
    // The strap's side: how far from the knuckles the weight hangs, which the finger joints have to hold.
    const off = Math.abs(strapX - knuckle.x) * 100;
    text(FRAME.x0 + 0.01, FLOOR - 0.066, `weight hangs ${off.toFixed(off < 1 ? 1 : 0)} cm from the knuckles: ${variant.grip.side === "back" ? "easy" : "hard"} side`, "ww-muted");
  }
}
