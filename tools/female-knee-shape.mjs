#!/usr/bin/env node
// The female body's knee curve shapes (data/body.json female.curveShape), from bone geometry:
//   node tools/female-knee-shape.mjs male-export.json female-export.json
// Both exports come from tools/opensim_export.py (grid hip-knee) run on Rajagopal2016.osim and on the
// average female model (average_female_armless_female-bsp.osim, Stansfield & Kainz 2026, CC BY-NC 4.0:
// non-commercial use only; both kept outside the repo, in force-curve-lab-Papers-and-Data/done).
// For knee extension and flexion: Σ (moment arm × the MALE model's max isometric force) over the
// muscles that pull that way, female ÷ male, by knee flexion, relative to 30°. Using one set of
// forces leaves only the bone geometry (moment arms) to differ; the female model's own forces and
// force–length data are left out (their derivation isn't published yet). Printed for several hip
// angles to show it doesn't depend on the hip; the hip 80° (extension) and 70° (flexion) rows,
// rounded to 0.01, are the ones in body.json. Nothing here changes the app.

import fs from "node:fs";

const [mf, ff] = process.argv.slice(2);
if (!ff) { console.error("usage: node tools/female-knee-shape.mjs male-export.json female-export.json"); process.exit(1); }
const load = (f) => { const o = JSON.parse(fs.readFileSync(f, "utf8")); return { o, G: Object.fromEntries(o.grids.map((g) => [g.name, g])) }; };
const male = load(mf), fem = load(ff);
const cell = (xs, x) => { let i = 0; while (i < xs.length - 2 && x > xs[i + 1]) i++; return [i, Math.min(1, Math.max(0, (x - xs[i]) / (xs[i + 1] - xs[i])))]; };

/** Σ max(0, sign × moment arm) × the male model's max force, at hip flexion `hip`, knee flexion `knee` (bilinear). */
function leverage(M, hip, knee, sign) {
  const g = M.G["hip-knee"];
  const [i, u] = cell(g.rows.degrees, hip), [j, w] = cell(g.columns.degrees, knee);
  const bil = (t) => (1 - u) * ((1 - w) * t[i][j] + w * t[i][j + 1]) + u * ((1 - w) * t[i + 1][j] + w * t[i + 1][j + 1]);
  let s = 0;
  for (const [n, m] of Object.entries(g.muscles)) {
    const arm = m.momentArm.knee, f = male.o.muscles[n]?.maxIsometricForce;
    if (arm && f) s += Math.max(0, sign * bil(arm)) * f;
  }
  return s;
}

const K = [0, 15, 30, 45, 60, 75, 90, 105, 120];
for (const [label, sign, hips, use] of [["knee extension", -1, [0, 45, 80, 90], 80], ["knee flexion", 1, [0, 45, 70, 90], 70]]) {
  console.log(`\n${label} (female ÷ male leverage, relative to 30°; knee ${K.join(", ")})`);
  for (const h of hips) {
    const r = K.map((k) => leverage(fem, h, k, sign) / leverage(male, h, k, sign));
    const rel = r.map((v) => v / r[2]);
    console.log(`  hip ${String(h).padStart(2)}°: ${rel.map((v) => v.toFixed(3)).join(" ")}`);
    if (h === use) console.log(`  points: ${JSON.stringify(K.map((k, i) => [k, Math.round(rel[i] * 100) / 100]))}`);
  }
}
