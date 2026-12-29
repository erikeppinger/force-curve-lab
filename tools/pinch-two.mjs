// Pinch lift, two-finger grip: one posture per block width from the candidates of
// tools/arms_pinch_two.py. Kept are those with which the hand holds within 2% of that width's
// largest block (friction 0.6) and squeezes straight at least 80% as hard as its hardest; among
// them the chain of postures across the widths with the least change from the measured posture plus
// the least change from one width to the next (half weight) is taken, so the hand moves gradually.
// The thumb's strength factors are the four-finger grip's (the same hand), not fitted again.
//   node tools/pinch-two.mjs candidates.json [more.json ...]   (DRY=1: report only)
// Then rerun tools/arms_hand_export.py and tools/pinch-table.mjs two-fingers.
// Derived from the ARMS hand model: NON-COMMERCIAL use only (the JSON says so).
import { readFileSync, writeFileSync } from "node:fs";
import { wholeMax, WHOLE } from "../js/pinchlift.js";
import { pinchHand } from "../js/pincer.js";

const root = new URL("../", import.meta.url), json = (f) => JSON.parse(readFileSync(new URL(f, root)));
const ex = json("data/exercises/pinch-lift.json"), four = ex.variants.find((v) => v.id === "four-fingers");
const fingerModel = json(ex.pincer.fingerData), { thumbScale } = json(four.pincer.wholeData);
const parts = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f)));
if (!parts.length) throw new Error("usage: node tools/pinch-two.mjs candidates.json [more.json ...]");
const widths = Object.fromEntries(parts.flatMap((p) => Object.entries(p.widths)).sort((a, b) => a[1] - b[1]));
const candidates = Object.assign({}, ...parts.map((p) => p.candidates)), keys = Object.keys(widths);

const ANGLES = ["2mcp_flexion", "2pm_flexion", "2md_flexion", "cmc_flexion", "cmc_abduction", "mp_flexion", "ip_flexion"];
const column = (list, c) => list.map(([mm, q]) => [mm, q.posture.pose[c]]);
const tables = (list) => ({
  index: { mcp: column(list, "2mcp_flexion"), pip: column(list, "2pm_flexion"), dip: column(list, "2md_flexion") },
  thumb: { mcp: column(list, "mp_flexion"), ip: column(list, "ip_flexion") },
});
function strength(mm, q) {
  const e = { ...ex, id: "two", pincer: { ...ex.pincer, ...tables([[mm, q]]), fingerModel, whole: { thumbScale } } };
  const data = { postures: { a: q.posture }, widths: { a: mm } };
  const holds = (N) => pinchHand(e, data, fingerModel, mm / 1000, 0, { fingers: WHOLE[2], squeeze: N, strength: thumbScale }).holds;
  let lo = 0, hi = 500;
  for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (holds(m)) lo = m; else hi = m; }
  return { block: wholeMax(e, data, mm / 1000, 2, { thumb: 0.6, finger: 0.6 }, 12).Wmax, squeeze: lo };
}
const kept = keys.map((k) => {
  const all = candidates[k].map((q) => ({ q, ...strength(widths[k], q) }));
  const strong = all.filter((c) => c.block >= 0.98 * Math.max(...all.map((x) => x.block)));
  return strong.filter((c) => c.squeeze >= 0.8 * Math.max(...strong.map((x) => x.squeeze)));
});
// The cheapest chain, width by width (dynamic programming).
const step = (a, b) => Math.hypot(...ANGLES.map((c) => a.q.posture.pose[c] - b.q.posture.pose[c])) / 2;
kept.forEach((list, i) => list.forEach((c) => {
  const from = i ? kept[i - 1].map((p) => ({ p, cost: p.cost + step(p, c) })).sort((a, b) => a.cost - b.cost)[0] : null;
  c.from = from?.p; c.cost = c.q.thumbBase.change + (from?.cost ?? 0);
}));
const chain = [];
for (let c = kept.at(-1).toSorted((a, b) => a.cost - b.cost)[0]; c; c = c.from) chain.unshift(c);
chain.forEach((c, i) => {
  const b = c.q.thumbBase, p = c.q.posture.pose;
  console.log(`${widths[keys[i]]} mm (${kept[i].length} of ${candidates[keys[i]].length}): index ${ANGLES.slice(0, 3).map((a) => p[a].toFixed(1)).join(" / ")}°, thumb MP ${b.mp_flexion}° IP ${b.ip_flexion}° base ${b.cmc_flexion}° / ${b.cmc_abduction}°, change ${b.change}°; pad ${b.alongFaceMm} mm up, ${b.sideMm} of ${b.middleMm} mm towards the middle finger; block ${(c.block / 9.81).toFixed(1)} kg, straight squeeze ${c.squeeze.toFixed(0)} N`);
});
const picks = keys.map((k, i) => [widths[k], chain[i].q]);
console.log("pincer.index and pincer.thumb for data/exercises/pinch-lift.json:", JSON.stringify(tables(picks)));
if (process.env.DRY) console.log("DRY: nothing written");
else {
  const out = { licence: parts[0].licence, thumbTurn: parts[0].thumbTurn, coords: parts[0].coords, postures: Object.fromEntries(keys.map((k, i) => [k, chain[i].q.posture])), widths, thumbBase: Object.fromEntries(keys.map((k, i) => [k, chain[i].q.thumbBase])) };
  writeFileSync(new URL("data/opensim/arms-pincer-two.json", root), `${JSON.stringify(out, null, 1)}\n`);
  console.log("wrote data/opensim/arms-pincer-two.json");
}
