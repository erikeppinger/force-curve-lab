// Fits the hip muscles of the Rajagopal et al. 2016 model to measured hip strength. Per muscle
// group, two numbers: its max isometric force (× factor, 0.5–2) and its tendon slack length
// (+ delta × the muscle's optimal fibre length, −0.3 to 0.3; a longer tendon leaves the fibres
// shorter, so the muscle loses force sooner as it shortens). The model's own strength (Σ force at
// full activation × moment arm) should reproduce the measured shapes of abduction and adduction
// strength vs abduction angle and vs hip bend, and the adduction / abduction ratio. Both numbers
// are pulled towards the model's own values. Forces at each posture come from OpenSim
// (tools/opensim_lts_sweep.py, interpolated in delta); moment arms from js/hipmodel.js, as in the app.
//
//   node tools/hip-fit.mjs lts-sweep.json            → data/opensim/hip-calibration.json
//   node tools/hip-fit.mjs lts-sweep.json --female   → data/opensim/hip-calibration-female.json
//
// --female fits the average female model (Stansfield & Kainz 2026, CC BY-NC 4.0: non-commercial
// use only; geometry in data/opensim/hip-muscles-female.json, sweep run on its .osim). The shape
// targets are the same: Neumann et al. 1988 found no sex × angle interaction in 20 men and 20
// women, the other shape data are from men or mixed groups. The adduction / abduction ratio
// at neutral is the women's (about 1.1).
//
// Then export the calibrated model's force grids (tools/opensim_export.py --calibration) and merge
// them with tools/hip-force.mjs.
import { readFileSync, writeFileSync } from "node:fs";
import { momentArm } from "../js/hipmodel.js";

const FEMALE = process.argv.includes("--female");
const suffix = FEMALE ? "-female" : "";
const geo = JSON.parse(readFileSync(new URL(`../data/opensim/hip-muscles${suffix}.json`, import.meta.url)));
const sweepFile = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!sweepFile) { console.error("usage: node tools/hip-fit.mjs lts-sweep.json [--female]"); process.exit(1); }
const sweep = JSON.parse(readFileSync(sweepFile, "utf8"));
const postureIndex = (flex, add, knee) => {
  const i = sweep.postures.findIndex(([f, a, k]) => f === flex && a === add && k === knee);
  if (i < 0) throw new Error(`posture ${flex}/${add}/${knee} not in the sweep`);
  return i;
};
/** Active force ÷ max force of muscle `id` at a swept posture, tendon slack changed by `d`. */
const active = (id, p, d) => {
  const ds = sweep.deltas, t = sweep.active[id];
  const v = Math.min(ds.at(-1), Math.max(ds[0], d));
  let i = 0;
  while (i < ds.length - 2 && v > ds[i + 1]) i++;
  const u = (v - ds[i]) / (ds[i + 1] - ds[i]);
  return (1 - u) * t[i][p] + u * t[i + 1][p];
};

// Muscle groups that share one factor (every muscle in the model belongs to one).
const GROUPS = {
  "gluteus medius": ["glmed1", "glmed2", "glmed3"],
  "gluteus minimus": ["glmin1", "glmin2", "glmin3"],
  tfl: ["tfl"],
  piriformis: ["piri"],
  "gluteus maximus, upper": ["glmax1", "glmax2"],
  "gluteus maximus, lower": ["glmax3"],
  "adductor longus and brevis": ["addlong", "addbrev"],
  "adductor magnus": ["addmagProx", "addmagMid", "addmagDist", "addmagIsch"],
  gracilis: ["grac"],
  hamstrings: ["semimem", "semiten", "bflh"],
  "rectus femoris and sartorius": ["recfem", "sart"],
  iliopsoas: ["iliacus", "psoas"],
};
const ids = geo.muscles.map((m) => m.id);
const groupOf = Object.fromEntries(Object.entries(GROUPS).flatMap(([g, ms]) => ms.map((m) => [m, g])));
const missing = ids.filter((id) => !groupOf[id]);
if (missing.length) throw new Error(`muscles without a group: ${missing}`);
const names = Object.keys(GROUPS);

/** Model strength (N·m) in one direction (+1 abduction, −1 adduction) at hip bend `flex`, abduction `abd`. */
function strength(par, dir, flex, abd, kneeBent) {
  const hip = { flexion: flex, adduction: -abd, rotation: 0 };
  const p = postureIndex(flex, -abd, kneeBent ? 90 : 0);
  return geo.muscles.reduce((s, m) => {
    const g = groupOf[m.id];
    const F = m.fmax * par.factor[g] * active(m.id, p, par.delta[g]);
    return s + Math.max(0, -dir * F * momentArm(m, hip, "adduction", geo.wraps));
  }, 0);
}

// Targets: ratio of the model's strength at posture a to posture b, with the measured value.
// knee: bent (true) where the hip is bent in the measurement (lying with the hips flexed, knees bent).
const ABD = 1, ADD = -1;
const T = (label, dir, a, b, value, w, source) => ({ label, dir, a, b, value, w, source });
const at = (flex, abd, knee = flex >= 45) => ({ flex, abd, knee });
const NEU = "Neumann et al. 1988 (supine, 40 adults)", WEL = "Welsh et al. 2020 (side-lying, 12 men)";
const CHEN = "Chen & Franklin 2025 (Fig. 6)", TAY = "Taylor et al. 2026 (supine, 24 youth soccer players)";
const targets = [
  ...[[-10, 1 / 0.84], [10, 0.71 / 0.84], [20, 0.59 / 0.84], [30, 0.47 / 0.84], [40, 0.36 / 0.84]].map(([x, v]) => T(`abduction at ${x}° / 0°`, ABD, at(0, x), at(0, 0), v, 1, NEU)),
  ...[[10, 130 / 151], [20, 111 / 151]].map(([x, v]) => T(`abduction at ${x}° / 0°`, ABD, at(0, x), at(0, 0), v, 1, WEL)),
  T("abduction, hip bent 45° / straight", ABD, at(45, 0), at(0, 0), 1, 1, CHEN),
  T("abduction, hip bent 60° / straight", ABD, at(60, 0), at(0, 0), 1.04, 1, TAY),
  T("abduction, hip bent 90° / straight", ABD, at(90, 0), at(0, 0), 0.93, 1, TAY),
  ...[[-15, 0.62], [0, 0.72], [15, 0.88], [40, 1]].map(([x, v]) => T(`adduction at ${x}° / 25°`, ADD, at(0, x), at(0, 25), v, 1, CHEN)),
  ...[[10, 247 / 228], [20, 246 / 228]].map(([x, v]) => T(`adduction at ${x}° / 0°`, ADD, at(0, x), at(0, 0), v, 1, WEL)),
  T("adduction, hip bent 45° / straight", ADD, at(45, 0), at(0, 0), 0.6, 1, CHEN),
  T("adduction, hip bent 60° / straight", ADD, at(60, 0), at(0, 0), 0.6 * (419 / 386), 1, TAY),
  T("adduction, hip bent 90° / straight", ADD, at(90, 0), at(0, 0), 0.6 * (348 / 386), 1, TAY),
  // Adduction vs abduction at neutral, hip straight: 0.94–1.02 lying on the back, 1.16–1.22 on the
  // side (Thorborg et al. 2010), 1.0 (Alvarenga et al. 2019), 1.49 (Welsh et al. 2020): about 1.2.
  // Women: 124 / 114 = 1.09 (Danneskiold-Samsøe et al. 2009, women 20–29), 1.0 (Alvarenga et al.
  // 2019, 52 women): about 1.1.
  FEMALE
    ? { label: "adduction / abduction at 0°", ratio: true, value: 1.1, w: 1, source: "Danneskiold-Samsøe et al. 2009 (women), Alvarenga et al. 2019 (women)" }
    : { label: "adduction / abduction at 0°", ratio: true, value: 1.2, w: 1, source: "Thorborg et al. 2010, Alvarenga et al. 2019, Welsh et al. 2020" },
];

const value = (scale, t) => (t.ratio
  ? strength(scale, ADD, 0, 0, false) / strength(scale, ABD, 0, 0, false)
  : strength(scale, t.dir, t.a.flex, t.a.abd, t.a.knee) / strength(scale, t.dir, t.b.flex, t.b.abd, t.b.knee));
// Pull towards the model's own values: a force factor of 2 costs as much as missing a target by
// 25%, a tendon change of 0.1 × the fibre length as much as a 10% miss.
const LAMBDA_F = 0.1, LAMBDA_D = 1;
const NG = names.length, LO = Math.log(0.5), HI = Math.log(2), DMAX = 0.3;
const toScale = (x) => ({ factor: Object.fromEntries(names.map((g, i) => [g, Math.exp(x[i])])), delta: Object.fromEntries(names.map((g, i) => [g, x[NG + i]])) });
const residuals = (x) => {
  const s = toScale(x);
  return [...targets.map((t) => t.w * Math.log(value(s, t) / t.value)), ...x.map((v, i) => Math.sqrt(i < NG ? LAMBDA_F : LAMBDA_D) * v)];
};
const cost = (x) => residuals(x).reduce((a, r) => a + r * r, 0);

// Levenberg–Marquardt with a numeric Jacobian, factors projected onto [0.5, 2].
function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
let x = [...names, ...names].map(() => 0), mu = 1e-2, c0 = cost(x);
const start = c0;
for (let it = 0; it < 200; it++) {
  const r = residuals(x), h = 1e-5;
  const J = r.map(() => names.map(() => 0));
  x.forEach((_, j) => { const xp = [...x]; xp[j] += h; residuals(xp).forEach((v, i) => { J[i][j] = (v - r[i]) / h; }); });
  const JTJ = x.map((_p, p) => x.map((_q, q) => J.reduce((s, row) => s + row[p] * row[q], 0) + (p === q ? mu : 0)));
  const g = x.map((_, p) => -J.reduce((s, row, i) => s + row[p] * r[i], 0));
  const step = solve(JTJ, g);
  const xn = x.map((v, i) => (i < NG ? Math.min(HI, Math.max(LO, v + step[i])) : Math.min(DMAX, Math.max(-DMAX, v + step[i]))));
  const cn = cost(xn);
  if (cn < c0) { const done = c0 - cn < 1e-10; x = xn; c0 = cn; mu /= 3; if (done) break; } else mu *= 4;
  if (mu > 1e8) break;
}

const one = toScale(x.map(() => 0)), fit = toScale(x);
const round = (v, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
const rows = targets.map((t) => ({ target: t.label, measured: round(t.value), opensim: round(value(one, t)), fitted: round(value(fit, t)), source: t.source }));
console.table(rows);
console.table(names.map((g) => ({ group: g, force: round(fit.factor[g]), tendon: round(fit.delta[g]) })));
console.log("cost", start.toFixed(4), "→", c0.toFixed(4));

const MALE_NOTE = "Hip muscles of the Rajagopal et al. 2016 model (with Uhlrich et al. 2022's gluteal paths), fitted by tools/hip-fit.mjs to measured hip strength. Per muscle group: `force` multiplies the max isometric force (0.5–2), `tendon` lengthens (+) or shortens (−) the tendon slack length by that fraction of the muscle's optimal fibre length (−0.3 to 0.3). Fitted so that the model's own strength (Σ force at full activation × moment arm, OpenSim's force–length) reproduces the measured shapes of hip abduction and adduction strength vs abduction angle (hip straight) and vs hip bend (at neutral), and the adduction/abduction ratio at neutral; both numbers are pulled towards the model's own values. A fit, not a measurement: it also absorbs what the model lacks (the deep external rotators, the pectineus) and errors in its moment arms. Postures with the hip bent 45° or more use the knee bent 90°. The app's strength curves stay the measured ones; the calibration changes how the work is shared between muscles.";
const FEMALE_NOTE = "Hip muscles of the average female model (Stansfield & Kainz 2026: the Rajagopal / Lai / Uhlrich model with pelvis, femur and hip muscle paths averaged from the MRI of 25 women), fitted by tools/hip-fit.mjs as the male model (see data/opensim/hip-calibration.json): the same shape targets, as Neumann et al. 1988 found no sex × angle interaction in hip abduction (20 men, 20 women); the other shape data are from men or mixed groups, so for adduction this is an assumption. The adduction/abduction ratio at neutral is the women's (about 1.1). A fit, not a measurement.";
const out = {
  note: FEMALE ? FEMALE_NOTE : MALE_NOTE,
  source: (FEMALE ? "Model: Stansfield E, Kainz H (2026). A female population-averaged musculoskeletal model outperforms conventional male-based generic models in simulating female gait. bioRxiv, doi:10.64898/2026.08.23.746509. " : "") + "Fitted to: Neumann DA, Soderberg GL, Cook TM (1988) Phys Ther 68(4):496–502; Welsh P, Howitt S, Howarth SJ (2020) Int J Sports Phys Ther 15(1):22–33; Chen Z, Franklin DW (2025) J Biomech 183; Taylor JM, Pallotta H, et al. (2026) J Strength Cond Res 40(9):e983–e990; Thorborg K et al. (2010) Scand J Med Sci Sports 20(3):493–501; Alvarenga G et al. (2019) Acta Ortop Bras 27(2):124–128" + (FEMALE ? "; Danneskiold-Samsøe B et al. (2009) Acta Physiol 197(Suppl 673):1–68" : ""),
  licence: FEMALE
    ? "Derived from the average female model of Stansfield & Kainz 2026 (CC BY-NC 4.0): non-commercial use only, as data/opensim/hip-muscles-female.json"
    : "Derived from the Rajagopal et al. 2016 model (MIT licence), as data/opensim/hip-muscles.json",
  groups: GROUPS,
  force: Object.fromEntries(names.map((g) => [g, round(fit.factor[g])])),
  tendon: Object.fromEntries(names.map((g) => [g, round(fit.delta[g])])),
  sweep: { model: sweep.model, opensim: sweep.opensim },
  targets: rows,
};
writeFileSync(new URL(`../data/opensim/hip-calibration${suffix}.json`, import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote data/opensim/hip-calibration${suffix}.json`);
