// Pinch lift, four-finger grip: one thumb posture per block width. tools/arms_pinch_contact.py
// writes every thumb base with which the ARMS hand reaches across the block; this takes the one
// with which the whole hand holds the largest hanging block (friction 0.6 on both faces, the
// variant's default) and writes the app's posture data. The best is flat (many bases within 1–2%),
// so among those within 2% of the largest block the least knuckle bending, then the hardest
// straight squeeze decides.
//   node tools/pinch-posture.mjs candidates.json [more.json ...]   (DRY=1: report only)
// The thumb's strength factors are calibrated at two of these widths (pinchlift.js thumbScale), so
// picking and calibrating repeat until the picks stay the same.
// Then rerun tools/arms_hand_export.py and tools/pinch-table.mjs.
// Derived from the ARMS hand model: NON-COMMERCIAL use only (the JSON says so).
import { readFileSync, writeFileSync } from "node:fs";
import { wholeMax, thumbScale, maxStraightSqueeze, pinchVariant } from "../js/pinchlift.js";

const root = new URL("../", import.meta.url);
const ex = JSON.parse(readFileSync(new URL("data/exercises/pinch-lift.json", root)));
ex.pincer.fingerModel = JSON.parse(readFileSync(new URL(ex.pincer.fingerData, root)));
const variant = ex.variants.find((v) => v.id === "four-fingers");
const MU = { thumb: variant.params.mu, finger: variant.params.mu };

const parts = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f)));
if (!parts.length) throw new Error("usage: node tools/pinch-posture.mjs candidates.json [more.json ...]");
const widths = Object.fromEntries(parts.flatMap((p) => Object.entries(p.widths)).sort((a, b) => a[1] - b[1]));
const candidates = Object.assign({}, ...parts.map((p) => p.candidates));
const keys = Object.keys(widths);

// Each candidate brings its finger posture too: the variant's tables follow the picks.
const pose = (pick, k) => candidates[k][pick[k]].posture;
const tablesOf = (pick) => ({
  index: Object.fromEntries([["mcp", "2mcp_flexion"], ["pip", "2pm_flexion"], ["dip", "2md_flexion"]].map(([j, c]) => [j, keys.map((k) => [widths[k], pose(pick, k).pose[c]])])),
  contact: keys.map((k) => [widths[k], pose(pick, k).contact]),
});
let run = 0; // a new variant id per use: thumbScale caches by it
const variantWith = (pick, whole) => pinchVariant(ex, { ...variant, id: `pick${run++}`, pincer: { ...variant.pincer, ...tablesOf(pick), whole } });
const dataOf = (pick) => ({
  licence: parts[0].licence, thumbTurn: parts[0].thumbTurn, coords: parts[0].coords,
  postures: Object.fromEntries(keys.map((k) => [k, pose(pick, k)])), widths,
  thumbBase: Object.fromEntries(keys.map((k) => [k, candidates[k][pick[k]].thumbBase])),
});
const NEAR = 0.02;
/** Largest block (N) and straight squeeze (N) at width k. */
const blockAt = (pick, k, thumb) => wholeMax(variantWith(pick, { thumbScale: thumb }), dataOf(pick), widths[k] / 1000, 4, MU, 12);
const straightAt = (pick, k, thumb) => maxStraightSqueeze(variantWith(pick, { thumbScale: thumb }), dataOf(pick), widths[k], thumb, 12);
const inPlay = Object.fromEntries(keys.map((k) => [k, candidates[k].map((_, i) => i)])); // later rounds: only those near the best

let pick = Object.fromEntries(keys.map((k) => [k, 0])), scale = JSON.parse(readFileSync(new URL(variant.pincer.wholeData, root))).thumbScale;
for (let round = 1; round <= 8; round++) {
  const next = {};
  for (const k of keys) {
    const blocks = new Map(inPlay[k].map((i) => [i, blockAt({ ...pick, [k]: i }, k, scale).Wmax])), best = Math.max(...blocks.values());
    const good = inPlay[k].filter((i) => blocks.get(i) >= (1 - NEAR) * best);
    const knuckle = (i) => candidates[k][i].posture.pose["2mcp_flexion"], least = Math.min(...good.map(knuckle));
    const near = good.filter((i) => knuckle(i) === least);
    const straight = near.map((i) => straightAt({ ...pick, [k]: i }, k, scale));
    next[k] = near[straight.indexOf(Math.max(...straight))];
    inPlay[k] = inPlay[k].filter((i) => blocks.get(i) >= 0.9 * best);
  }
  const same = keys.every((k) => next[k] === pick[k]);
  pick = next;
  scale = thumbScale(variantWith(pick, null), dataOf(pick));
  console.log(`round ${round}: thumb factors × ${scale.extrinsic.toFixed(3)} long, × ${scale.intrinsic.toFixed(3)} small muscles`);
  if (same) break;
  if (round === 8) console.log("NOT settled: the picks still change");
}

const data = dataOf(pick);
for (const k of keys) {
  const t = data.thumbBase[k], { Wmax, squeeze } = blockAt(pick, k, scale);
  console.log(`${widths[k]} mm (${candidates[k].length} postures): knuckle ${pose(pick, k).pose["2mcp_flexion"]}°, base flexion ${t.cmc_flexion}°, abduction ${t.cmc_abduction}°, pad ${t.alongFaceMm} mm up; block ${(Wmax / 9.81).toFixed(1)} kg, squeeze there ${squeeze.toFixed(0)} N, straight squeeze ${straightAt(pick, k, scale).toFixed(0)} N`);
}
console.log("pincer.index and pincer.contact for data/exercises/pinch-lift.json:", JSON.stringify(tablesOf(pick)));
if (process.env.DRY) console.log("DRY: nothing written");
else {
  writeFileSync(new URL(variant.pincer.data, root), `${JSON.stringify(data, null, 1)}\n`);
  console.log(`wrote ${variant.pincer.data}`);
}
