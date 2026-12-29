// Pinch lift, whole hand: the largest block and the squeeze there at full strength, over block
// width, thumb friction and the fingers' friction ÷ the thumb's. The page interpolates in these
// tables instead of searching for the maximum live (seconds per slider move). One table for the
// shared posture (pincer.wholeData: 4 and 2 fingers) and one for each variant with its own posture
// (variant.pincer.wholeData, its own finger count: the four-finger flat-pad pinch).
// Rerun after any change to the pincer model or its data (tests/pinch.test.mjs checks the tables
// against the live model):
//   node tools/pinch-table.mjs [variant id]   (only that variant's table, e.g. four-fingers; "shared": only the shared one)
// The widths are computed in parallel (worker threads, half the processor's threads).
// Derived from the ARMS hand model: NON-COMMERCIAL use only (the JSON says so).
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { wholeMax, thumbScale, pinchVariant } from "../js/pinchlift.js";

const root = new URL("../", import.meta.url);
const exFile = new URL("data/exercises/pinch-lift.json", root);
const ex = JSON.parse(readFileSync(exFile));
const data = JSON.parse(readFileSync(new URL(ex.pincer.data, root)));
ex.pincer.fingerModel = JSON.parse(readFileSync(new URL(ex.pincer.fingerData, root)));
delete ex.pincer.whole; // compute live

// Every 5 mm, plus the widths the posture data was searched at in between (e.g. 52 and 55 mm in
// the four-finger grip), so a posture found there gets its own row.
const widthsOf = ([lo, hi], postures) => {
  const out = new Set();
  for (let mm = lo; mm <= hi; mm += 5) out.add(mm);
  for (const mm of Object.values(postures?.widths ?? {})) if (mm >= lo && mm <= hi) out.add(mm);
  return [...out].sort((a, b) => a - b);
};
const muSlider = ex.placement.find((p) => p.key === "mu");
const mu = [];
for (let m = muSlider.min; m <= muSlider.max + 1e-9; m += 0.1) mu.push(+m.toFixed(2));
// Fingers' μ ÷ thumb's μ: k^(1−n) at the even split, n down to 2/3 (the n slider's minimum).
const ratio = { 4: [1, 1.2, 1.4, 1.6], 2: [1, 1.1, 1.2, 1.3] };

// One posture's exercise and ARMS data: the shared one (id null) or a variant's own.
function setup(id) {
  if (!id) return { exV: ex, dataV: data, counts: [4, 2], posture: "the shared (tip-pinch) posture", widths: widthsOf(ex.angleRange), path: ex.pincer.wholeData ?? "data/opensim/pinch-whole.json" };
  const v = ex.variants.find((x) => x.id === id);
  const dataV = JSON.parse(readFileSync(new URL(v.pincer.data, root)));
  const exV = pinchVariant(ex, { ...v, pincer: { ...v.pincer, whole: null } });
  return { exV, dataV, counts: [v.params.fingers], posture: `${v.name} (its own posture)`, widths: widthsOf(v.angleRange ?? ex.angleRange, dataV), path: v.pincer.wholeData };
}

/** The table's rows [μ][ratio] at one width. */
const rowsAt = ({ exV, dataV }, k, mm) => mu.map((m) => ratio[k].map((r) => {
  const { Wmax, squeeze } = wholeMax(exV, dataV, mm / 1000, k, { thumb: m, finger: +(m * r).toFixed(3) }, 18);
  return [+Wmax.toFixed(2), +squeeze.toFixed(2)];
}));

/** Every width of one posture, shared out over worker threads: [{ k, mm, rows }]. */
function inParallel(id, scale, jobs) {
  const queue = [...jobs], done = [];
  const n = Math.min(jobs.length, Math.max(1, Math.floor(availableParallelism() / 2)));
  return Promise.all(Array.from({ length: n }, () => new Promise((ok, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { id, scale } });
    const next = () => { const j = queue.shift(); if (j) w.postMessage(j); else w.terminate().then(ok); };
    w.on("message", (m) => { done.push(m); next(); });
    w.on("error", fail);
    next();
  }))).then(() => done);
}

async function writeTable(id) {
  const t0 = Date.now(), { exV, dataV, counts, posture, widths, path } = setup(id);
  const scale = thumbScale(exV, dataV);
  const done = await inParallel(id, scale, counts.flatMap((k) => widths.map((mm) => ({ k, mm }))));
  const out = {
    licence: "Derived from the ARMS hand and wrist model (McFarland et al. 2021, bioRxiv 2021.12.28.474357): NON-COMMERCIAL use only.",
    note: `Whole-hand pinch at full strength, ${posture}: max[width][thumb μ][ratio] = [largest weight (N), squeeze there (N)]. Written by tools/pinch-table.mjs.`,
    thumbScale: Object.fromEntries(Object.entries(scale).map(([k, v]) => [k, +v.toFixed(5)])), widths, mu,
  };
  for (const k of counts) out[k] = { ratio: ratio[k], max: widths.map((mm) => done.find((d) => d.k === k && d.mm === mm).rows) };
  writeFileSync(new URL(path, root), JSON.stringify(out));
  console.log(`wrote ${path}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

if (isMainThread) {
  const only = process.argv[2];
  for (const id of only ? [only === "shared" ? null : only] : [null, ...ex.variants.filter((x) => x.pincer?.wholeData).map((v) => v.id)]) await writeTable(id);
} else {
  const S = setup(workerData.id);
  S.exV.pincer.whole = { thumbScale: workerData.scale }; // calibrated once, in the main thread
  parentPort.on("message", ({ k, mm }) => parentPort.postMessage({ k, mm, rows: rowsAt(S, k, mm) }));
}
