import { analyze, sampleCurve, rangeOf, gravityOf, camOf, camChoice, belowFloor, withSex, bodyWithSex } from "./physics.js";
import { muscleActivation, mainMuscles } from "./muscles.js";
import { renderChart } from "./chart.js";
import { renderFigure, figureBounds, zoomBounds, viewTitle, renderMultiFigure, multiBounds, figureInsets } from "./figure.js";
import { analyzeMulti, sampleMulti, proportionedBody, liftRange } from "./multijoint.js";
import { CAMERAS, scene3d, bounds3d, renderView3d, overviewScene, overviewTag } from "./view3d.js";
import { layoutLabels, nearest } from "./labelplace.js";
import { fetchExercise, descriptionParagraphs, bodyBackground, muscleOverlay, isBackMuscle } from "./wger.js";
import { EXTRA, MAP_BY_ID, extraOverlay } from "./bodymap-extra.js";
import { loadRegion, regionsOf, viewsFor, renderRegionView, regionValues } from "./regions.js";
import { analyzeEdge, sampleEdge, idealEdge, liftProfile } from "./finger.js";
import { renderFingersView, renderHandView, renderArmView } from "./edgefig.js";
import { hipScene3d } from "./hipmodel.js";
import { chainScene3d } from "./chain3d.js";
import { trunkScene3d, trunkChainScene3d, pallofScene3d } from "./trunk3d.js";
import { renderNumbers, renderExpertInline, muscleSourceLine, sexTag, sampleText } from "./numbers.js";
import { pinchScene3d, pinchValueOf } from "./handfig3d.js";
import { edgeScene3d } from "./edgehand3d.js";
import { analyzePinch, samplePinch } from "./pinchlift.js";
import { renderPinchView } from "./pinchfig.js";
import { renderWristView } from "./wristfig.js";
import { renderAnkleView } from "./anklefig.js";
import { markMuscles, muscleAt } from "./focus.js";
import { holdLines } from "./holdshapes.js";
import { hasBodyFigure, renderBodyFigure } from "./bodyfig.js";

const EXERCISES = [
  "biceps-curl", "triceps-extension", "wrist-curl", "reverse-wrist-curl", "edge-lift", "pinch-lift", "lateral-raise", "front-raise", "chest-fly", "straight-arm-pulldown",
  "leg-extension", "leg-curl", "nordic-curl", "calf-raise", "hip-abduction", "hip-adduction", "glute-kickback",
  "squat", "romanian-deadlift", "deadlift", "split-squat", "leg-press", "hip-thrust", "bench-press", "push-up", "overhead-press", "bent-over-row", "seated-row", "lat-pulldown", "pull-up", "one-arm-pull-up",
  "crunch", "leg-raise", "back-extension", "plank", "side-plank", "copenhagen-plank", "pallof-press", "axe-chop",
];
const $ = (id) => document.getElementById(id);

const state = {
  catalog: {},
  exercise: null,
  variantId: null,
  compareId: "",
  loadKg: 10,
  peakTorqueNm: 60,
  bodyMassKg: 75,
  strengthPct: 100,
  body: null, // data/body.json with the user's proportions (proportionedBody); baseBody is the file itself
  baseBody: null,
  proportions: null, // {height (cm), thighShin, trunk, arms}: the multi-joint lifts' body proportions
  sex: "male", // the body: "female" = the hip exercises' own female model (`sexes`), else the shared female body (data/body.json `female`)
  placement: null, // live foot placement for 3D lifts (main variant only)
  hand: null, // edge lift: the user's own finger bone lengths (m), or null for the typical hand
  edgeView: "fingers", // edge lift: which figure (fingers | hand | arm)
  chain3d: false, // single-joint exercises with figure3d.kind "chain": 3D figure (true) or the 2D one
  liftT: null, // edge lift: time in the played lift (s); null = holding (the static view)
  cam: { ...CAMERAS["3d"] },
  angle: 90,
  pulley: null,
  playing: false,
  direction: 1,
};

/** Cables and bands pull towards a movable point (pulley or band anchor). */
const anchored = (v) => v.load?.type === "cable" || v.load?.type === "band";
const variant = (id = state.variantId) => state.exercise.variants.find((v) => v.id === id);
const opts = (v) => ({
  loadKg: state.loadKg,
  peakTorqueNm: state.peakTorqueNm,
  bodyMassKg: state.bodyMassKg,
  strengthPct: state.strengthPct,
  body: state.body,
  placement: v.id === state.variantId ? state.placement : undefined,
  pulley: v.id === state.variantId ? state.pulley : undefined,
  hand: state.hand,
});

// ---------- URL hash <-> state (shareable teaching links) ----------
function readHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  const num = (k) => (p.has(k) && !Number.isNaN(+p.get(k)) ? +p.get(k) : undefined);
  // Placement sliders: pl=key:value,key:value (a number, "auto" or a named option).
  const placement = p.has("pl")
    ? Object.fromEntries(p.get("pl").split(",").map((kv) => kv.split(":"))
      .filter(([k, v]) => k && v).map(([k, v]) => [k, Number.isNaN(+v) ? v : +v]))
    : undefined;
  // Own hand: hand=16 numbers in mm (knuckle back, proximal, middle, distal per finger).
  const hand = p.has("hand") ? p.get("hand").split(",").map(Number) : undefined;
  // View: cam=2d | 3d | side | front | top (the view buttons).
  const cam = ["2d", "3d", "side", "front", "top"].includes(p.get("cam")) ? p.get("cam") : undefined;
  // Body: sex=female; absent = the male body.
  const sex = p.get("sex") === "female" ? "female" : "male";
  // Body proportions (multi-joint lifts): pr=height cm,thigh÷shin,torso,arms; absent = typical.
  // An empty or broken value keeps that one typical (setProportions); out-of-range ones are clamped.
  const pr = p.has("pr") ? p.get("pr").split(",").map((x) => (x.trim() === "" ? NaN : Number(x))) : null;
  const proportions = pr?.length === 4 && pr.some((x) => Number.isFinite(x)) ? { height: pr[0], thighShin: pr[1], trunk: pr[2], arms: pr[3] } : undefined;
  return { cam, sex, proportions, ex: p.get("ex"), variant: p.get("v"), compare: p.get("cmp"), load: num("kg"), px: num("px"), py: num("py"), placement, hand: hand?.length === 16 && hand.every((x) => Number.isFinite(x)) ? hand : undefined };
}
function writeHash() {
  const p = new URLSearchParams({ ex: state.exercise.id, v: state.variantId, kg: state.loadKg });
  if (state.compareId) p.set("cmp", state.compareId);
  if (anchored(variant())) {
    p.set("px", state.pulley.x.toFixed(2));
    p.set("py", state.pulley.y.toFixed(2));
  }
  // Only placement values that differ from the variant's preset, so plain links stay short.
  const changed = Object.entries(state.placement ?? {}).filter(([k, v]) => v !== (variant().params?.[k] ?? state.exercise.placement?.find((s) => s.key === k)?.default ?? (k === "cam" ? variant().load?.camProfiles?.[0]?.id : undefined)));
  if (changed.length) p.set("pl", changed.map(([k, v]) => `${k}:${typeof v === "string" ? v : +v.toFixed(4)}`).join(","));
  if (state.camName) p.set("cam", state.camName);
  if (state.sex !== "male") p.set("sex", state.sex);
  if (isMulti() && !typicalProportions()) p.set("pr", PROP_KEYS.map((k) => +state.proportions[k].toFixed(2)).join(","));
  if (state.hand && state.exercise.fingers) p.set("hand", handList().map((x) => +(x * 1000).toFixed(1)).join(","));
  history.replaceState(null, "", `#${p}`);
}

// ---------- setup ----------
const modelData = new Map(); // muscle-model files by URL (js/legmodel.js, js/armmodel.js)
let lumbarData = null; // shared by the core exercises
async function loadExercise(id) {
  const res = await fetch(`data/exercises/${id}.json`);
  const ex = await res.json();
  // Hip abduction / adduction: the OpenSim muscle geometry their activations and 3D figure use.
  if (ex.hipModel) ex.hipModel.geometry = await fetch(ex.hipModel.data).then((r) => r.json()).catch(() => null);
  // Its female body: the average female model's hip muscles (non-commercial use only).
  for (const b of Object.values(ex.sexes ?? {})) if (b.hipModel?.data) b.hipModel.geometry = await fetch(b.hipModel.data).then((r) => r.json()).catch(() => null);
  // Leg and arm muscle paths, shared by the lifts: one fetch per file.
  for (const mm of [ex.legModel, ex.armModel].filter(Boolean)) {
    if (!modelData.has(mm.data)) modelData.set(mm.data, fetch(mm.data).then((r) => r.json()).catch(() => null));
    mm.geometry = await modelData.get(mm.data);
  }
  // Edge lift: the ARMS hand model's bones and muscle paths for the 3D hand view (non-commercial).
  if (ex.handModel) ex.handModel.geometry = await fetch(ex.handModel.data).then((r) => r.json()).catch(() => null);
  // Pinch lift: the ARMS moment arms and muscle forces at the measured pinch postures (non-commercial).
  if (ex.pincer) ex.pincer.arms = await fetch(ex.pincer.data).then((r) => r.json()).catch(() => null);
  // Pinch lift, whole hand: the fingers use the edge lift's finger model.
  if (ex.pincer?.fingerData) ex.pincer.fingerModel = await fetch(ex.pincer.fingerData).then((r) => r.json()).catch(() => null);
  if (ex.pincer?.wholeData) ex.pincer.whole = await fetch(ex.pincer.wholeData).then((r) => r.json()).catch(() => null);
  // A variant with its own posture brings its own ARMS data and whole-hand table (the four-finger pinch).
  for (const v of ex.variants ?? []) {
    if (v.pincer?.data) v.pincer.arms = await fetch(v.pincer.data).then((r) => r.json()).catch(() => null);
    if (v.pincer?.wholeData) v.pincer.whole = await fetch(v.pincer.wholeData).then((r) => r.json()).catch(() => null);
    if (v.pincer?.handData) v.pincer.hand = await fetch(v.pincer.handData).then((r) => r.json()).catch(() => null);
  }
  // Core exercises: the OpenSim lumbar spine model's trunk muscles for the 3D trunk view (MIT licence).
  if (ex.trunk3d) ex.trunk3d.data = await (lumbarData ??= fetch("data/opensim/lumbar-muscles.json").then((r) => r.json()).catch(() => null));
  if (ex.lumbarModel) ex.lumbarModel.data = await (lumbarData ??= fetch("data/opensim/lumbar-muscles.json").then((r) => r.json()).catch(() => null));
  return ex;
}
/** A 3D figure (drag to turn): the 3D lifts, and single-joint exercises with `figure3d`. */
const isChain = (ex) => ex.figure3d?.kind === "chain";
/** Exercises with a 2D/3D switch: those with a drawn 2D figure and a 3D body, and the pinch lift's 3D hand. */
const has3dSwitch = (ex) => (hasBodyFigure(ex) && (isChain(ex) || Boolean(ex.trunk3d))) || (ex.model === "pinch" && Boolean(ex.handModel));
/** Without a drawn 2D figure (`figure2d`) the flat view is the 3D body seen square on, from the side the lift moves in. */
const flatCam = (ex) => (ex.solver === "pallof" ? { yaw: -90, pitch: 90 } : CAMERAS[ex.view] ?? CAMERAS.side);
/** Core exercises showing the 3D trunk muscles (lumbar spine model) instead of the 2D figure. */
const isTrunk3d = (ex) => Boolean(ex.trunk3d?.data) && state.chain3d;
/** Where the 3D trunk sits for a multi-joint result (`trunk3d.pose: "lumbar"`): bent to the lower back's angle, on the pelvis. */
// `trunk3d.pose`: "lumbar" bends the model to the lower back's angle (back extension); "body" only
// sets it on the body, straight (the planks).
const trunkPlace = (ex, r) => {
  const pose = ex.trunk3d?.pose;
  if (!(pose === "lumbar" || pose === "body") || !r?.segs) return undefined;
  const [H, P] = r.segs.pelvis ?? r.segs.trunk, l = Math.hypot(P.x - H.x, P.y - H.y) || 1;
  const L5 = r.joints.find((j) => j.id === "lumbar")?.at ?? P;
  return { flexDeg: pose === "lumbar" ? r.joints.find((j) => j.id === "lumbar")?.angle ?? 0 : 0, at: L5, up: { x: (P.x - H.x) / l, y: (P.y - H.y) / l },
    top: (r.segs.upperBack ?? r.segs.trunk)[1], plane: ex.view === "front" ? "frontal" : "sagittal", arms: ex.trunk3d.arms, result: r };
};
const TRUNK_TITLE = "Trunk muscles, 3D (lumbar spine model; drag to turn)";
const is3d = (ex) => ex.view === "3d" || Boolean(ex.figure3d && ex.hipModel?.geometry) || (isChain(ex) && state.chain3d) || (Boolean(ex.trunk3d?.data) && state.chain3d) || (ex.model === "pinch" && state.chain3d && Boolean(ex.handModel?.geometry)) || (ex.model === "finger" && state.edgeView === "muscles" && Boolean(ex.handModel?.geometry));

function fillSelect(sel, items, includeNone) {
  sel.replaceChildren();
  if (includeNone) sel.add(new Option("— none —", ""));
  for (const v of items) sel.add(new Option(v.name, v.id));
}

/** The range of motion of a case, for its set-up and body (the hip thrust ends where the hips meet the floor). */
const rangeFor = (ex, v, o = opts(v)) => (ex.model === "multi" ? liftRange(ex, v, o) : rangeOf(ex, v));
/** The angle slider follows the variant's range of motion (some variants have their own). */
function applyRange(v) {
  const [lo, hi] = rangeFor(state.exercise, v);
  state.angle = Math.min(hi, Math.max(lo, state.angle));
  $("angle").min = lo; $("angle").max = hi; $("angle").value = state.angle;
}
/** Charts span the selected variant's range and the compared one's. */
function chartRange() {
  const a = rangeFor(state.exercise, variant());
  const c = compareCase();
  const b = c ? rangeFor(c.ex, c.v, c.o) : a;
  return [Math.min(a[0], b[0]), Math.max(a[1], b[1])];
}

// A weight stack (machine or cable) rests on its pins at the start: the curves begin where it comes off.
const stackRests = (ex, v) => ["machine", "cable"].includes(v.load?.type) || (ex.model === "multi" && !["pallof", "chop"].includes(ex.solver) && /^Cable/.test(v.equipment ?? "")); // the Pallof press is a hold: the cable is taut from the start
const STACK_NOTE = "The weight stack rests on its pins until you lift it: the curves start at the moment it comes off, and each angle shows what it takes to hold the load there or move it slowly.";

function setVariant(id, pulley, load, placement) {
  const leavingRange = state.exercise.variants.find((x) => x.id === state.variantId)?.loadRange;
  state.variantId = id;
  const v = variant();
  $("angle-note").textContent = [v.angleNote ?? state.exercise.angleNote, stackRests(state.exercise, v) ? STACK_NOTE : ""].filter(Boolean).join(" ");
  applyRange(v);
  // Machines, cables and ankle weights need very different loads: use the variant's default.
  // A load from a link is kept inside the slider's range.
  // A variant's own load range (`loadRange`: the wrist wrench takes far more than a curl), else the exercise's.
  if (state.exercise.variants.some((x) => x.loadRange)) {
    [$("load").min, $("load").max, $("load").step] = v.loadRange ?? state.exercise.ui.load;
    state.loadKg = Math.min(+$("load").max, state.loadKg);
    $("load").value = state.loadKg; $("load-out").textContent = `${state.loadKg} kg`;
  }
  const kg = load != null ? Math.min(+$("load").max, Math.max(+$("load").min, load)) : v.defaultLoadKg ?? (leavingRange ? state.exercise.defaults.loadKg : null);
  if (kg != null) { state.loadKg = kg; $("load").value = kg; $("load-out").textContent = `${kg} kg`; }
  state.pulley = anchored(v) ? { ...(pulley ?? v.load.pulley) } : null;
  $("variant").value = id;
  renderNumbers($("numbers"), state.exercise, v, { peakTorqueNm: state.peakTorqueNm }); // the variant's corrections
  renderExpertInline($("strength-src"), $("torque-src"), state.exercise, v, state.references);
  $("pulley-controls").hidden = !anchored(v);
  const band = v.load?.type === "band";
  $("pulley-reset").textContent = band ? "Reset anchor" : "Reset pulley";
  for (const id of ["pulley-x-label", "pulley-y-label"]) {
    $(id).textContent = $(id).textContent.replace(/^(Pulley|Band anchor)/, band ? "Band anchor" : "Pulley");
  }
  if (state.pulley) {
    $("pulley-x").value = state.pulley.x;
    $("pulley-y").value = state.pulley.y;
  }
  setPlacement(v, placement);
  if (state.exercise.model === "finger" && !state.playing) {
    state.angle = v.params.pip;
    $("angle").value = state.angle;
  }
  // A starting position for the slider (holds: the plank on the floor, the Pallof press arms out).
  if (state.exercise.defaults.angle != null) {
    state.angle = state.exercise.defaults.angle;
    $("angle").value = state.angle;
  }
  // A variant that is a hold (the one-arm lock-off, the wrist wrench): it starts at its held angle and has nothing to play;
  // the slider then compares holds at other angles.
  if (v.hold) {
    if (state.playing) setPlaying(false);
    state.angle = v.hold.angle ?? 0;
    $("angle").value = state.angle;
  }
  $("play").hidden = state.exercise.model === "pinch" || Boolean(state.exercise.hold || v.hold);
  $("dock-play").hidden = $("play").hidden;
  if (state.exercise.model === "pinch" && state.exercise.defaults.width) {
    state.angle = state.exercise.defaults.width;
    $("angle").value = state.angle;
  }
  // The variant in a sentence or two next to the controls (`summary`, else the notes' first two sentences); the rest under "About this variant".
  $("variant-summary").textContent = v.summary ?? firstSentences(v.notes ?? "", 2);
  $("variant-notes").textContent = v.strengthScale ? `${v.notes} Strength in this posture: ${v.strengthScale.note}` : v.notes;
  $("variant-equipment").textContent = v.equipment;
  $("figure-title").textContent = isTrunk3d(state.exercise) ? TRUNK_TITLE : viewTitle(state.exercise, v, is3d(state.exercise));
  $("load-label").textContent = loadLabel(state.exercise, v);
}

/** The load slider's name: whose load it is. Single-joint exercises work out one limb, so a barbell's or machine's load is per side. */
function loadLabel(ex, v) {
  if (ex.model === "finger" || ex.model === "pinch") return "Block (one hand)";
  if (ex.model) return ex.defaults.loadKg === 0 ? "Added load" : "Load"; // body-weight exercises start without a load
  const added = v.load?.type === "reaction" && v.load.bodyWeight > 0;
  const side = ex.hand ? "hand" : { "Upper arm": "arm", Thigh: "leg", "Lower leg": "leg" }[ex.segments.names?.[0]];
  if (!side) return "Added load"; // crunch, leg raise: the whole trunk, both legs
  return v.oneSided && added ? "Added load" : `${added ? "Added load" : "Load"} per ${side}`;
}

/** What the limb's own weight does at this angle, and whose lever the moment arm is. */
function limbText(ex, r) {
  const name = ex.segments.massLabel ?? "hand", own = `The ${name}${name.endsWith("s") ? "'" : "'s"} own weight`;
  const nm = Math.abs(r.limbTorque).toFixed(1);
  const does = nm === "0.0" ? `${own} adds nothing at this angle` : r.limbTorque > 0 ? `${own} adds ${nm} Nm (included)` : `${own} helps with ${nm} Nm (subtracted)`;
  return `${does}; ${r.force.mag > 0 ? "the moment arm is the load's alone." : "no load is added, so there is no moment arm to show."}${ex.figure2d === "crunch" && !state.chain3d ? ` The lever in the drawing is ${r.force.mag > 0 ? "that of upper body and load together" : "the upper body's"}.` : ""}`;
}

/** The first n sentences (a full stop followed by a space and a capital ends one; "e.g. the" doesn't). */
function firstSentences(text, n) {
  const ends = [...text.matchAll(/[.!?](?=\s+[A-Z(])/g)].map((m) => m.index + 1);
  return ends.length >= n ? text.slice(0, ends[n - 1]) : text;
}

function setZoom(on) {
  state.zoom = on;
  $("zoom-toggle").setAttribute("aria-pressed", String(on));
  $("zoom-toggle").textContent = on ? "Show the whole body" : "Zoom to the joint";
}

/** An ⓘ button whose explanation floats beside it (hover, keyboard focus or tap; see bind()). */
function infoTip(text, about) {
  const wrap = Object.assign(document.createElement("span"), { className: "info" });
  const btn = Object.assign(document.createElement("button"), { type: "button", className: "info-btn", textContent: "i" });
  btn.setAttribute("aria-expanded", "false");
  btn.setAttribute("aria-label", `What does ${about} do?`);
  const tip = Object.assign(document.createElement("span"), { className: "info-text", role: "tooltip", textContent: text });
  wrap.append(btn, tip);
  return wrap;
}

// ---------- body proportions (multi-joint lifts) ----------
const PROP_KEYS = ["height", "thighShin", "trunk", "arms"];
/** The typical proportions of a body: the men's median (the file's own lengths), or for the female body its preset (the women's medians). */
const typicalOf = (sex = state.sex) => {
  const pr = state.baseBody.proportions, w = sex === "female" && pr.presets.find((x) => x.id === state.baseBody.female?.proportions);
  return w ? { height: w.height, thighShin: w.thighShin, trunk: w.trunk, arms: w.arms } : { height: pr.referenceHeightCm, thighShin: +(state.baseBody.lengths.thigh / state.baseBody.lengths.shank).toFixed(2), trunk: 1, arms: 1 };
};
const typicalProportions = () => { const t = typicalOf(); return PROP_KEYS.every((k) => Math.abs(state.proportions[k] - t[k]) < 1e-9); };
const PROP_SPEC = {
  height: { label: "Height", hint: "Scales every limb and the trunk together. The default body is 1.75 m (the median man in ANSUR II, a survey of 6,068 US soldiers), the female body 1.63 m (the median woman). Strength stays as set above, so a taller body with the same strength works harder against longer levers." },
  thighShin: { label: "Thigh ÷ shin", hint: "The same leg length, split differently between thigh and shin. In a squat, long thighs bring the knees further forward and the knees work harder, while the trunk keeps about the same lean (measured: Demers et al. 2018, Lee et al. 2025); only once the ankle reaches its limit does the trunk lean further. The range spans 98% of the men and women in ANSUR II; women's thighs are relatively shorter (0.96 of the men's median here)." },
  trunk: { label: "Torso", hint: "Hip → shoulder length against the typical one; the legs give or take the difference, so the height stays. The range spans 98% of the men and women in ANSUR II." },
  arms: { label: "Arms", hint: "Upper arm and forearm against the typical length, for the same height. Long arms hang the bar lower, so the deadlift starts with the hips higher and the bench press travels further. The range spans 98% of the men and women in ANSUR II." },
};
/** Set the proportions (kept inside the slider ranges), rebuild the body and show the values. */
function setProportions(p) {
  const r = state.baseBody.proportions.ranges;
  state.proportions = Object.fromEntries(PROP_KEYS.map((k) => [k, Math.min(r[k][1], Math.max(r[k][0], Number.isFinite(p?.[k]) ? p[k] : typicalOf()[k]))]));
  state.body = proportionedBody(bodyWithSex(state.baseBody, state.sex), state.proportions);
  const L = state.body.lengths, cm = (x) => Math.round(x * 100);
  const text = {
    height: `${Math.round(state.proportions.height)} cm`,
    thighShin: `${state.proportions.thighShin.toFixed(2)} (${cm(L.thigh)} / ${cm(L.shank)} cm)`,
    trunk: `${Math.round(state.proportions.trunk * 100)}% (${cm(L.trunk)} cm)`,
    arms: `${Math.round(state.proportions.arms * 100)}% (${cm(L.upperArm)} / ${cm(L.forearm)} cm)`,
  };
  for (const k of PROP_KEYS) {
    $(`prop-${k}`).value = state.proportions[k];
    $(`prop-${k}-out`).textContent = text[k];
  }
  const match = state.baseBody.proportions.presets.find((x) => ["thighShin", "trunk", "arms"].every((k) => Math.abs(x[k] - state.proportions[k]) < 1e-9) && (x.height == null || Math.abs(x.height - state.proportions.height) < 1e-9));
  $("prop-preset").value = match?.id ?? "custom";
}
/** Build the proportion sliders once (the ranges and presets come from data/body.json). */
function buildProportions(h) {
  const pr = state.baseBody.proportions;
  const sel = $("prop-preset");
  sel.replaceChildren(...pr.presets.map((x) => new Option(x.label, x.id)), Object.assign(new Option("Your own", "custom"), { disabled: true }));
  sel.addEventListener("change", () => {
    const x = pr.presets.find((p) => p.id === sel.value);
    if (!x) return;
    setProportions({ ...x, height: x.height ?? state.proportions.height }); // a preset may bring its own height
    writeHash();
    render();
  });
  $("prop-sliders").replaceChildren(...PROP_KEYS.map((k) => {
    const [min, max, step] = pr.ranges[k];
    const label = document.createElement("label");
    const input = Object.assign(document.createElement("input"), { id: `prop-${k}`, type: "range", min, max, step });
    input.addEventListener("input", () => { setProportions({ ...state.proportions, [k]: +input.value }); writeHash(); renderSoon(); });
    label.htmlFor = input.id; // not the ⓘ button (see setPlacement)
    const row = Object.assign(document.createElement("span"), { className: "label-row" });
    row.append(`${PROP_SPEC[k].label} `, Object.assign(document.createElement("output"), { id: `prop-${k}-out` }), infoTip(PROP_SPEC[k].hint, PROP_SPEC[k].label.toLowerCase()));
    label.append(row, input);
    return label;
  }));
  $("prop-reset").addEventListener("click", () => { setProportions(typicalOf()); writeHash(); render(); });
  setProportions(h.proportions ?? typicalOf());
}

/** Foot-placement sliders (3D lifts): start from the variant's preset. */
function setPlacement(v, override = {}) {
  // A slider can belong to some variants only (e.g. the trunk lean of a seated machine).
  // A machine with several cam shapes adds a choice between them.
  const spec = [...(state.exercise.placement ?? []).filter((s) => !s.variants || s.variants.includes(v.id)), camChoice(v)].filter(Boolean);
  $("placement-controls").hidden = !spec?.length;
  if (!spec?.length) { state.placement = null; $("placement-sliders").replaceChildren(); return; }
  // Values from a link: "auto" only where the slider offers it, numbers kept inside the slider's range.
  const fromLink = (s) => {
    const x = override[s.key];
    if (s.type === "choice") return s.options.find(([v]) => String(v) === String(x))?.[0];
    if (x === "auto") return s.auto ? x : undefined;
    return Number.isFinite(x) ? Math.min(s.max, Math.max(s.min, x)) : undefined;
  };
  // A slider the variant has no preset for starts at its default, else its low end (or first choice).
  const preset = (s) => v.params?.[s.key] ?? s.default ?? (s.type === "choice" ? s.options[0][0] : s.min);
  // A choice with `links` is no setting: each option is a variant of its own (the wrist wrench's strap side).
  state.placement = Object.fromEntries(spec.filter((s) => !s.links).map((s) => [s.key, fromLink(s) ?? preset(s)]));
  const edgeSpecs = spec.filter((s) => s.widget === "edge");
  $("placement-sliders").replaceChildren(...spec.flatMap((s) => {
    if (s.widget === "edge") return s === edgeSpecs[0] ? [edgeBars(edgeSpecs)] : [];
    if (s.type === "choice") {
      // A few named options (e.g. which fingers go on the edge).
      const label = document.createElement("label");
      // The label names its control explicitly: otherwise the browser ties it to the first control
      // inside, the ⓘ button, and hovering or clicking the dropdown opens the explanation.
      const sel = Object.assign(document.createElement("select"), { id: `pl-${s.key}` });
      label.htmlFor = sel.id;
      for (const [v, text] of s.options) sel.append(new Option(text, v));
      sel.value = s.links ? s.default : state.placement[s.key];
      if (s.links) sel.addEventListener("change", () => {
        // The other variant (maybe in another exercise), with this one's handle and friction and its own load.
        const to = s.links[sel.value];
        setExercise(to.exercise, { variant: to.variant, placement: { ...state.placement } });
        writeHash(); render();
        $(`pl-${s.key}`)?.focus(); // the controls were rebuilt
      });
      else sel.addEventListener("change", () => { state.placement[s.key] = sel.value; writeHash(); render(); });
      const row = Object.assign(document.createElement("span"), { className: "label-row" });
      row.append(s.label, ...(s.hint ? [infoTip(s.hint, s.label.toLowerCase())] : []));
      label.append(row, sel);
      return [label];
    }
    const label = document.createElement("label");
    const out = document.createElement("output");
    const isAuto = () => state.placement[s.key] === "auto";
    const input = Object.assign(document.createElement("input"), { id: `pl-${s.key}`, type: "range", min: s.min, max: s.max, step: s.step, value: isAuto() ? 0 : state.placement[s.key] });
    const show = () => { out.textContent = isAuto() ? "auto" : `${s.decimals != null ? (state.placement[s.key] * s.scale).toFixed(s.decimals) : Math.round(state.placement[s.key] * s.scale)} ${s.unit}`.trim(); input.disabled = isAuto(); };
    input.addEventListener("input", () => { state.placement[s.key] = +input.value; show(); writeHash(); renderSoon(); });
    label.htmlFor = input.id; // see the dropdown above
    const row = Object.assign(document.createElement("span"), { className: "label-row" });
    row.append(`${s.label} `, out, ...(s.hint ? [infoTip(s.hint, s.label.toLowerCase())] : []));
    label.append(row, input);
    if (s.auto) {
      // A value the model can pick itself (e.g. the least-effort sideways floor push).
      const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: isAuto() });
      box.addEventListener("change", () => { state.placement[s.key] = box.checked ? "auto" : +input.value; show(); writeHash(); render(); });
      const auto = Object.assign(document.createElement("span"), { className: "auto-toggle" });
      auto.append(box, ` ${s.auto}`);
      label.append(auto);
    }
    show();
    return label;
  }));
}

/**
 * Edge lift: the edge height under each finger as four vertical bars side by side over a sketch of
 * the fingers (index left). Up = closer to the knuckles. "Fits this hand" sets all four to the
 * profile that keeps every finger in the grip's own angles (shown, not editable, while on).
 */
function edgeBars(specs) {
  const box = Object.assign(document.createElement("div"), { className: "edge-bars" });
  const head = Object.assign(document.createElement("div"), { className: "edge-bars-head", textContent: "Edge height under each finger (up = closer to the knuckles)" });
  const grid = Object.assign(document.createElement("div"), { className: "edge-bars-grid" });
  const sketch = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  sketch.setAttribute("class", "edge-bars-sketch");
  sketch.setAttribute("viewBox", "0 0 400 200");
  sketch.setAttribute("preserveAspectRatio", "none");
  sketch.setAttribute("aria-hidden", "true");
  grid.append(sketch);
  const isAuto = () => specs.every((s) => state.placement[s.key] === "auto");
  const fitted = () => {
    const v = variant();
    const fit = idealEdge(state.exercise, { ...v.params, ...state.placement }, state.angle, state.hand);
    return Object.fromEntries(specs.map((s) => [s.key, fit[s.label.toLowerCase()].lift]));
  };
  const cols = specs.map((s) => {
    const col = Object.assign(document.createElement("label"), { className: "edge-bar" });
    const name = Object.assign(document.createElement("span"), { className: "edge-bar-name", textContent: s.label });
    const out = document.createElement("output");
    const input = Object.assign(document.createElement("input"), { type: "range", min: s.min, max: s.max, step: s.step });
    input.setAttribute("aria-label", `Edge under the ${s.label.toLowerCase()} finger (mm, up = closer to the knuckles)`);
    input.addEventListener("input", () => { state.placement[s.key] = +input.value; show(); writeHash(); renderSoon(); });
    col.append(input, name, out);
    return { s, input, out, col };
  });
  // Finger sketch behind the bars: each finger hangs from its knuckle (typical or own hand).
  const drawSketch = () => {
    const S = state.exercise.fingers;
    const hand = state.hand;
    const parts = S.order.map((id, i) => {
      const L = { ...S.lengths[id], ...(hand?.[id] ?? {}) };
      const back = hand?.[id]?.knuckleBack ?? S.knuckleBack?.[id] ?? 0;
      const x = 50 + i * 100, top = 10 + back * 2000, len = (L.proximal + L.middle + L.distal) * 2000;
      return `<rect x="${x - 20}" y="${top}" width="40" height="${len}" rx="20" class="edge-finger"/>`;
    });
    sketch.innerHTML = parts.join("");
  };
  const show = () => {
    const auto = isAuto();
    const fit = auto ? fitted() : null;
    for (const { s, input, out } of cols) {
      const val = auto ? fit[s.key] : state.placement[s.key] === "auto" ? 0 : state.placement[s.key];
      input.value = val;
      input.disabled = auto;
      out.textContent = `${val > 0.00005 ? "+" : val < -0.00005 ? "−" : ""}${Math.abs(val * 1000).toFixed(1)} mm`;
    }
    drawSketch();
  };
  const autoBox = Object.assign(document.createElement("input"), { type: "checkbox", checked: isAuto() });
  autoBox.addEventListener("change", () => {
    for (const { s } of cols) state.placement[s.key] = autoBox.checked ? "auto" : 0;
    show(); writeHash(); render();
  });
  const auto = Object.assign(document.createElement("label"), { className: "auto-toggle" });
  auto.append(autoBox, " Fits this hand (every finger in the grip's own angles)");
  head.append(" ", infoTip("All at 0 = a straight edge. Only the differences between the fingers matter. Shaped blocks raise or lower the edge under some fingers; the fitted profile shows what a hand of these lengths would need.", "the edge height"));
  grid.append(...cols.map((c) => c.col));
  box.append(head, grid, auto);
  box.refresh = show;
  show();
  return box;
}

// ---------- edge lift: the user's own finger lengths ----------
const BONES = ["knuckleBack", "proximal", "middle", "distal"];
const BONE_RANGE = { knuckleBack: [-10, 30], proximal: [10, 80], middle: [8, 60], distal: [8, 40] }; // mm
/** The typical hand from the data: knuckle line and phalanx lengths per finger (m). */
const typicalHand = () => {
  const S = state.exercise.fingers;
  return Object.fromEntries(S.order.map((id) => [id, { knuckleBack: S.knuckleBack?.[id] ?? 0, proximal: S.lengths[id].proximal, middle: S.lengths[id].middle, distal: S.lengths[id].distal }]));
};
/** The current hand (own or typical) as a flat list in the hash order. */
const handList = () => state.exercise.fingers.order.flatMap((id) => BONES.map((b) => (state.hand ?? typicalHand())[id][b]));
/** Fill the "Your hand" table; list = 16 lengths in mm from the URL, or undefined. */
function setHand(list) {
  const S = state.exercise.fingers;
  $("hand-panel").hidden = !S;
  if (!S) { state.hand = null; return; }
  // Lengths from a link outside the table's ranges are ignored (typical hand instead).
  if (list && !list.every((mm, i) => mm >= BONE_RANGE[BONES[i % 4]][0] && mm <= BONE_RANGE[BONES[i % 4]][1])) list = undefined;
  state.hand = list ? Object.fromEntries(S.order.map((id, i) => [id, Object.fromEntries(BONES.map((b, j) => [b, list[i * 4 + j] / 1000]))])) : null;
  if (list) $("hand-panel").open = true;
  $("hand-table").tBodies[0].replaceChildren(...S.order.map((id) => {
    const tr = document.createElement("tr");
    const th = Object.assign(document.createElement("th"), { scope: "row", textContent: S.labels[id] });
    tr.append(th);
    for (const b of BONES) {
      const td = document.createElement("td");
      const [lo, hi] = BONE_RANGE[b];
      const current = () => +(((state.hand ?? typicalHand())[id][b]) * 1000).toFixed(1);
      const input = Object.assign(document.createElement("input"), {
        type: "number", min: lo, max: hi, step: 0.5, inputMode: "decimal", value: current(),
        // The middle finger's knuckle is the reference for the knuckle line.
        disabled: b === "knuckleBack" && id === "middle",
      });
      input.setAttribute("aria-label", `${S.labels[id]} ${b === "knuckleBack" ? "knuckle set back" : `${b} phalanx`} (mm)`);
      input.addEventListener("change", () => {
        const mm = +input.value;
        if (!(mm >= lo && mm <= hi)) { input.value = current(); return; }
        state.hand = state.hand ?? typicalHand();
        state.hand[id][b] = mm / 1000;
        writeHash();
        render();
      });
      td.append(input);
      tr.append(td);
    }
    return tr;
  }));
}

/** What the strength setting means for this exercise, and why it matters (the "i" next to it). */
function strengthInfo(ex) {
  return strengthInfoBase(ex) + femaleInfo(ex);
}
/** The shared female body's strength (js/physics.js femaleVersion), for the "i" text. */
function femaleInfo(ex) {
  if (!ex.femaleScale?.length) return "";
  if (ex.defaults.strengthPct != null) return ` Female body: starts at ${ex.defaults.strengthPct}%, women's share of men's ${ex.id === "pinch-lift" ? "pinch strength (thumb against two fingers on a gauge, not on a block)" : "finger strength on climbing edges"}.`;
  const knee = ex.femaleCurves?.length ? " The knee's curves are reshaped by the female OpenSim model's bone geometry (an estimate; non-commercial use only)." : "";
  if (ex.joints) return ` Female body: each joint's typical peak is the men's × women's share of men's strength for that movement (Harbo et al. 2012 for the elbow, wrist, hip, knee and ankle; Kritzer et al. 2024 for the shoulder; Anders et al. 2026 for the lower back; a few are estimates). Each curve keeps the men's shape${knee ? " except at the knee" : ""}.${knee} Expert mode lists every share.`;
  const x = ex.femaleScale[0];
  if (!x.rule) return "";
  return ` Female body: the men's ${x.male} Nm × ${x.rule.ratio}, women's share of men's strength for this movement${x.rule.estimate ? " (an estimate)" : ""}; ${knee ? "the curve's shape follows the female OpenSim model's bone geometry: it rises less steeply from a straight knee (an estimate; non-commercial use only)." : "the curve keeps the men's shape."}`;
}
function strengthInfoBase(ex) {
  const why = "Why it matters: effort = the load's torque ÷ strength at that angle, so strength decides how hard the same load feels, where it fails (the sticking point is where effort peaks) and how much load is possible. It doesn't move the resistance curve: a stronger lifter has the same hardest point, just further from the limit.";
  if (ex.model === "finger") return `100% = typical maximum finger forces measured in recreational climbers (the reference tendon tensions and fingertip forces in the sources). The percentage scales every finger's maximum together. Strong climbers are often well above 100%: climbers around French 7a (IRCRA 20) held 133% of their body mass for 5 s in a two-arm hang on a 21 mm edge (Ferrer-Uris et al. 2023), which this model reaches at about 125% (half crimp) to 150% (full crimp); in one-arm hangs on a 20 mm rung, 421 intermediate to elite climbers held about 85% (men, about 60 kg) and 80% (women, about 44 kg) of body mass (Torr et al. 2022): about 160% and 115% here in the half crimp. ${why}`;
  if (ex.model === "pinch") return `100% = the mean maximal pinch of advanced climbers (about 60 kg, men and women) on 5–8 cm wooden pinch holds, about 194 N on each face (Huang et al.); a pinch gauge between thumb and two finger pads gives about half that in untrained adults. ${why}`;
  if (ex.model === "multi") return `100% = typical peak torques of each joint (hip, knee, ankle, shoulder, elbow …) measured on strength-testing machines in young adults, mostly untrained or recreationally active, from the studies listed under References; each joint keeps its own strength curve over its angle. The percentage scales them all together. Machine tests measure less than people manage in a free lift, and trained lifters are much stronger, so at 100% the lifts come out light (a 75 kg adult: about a 40 kg deadlift and a 43 kg squat). For people who train, roughly 150–200% is closer (an estimate, not a measured value). ${why}`;
  return `The most torque the muscles doing this lift can produce about the ${ex.joint.toLowerCase().replace(/ (flexion|extension|abduction|adduction|horizontal adduction).*$/, "")} at their strongest angle, in newton-metres; the default is a typical untrained to recreationally trained adult from the strength study in References. Over the range it follows the strength curve (the dotted line in the chart): muscles are weaker at some angles than others. ${why}`;
}

/** Does the body-mass setting change anything (limb weight, or body weight on the floor)? */
const usesBodyMass = (ex) => ex.model !== "pinch" && (ex.model === "finger" || (ex.model === "multi" || Boolean(ex.segments.massFractions) || ex.variants.some((v) => v.load.bodyWeight > 0)));
const isMulti = () => state.exercise.model === "multi";
const isFinger = () => state.exercise.model === "finger";
const isPinch = () => state.exercise.model === "pinch";
/** Strength as % of typical (multi-joint lifts, edge lift) instead of a peak torque in Nm. */
const pctStrength = (ex) => ex.model === "multi" || ex.model === "finger" || ex.model === "pinch";

/** A muscle's body-map overlays: wger's image, or (muscles wger doesn't have) the site's own shapes. */
function overlaysOf(m) {
  if (m.wgerId) return [{ src: muscleOverlay(m.wgerId), back: isBackMuscle(m.wgerId) }];
  return (m.mapId ? [m.mapId] : MAP_BY_ID[m.id] ?? []).map((k) => (typeof k === "number" ? { src: muscleOverlay(k), back: isBackMuscle(k) } : { src: extraOverlay(k), back: EXTRA[k].back }));
}

function buildBodyMap() {
  const mapped = state.exercise.muscles.filter((x) => overlaysOf(x).length);
  // Nothing on the wger map but a close-up exists (e.g. forearm muscles): show only the close-up.
  const detailOnly = !mapped.length && regionsOf(state.exercise).length > 0;
  for (const front of [true, false]) {
    const box = $(front ? "bodymap-front" : "bodymap-back");
    const here = mapped.flatMap((m) => overlaysOf(m).filter((o) => o.back !== front).map((o) => ({ m, o })));
    box.replaceChildren();
    box.hidden = detailOnly || (!here.length && !(front && !mapped.length));
    const bg = new Image();
    bg.src = bodyBackground(front);
    bg.alt = `${front ? "Front" : "Back"} view of the human muscular system`;
    box.appendChild(bg);
    // Each muscle's shape (wger's overlay image, or the site's own) used as a mask, so it is painted
    // in the muscle colour of the page (--muscle-on) rather than the image's own red.
    for (const { m, o } of here) {
      const el = document.createElement("span");
      el.className = "overlay";
      el.dataset.muscle = m.id;
      el.style.maskImage = `url("${o.src}")`;
      box.appendChild(el);
    }
  }
  $("bodymap-front").parentElement.classList.toggle("both", !$("bodymap-front").hidden && !$("bodymap-back").hidden);
  $("bodymap-front").parentElement.hidden = detailOnly;
}

/** Close-up views for the exercise's body regions (see js/regions.js). */
let detail = [];
async function buildDetail() {
  const ex = state.exercise;
  detail = [];
  $("muscle-detail").hidden = true;
  const regions = await Promise.all(regionsOf(ex).map(loadRegion));
  if (state.exercise !== ex) return; // switched exercise while loading
  const box = $("detail-views");
  box.replaceChildren();
  for (const region of regions) {
    // Several regions (compound lifts): a heading row per region keeps the views apart.
    if (regions.length > 1) box.append(Object.assign(document.createElement("h4"), { className: "detail-region-head", textContent: region.name }));
    for (const view of viewsFor(region, ex)) {
      const fig = document.createElement("figure");
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("role", "img");
      svg.setAttribute("aria-label", `${region.name}: ${view.title}`);
      const cap = document.createElement("figcaption");
      cap.innerHTML = "<strong></strong> <span></span>";
      cap.querySelector("strong").textContent = `${view.title}.`;
      cap.querySelector("span").textContent = view.caption;
      fig.append(svg, cap);
      box.append(fig);
      detail.push({ region, view, svg });
    }
  }
  $("detail-region").textContent = regions.map((r) => r.name.toLowerCase()).join(", ");
  $("muscle-detail").hidden = !detail.length;
  renderSoon();
}

/** Tapping a muscle in a close-up points at its bar in the list. */
function pickMuscle(muscleId) {
  const i = state.exercise.muscles.findIndex((m) => m.id === muscleId);
  const li = $("muscle-list").children[i];
  if (!li) return;
  li.classList.remove("picked");
  void li.offsetWidth; // restart the highlight animation
  li.classList.add("picked");
  li.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

async function loadWger() {
  const box = $("wger-info");
  const exId = state.exercise.id;
  const id = state.exercise.wger?.exerciseId;
  box.hidden = true;
  $("wger-img").hidden = true;
  $("wger-img-credit").textContent = "";
  if (!id) return;
  try {
    const info = await fetchExercise(id);
    if (state.exercise.id !== exId) return; // switched exercise while loading
    const { name, paragraphs } = descriptionParagraphs(info);
    $("wger-name").textContent = name;
    $("wger-desc").replaceChildren(...paragraphs.map((t) => Object.assign(document.createElement("p"), { textContent: t })));
    const img = info.images.find((i) => i.is_main) ?? info.images[0];
    if (img) {
      $("wger-img").src = img.thumbnails?.medium ?? img.image;
      $("wger-img").hidden = false;
      $("wger-img-credit").textContent = `Image: ${img.license_author || "wger.de"}`;
    }
    $("wger-link").href = `https://wger.de/en/exercise/${id}/view/`;
    box.hidden = false;
  } catch {
    box.hidden = true; // offline or API change — the tool still works
  }
}

/** Switch exercise: reset controls, labels, body map and wger info. `h` = values from the URL hash. */
/** Camera buttons (3D figures), the 2D/3D switch (single-joint exercises with a 3D figure) and zoom (2D). */
function syncViewButtons(ex) {
  $("view-buttons").hidden = !is3d(ex) && !has3dSwitch(ex);
  $("view-buttons").querySelector('[data-cam="flat"]').hidden = !has3dSwitch(ex);
  $("view-buttons").querySelector('[data-cam="flat"]').setAttribute("aria-pressed", String(has3dSwitch(ex) && !state.chain3d));
  $("zoom-buttons").hidden = Boolean(ex.model) || ex.view === "3d" || is3d(ex); // the 3D hip view zooms to the hip
  $("figure").classList.toggle("draggable", is3d(ex));
  $("zoom3d-buttons").hidden = !(is3d(ex));
}

/** The exercise for the chosen body (one copy per exercise and body, kept apart from the catalog entry). */
const sexCopies = new WeakMap();
function forSex(base, sex) {
  if (sex !== "female") return base;
  if (!sexCopies.has(base)) sexCopies.set(base, {});
  return (sexCopies.get(base)[sex] ??= withSex(base, sex, state.baseBody?.female));
}

/** "Compare with" the same variant in the other body. */
const BODY_CMP = "~body";
const otherSex = () => (state.sex === "female" ? "male" : "female");
/**
 * What the comparison runs: { ex, v, o } (exercise, variant, options), or null. Another variant: this
 * body and set-up. The other body: the same variant and set-up, with strength and body mass at the same
 * ratio to that body's defaults as the sliders are to this one's (the same relative person), so the
 * difference is mainly the body's geometry and proportions.
 */
function compareCase() {
  if (!state.compareId) return null;
  if (state.compareId !== BODY_CMP) { const v = variant(state.compareId); return v ? { ex: state.exercise, v, o: opts(v) } : null; }
  const other = otherSex(), ex = forSex(state.catalog[state.exercise.id], other);
  const v = ex.variants.find((x) => x.id === state.variantId);
  const d = state.exercise.defaults, e = ex.defaults;
  // The other body's segment masses; its typical proportions if these are this body's typical ones, else the same lengths.
  const body = proportionedBody(bodyWithSex(state.baseBody, other), typicalProportions() ? typicalOf(other) : state.proportions);
  return { ex, v, o: { ...opts(v), body, peakTorqueNm: state.peakTorqueNm * ((e.peakTorqueNm ?? 1) / (d.peakTorqueNm ?? 1)), strengthPct: state.strengthPct * ((e.strengthPct ?? 100) / (d.strengthPct ?? 100)), bodyMassKg: state.bodyMassKg * ((e.bodyMassKg ?? 75) / (d.bodyMassKg ?? 75)) } };
}

function setExercise(id, h = {}) {
  Object.assign(zoom3d, { k: 1, ox: 0, oy: 0 }); // a new figure starts whole
  state.focus = null;
  if (state.exercise?.id !== id) state.cam = { ...CAMERAS["3d"] }; // each exercise starts from its own view, not the last one's
  const sexChanged = h.sex && h.sex !== state.sex;
  if (h.sex) state.sex = h.sex;
  if (h.proportions) setProportions(h.proportions);
  else if (sexChanged) setProportions(typicalOf()); // a link to the other body without its own proportions: that body's typical ones
  const base = state.catalog[id];
  const ex = (state.exercise = forSex(base, state.sex));
  const female = state.baseBody?.female;
  $("sex-control").hidden = !base.sexes && !female;
  $("sex").value = state.sex;
  $("sex-info").textContent = `${base.sexes ? Object.values(base.sexes).map((b) => b.note).join(" ") : female?.note ?? ""} Switching resets the strength and body mass to that body's typical values.`;
  const view = ex.view ?? "side";
  const ui = { load: [1, 30, 0.5], strength: [25, 110], ...ex.ui };
  $("exercise").value = id;
  $("exercise-name").textContent = ex.name;
  // `wip`: an exercise still under review gets a visible notice.
  $("exercise-wip").hidden = !ex.wip;
  $("exercise-wip").textContent = ex.wip ?? "";
  $("angle-note").textContent = ex.angleNote;
  // What the single joint leaves out (e.g. the shoulder blade moving with the arm).
  $("joint-note").hidden = !ex.jointNote;
  $("joint-note").textContent = ex.jointNote ?? "";
  $("exercise-technique").hidden = !ex.technique;
  $("exercise-technique").textContent = ex.technique ?? "";
  $("angle-label").textContent = ex.angleLabel;
  const multi = ex.model === "multi";
  const finger = ex.model === "finger";
  const pinch = ex.model === "pinch";
  const pct = pctStrength(ex);
  $("strength-label").textContent = pinch ? "Strength (% of climbers' typical maximum pinch)" : finger ? "Strength (% of typical maximum fingertip force)" : multi ? "Strength (% of typical, all joints)" : `Strength (peak ${ex.joint.toLowerCase()} torque)`;
  $("strength-info").textContent = strengthInfo(ex);
  $("model-link").href = ex.model === "finger" ? "docs/edge-lift-model.html" : pinch ? "docs/pinch-lift-model.html" : `docs/model.html?ex=${ex.id}`;
  $("bodymass-info").textContent = "Body mass sets the weight of the body segments (arm, leg, trunk) from typical body proportions. Limbs that move with the load add their own weight to the joint torque, and in standing lifts the body's weight also rests on the legs. It doesn't change strength: use the strength slider for that.";
  $("pulley-x-label").textContent = view === "side" ? "Pulley forward / back" : "Pulley side to side";
  $("pulley-y-label").textContent = view === "top" ? "Pulley forward / back" : "Pulley height";
  fillSelect($("variant"), ex.variants);
  fillSelect($("compare"), ex.variants, true);

  state.loadKg = h.load ?? ex.defaults.loadKg;
  state.peakTorqueNm = ex.defaults.peakTorqueNm;
  state.bodyMassKg = ex.defaults.bodyMassKg ?? 75;
  [$("load").min, $("load").max, $("load").step] = ui.load;
  [$("strength").min, $("strength").max] = pct ? [50, 200] : ui.strength;
  state.strengthPct = ex.defaults.strengthPct ?? 100; // the edge and pinch lifts' female body: women's share of the men's typical
  $("bodymass-control").hidden = !usesBodyMass(ex);
  $("proportions-controls").hidden = ex.model !== "multi";
  $("bodymass").value = state.bodyMassKg; $("bodymass-out").textContent = `${state.bodyMassKg} kg`;
  $("load").value = state.loadKg; $("load-out").textContent = `${state.loadKg} kg`;
  $("strength").value = pct ? state.strengthPct : state.peakTorqueNm;
  $("strength-out").textContent = pct ? `${state.strengthPct}%` : `${state.peakTorqueNm} Nm`;
  $("readouts").hidden = multi || finger || pinch;
  // The edge lift is a static hold: no lifting animation, the slider compares holds.
  $("play").hidden = pinch || Boolean(ex.hold); // holds (pinch lift, planks): the slider compares set-ups, nothing to play
  $("play").textContent = finger ? "Play a lift" : "Play";
  $("lift-chart-box").hidden = !finger;
  state.liftT = null;
  // A new exercise starts paused (an animation running on the previous one doesn't carry over).
  if (state.playing) { state.playing = false; $("play").textContent = "Play"; $("play").setAttribute("aria-pressed", "false"); }
  const only3d = (isChain(ex) || Boolean(ex.trunk3d)) && !has3dSwitch(ex), starts2d = ex.figure3d?.start === "2d" || (Boolean(ex.trunk3d) && !isChain(ex));
  state.chain3d = only3d || (isChain(ex) && !starts2d);
  if (isChain(ex)) state.cam = { ...(ex.figure3d.cam ?? CAMERAS["3d"]) };
  if (only3d && (starts2d || h.cam === "2d")) state.cam = { ...flatCam(ex) };
  // A link's view (cam=…), else the exercise's own start.
  state.camName = h.cam;
  if (h.cam === "2d") state.chain3d = only3d;
  else if (h.cam) { state.cam = { ...CAMERAS[h.cam] }; state.chain3d = true; }
  syncViewButtons(ex);
  setZoom(!ex.model && !is3d(ex) && (ex.defaults.zoom ?? false));
  $("joint-table").hidden = !multi; // the edge lift shows it in its Arm view
  $("holding-switch").hidden = true; // shown again by renderHolding on lifts that report holding loads
  $("holding-rows").replaceChildren();
  $("finger-set").hidden = !finger; // shown again by renderFingerSet on the edge lift
  $("edge-summary").hidden = !finger && !pinch;
  $("edge-tabs").hidden = !finger;
  $("edge-view-hint").hidden = !finger;
  $("torque-title").textContent = pinch ? "Squeeze needed vs the most the hand squeezes" : finger ? "Deep flexor (FDP) tension per finger, hold by hold" : "Resistance vs strength";
  $("effort-title").textContent = pinch ? "Effort across block widths" : finger ? "A2 pulley load per finger" : "Effort across the range";
  $("effort-hint").textContent = pinch ? "Block ÷ the largest block this hand holds at each width. Whole hand: the thumb's base opens or closes with the width (posture found in the ARMS model), which changes its muscles' leverage and how much force they can make at that length: too narrow or too wide is harder. The simpler models keep the measured maximum the same at every width." : finger ? "As a share of the A2 pulley's breaking load in cadaver tests (Lin et al. 1990, per finger): a guide to scale, not a safety limit. A finger off the edge shows 0." : "Joint torque ÷ strength at each angle. The peak is the sticking point.";
  buildLegend(ex);
  applyRange(ex.variants.find((v) => v.id === ex.defaults.variant) ?? ex.variants[0]);

  const vId = ex.variants.some((v) => v.id === h.variant) ? h.variant : ex.defaults.variant;
  setVariant(vId, h.px != null && h.py != null ? { x: h.px, y: h.py } : undefined, h.load, h.variant === vId ? h.placement : undefined);
  const bodies = Boolean(base.sexes || female);
  if (bodies) $("compare").add(new Option(`Same variant, ${state.sex === "female" ? "male" : ((base.sexes ?? { female })?.female?.label ?? "female").toLowerCase()} body`, BODY_CMP));
  state.compareId = ex.variants.some((v) => v.id === h.compare) || (h.compare === BODY_CMP && bodies) ? h.compare : "";
  $("compare").value = state.compareId;

  setHand(h.hand);
  $("muscle-list").replaceChildren();
  buildBodyMap();
  buildDetail();
  loadWger();
  renderReferences();
  renderNumbers($("numbers"), state.exercise, variant(), { peakTorqueNm: state.peakTorqueNm });
  renderExpertInline($("strength-src"), $("torque-src"), state.exercise, variant(), state.references);
}

// ---------- render ----------
let curveCache = null;
function curves() {
  const key = JSON.stringify([state.exercise.id, state.exercise.sex, state.variantId, state.compareId, state.loadKg, state.peakTorqueNm, state.bodyMassKg, state.strengthPct, state.pulley, state.placement, state.hand, state.proportions]);
  if (curveCache?.key === key) return curveCache;
  // While a slider is being dragged, keep the previous curves if they were slow to compute
  // (the figure and readouts still update live); renderSoon() redraws them once it pauses.
  const same = `${state.exercise.id}|${state.variantId}|${state.compareId}`;
  if (state.deferCurves && curveCache?.same === same && curveCache.ms > 50) return curveCache;
  const t0 = performance.now();
  const ex = state.exercise;
  if (ex.model === "pinch") {
    const main = samplePinch(ex, ex.pincer.arms, variant(), opts(variant()));
    const c = compareCase();
    const cmp = c ? samplePinch(c.ex, c.ex.pincer.arms, c.v, c.o) : null;
    curveCache = { key, same, main, cmp, bounds: null, ms: performance.now() - t0 };
    return curveCache;
  }
  if (ex.model === "finger") {
    const main = sampleEdge(ex, variant(), opts(variant()));
    const c = compareCase();
    const cmp = c ? sampleEdge(c.ex, c.v, c.o) : null;
    curveCache = { key, same, main, cmp, bounds: null, ms: performance.now() - t0 };
    return curveCache;
  }
  if (ex.model === "multi") {
    const main = sampleMulti(ex, variant(), opts(variant()));
    const c = compareCase();
    const cmp = c ? sampleMulti(c.ex, c.v, c.o) : null;
    curveCache = { key, same, main, cmp, bounds: ex.view === "3d" ? null : multiBounds(main), ms: performance.now() - t0 };
    return curveCache;
  }
  const main = sampleCurve(ex, variant(), opts(variant()));
  const c = compareCase();
  const cmp = c ? sampleCurve(c.ex, c.v, c.o) : null;
  const bounds = figureBounds(ex, variant(), main.map((s) => s.pose), state.pulley); // also when 3D: the 2D button may follow
  curveCache = { key, same, main, cmp, bounds, ms: performance.now() - t0 };
  return curveCache;
}

/** A tap or drag on a chart: move to that angle (or, in the edge lift's timeline, that moment). */
function scrubAngle(x) {
  setPlaying(false);
  state.angle = Math.round(x * 2) / 2;
  $("angle").value = state.angle;
  renderSoon();
}
function scrubLift(t) {
  if (state.playing) setPlaying(false);
  state.liftT = t;
  render();
}

/** Keep the floating control bar in step with the main slider and Play button. */
function syncDock() {
  const a = $("angle"), d = $("dock-angle");
  [d.min, d.max, d.step] = [a.min, a.max, a.step];
  d.value = a.value;
  $("dock-label").textContent = $("angle-label").textContent;
  $("dock-out").textContent = $("angle-out").textContent;
  $("dock-play").textContent = $("play").textContent;
  $("dock-play").hidden = $("play").hidden;
}

/** Render now with the curves possibly held, then once more 150 ms after the slider stops. */
let soonTimer = null;
function renderSoon() {
  state.deferCurves = true;
  render();
  state.deferCurves = false;
  clearTimeout(soonTimer);
  soonTimer = setTimeout(render, 150);
}

function phaseAt(angle) {
  const phases = variant().phases ?? state.exercise.phases; // a variant may bring its own (a hold variant of a lift)
  return phases.find((p) => angle >= p.range[0] && angle <= p.range[1]) ?? phases.at(-1);
}

/** Legend for the torque chart: one entry per joint for multi-joint lifts. */
function buildLegend(ex) {
  const items = ex.model === "pinch"
    ? [["primary", "Squeeze needed"], ["strength", "Squeeze at the largest block"], ["dash", "Comparison (dashed)"]]
    : ex.model === "finger"
    ? [...ex.fingers.order.map((id) => [`fi-${id}`, ex.fingers.labels[id]]), ["dash", "Comparison (dashed)"]]
    : ex.model === "multi"
    ? [...ex.joints.map((j) => [`joint-${j.id}`, j.negative ? `${j.action} (+) / ${j.negative.action.toLowerCase()} (−)` : `${j.name} (${j.action.toLowerCase()})`]),
      ["cap", "Strength (dotted)"], ["dash", "Comparison (dashed)"]]
    : [["primary", "Selected variant"], ["compare", "Comparison"], ["strength", "Muscle strength (capacity)"]];
  $("torque-legend").replaceChildren(...items.map(([cls, text]) => {
    const li = document.createElement("li");
    const sw = document.createElement("i");
    sw.className = `sw ${cls}`;
    if (cls.startsWith("joint-")) li.dataset.joint = cls.slice(6); // hidden for a variant without that joint
    li.append(sw, text);
    return li;
  }));
}

function renderPhase(ex) {
  const ph = phaseAt(state.angle);
  // The edge lift is a hold: the slider sweeps the grip, not a lifting phase.
  $("phase-name").textContent = state.playing && ex.model !== "finger" ? `${ph.name} · ${state.direction * (ex.concentric === "decrease" ? -1 : 1) > 0 ? "concentric (lifting)" : "eccentric (lowering)"}` : ph.name;
  $("phase-text").textContent = ph.text;
}

function renderMulti() {
  const ex = state.exercise;
  const v = variant();
  if (rangeFor(ex, v)[1] !== +$("angle").max) applyRange(v); // the set-up or the body moved the end of the range
  const r = analyzeMulti(ex, v, state.angle, opts(v));
  const act = muscleActivation(ex, v, r, state.angle);
  const { main, cmp, bounds } = curves();
  if (isTrunk3d(ex)) {
    // The Pallof press stands up from its top view; the others sit on their 2D result (trunkPlace).
    const { shown, named } = shownAndNamed(ex, v, main);
    const scene = (res, set = shown) => {
      const tag = set && overviewTag(ex, act, set), S = ex.trunk3d.pose === "standing" ? pallofScene3d(ex.trunk3d.data, ex, v, res, act, state.body, tag) : trunkScene3d(ex.trunk3d.data, ex, act, trunkPlace(ex, res), tag);
      return tag ? overviewScene(S, tag) : S;
    };
    const prims = scene(r);
    // A trunk that moves (back extension): bounds over the whole range, so the figure doesn't jump while animating.
    let bounds = bounds3d([prims], state.cam, 0.04);
    if (ex.trunk3d.pose) {
      const camKey = `trunk ${state.cam.yaw},${state.cam.pitch}`;
      if (curves().camKey !== camKey) {
        const scenes = main.filter((_, i) => i % 10 === 0 || i === main.length - 1).map((s) => scene(s));
        Object.assign(curves(), { camKey, bounds3: bounds3d(scenes, state.cam, 0.04) });
      }
      bounds = curves().bounds3;
    }
    draw3d($("figure"), prims, state.cam, bounds, 0, () => (ex.trunk3d.pose ? positions(main).map((s) => scene(s, named)) : []));
  } else if (ex.view === "3d") {
    // Bounds over the whole range for this camera, so the figure doesn't jump while animating.
    const camKey = `${state.cam.yaw},${state.cam.pitch}`;
    if (curves().camKey !== camKey) {
      Object.assign(curves(), { camKey, bounds3: bounds3d(main.filter((_, i) => i % 8 === 0 || i === main.length - 1).map((s) => scene3d(ex, s, act)), state.cam) });
    }
    const { shown, named } = shownAndNamed(ex, v, main);
    // In the overview the back's holding lines would lie on the erector spinae: that one shows the back; one picked muscle stands alone.
    const heldOf = (res) => (!shown ? res.holding : state.focus ? [] : res.holding?.filter((h) => !shown.has("erector-spinae") || !/back/.test(h.id)));
    draw3d($("figure"), [...scene3d(ex, r, act, shown), ...holdingPrims(heldOf(r), main)], state.cam, curves().bounds3, 0, () => positions(main).map((s) => [...scene3d(ex, s, act, named), ...holdingPrims(heldOf(s), main)]));
  } else {
    renderMultiFigure($("figure"), { exercise: ex, variant: v, result: r, activation: act, bounds });
  }

  const unit = ex.angleUnit ?? "°";
  const bands = (v.phases ?? ex.phases).map((p) => ({ from: p.range[0], to: p.range[1], label: p.name }));
  // Joints by id: a variant may leave one out (the axe chop's hips when seated).
  const has = new Set(r.joints.map((j) => j.id));
  for (const li of $("torque-legend").children) if (li.dataset.joint) li.hidden = !has.has(li.dataset.joint);
  const series = (samples, key, cls, scale = 1) => ex.joints.filter((j) => has.has(j.id)).flatMap((j) => (key !== "torque" && j.passive ? [] : [{
    points: samples.map((s) => [s.angle, (s.joints.find((q) => q.id === j.id)?.[key] ?? 0) * scale]), className: `joint-${j.id} ${cls}`,
  }]));
  // Capacity lines only for the main (extensor) groups; two-sided ones would clutter.
  const caps = series(main, "capacity", "cap").filter((s) => !ex.joints.find((j) => s.className.startsWith(`joint-${j.id} `))?.negative);
  const torque = [...caps, ...(cmp ? series(cmp, "torque", "dash") : []), ...series(main, "torque", "")];
  const all = torque.flatMap((s) => s.points.map((p) => p[1]));
  renderChart($("torque-chart"), { onScrub: scrubAngle,
    xRange: chartRange(), series: torque, bands, marker: state.angle, yMin: Math.min(0, ...all), xUnit: unit,
    xLabel: ex.angleLabel, yLabel: "Torque per leg / arm (Nm)", yFormat: (x) => x.toFixed(0),
  });
  const effort = [...(cmp ? series(cmp, "effort", "dash", 100) : []), ...series(main, "effort", "", 100)];
  renderChart($("effort-chart"), { onScrub: scrubAngle,
    xRange: chartRange(), yMax: Math.max(100, ...effort.flatMap((s) => s.points.map((p) => p[1]))), xUnit: unit,
    series: effort, bands, marker: state.angle, xLabel: ex.angleLabel, yLabel: "Effort (% of max)", yFormat: (x) => `${x.toFixed(0)}%`,
  });

  $("angle-out").textContent = `${state.angle.toFixed(0)}${unit}`;
  const body = $("joint-table").tBodies[0];
  // Components with no torque anywhere in this lift (e.g. abduction in the bench plane on a flat bench) are left out.
  const used = new Set(main.flatMap((s) => s.joints.filter((j) => Math.abs(j.torque) > 0.5).map((j) => j.id)));
  body.replaceChildren(...r.joints.filter((j) => used.has(j.id)).map((j) => {
    const tr = document.createElement("tr");
    const opposite = j.torque < -0.5;
    const action = opposite && j.negative ? j.negative.action : j.action;
    const cells = [
      j.name,
      `${Math.abs(j.torque).toFixed(0)} Nm`,
      j.momentArm == null ? "—" : `${(j.momentArm * 100).toFixed(1)} cm`,
      j.effort == null ? "ligaments" : `${(j.effort * 100).toFixed(0)}%`,
    ];
    cells.forEach((t, i) => {
      const td = document.createElement(i ? "td" : "th");
      td.textContent = t;
      if (i === 0) {
        td.scope = "row";
        td.className = `jt-${j.id}`;
        if (j.negative) td.append(Object.assign(document.createElement("small"), { textContent: action }));
      }
      if (i === 1 && opposite && !j.negative) td.append(Object.assign(document.createElement("small"), { textContent: "opposite muscles" }));
      if (i === 3 && j.effort > 1) td.className = "over";
      tr.append(td);
    });
    tr.title = opposite && !j.negative ? `${j.name}: the opposite muscles to ${j.action.toLowerCase()} have to work here.` : action;
    return tr;
  }));
  renderHolding(r.holding);
  const over = r.joints.filter((j) => j.effort > 1);
  // A posture the solver can't balance (centre of mass not over the feet), e.g. with extreme proportions.
  const unbalanced = r.balance && !r.balance.ok;
  $("ro-warning").hidden = !over.length && !unbalanced;
  $("ro-warning").textContent = [
    ...(unbalanced ? ["No balanced posture here: with these proportions and this set-up the centre of mass can't be kept over the feet (the numbers are for the nearest posture, not a real one)."] : []),
    ...(over.length ? [`Load exceeds ${over.map((j) => j.name.toLowerCase()).join(" and ")} strength here — this is where the lift would fail.`] : []),
  ].join(" ");
  const info = ex.momentArmNote ? [{ text: ex.momentArmNote }, ...r.info] : r.info;
  $("ro-limb").hidden = !info.length;
  $("ro-limb").replaceChildren(...info.map((i) => Object.assign(document.createElement("span"), { textContent: `${i.text} `, className: i.warn ? "warn" : "" })));
  renderPhase(ex);
  renderMuscles(act);
}

/** Edge lift: the four-finger table (shares, postures, tendons, pulleys, effort). */
function renderFingerSet(set) {
  $("finger-set").hidden = !set;
  if (!set) return;
  const pct = (x) => `${Math.round(x * 100)}%`;
  $("finger-table").tBodies[0].replaceChildren(...set.fingers.map((f) => {
    const tr = document.createElement("tr");
    const cells = f.touches
      ? [f.label, pct(f.share), `${Math.round(f.pose.mcpDeg)}° / ${Math.round(f.pose.pipDeg)}° / ${Math.round(f.pose.dipDeg)}°${f.pose.cmcDeg ? ` (cupped ${Math.round(f.pose.cmcDeg)}°)` : ""}`,
        `${f.res.tendons.fdp.toFixed(0)} / ${f.res.tendons.fds.toFixed(0)} N`, `${pct(f.res.pulleys.a2Share)} / ${pct(f.res.pulleys.a4Share)}`, pct(f.effort)]
      : [f.label, "—", "doesn't reach the edge", "", "", ""];
    cells.forEach((t, i) => {
      const td = document.createElement(i ? "td" : "th");
      td.textContent = t;
      if (i === 0) td.scope = "row";
      if (i === 5 && f.effort > 1) td.className = "over";
      tr.append(td);
    });
    return tr;
  }));
}

const EDGE_VIEWS = {
  fingers: { label: "The four fingers on the edge, side view: tendons, pulleys and each finger's share of the block", hint: "Each finger in its own posture on the edge (wrist straight above its pad). Tendons drawn thicker the harder they pull (FDP purple, FDS blue); pulleys coloured from green to red by their share of the cadaver breaking load; arrows: each finger's share of the block." },
  hand: { label: "The hand from the front on the edge: each finger's share, the hand's tilt and the wrist's sideways load", hint: "Palm towards you, index finger on the left. Under each finger: its share of the block (arrow) and its effort; dashed = off the edge. The edge's shape under each finger follows the bars in the controls; the curved arrow at the wrist is its sideways load." },
  arm: { label: "The arm holding the block, from the front and from the side, with shoulder and elbow loads", hint: "As taught: the straight arm rests on the front of the hip and the block hangs between the legs, so the shoulder and elbow are only pulled. Turned out or forward from there (sliders), the block acts on a lever at the shoulder and elbow (joints coloured by effort)." },
  muscles: { label: "The hand and forearm in 3D on the edge, with every muscle along its path in the ARMS hand model", hint: "The hand in the posture calculated for the slider's position, each finger bent to reach the edge, and the forearm hanging in the line of pull. Bones and muscle paths come from the ARMS hand model (McFarland et al. 2021; non-commercial use only) and are moved along with the fingers. Coloured: the deep and superficial finger flexors, by their load as a share of that finger's maximum. Grey: the other muscles, not calculated. Thick shapes are muscle bellies, thin lines tendons: the muscles that bend and straighten the fingers sit in the upper forearm, and only their tendons reach the hand. The block and the outline of the forearm are drawn by eye. Drag to turn." },
};

/** Edge lift: summary strip, the selected view (fingers, hand, arm), tables and per-finger charts. */
function renderFinger() {
  const ex = state.exercise;
  const v = variant();
  // Play: the force on the hand at this moment of the lift (Newton: m·(g + a) off the floor).
  const lift = liftProfile(state.loadKg, { liftTime: state.placement?.liftTime ?? 0.6 });
  // Hang: body weight from the edge (arm overhead, nothing to lift off): no Play, no arm view.
  const hang = { ...v.params, ...state.placement }.mode === "hang";
  if (hang && state.playing) setPlaying(false);
  $("play").hidden = hang;
  $("lift-chart-box").hidden = hang;
  $("load-label").textContent = hang ? "Added weight (all hands)" : "Block (one hand)";
  document.querySelector('[data-edge-view="arm"]').hidden = hang;
  const now = state.liftT == null || hang ? null : lift.at(state.liftT);
  const effKg = now ? Math.max(1e-6, now.F / 9.81) : state.loadKg;
  const r = analyzeEdge(ex, v, state.angle, { ...opts(v), loadKg: effKg });
  const act = muscleActivation(ex, v, r, state.angle);
  const { main, cmp } = curves();
  const set = r.set;
  const P = r.P;

  // Summary strip
  const card = (label, value, tone) => {
    const d = Object.assign(document.createElement("div"), { className: `es-card${tone ? ` ${tone}` : ""}` });
    d.append(Object.assign(document.createElement("span"), { className: "es-label", textContent: label }), Object.assign(document.createElement("strong"), { textContent: value }));
    return d;
  };
  const armPeak = r.arm ? Math.max(r.arm.effort.shoulderForward, r.arm.effort.shoulderSide, r.arm.effort.elbow) : 0;
  $("edge-summary").replaceChildren(
    hang ? card("On each hand", `${Math.round(r.handKg)} kg`) : card("Block", `${state.loadKg} kg`),
    ...(now ? [card(`Now: ${now.phase.toLowerCase()}`, `${Math.round(now.F)} N · ${(now.F / lift.mg).toFixed(2)}×`, now.F > lift.mg * 1.02 ? "warn" : "")] : []),
    hang ? card("Max added weight", Number.isFinite(r.maxAddedKg) && r.handKg > 0.01 ? `≈ ${r.maxAddedKg >= 0 ? "+" : "−"}${Math.abs(Math.round(r.maxAddedKg))} kg` : "—", r.maxAddedKg < 0 ? "over" : "")
      : card("Max block", Number.isFinite(r.maxBlockKg) && effKg > 0.01 ? `≈ ${Math.round(r.maxBlockKg)} kg` : "—"),
    card("Hardest finger", r.peak ? `${r.peak.label} ${Math.round(r.peak.effort * 100)}%` : "—", r.peak?.effort > 1 ? "over" : ""),
    card("Highest pulley", r.pulleyPeak ? `${r.pulleyPeak.finger.label} ${r.pulleyPeak.pulley} ${Math.round(r.pulleyPeak.share * 100)}%` : "—", r.pulleyPeak?.share > 0.6 ? "warn" : ""),
    card("Wrist sideways", `${Math.abs(set.wristSide).toFixed(1)} Nm`),
    ...(r.friction ? [card("Friction needed", `μ ${Number.isFinite(r.friction.needed) ? r.friction.needed.toFixed(2) : "—"} (${r.friction.finger.label.toLowerCase()})`, r.friction.slips.length ? "over" : r.friction.needed > 0.8 * r.friction.mu ? "warn" : "")] : []),
    card("Shoulder / elbow", `${Math.round(armPeak * 100)}%`, armPeak > 1 ? "over" : ""),
  );

  // View tabs and the figure
  const view = EDGE_VIEWS[state.edgeView] && !(hang && state.edgeView === "arm") ? state.edgeView : "fingers";
  for (const b of document.querySelectorAll("[data-edge-view]")) b.setAttribute("aria-selected", String(b.dataset.edgeView === view));
  $("figure").setAttribute("aria-label", EDGE_VIEWS[view].label);
  $("edge-view-hint").textContent = EDGE_VIEWS[view].hint;
  $("figure-title").textContent = { fingers: "Fingers, side view", hand: "Hand, front view", arm: "Arm and body", muscles: "Hand muscles, 3D (drag to turn)" }[view];
  $("view-buttons").hidden = view !== "muscles";
  $("figure").classList.toggle("draggable", view === "muscles");
  $("zoom3d-buttons").hidden = !(view === "muscles");
  if (view === "muscles") {
    const prims = edgeScene3d(ex.handModel.geometry.postures[v.id] ?? Object.values(ex.handModel.geometry.postures)[0], set, { ...v.params, ...state.placement }, state.angle, { newton: hang ? r.handKg * 9.81 : effKg * 9.81, hang });
    const V = bounds3d([prims], state.cam, 0.02), spare = Math.max(0, 0.95 * (V.y1 - V.y0) - (V.x1 - V.x0)) / 2; // room for the names beside an upright forearm
    draw3d($("figure"), prims, state.cam, { ...V, x0: V.x0 - spare, x1: V.x1 + spare });
  } else if (view === "fingers") renderFingersView($("figure"), { set, exercise: ex, P, pipDeg: state.angle });
  else if (view === "hand") renderHandView($("figure"), { set, P });
  else renderArmView($("figure"), { arm: r.arm, P, loadKg: state.loadKg });

  // Tables: per finger (fingers and hand views), the arm's joints (arm view).
  renderFingerSet(view === "arm" ? null : set);
  $("joint-table").hidden = view !== "arm" || !r.arm;
  if (r.arm) {
    const head = $("joint-table").tHead.rows[0].cells;
    [head[0].textContent, head[1].textContent, head[2].textContent, head[3].textContent] = ["Joint", "Load", "", "Effort"];
    const rows = [
      ["Pull along the arm", `${r.arm.traction.toFixed(0)} N`, null],
      ["Shoulder, forward", `${r.arm.shoulderForward.toFixed(1)} Nm`, r.arm.effort.shoulderForward],
      ["Shoulder, sideways", `${r.arm.shoulderSide.toFixed(1)} Nm`, r.arm.effort.shoulderSide],
      ["Elbow (kept straight)", `${r.arm.elbow.toFixed(1)} Nm`, r.arm.effort.elbow],
    ];
    $("joint-table").tBodies[0].replaceChildren(...rows.map(([name, load, effort]) => {
      const tr = document.createElement("tr");
      [name, load, "", effort == null ? "" : `${Math.round(effort * 100)}%`].forEach((t, i) => {
        const td = document.createElement(i ? "td" : "th");
        td.textContent = t;
        if (i === 0) { td.scope = "row"; td.className = "jt-f-arm"; }
        if (i === 3 && effort > 1) td.className = "over";
        tr.append(td);
      });
      return tr;
    }));
  }
  document.querySelector(".edge-bars")?.refresh?.();

  // Charts: FDP tension and A2 load per finger over the hold position.
  const bands = ex.phases.map((p) => ({ from: p.range[0], to: p.range[1], label: p.name }));
  const perFinger = (samples, get, dash) => ex.fingers.order.map((id) => ({ points: samples.map((s) => [s.angle, get(s.fingers[id])]), className: `fi-${id}${dash ? " dash" : ""}` }));
  renderChart($("torque-chart"), { onScrub: scrubAngle,
    xRange: chartRange(), series: [...(cmp ? perFinger(cmp, (f) => f.fdp, true) : []), ...perFinger(main, (f) => f.fdp)], bands, marker: state.angle,
    xLabel: ex.angleLabel, yLabel: "FDP tension (N)", yFormat: (x) => x.toFixed(0),
  });
  renderChart($("effort-chart"), { onScrub: scrubAngle,
    xRange: chartRange(), series: [...(cmp ? perFinger(cmp, (f) => f.a2 * 100, true) : []), ...perFinger(main, (f) => f.a2 * 100)], bands, marker: state.angle,
    xLabel: ex.angleLabel, yLabel: "A2 load (% of breaking)", yFormat: (x) => `${x.toFixed(0)}%`,
  });
  $("angle-out").textContent = `${state.angle.toFixed(0)}°`;
  // The lift over time, with where Play is now (or the middle of the hold when paused).
  const ts = [];
  for (let t = 0; t <= lift.duration + 1e-9; t += 0.02) ts.push([t, lift.at(Math.min(t, lift.duration - 1e-6)).F]);
  renderChart($("lift-chart"), { onScrub: scrubLift,
    xRange: [0, lift.duration], xUnit: " s", xStep: 1, bands: lift.bands, marker: state.liftT ?? lift.holdAt,
    series: [{ points: ts, className: "fi-middle" }, { points: [[0, lift.mg], [lift.duration, lift.mg]], className: "cap lift-weight" }],
    yMax: lift.peakF * 1.15, xLabel: "Time (s)", yLabel: "Force on the hand (N)", yFormat: (x) => x.toFixed(0),
  });

  // Notes under the figure
  const slip = r.friction?.slips ?? [];
  $("ro-warning").hidden = !(r.peak?.effort > 1) && !slip.length;
  $("ro-warning").textContent = r.peak?.effort > 1
    ? `More than the ${r.peak?.label.toLowerCase()} finger's typical maximum: the grip would open here.`
    : `${slip.map((f) => f.label).join(", ")} would slip: needs μ ${Math.max(...slip.map((f) => f.friction)).toFixed(2)}, more than the skin–edge friction set (${r.friction?.mu.toFixed(2)}). The steeper a pad meets the edge (open hand, the shorter little finger), the more friction it needs.`;
  const info = [];
  const turns = [];
  if (Math.abs(set.deviationDeg) >= 1) turns.push(`tilts ${Math.abs(set.deviationDeg).toFixed(0)}° towards the ${set.deviationDeg > 0 ? "little finger" : "thumb"} (wrist deviation or the arm leaning)`);
  if (Math.abs(set.rollDeg) >= 1) turns.push(`rolls ${Math.abs(set.rollDeg).toFixed(0)}° about its long axis (forearm rotation)`);
  if (turns.length) info.push({ text: `To bring the fingers onto the edge the hand ${turns.join(" and ")}.` });
  if (Math.abs(set.wristSide) > 0.05) info.push({ text: `The load centre sits ${Math.abs(set.loadCentre * 1000).toFixed(0)} mm towards the ${set.wristSide > 0 ? "thumb" : "little-finger"} side of the wrist: the wrist holds ${Math.abs(set.wristSide).toFixed(1)} Nm sideways.` });
  const fit = set.ideal;
  if (fit) info.push({ text: `An edge that fits ${state.hand ? "your" : "a typical"} hand in this grip exactly sits, compared with under the middle finger, ${["index", "ring", "little"].map((id) => `${id} ${fit[id].lift >= 0 ? "+" : "−"}${Math.abs(fit[id].lift * 1000).toFixed(1)} mm`).join(", ")} (+ = closer to the knuckles).` });
  if (hang && Number.isFinite(r.maxAddedKg)) info.push({ text: r.maxAddedKg >= 0 ? `Max added weight: what could be added (on a harness or belt) before the hardest-working finger reaches its typical maximum, with this grip, split and strength.` : `The body alone is more than this grip holds: take about ${Math.abs(Math.round(r.maxAddedKg))} kg off with the feet (or use more hands).` });
  else if (Number.isFinite(r.maxBlockKg)) info.push({ text: `Max block: the load at which the hardest-working finger reaches its typical maximum while holding, with this grip, split and strength. Lifting off and setting down briefly asks up to ${(lift.peakF / lift.mg).toFixed(2)}× more (Play).` });
  $("ro-limb").hidden = false;
  $("ro-limb").replaceChildren(...info.map((i) => Object.assign(document.createElement("span"), { textContent: `${i.text} `, className: i.warn ? "warn" : "" })));
  renderPhase(ex);
  renderMuscles(act);
}

/** The 3D hand and block at every exported width in `range`, for one frame at all widths (else the hand changes size with the block). */
const pinchSceneCache = new WeakMap();
function pinchScenes(postures, [lo, hi], fingers) {
  if (!pinchSceneCache.has(postures)) pinchSceneCache.set(postures, new Map());
  const cache = pinchSceneCache.get(postures), id = [lo, hi, ...fingers].join();
  if (!cache.has(id)) {
    const keys = Object.keys(postures).filter((k) => +k.slice(1) >= lo && +k.slice(1) <= hi);
    cache.set(id, keys.map((k) => pinchScene3d(postures[k], +k.slice(1), fingers, { squeezeN: 1, W: 2, friction: { thumb: 1, fingers: 1 } }, () => 0).filter((q) => q.bone || q.block || q.arrow)));
  }
  return cache.get(id);
}

/** Pinch lift: summary strip, the block-and-digits figure, squeeze and effort over block widths. */
function renderPinch() {
  const ex = state.exercise;
  const v = variant();
  const r = analyzePinch(ex, ex.pincer.arms, v, state.angle, opts(v));
  const act = muscleActivation(ex, v, r, state.angle);
  const { main, cmp } = curves();
  const card = (label, value, tone) => {
    const d = Object.assign(document.createElement("div"), { className: `es-card${tone ? ` ${tone}` : ""}` });
    d.append(Object.assign(document.createElement("span"), { className: "es-label", textContent: label }), Object.assign(document.createElement("strong"), { textContent: value }));
    return d;
  };
  const P = { ...v.params, ...state.placement };
  $("edge-summary").replaceChildren(
    card("Block", `${state.loadKg} kg`),
    card("Squeeze", r.minSqueezeN != null ? `${Math.round(r.squeezeN)} N (friction alone: ${Math.round(r.minSqueezeN)})` : `${Math.round(r.squeezeN)} N each side`),
    card(r.minSqueezeN != null ? "Squeeze at the max block" : "Most the hand squeezes", `${Math.round(r.capacityN)} N`),
    // A width this grip can't span at all: no squeeze, so no finite effort.
    card("Effort", Number.isFinite(r.effort) ? `${Math.round(r.effort * 100)}%` : "too wide", r.effort > 1 ? "over" : r.effort > 0.85 ? "warn" : ""),
    card("Max block", `≈ ${Math.round(r.maxBlockKg)} kg`),
    r.shares ? card("Finger shares", Object.entries(r.shares).map(([id, s]) => `${id[0].toUpperCase()} ${Math.round(s * 100)}`).join(" · ") + " %") : card("Each finger", `${Math.round(r.perFingerN)} N`),
  );
  if (is3d(ex)) {
    // ARMS hand at the exported block width nearest the slider; muscles by the whole-hand model.
    const geo = (variant().pincer?.hand ?? ex.handModel.geometry).postures; // the variant's own posture (four-finger flat pads)
    const key = Object.keys(geo).reduce((a, k) => (Math.abs(+k.slice(1) - state.angle) < Math.abs(+a.slice(1) - state.angle) ? k : a));
    const held = r.shares ? Object.keys(r.shares) : ["index", "middle"];
    const prims = pinchScene3d(geo[key], +key.slice(1), held, r, pinchValueOf(r.act));
    $("figure-title").textContent = `Hand and block, 3D (${key.slice(1)} mm; drag to turn)`;
    $("figure").setAttribute("aria-label", "The ARMS hand model holding the block: muscle bellies (thick) and tendons (thin) shaded by effort");
    draw3d($("figure"), prims, state.cam, bounds3d(pinchScenes(geo, v.angleRange ?? ex.angleRange, held), state.cam, 0.02), 0.02);
  } else {
    $("figure-title").textContent = "Block and hand, from the index finger's side";
    $("figure").setAttribute("aria-label", "The pinch block hanging from the hand, the fingers on its left face and the thumb on its right one, with squeeze, friction and weight");
    renderPinchView($("figure"), { r, activation: act, postures: (variant().pincer?.hand ?? ex.handModel.geometry).postures });
  }
  const bands = (variant().phases ?? ex.phases).map((p) => ({ from: p.range[0], to: p.range[1], label: p.name }));
  const xs = (s, get) => s.map((x) => [x.widthMm, get(x)]);
  renderChart($("torque-chart"), { onScrub: scrubAngle,
    xRange: chartRange(), bands, marker: state.angle, xUnit: " mm", xStep: 10,
    series: [{ points: xs(main, (x) => x.capacityN), className: "strength" }, ...(cmp ? [{ points: xs(cmp, (x) => x.squeezeN), className: "compare" }] : []), { points: xs(main, (x) => x.squeezeN), className: "primary" }],
    yMin: 0, xLabel: ex.angleLabel, yLabel: "Squeeze per face (N)", yFormat: (x) => x.toFixed(0),
  });
  const eff = [...(cmp ? [{ points: xs(cmp, (x) => x.effort * 100), className: "compare" }] : []), { points: xs(main, (x) => x.effort * 100), className: "primary" }];
  renderChart($("effort-chart"), { onScrub: scrubAngle,
    xRange: chartRange(), bands, marker: state.angle, xUnit: " mm", xStep: 10, yMax: Math.max(100, ...eff.flatMap((s) => s.points.map((p) => p[1])).filter(Number.isFinite)),
    series: eff, xLabel: ex.angleLabel, yLabel: "Effort (% of max)", yFormat: (x) => `${x.toFixed(0)}%`,
  });
  $("angle-out").textContent = `${state.angle.toFixed(0)} mm`;
  $("ro-warning").hidden = !(r.effort > 1);
  $("ro-warning").textContent = Number.isFinite(r.effort) ? "More squeeze than this hand can give: the block would slip out." : "Too wide for this grip: the digits can't squeeze the block at this width.";
  const info = [
    `${r.effort > 1 && r.minSqueezeN != null ? `At most this hand's squeeze makes ${Math.round(r.friction.thumb + r.friction.fingers)} N of friction; the block needs ${Math.round(r.W)} N. At the maximum` : "Friction holds the block"}: ${Math.round(r.friction.thumb)} N on the thumb's face, ${Math.round(r.friction.fingers)} N on the fingers' face (μ ${(+P.mu).toFixed(2)}${P.n < 1 ? `, load index ${(+P.n).toFixed(2)}` : ""}).`,
    P.wrist > 0 ? `Wrist flexed ${P.wrist}°: ${Math.round((1 - r.capacityN / (ex.pinch.capacity * state.strengthPct / 100)) * 100)}% less squeeze available.` : null,
  ].filter(Boolean);
  $("ro-limb").hidden = false;
  $("ro-limb").replaceChildren(...info.map((t) => Object.assign(document.createElement("span"), { textContent: `${t} ` })));
  renderPhase(ex);
  renderMuscles(act);
}

function render() {
  renderView();
  tidyFigure();
  const ex = state.exercise;
  if (canFocus(ex)) markMuscles($("figure"), ex.muscles, hasOverview(ex) && !state.allMuscles ? null : state.focus);
  syncDock();
}

/**
 * The 3D figures' labels: each to its place for the whole lift (js/labelplace.js), with a thin leader to what it names.
 * The places are looked for once per lift, camera and size. While the figure is turned, zoomed or a slider moves,
 * they stay where they are, and are looked for again when that pauses. Returns Map text → box.
 */
function placeLabels3d(svg, vb, k) {
  const out = new Map(), g = svg.labelGuide;
  if (!g?.labels[0]?.text.isConnected) return out; // drawn by a 2D figure since
  curves(); // so its key below is this lift's, not the one drawn before (the labels would be placed twice)
  const hard = `${state.exercise.id}|${variant().id}|${state.sex}|${Boolean(state.allMuscles)}|${vb.width / vb.height > 1}`, view = `${state.cam.yaw},${state.cam.pitch}`;
  const soft = JSON.stringify([view, zoom3d, k.toFixed(3), curveCache?.key, state.zoom]);
  let L = placeLabels3d.layout;
  const fits = L?.hard === hard && g.labels.every((l) => L.known.has(l.id));
  if (!fits || (L.soft !== soft && L.view !== view && !turning3d)) L = placeLabels3d.layout = { hard, soft, view, ...labelLayout(svg, vb, k) };
  else if (L.soft !== soft) {
    clearTimeout(placeLabels3d.timer);
    placeLabels3d.timer = setTimeout(() => { if (placeLabels3d.layout === L && !turning3d) { placeLabels3d.layout = null; render(); } }, 250);
  }
  for (const l of g.labels) {
    const { text, leader } = l, s = L.at.get(l.id);
    if (!s) { text.remove(); leader.remove(); continue; } // no lever anywhere in this lift, or outside the zoomed view
    const b = text.getBBox(), box = { x: vb.x + s.fx * vb.width, y: vb.y + s.fy * vb.height, width: b.width, height: b.height };
    text.setAttribute("x", box.x); text.setAttribute("y", box.y + (+text.getAttribute("y") - b.y));
    const p = labelAnchor(l, s.limb), n = nearest(box, p);
    if (Math.hypot(n.x - p.x, n.y - p.y) > 16 * k) for (const [a, v] of Object.entries({ x1: n.x, y1: n.y, x2: p.x, y2: p.y, visibility: "visible" })) leader.setAttribute(a, v);
    out.set(text, box);
  }
  return out;
}
/** The point a label names: the middle of its line, or of the muscle on the limb chosen for this lift. */
const labelAnchor = (l, limb) => l.limbs?.find((q) => q.key === limb)?.at ?? { x: (l.a.x + l.b.x) / 2, y: (l.a.y + l.b.y) / 2 };
/** The small pictures in the corners with their text, as boxes in the figure's own units (each has its own scale). */
function insetBoxes(svg) {
  const m = svg.getScreenCTM()?.inverse();
  return m ? [...svg.querySelectorAll(".inset-box")].map((n) => { const r = n.parentNode.getBoundingClientRect(); return { x: m.a * r.x + m.e, y: m.d * r.y + m.f, width: m.a * r.width, height: m.d * r.height }; }) : [];
}
/** Draw the lift's positions unseen, and find each label's place: `at`, Map id → { fx, fy (fractions of the frame), limb }. */
function labelLayout(svg, vb, k) {
  const { scenes, cam, V } = svg.sweep ?? {};
  const guides = (scenes?.() ?? []).map((prims) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); renderView3d(s, prims, cam, V); return s.labelGuide; });
  guides.push(svg.labelGuide);
  const byId = new Map();
  guides.forEach((g, i) => { for (const l of g.labels) { if (!byId.has(l.id)) byId.set(l.id, []); byId.get(l.id)[i] = l; } });
  // The widest text of each label, measured as it is drawn.
  const probe = document.createElementNS("http://www.w3.org/2000/svg", "text");
  svg.append(probe);
  const inside = (p) => p.x > vb.x && p.x < vb.x + vb.width && p.y > vb.y && p.y < vb.y + vb.height;
  const list = [];
  for (const [id, seen] of byId) {
    const all = seen.filter(Boolean);
    if (all.every((l) => l.small)) continue;
    const near = new Map(); // the limb nearer to the camera over the lift
    for (const l of all) for (const q of l.limbs ?? []) near.set(q.key, (near.get(q.key) ?? 0) + q.near);
    const limb = [...near].sort((a, b) => b[1] - a[1])[0]?.[0];
    const anchors = guides.map((_, i) => (seen[i] ? labelAnchor(seen[i], limb) : null));
    if (!anchors.some((p) => p && inside(p))) continue;
    probe.setAttribute("class", all[0].text.getAttribute("class"));
    probe.textContent = all.reduce((m, l) => (l.text.textContent.length > m.length ? l.text.textContent : m), "");
    const b = probe.getBBox();
    list.push({ id, limb, width: b.width, height: b.height, anchors });
  }
  probe.remove();
  const at = new Map(), spots = layoutLabels(list, guides.map((g) => g.points.filter(inside)), { frame: vb, k, blocked: insetBoxes(svg) });
  for (const l of list) { const s = spots.get(l.id); at.set(l.id, { fx: (s.x - vb.x) / vb.width, fy: (s.y - vb.y) / vb.height, limb: l.limb }); }
  return { at, known: new Set(byId.keys()) };
}

/**
 * After any figure is drawn: labels and thin marks keep one on-screen size (--k = viewBox units per
 * screen pixel, used by the CSS; the edge and pinch figures set their own and are redrawn if it was
 * stale), labels that land on
 * each other are pushed apart, and labels are kept inside the frame.
 */
function tidyFigure() {
  const svg = $("figure");
  const vb = svg?.viewBox?.baseVal;
  if (!vb?.width) return;
  const rect = svg.getBoundingClientRect();
  if (!rect.width) return;
  const k = Math.max(vb.width / rect.width, vb.height / (rect.height || vb.height));
  // The edge figures place their labels with the scale they measured while drawing; if the
  // frame has settled to another size since, draw them once more so places and sizes agree.
  const hand3d = isFinger() && state.edgeView === "muscles"; // drawn and labelled as the other 3D figures
  if (isFinger() && !hand3d) {
    const old = parseFloat(svg.style.getPropertyValue("--k"));
    if (!(Math.abs(k / old - 1) > 0.03)) { tidyFigure.again = false; return; }
    // Still off after a redraw: set it here.
    if (tidyFigure.again) { tidyFigure.again = false; svg.style.setProperty("--k", k.toFixed(4)); return; }
    tidyFigure.again = true;
    renderView();
    return tidyFigure();
  }
  svg.style.setProperty("--k", k.toFixed(4));
  // Inset labels belong to their small picture; the rest are the figure's own.
  const own = placeLabels3d(svg, vb, k);
  const labels = [...svg.querySelectorAll("text.fig-label, text.ef-label")].filter((t) => !own.has(t) && !t.closest("g")?.querySelector(".inset-box") && t.textContent.trim());
  const boxes = [...own.values()];
  for (const t of labels) {
    let b = t.getBBox();
    if (!b.width) continue;
    // Inside the frame (a little margin).
    const pad = 2 * Math.max(vb.width / rect.width, 0.01);
    const dx = Math.max(vb.x + pad - b.x, 0) - Math.max(b.x + b.width - (vb.x + vb.width - pad), 0);
    const dy = Math.max(vb.y + pad - b.y, 0) - Math.max(b.y + b.height - (vb.y + vb.height - pad), 0);
    if (dx || dy) { t.setAttribute("x", +t.getAttribute("x") + dx); t.setAttribute("y", +t.getAttribute("y") + dy); b = t.getBBox(); }
    // Off the labels already placed: step down (or up near the bottom) a line at a time.
    for (let i = 0; i < 8 && boxes.some((o) => b.x < o.x + o.width && o.x < b.x + b.width && b.y < o.y + o.height && o.y < b.y + b.height); i++) {
      const step = (b.height + pad) * (b.y + 2 * b.height > vb.y + vb.height ? -1 : 1);
      t.setAttribute("y", +t.getAttribute("y") + step);
      b = t.getBBox();
    }
    boxes.push(b);
  }
}
const HOW_TO_PICK = "Tap a muscle, its label, or its name in the list to pick it out. ";
function renderView() {
  // Under the 3D bodies and the single-joint 2D drawings: what is drawn and what is computed.
  const in3d = is3d(state.exercise), overview = hasOverview(state.exercise) && !state.allMuscles;
  $("detail-buttons").hidden = !hasOverview(state.exercise);
  for (const b of $("detail-buttons").children) b.setAttribute("aria-pressed", String((b.dataset.detail === "all") === Boolean(state.allMuscles)));
  $("figure-note").hidden = isFinger() || isPinch() || (isMulti() && !in3d);
  $("figure-note").textContent = in3d ? `${overview ? (state.focus ? "Shown: one muscle group; tap it again for the main muscles. " : "Filled in: the muscles that work hardest over the whole lift, down to the first clear drop in effort; the outlines are the others. Tap a muscle, its label, or its name in the list to see it alone. ") : HOW_TO_PICK}The body's shape and the muscles' thickness are drawn for an average build, not measured. Arms and equipment that only hold or steady the body are placed by eye. Joints, forces and levers are computed.` : `${HOW_TO_PICK}${hasBodyFigure(state.exercise) ? "The main muscles start and end where the anatomical models behind the 3D view have them. The body outline and the muscles' thickness" : "The body outline and the muscles' shapes"} are drawn for an average build, not measured, and look the same for the male and female body. Joints, forces and levers are computed; the moving limb's length follows the chosen body.`;
  if (isFinger()) return renderFinger();
  if (isPinch()) return renderPinch();
  if (isMulti()) return renderMulti();
  const ex = state.exercise;
  const v = variant();
  const r = analyze(ex, v, state.angle, opts(v));
  const act = muscleActivation(ex, v, r, state.angle);
  const { main, cmp, bounds } = curves();
  // The compared case's muscles at the same angle (kept inside its range): a second bar under each muscle.
  const c = compareCase();
  const cAngle = c && Math.min(rangeOf(c.ex, c.v)[1], Math.max(rangeOf(c.ex, c.v)[0], state.angle));
  const cAct = c ? muscleActivation(c.ex, c.v, analyze(c.ex, c.v, cAngle, c.o), cAngle) : null;

  if (isTrunk3d(ex)) {
    // Crunch and leg raise: the trunk model on the body, bending with the curl (bounds over the range, so it doesn't jump).
    const { shown, named } = shownAndNamed(ex, v, main);
    const scene = (res, set = shown) => {
      const tag = set && overviewTag(ex, act, set), S = ex.trunk3d.pose ? trunkChainScene3d(ex.trunk3d.data, ex, v, res, act, gravityOf(v), tag) : trunkScene3d(ex.trunk3d.data, ex, act, undefined, tag);
      return tag ? overviewScene(S, tag) : S;
    };
    const prims = scene(r);
    const camKey = `trunk ${state.cam.yaw},${state.cam.pitch}`;
    if (curves().camKey !== camKey) Object.assign(curves(), { camKey, bounds3: bounds3d(main.filter((_, i) => i % 6 === 0 || i === main.length - 1).map((s) => scene(s)), state.cam, 0.04) });
    draw3d($("figure"), prims, state.cam, curves().bounds3, 0, () => positions(main).map((s) => scene(s, named)));
  } else if (is3d(ex)) {
    // Hip model: 3D figure with the muscles along their model paths; other single-joint exercises:
    // the 2D chain in its plane on a 3D body (chain3d.js). Bounds over the range for this camera
    // (and lean), so the figure doesn't jump while animating.
    const { shown, named } = shownAndNamed(ex, v, main);
    const scene = isChain(ex)
      ? (res, set = shown) => scene3d(ex, chainScene3d(ex, v, res, { activation: act, pulley: state.pulley, body: state.body }), act, set)
      : (res, set = shown) => scene3d(ex, hipScene3d(ex, v, res, { geometry: ex.hipModel.geometry, acts: act[0]?.parts ?? {}, muscles: ex.muscles, pulley: state.pulley }), act, set);
    const camKey = `${state.cam.yaw},${state.cam.pitch}`;
    if (curves().camKey !== camKey) {
      Object.assign(curves(), { camKey, bounds3: bounds3d(main.filter((_, i) => i % 6 === 0 || i === main.length - 1).map((s) => scene(s)), state.cam) });
    }
    // Zoomed: a box around the hip, where the muscles are.
    const V = state.zoom ? { x0: -0.45, x1: 0.45, y0: -0.45, y1: 0.35 } : curves().bounds3;
    draw3d($("figure"), scene(r), state.cam, V, 0, () => positions(main).map((s) => scene(s, named)));
    figureInsets($("figure"), ex, v, r); // the machine's cam, the feet turned in or out, as in 2D
  } else {
    const frame = state.zoom ? zoomBounds(ex, v, main.map((s) => s.pose)) : bounds;
    const closeUp = { wrist: renderWristView, ankle: renderAnkleView }[ex.closeUp]; // the joint's own close-up
    if (state.zoom && closeUp) closeUp($("figure"), { exercise: ex, variant: v, result: r, activation: act });
    else if (hasBodyFigure(ex)) renderBodyFigure($("figure"), { zoom: state.zoom, exercise: ex, variant: v, result: r, activation: act, pulley: r.pulley ?? state.pulley ?? v.load.pulley });
    else renderFigure($("figure"), { exercise: ex, variant: v, result: r, activation: act, pulley: state.pulley, bounds: frame });
  }

  const bands = (v.phases ?? ex.phases).map((p) => ({ from: p.range[0], to: p.range[1], label: p.name }));
  const strength = main.map((s) => [s.angle, s.capacity]);
  const torqueSeries = [
    { points: strength, className: "strength" },
    ...(cmp ? [{ points: cmp.map((s) => [s.angle, Math.max(0, s.jointTorque)]), className: "compare" }] : []),
    { points: main.map((s) => [s.angle, Math.max(0, s.jointTorque)]), className: "primary" },
  ];
  // Expert mode: dots where the strength curve was measured, on the strength line as drawn.
  const capAt = (a) => { const i = main.findIndex((s) => s.angle >= a); if (i <= 0) return i === 0 ? main[0].capacity : NaN; const p = main[i - 1], q = main[i]; return p.capacity + ((q.capacity - p.capacity) * (a - p.angle)) / (q.angle - p.angle || 1); };
  const dots = (ex.strengthCurve?.points ?? []).map(([a, rel]) => ({ x: a, y: capAt(a), className: "measured expert-only", title: `Measured: ${Math.round(rel * 100)}% of peak at ${a}°` }));
  renderChart($("torque-chart"), { onScrub: scrubAngle, dots,
    xRange: chartRange(), series: torqueSeries, bands, marker: state.angle,
    xLabel: ex.angleLabel, yLabel: "Torque (Nm)", yFormat: (v) => v.toFixed(0),
  });
  const effortSeries = [
    ...(cmp ? [{ points: cmp.map((s) => [s.angle, s.effort * 100]), className: "compare" }] : []),
    { points: main.map((s) => [s.angle, s.effort * 100]), className: "primary" },
    // A turning handle (wrist wrench): the grip's effort too.
    ...(main[0]?.grip ? [{ points: main.map((s) => [s.angle, s.grip.effort * 100]), className: "grip" }] : []),
  ];
  $("effort-hint").textContent = r.grip
    ? "Joint torque ÷ strength at each angle (the peak is the sticking point). Orange: the grip, the squeeze that stops the handle turning ÷ grip strength at that wrist angle."
    : "Joint torque ÷ strength at each angle. The peak is the sticking point.";
  renderChart($("effort-chart"), { onScrub: scrubAngle,
    xRange: chartRange(), yMax: Math.max(100, ...effortSeries.flatMap((s) => s.points.map((p) => p[1]))),
    series: effortSeries, bands, marker: state.angle,
    xLabel: ex.angleLabel, yLabel: "Effort (% of max)", yFormat: (v) => `${v.toFixed(0)}%`,
  });

  // Readouts
  $("angle-out").textContent = `${state.angle.toFixed(0)}°`;
  $("ro-torque").textContent = `${Math.max(0, r.jointTorque).toFixed(1)} Nm`;
  $("ro-arm").textContent = r.force.mag > 0 ? `${Math.abs(r.momentArm * 100).toFixed(1)} cm` : "—";
  $("ro-limb").hidden = !r.limbs.length;
  $("ro-limb").textContent = limbText(ex, r)
    + (r.grip ? ` Grip: the strap turns the handle, so the hand needs ${Math.round(r.grip.needN)} N of grip (weight ÷ (${r.grip.turn} × μ ${r.grip.mu.toFixed(2)} × ${r.grip.side.toFixed(2)} for the strap's side)), ${Math.round(r.grip.effort * 100)}% of its grip strength at this wrist angle and handle size${r.grip.sizeHeld ? " (grip strength by handle size is measured only from 4.3 to 6.3 cm; beyond that it is held at the edge value, so a thicker handle is probably harder than shown)" : ""}. The most this hand pulls here: ${r.grip.maxKg.toFixed(1)} kg, limited by the ${r.grip.limit} (wrist ${r.grip.wristMaxKg == null ? "no load at this angle" : r.grip.wristMaxKg.toFixed(1) + " kg"}, grip ${r.grip.gripMaxKg.toFixed(1)} kg).` : "");
  $("ro-effort").textContent = `${(r.effort * 100).toFixed(0)}%`;
  $("ro-effort").classList.toggle("over", r.effort > 1);
  // The wrist wrench: plates heavier than the most the hand pulls stay on the floor (an overcoming isometric).
  const over = r.effort > 1 || r.grip?.effort > 1;
  // A limb that would sink into the floor (e.g. a lying leg raise with the knees bent, low down).
  const sink = belowFloor(ex, v, r.pose) > 0.03;
  $("ro-warning").hidden = !over && !sink;
  $("ro-warning").textContent = [
    ...(sink ? [`The ${ex.segments.names?.[1]?.toLowerCase() ?? "limb"} would go through the floor here: with this set-up the movement can't start this low (the numbers are for the posture shown, not a real one).`] : []),
    ...(!over ? [] : [r.grip
      ? `Heavier than the most this hand pulls here (${r.grip.maxKg.toFixed(1)} kg, limited by the ${r.grip.limit}): the plates stay on the floor and the pull is an overcoming isometric at that limit.`
      : "Load exceeds strength at this angle — this is where the lift would fail."]),
  ].join(" ");
  renderPhase(ex);
  renderMuscles(act, cAct);
}

/**
 * The 3D overview: which muscle groups are filled in, or null for the detailed view.
 * The main muscles over the whole lift, or the one picked in the figure or the list (`state.focus`).
 */
const hasOverview = (ex) => is3d(ex) && !ex.handModel; // every 3D body; not the hands
function shownMuscles(ex, v, main) {
  if (!hasOverview(ex) || state.allMuscles) return null;
  if (ex.muscles.some((m) => m.id === state.focus)) return new Set([state.focus]);
  return mainOf(main, v);
}
/** The muscles filled in, and those the labels' places are looked for: also the main ones, so picking one doesn't move them. */
function shownAndNamed(ex, v, main) {
  const shown = shownMuscles(ex, v, main);
  return { shown, named: shown && new Set([...mainOf(main, v), ...shown]) };
}
/** The lift's main muscles, and nine of its positions from end to end. */
const mainOf = (main, v) => (curves().shown ??= new Set(mainMuscles(main.filter((_, i) => i % 4 === 0).map((s) => muscleActivation(state.exercise, v, s, s.angle)))));
const positions = (main) => Array.from({ length: 9 }, (_, i) => main[Math.round((i * (main.length - 1)) / 8)]);
/** Figures where one muscle can be picked: all but the finger and thumb close-ups. */
const canFocus = (ex) => !["finger", "pinch"].includes(ex.model);
/** Pick one muscle: alone in the overview, the others dimmed elsewhere. The same one again (or null) goes back. */
function focusMuscle(id) {
  state.focus = id && id !== state.focus ? id : null;
  if (!state.playing) render();
}
function setAllMuscles(on) {
  state.allMuscles = on;
  if (on) state.focus = null;
  try { localStorage.setItem("fcl-muscles", on ? "all" : "main"); } catch { /* storage blocked: not remembered */ }
}

/**
 * Holding muscles in the 3D figure (when the switch is on): their shapes (js/holdshapes.js), shaded by the
 * load relative to the most that muscle holds over this lift's range (no strength norms yet).
 */
function holdingPrims(list, samples) {
  if (!list?.length || !$("holding-toggle").checked) return [];
  const size = (h) => Math.abs(h.kgPerHand ?? h.kgPerSide ?? h.torque);
  return list.filter((h) => h.shape).flatMap((h) => {
    const max = Math.max(1e-9, ...samples.map((s) => size(s.holding?.find((x) => x.id === h.id) ?? { torque: 0 })));
    const rel = Math.min(1, size(h) / max);
    return holdLines(h, rel, `${h.name}, holding: ${Math.round(rel * 100)}% of its maximum in this lift`);
  });
}

/**
 * Holding (isometric) loads under the joint table: back extensors, neck, grip, shoulders, shoulder blades. Torques or kg;
 * an effort only where a rough norm exists (lower back, grip). Switched off and on with the checkbox (remembered).
 */
function renderHolding(list) {
  $("holding-switch").hidden = !list?.length;
  const show = Boolean(list?.length) && $("holding-toggle").checked;
  $("holding-rows").replaceChildren(...(!show ? [] : [
    Object.assign(document.createElement("tr"), { className: "hold-head", innerHTML: '<th colspan="4" scope="rowgroup">Holding (isometric): effort from rough norms where there are any</th>' }),
    ...list.map((h) => {
      const tr = document.createElement("tr");
      tr.title = h.capacity ? `${h.note} Effort against a rough norm: ${h.kgPerHand != null ? `${h.capacity.toFixed(0)} kg` : `${h.capacity.toFixed(0)} Nm`}.` : h.note;
      const cells = [h.name, h.kgPerHand != null ? `${h.kgPerHand.toFixed(1)} kg / hand` : h.kgPerSide != null ? `${h.kgPerSide.toFixed(1)} kg / side` : `${Math.abs(h.torque).toFixed(0)} Nm`, "—", h.effort != null ? `${Math.round(h.effort * 100)}%` : "—"];
      cells.forEach((t, i) => {
        const td = document.createElement(i ? "td" : "th");
        td.textContent = t;
        if (!i) { td.scope = "row"; td.className = "jt-hold"; }
        if (i === 1 && h.torque < -0.5 && h.negative) td.append(Object.assign(document.createElement("small"), { textContent: h.negative }));
        tr.append(td);
      });
      return tr;
    }),
  ]));
}

/**
 * Muscle bars + wger body map overlays. A null value means "not modelled". `cmp`: the compared
 * case's activations (single-joint exercises), shown as a thin bar in the comparison colour under each muscle.
 */
function renderMuscles(act, cmp = null) {
  const list = $("muscle-list"), pick = canFocus(state.exercise);
  if (list.children.length !== act.length) {
    list.replaceChildren(...act.map((m) => {
      const li = document.createElement("li");
      li.innerHTML = `<div class="m-head"><span class="m-name"></span><span class="m-role"></span><span class="m-val"></span></div><div class="bar"><span></span></div><div class="bar cmp-bar" hidden><span></span></div><p class="m-note"></p>`;
      if (pick) { // its name picks it out in the figure
        const b = Object.assign(document.createElement("button"), { type: "button", className: "m-name", title: "Pick out this muscle in the figure" });
        b.addEventListener("click", () => focusMuscle(m.id));
        li.querySelector(".m-name").replaceWith(b);
      }
      li.querySelector(".m-name").textContent = m.name;
      li.querySelector(".m-role").textContent = m.role;
      li.querySelector(".m-note").textContent = m.note;
      const src = muscleSourceLine(state.exercise, state.exercise.muscles?.find((x) => x.id === m.id), state.references);
      src.classList.add("m-src", "expert-only");
      li.append(src);
      return li;
    }));
  }
  act.forEach((m, i) => {
    const li = list.children[i];
    const c = cmp?.find((x) => x.id === m.id);
    if (pick) li.querySelector(".m-name").setAttribute("aria-pressed", String(state.focus === m.id));
    li.querySelector(".m-val").textContent = m.value == null ? "not modelled" : `${Math.round(m.value * 100)}%${c?.value != null ? ` (compared: ${Math.round(c.value * 100)}%)` : ""}`;
    li.querySelector(".bar span").style.width = `${(m.value ?? 0) * 100}%`;
    li.querySelector(".cmp-bar").hidden = c?.value == null;
    li.querySelector(".cmp-bar span").style.width = `${(c?.value ?? 0) * 100}%`;
  });
  for (const img of $("muscles-card").querySelectorAll(".bodymap .overlay")) {
    const m = act.find((x) => x.id === img.dataset.muscle);
    img.style.opacity = (0.12 + 0.88 * (m?.value ?? 0)).toFixed(3);
  }
  if (detail.length) {
    const values = regionValues(act);
    for (const d of detail) renderRegionView(d.svg, d.region, d.view, values, pickMuscle);
  }
}

// ---------- animation ----------
let last = 0;
function tick(t) {
  if (!state.playing) return;
  const dt = last ? (t - last) / 1000 : 0;
  last = t;
  if (state.exercise.model === "finger") { // edge lift: time through one lift, looping
    const { duration } = liftProfile(state.loadKg, { liftTime: state.placement?.liftTime ?? 0.6 });
    state.liftT = ((state.liftT ?? 0) + dt) % duration;
    render();
    requestAnimationFrame(tick);
    return;
  }
  const [lo, hi] = rangeFor(state.exercise, variant());
  const speed = (hi - lo) / (state.direction > 0 ? 1.4 : 2.2); // lowering slower than lifting
  state.angle += state.direction * speed * dt;
  if (state.angle >= hi) { state.angle = hi; state.direction = -1; }
  if (state.angle <= lo) { state.angle = lo; state.direction = 1; }
  $("angle").value = state.angle;
  render();
  requestAnimationFrame(tick);
}
function setPlaying(on) {
  state.playing = on;
  $("play").textContent = on ? "Pause" : state.exercise?.model === "finger" ? "Play a lift" : "Play";
  $("play").setAttribute("aria-pressed", on);
  last = 0;
  if (on) requestAnimationFrame(tick);
  else render();
}

// ---------- wiring ----------
function bind() {
  $("exercise").addEventListener("change", (e) => { setExercise(e.target.value); writeHash(); render(); });
  // Body model: the same exercise, variant, load and set-up with the other body's data (strength and body mass reset to its defaults).
  $("sex").addEventListener("change", (e) => {
    // Typical proportions follow the body (the men's ↔ the women's medians); your own stay, on the new body's masses.
    const typical = typicalProportions();
    state.sex = e.target.value;
    setProportions(typical ? typicalOf() : state.proportions);
    writeHash();
    setExercise(state.exercise.id, readHash());
    render();
  });
  $("variant").addEventListener("change", (e) => { setVariant(e.target.value); writeHash(); render(); });
  $("compare").addEventListener("change", (e) => { state.compareId = e.target.value; writeHash(); render(); });
  $("load").addEventListener("input", (e) => { state.loadKg = +e.target.value; $("load-out").textContent = `${state.loadKg} kg`; writeHash(); renderSoon(); });
  $("bodymass").addEventListener("input", (e) => { state.bodyMassKg = +e.target.value; $("bodymass-out").textContent = `${state.bodyMassKg} kg`; renderSoon(); });
  $("strength").addEventListener("input", (e) => {
    if (pctStrength(state.exercise)) { state.strengthPct = +e.target.value; $("strength-out").textContent = `${state.strengthPct}%`; }
    else { state.peakTorqueNm = +e.target.value; $("strength-out").textContent = `${state.peakTorqueNm} Nm`; }
    renderSoon();
  });
  $("angle").addEventListener("input", (e) => { setPlaying(false); state.angle = +e.target.value; render(); });
  $("play").addEventListener("click", () => setPlaying(!state.playing));
  $("zoom-toggle").addEventListener("click", () => { setZoom(!state.zoom); render(); });
  for (const axis of ["x", "y"]) {
    $(`pulley-${axis}`).addEventListener("input", (e) => { if (!state.pulley) return; state.pulley[axis] = +e.target.value; writeHash(); renderSoon(); });
  }
  $("pulley-reset").addEventListener("click", () => {
    // Only the pulley (or band anchor): keep the load and any placement the user set.
    state.pulley = { ...variant().load.pulley };
    $("pulley-x").value = state.pulley.x;
    $("pulley-y").value = state.pulley.y;
    writeHash();
    render();
  });
  // Display menu (theme, muscle colours, layout): opens below its button; a click outside or Escape closes it.
  const displayBtn = $("display-open"), displayMenu = $("display-menu");
  const setDisplay = (open) => { displayMenu.hidden = !open; displayBtn.setAttribute("aria-expanded", String(open)); };
  displayBtn.addEventListener("click", () => setDisplay(displayMenu.hidden));
  document.addEventListener("click", (e) => { if (!displayMenu.hidden && !e.target.closest(".display")) setDisplay(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !displayMenu.hidden) { setDisplay(false); displayBtn.focus(); } });
  // Theme: Auto follows the system; Light/Dark override it (remembered in this browser if allowed).
  const themeButtons = [...document.querySelectorAll("[data-theme-set]")];
  const showTheme = () => { const t = document.documentElement.dataset.theme ?? "auto"; for (const b of themeButtons) b.setAttribute("aria-pressed", String(b.dataset.themeSet === t)); };
  for (const b of themeButtons) b.addEventListener("click", () => {
    const t = b.dataset.themeSet;
    if (t === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
    try { if (t === "auto") localStorage.removeItem("theme"); else localStorage.setItem("theme", t); } catch (e) { /* storage blocked: the choice lasts for this page */ }
    showTheme();
  });
  showTheme();
  // Muscle colours: the standard grey-to-red scale or a blue one for red-green colour blindness.
  const colourButtons = [...document.querySelectorAll("[data-colours-set]")];
  const showColours = () => { const c = document.documentElement.dataset.colours ?? "standard"; for (const b of colourButtons) b.setAttribute("aria-pressed", String(b.dataset.coloursSet === c)); };
  for (const b of colourButtons) b.addEventListener("click", () => {
    const c = b.dataset.coloursSet;
    if (c === "standard") delete document.documentElement.dataset.colours; else document.documentElement.dataset.colours = c;
    try { if (c === "standard") localStorage.removeItem("colours"); else localStorage.setItem("colours", c); } catch (e) { /* storage blocked: the choice lasts for this page */ }
    showColours();
  });
  showColours();
  // Basic / Expert: expert mode shows the curated numbers and their papers in place (beside the
  // strength slider, as dots on the strength curve, under each muscle) and the "Sources and numbers" card.
  const modeButtons = [...document.querySelectorAll("[data-mode-set]")];
  const showMode = () => { const m = document.documentElement.dataset.mode ?? "basic"; for (const b of modeButtons) b.setAttribute("aria-pressed", String(b.dataset.modeSet === m)); };
  for (const b of modeButtons) b.addEventListener("click", () => {
    const m = b.dataset.modeSet;
    if (m === "basic") delete document.documentElement.dataset.mode; else document.documentElement.dataset.mode = m;
    try { if (m === "basic") localStorage.removeItem("mode"); else localStorage.setItem("mode", m); } catch (e) { /* storage blocked */ }
    showMode();
    // Switching to expert opens the full card at the bottom too (the numbers also appear in place).
    if (m === "expert") { chosen.numbers = false; applyFold($("numbers-card")); }
  });
  showMode();
  for (const b of document.querySelectorAll("[data-edge-view]")) b.addEventListener("click", () => { state.edgeView = b.dataset.edgeView; render(); });
// Info buttons: the explanation floats next to the button on hover or keyboard focus; a tap
  // (touch screens) pins it open until the next tap anywhere.
  // Keep an open explanation inside the screen: it is centred on its button, which near an edge
  // (phones) would put part of it off-screen.
  const fitTip = (b) => {
    const tip = b?.nextElementSibling;
    if (!tip?.classList.contains("info-text")) return;
    tip.style.marginLeft = "0px";
    const r = tip.getBoundingClientRect(), pad = 8, W = document.documentElement.clientWidth;
    if (!r.width) return; // not shown (yet)
    const dx = r.left < pad ? pad - r.left : r.right > W - pad ? W - pad - r.right : 0;
    tip.style.marginLeft = `${Math.round(dx)}px`;
  };
  for (const ev of ["pointerover", "focusin"]) document.addEventListener(ev, (e) => { const b = e.target.closest?.(".info-btn"); if (b) fitTip(b); });
  // Delegated, so buttons built later (the set-up sliders' ⓘ) work too.
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.(".info-btn");
    const wasOpen = b?.getAttribute("aria-expanded") === "true";
    for (const o of document.querySelectorAll(".info-btn")) o.setAttribute("aria-expanded", "false");
    if (!b) return;
    e.preventDefault(); // inside a <label>: don't move focus to the slider
    b.setAttribute("aria-expanded", String(!wasOpen));
    fitTip(b);
  });
  // Floating control bar: appears once the main slider has scrolled off the top of the screen.
  $("dock-angle").addEventListener("input", (e) => { $("angle").value = e.target.value; $("angle").dispatchEvent(new Event("input")); });
  $("dock-play").addEventListener("click", () => $("play").click());
  new IntersectionObserver(([e]) => {
    $("dock").hidden = e.isIntersecting || e.boundingClientRect.top > 0;
    document.body.classList.toggle("dock-on", !$("dock").hidden);
  }).observe(document.querySelector(".angle-row"));

  // Foldable sections: open on wide screens, folded on narrow ones (or with the stacked layout);
  // a choice made here is kept while the page is open.
  const narrow = () => document.documentElement.dataset.layout === "stacked" || (document.documentElement.dataset.layout !== "side" && matchMedia("(max-width: 899px)").matches);
  const folds = [...document.querySelectorAll("[data-fold]")];
  const chosen = {};
  for (const box of folds) {
    let head = box.querySelector(":scope > h3, :scope > h4");
    if (!head) {
      head = Object.assign(document.createElement("h4"), { textContent: box.dataset.foldLabel ?? "" });
      box.prepend(head);
    }
    head.classList.add("fold-head");
    const btn = Object.assign(document.createElement("button"), { type: "button", className: "fold-toggle" });
    btn.append(...head.childNodes);
    head.append(btn);
    btn.addEventListener("click", () => { chosen[box.dataset.fold] = !box.classList.contains("folded"); applyFold(box); });
  }
  const applyFold = (box) => {
    // In expert mode the "Sources and numbers" card starts open, on narrow screens too.
    const shut = chosen[box.dataset.fold] ?? (box.dataset.fold === "numbers" && document.documentElement.dataset.mode === "expert" ? false : narrow());
    box.classList.toggle("folded", shut);
    box.querySelector(".fold-toggle").setAttribute("aria-expanded", String(!shut));
  };
  const applyFolds = () => folds.forEach(applyFold);
  applyFolds();
  matchMedia("(max-width: 899px)").addEventListener("change", applyFolds);

  // Layout: Auto (figure beside the curves on wide screens), side by side, or stacked.
  const layoutButtons = [...document.querySelectorAll("[data-layout-set]")];
  const showLayout = () => { const l = document.documentElement.dataset.layout ?? "auto"; for (const b of layoutButtons) b.setAttribute("aria-pressed", String(b.dataset.layoutSet === l)); };
  for (const b of layoutButtons) b.addEventListener("click", () => {
    const l = b.dataset.layoutSet;
    if (l === "auto") delete document.documentElement.dataset.layout; else document.documentElement.dataset.layout = l;
    try { if (l === "auto") localStorage.removeItem("layout"); else localStorage.setItem("layout", l); } catch (e) { /* storage blocked */ }
    showLayout(); applyFolds(); render();
  });
  showLayout();
  $("hand-reset").addEventListener("click", () => { setHand(undefined); writeHash(); render(); });
  $("placement-reset").addEventListener("click", () => { setPlacement(variant()); writeHash(); render(); });
  // Holding muscles on or off; remembered per browser (falls back to on).
  try { $("holding-toggle").checked = localStorage.getItem("fcl-holding") !== "off"; } catch {}
  $("holding-toggle").addEventListener("change", () => {
    try { localStorage.setItem("fcl-holding", $("holding-toggle").checked ? "on" : "off"); } catch {}
    render();
  });
  try { state.allMuscles = localStorage.getItem("fcl-muscles") === "all"; } catch { /* storage blocked: the main muscles */ }
  for (const b of $("detail-buttons").children) b.addEventListener("click", () => { setAllMuscles(b.dataset.detail === "all"); state.focus = null; render(); });
  for (const b of $("view-buttons").querySelectorAll("button")) {
    b.addEventListener("click", () => {
      if (b.dataset.cam === "flat") state.chain3d = false;
      else { state.cam = { ...CAMERAS[b.dataset.cam] }; state.chain3d = true; }
      state.camName = b.dataset.cam === "flat" ? "2d" : b.dataset.cam;
      writeHash();
      if (has3dSwitch(state.exercise)) {
        syncViewButtons(state.exercise);
        if (isChain(state.exercise) || state.exercise.trunk3d) {
          setZoom(!state.chain3d && (state.exercise.defaults.zoom ?? false));
          $("figure-title").textContent = isTrunk3d(state.exercise) ? TRUNK_TITLE : viewTitle(state.exercise, variant(), is3d(state.exercise));
        }
      }
      render();
    });
  }
  // Drag to turn the 3D view (horizontal drags only on touch, so the page still scrolls). Zoomed in:
  // Shift-drag or the middle button moves the view. Pinch or Ctrl + scroll to zoom, about the pointer.
  const fig = $("figure"), redraw = () => { if (!state.playing) render(); };
  const live3d = () => fig.classList.contains("draggable");
  let drag = null, pinch = null, moved = 0; // moved: px since the press, so a turn isn't taken for a tap
  const pointers = new Map();
  fig.addEventListener("pointerdown", (e) => {
    if (!live3d()) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = pointers.size > 1 ? Infinity : 0;
    try { fig.setPointerCapture(e.pointerId); } catch { /* not a live pointer (synthetic) */ }
    if (pointers.size === 2) {
      // Two fingers: pinch to zoom, move both to pan; the turn stops.
      drag = null;
      const [a, b] = [...pointers.values()];
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return;
    }
    const pan = zoom3d.k > 1 && (e.shiftKey || e.button === 1);
    drag = { x: e.clientX, y: e.clientY, cam: { ...state.cam }, pan };
    if (!pan && lastFrame3d) turning3d = { w: lastFrame3d.x1 - lastFrame3d.x0, h: lastFrame3d.y1 - lastFrame3d.y0 };
    if (pan) e.preventDefault();
  });
  fig.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      const r = fig.getBoundingClientRect();
      pan3d((x - pinch.x) / r.width, (y - pinch.y) / r.height);
      const { fx, fy } = viewFraction(fig, x, y);
      if (pinch.d > 0 && d > 0) zoom3dTo(zoom3d.k * (d / pinch.d), fx, fy);
      pinch = { d, x, y };
      redraw();
      return;
    }
    if (!drag) return;
    moved = Math.max(moved, Math.hypot(e.clientX - drag.x, e.clientY - drag.y));
    if (moved < 4) return; // a tap's tremble
    if (drag.pan) {
      const r = fig.getBoundingClientRect();
      pan3d((e.clientX - drag.x) / r.width, (e.clientY - drag.y) / r.height);
      drag.x = e.clientX; drag.y = e.clientY;
    } else {
      state.cam.yaw = drag.cam.yaw - (e.clientX - drag.x) * 0.5;
      state.cam.pitch = Math.max(-10, Math.min(90, drag.cam.pitch + (e.clientY - drag.y) * 0.5));
    }
    redraw();
  });
  const end = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (!pointers.size) {
      drag = null;
      if (turning3d) { turning3d = null; redraw(); } // refit to the new view
    }
  };
  // A tap on a muscle or its label picks it out; a tap beside the muscles goes back. In a figure that turns, on
  // release and not on click: the redraw after a press replaces the shape under the pointer, so no click follows.
  const pick = (e) => {
    if (!canFocus(state.exercise)) return;
    const id = muscleAt(fig, e.clientX, e.clientY, e.pointerType === "touch");
    if (id || state.focus) focusMuscle(id);
  };
  fig.addEventListener("pointerup", (e) => {
    const tap = live3d() && pointers.size === 1 && moved < 4 && e.button === 0;
    if (tap) pick(e); // before `end`, which may redraw
    end(e);
  });
  fig.addEventListener("click", (e) => { if (!live3d()) pick(e); });
  fig.addEventListener("pointercancel", end);
  fig.addEventListener("wheel", (e) => {
    // Ctrl/⌘ + wheel (also what a trackpad pinch sends): a plain wheel still scrolls the page.
    if (!live3d() || !(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const { fx, fy } = viewFraction(fig, e.clientX, e.clientY);
    zoom3dTo(zoom3d.k * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015)), fx, fy);
    redraw();
  }, { passive: false });
  // Safari on a Mac sends a trackpad pinch as gesture events (other browsers: Ctrl + wheel, above).
  let gesture = null;
  fig.addEventListener("gesturestart", (e) => { if (!live3d()) return; e.preventDefault(); gesture = { k: zoom3d.k, ...viewFraction(fig, e.clientX, e.clientY) }; });
  fig.addEventListener("gesturechange", (e) => {
    if (!gesture) return;
    e.preventDefault();
    zoom3dTo(gesture.k * e.scale, gesture.fx, gesture.fy);
    gesture = { ...gesture, k: zoom3d.k / e.scale, ...viewFraction(fig, e.clientX, e.clientY) };
    redraw();
  });
  fig.addEventListener("gestureend", () => { gesture = null; });
  $("zoom3d-in").addEventListener("click", () => { zoom3dTo(zoom3d.k * 1.5); redraw(); });
  $("zoom3d-out").addEventListener("click", () => { zoom3dTo(zoom3d.k / 1.5); redraw(); });
  $("zoom3d-fit").addEventListener("click", () => { zoom3dTo(1); redraw(); });
}

// ---------- 3D zoom ----------
// On top of each 3D figure's own frame (the whole movement, or the hip view's box): `k` times
// closer, the view's top-left corner a fraction (ox, oy) across and down that frame. Kept as
// fractions, so turning the camera keeps the zoom; reset when the exercise changes.
const zoom3d = { k: 1, ox: 0, oy: 0 };
const ZOOM3D_MAX = 8;
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
// While the figure is being turned, its frame keeps the size it had when the drag began (only
// re-centred on the scene), so turning never rescales it; letting go refits it to the new view.
// `fade` (in the scene's units, the bounds' margin): the figure fades out over the outer part of
// that margin instead of being cut at the frame, for scenes framed on part of what they draw (the
// hand models' forearm muscles).
let lastFrame3d = null, turning3d = null;
// `scenes`: gives the scenes of the lift's other positions, for the labels' places.
function draw3d(svg, prims, cam, V0, fade = 0, scenes = null) {
  let V = V0;
  if (turning3d) {
    const cx = (V0.x0 + V0.x1) / 2, cy = (V0.y0 + V0.y1) / 2;
    V = { x0: cx - turning3d.w / 2, x1: cx + turning3d.w / 2, y0: cy - turning3d.h / 2, y1: cy + turning3d.h / 2 };
  }
  lastFrame3d = V;
  const w = V.x1 - V.x0, h = V.y1 - V.y0, { k, ox, oy } = zoom3d;
  const x0 = V.x0 + ox * w, y1 = V.y1 - oy * h;
  const view = k === 1 ? V : { x0, x1: x0 + w / k, y0: y1 - h / k, y1 };
  renderView3d(svg, prims, cam, view);
  svg.sweep = { scenes, cam: { ...cam }, V: view };
  if (fade > 0) fadeEdges(svg, (fade * svg.viewBox.baseVal.width * k) / w);
  $("zoom3d-in").disabled = k >= ZOOM3D_MAX - 1e-9;
  $("zoom3d-out").disabled = $("zoom3d-fit").disabled = k === 1;
}
/** Fade a figure out towards its frame over `m` viewBox units: a mask of a blurred, inset white rectangle. */
function fadeEdges(svg, m) {
  const NS = "http://www.w3.org/2000/svg", vb = svg.viewBox.baseVal;
  const mk = (name, attrs, parent) => { const n = document.createElementNS(NS, name); for (const a in attrs) n.setAttribute(a, attrs[a]); parent?.appendChild(n); return n; };
  const defs = mk("defs", {}), id = `fade3d-${svg.id}`;
  const f = mk("filter", { id: `${id}-blur`, x: "-50%", y: "-50%", width: "200%", height: "200%" }, defs);
  mk("feGaussianBlur", { stdDeviation: (m / 4).toFixed(2) }, f);
  const mask = mk("mask", { id, maskUnits: "userSpaceOnUse", x: vb.x, y: vb.y, width: vb.width, height: vb.height }, defs);
  mk("rect", { x: vb.x + m / 2, y: vb.y + m / 2, width: Math.max(0, vb.width - m), height: Math.max(0, vb.height - m), fill: "white", filter: `url(#${id}-blur)` }, mask);
  const g = mk("g", { mask: `url(#${id})` });
  g.append(...[...svg.childNodes].filter((n) => !n.matches?.("text, .label-leader"))); // the labels stay readable at the edge
  svg.prepend(defs, g);
}
/** Zoom to `k`, keeping the point at (fx, fy) (fractions across and down the current view) in place. */
function zoom3dTo(k, fx = 0.5, fy = 0.5) {
  const k1 = clamp(k, 1, ZOOM3D_MAX);
  const ux = zoom3d.ox + fx / zoom3d.k, uy = zoom3d.oy + fy / zoom3d.k;
  Object.assign(zoom3d, { k: k1 < 1.02 ? 1 : k1, ox: clamp(ux - fx / k1, 0, 1 - 1 / k1), oy: clamp(uy - fy / k1, 0, 1 - 1 / k1) });
  if (zoom3d.k === 1) Object.assign(zoom3d, { ox: 0, oy: 0 });
}
/** Move the zoomed view by (dx, dy), fractions of the current view (positive: the figure moves right / down). */
function pan3d(dx, dy) {
  zoom3d.ox = clamp(zoom3d.ox - dx / zoom3d.k, 0, 1 - 1 / zoom3d.k);
  zoom3d.oy = clamp(zoom3d.oy - dy / zoom3d.k, 0, 1 - 1 / zoom3d.k);
}
/** A screen point as fractions across and down the figure's current view. */
function viewFraction(svg, clientX, clientY) {
  const vb = svg.viewBox.baseVal, m = svg.getScreenCTM();
  if (!vb?.width || !m) return { fx: 0.5, fy: 0.5 };
  const p = new DOMPoint(clientX, clientY).matrixTransform(m.inverse());
  return { fx: clamp((p.x - vb.x) / vb.width, 0, 1), fy: clamp((p.y - vb.y) / vb.height, 0, 1) };
}

// ---------- references ----------
/** All `source` strings in an exercise (or any JSON value), for matching against references. */
function sourcesOf(o, out = []) {
  if (Array.isArray(o)) o.forEach((x) => sourcesOf(x, out));
  else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) (k === "source" || /Source$/.test(k)) && typeof v === "string" ? out.push(v) : sourcesOf(v, out);
  return out;
}
const usesRef = (ex, ref) => sourcesOf(ex).some((s) => s.includes(ref.match));

/** One reference as a list item: citation (with link), what it's used for, and optionally where. Text only. */
function refItem(ref, usedIn) {
  const li = document.createElement("li");
  li.append(ref.citation);
  if (ref.url) {
    li.append(" ");
    li.append(Object.assign(document.createElement("a"), { href: ref.url, target: "_blank", rel: "noopener", textContent: ref.url.replace("https://doi.org/", "doi:") }));
  }
  if (sexTag(ref)) li.append(" ", Object.assign(document.createElement("span"), { className: "sex-tag", textContent: sexTag(ref) }));
  li.append(Object.assign(document.createElement("small"), { textContent: ref.usedFor + (usedIn ? ` Used in: ${usedIn}.` : "") }));
  if (ref.sample) li.append(Object.assign(document.createElement("small"), { textContent: sampleText(ref) }));
  return li;
}

function renderReferences() {
  const R = state.references;
  if (!R) return;
  const ex = state.exercise;
  const mine = R.references.filter((r) => usesRef(ex, r) || (ex.model === "multi" && r.key === "de Leva 1996"));
  $("ref-current").replaceChildren(...(mine.length ? mine.map((r) => refItem(r)) : [Object.assign(document.createElement("li"), { textContent: "No published source for this exercise's numbers yet: they are estimates." })]));
  if ($("ref-all").childElementCount) return; // the full list doesn't change with the exercise
  $("ref-count").textContent = R.references.length;
  const groups = [...new Set(R.references.map((r) => r.group))];
  const names = (r) => Object.values(state.catalog).filter((e) => usesRef(e, r)).map((e) => e.name).join(", ");
  $("ref-all").replaceChildren(
    ...groups.flatMap((g) => [Object.assign(document.createElement("h4"), { textContent: g }),
      Object.assign(document.createElement("ul"), { className: "ref-list" })]),
    Object.assign(document.createElement("h4"), { textContent: "Resources" }),
    Object.assign(document.createElement("ul"), { className: "ref-list" }));
  const lists = $("ref-all").querySelectorAll("ul");
  groups.forEach((g, i) => lists[i].append(...R.references.filter((r) => r.group === g).map((r) => refItem(r, r.key === "de Leva 1996" ? "all multi-joint lifts and limb weights" : names(r)))));
  lists[groups.length].append(...R.resources.map((x) => {
    const li = document.createElement("li");
    li.append(Object.assign(document.createElement("a"), { href: x.url, target: "_blank", rel: "noopener", textContent: x.name }), x.licence ? ` (${x.licence})` : "");
    li.append(Object.assign(document.createElement("small"), { textContent: x.usedFor }));
    return li;
  }));
}

/** The intro video: shown once on the first visit, then from the header button. */
function setupIntro() {
  const dlg = $("intro"), video = $("intro-video");
  if (!dlg?.showModal) return; // very old browsers: no dialog, no intro
  // Opened by a click: with sound. By itself on the first visit: silent, as browsers require.
  const open = (sound) => {
    if (!dlg.open) dlg.showModal();
    video.muted = !sound;
    video.play().catch(() => { /* autoplay refused: the play button is there */ });
  };
  const close = () => dlg.open && dlg.close();
  dlg.addEventListener("close", () => {
    video.pause();
    try { localStorage.setItem("introSeen", "1"); } catch (e) { /* storage blocked: it may show again */ }
  });
  for (const b of dlg.querySelectorAll("[data-intro-close]")) b.addEventListener("click", close);
  dlg.addEventListener("click", (e) => { if (e.target === dlg) close(); }); // a click on the backdrop
  $("intro-open").addEventListener("click", () => open(true));
  let seen = false;
  try { seen = localStorage.getItem("introSeen") === "1"; } catch (e) { seen = true; /* can't remember it: don't nag */ }
  if (new URLSearchParams(location.search).has("nointro")) seen = true; // e.g. an embedded page or a screenshot
  if (!seen && !navigator.webdriver) open(false);
}

async function init() {
  const h = readHash();
  const [all, body, refs] = await Promise.all([Promise.all(EXERCISES.map(loadExercise)), fetch("data/body.json").then((r) => r.json()),
    fetch("data/references.json").then((r) => r.json()).catch(() => null)]);
  state.baseBody = body;
  state.sex = h.sex; // before the proportions: a female link starts from the women's typical ones
  buildProportions(h);
  state.references = refs;
  for (const ex of all) state.catalog[ex.id] = ex;
  const sel = $("exercise");
  sel.replaceChildren();
  for (const [label, models, core] of [["One moving joint", [undefined]], ["Core", [undefined, "multi"], true], ["Several joints", ["multi"]], ["Grip", ["finger", "pinch"]]]) {
    const group = document.createElement("optgroup");
    group.label = label;
    for (const ex of all.filter((x) => models.includes(x.model) && (x.group === "core") === !!core)) group.append(new Option(ex.wip ? `${ex.name} (work in progress)` : ex.name, ex.id));
    sel.append(group);
  }
  setExercise(EXERCISES.includes(h.ex) ? h.ex : EXERCISES[0], h);
  bind();
  setupIntro();
  addEventListener("resize", () => { if (!state.playing) render(); });
  // A pasted or clicked link with a new #… (no reload): apply it. Our own writeHash uses
  // history.replaceState, which doesn't fire this event.
  addEventListener("hashchange", () => {
    const next = readHash();
    setExercise(EXERCISES.includes(next.ex) ? next.ex : EXERCISES[0], next);
    render();
  });
  render();
}

init();
