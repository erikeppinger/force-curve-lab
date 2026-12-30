// Wrist curls and the forearm close-up (data/regions/forearm.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { analyze, sampleCurve, G } from "../js/physics.js";
import { muscleActivation } from "../js/muscles.js";
import { bellyPath, regionsOf, viewsFor, pathsOf, regionValues } from "../js/regions.js";

const load = (p) => JSON.parse(readFileSync(new URL(`../data/${p}.json`, import.meta.url)));
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const rad = (d) => (d * Math.PI) / 180;

const curl = load("exercises/wrist-curl");
const reverse = load("exercises/reverse-wrist-curl");
const v = (ex, id) => ex.variants.find((x) => x.id === id);
const opts = { loadKg: 8, peakTorqueNm: 12, bodyMassKg: 75 };
const L = curl.segments.distal;
const handMoment = curl.segments.massFractions[1] * 75 * curl.segments.comFractions[1] * L; // kg·m

test("seated wrist curl: torque = (m·L + hand mass·COM)·g·cos(wrist angle), forearm flat", () => {
  for (const a of [-60, -30, 0, 30, 60]) {
    const r = analyze(curl, v(curl, "seated-dumbbell"), a, opts);
    close(r.loadTorque, 8 * G * L * Math.cos(rad(a)));
    close(r.jointTorque, (8 * L + handMoment) * G * Math.cos(rad(a)));
  }
});

test("behind-the-back wrist curl: forearm vertical, torque = m·g·L·sin(wrist angle), peak at the top", () => {
  for (const a of [0, 30, 60]) close(analyze(curl, v(curl, "behind-back"), a, opts).loadTorque, 8 * G * L * Math.sin(rad(a)));
  const s = sampleCurve(curl, v(curl, "behind-back"), opts, 5);
  assert.equal(s.reduce((m, x) => (x.loadTorque > m.loadTorque ? x : m)).angle, 60);
});

test("reverse wrist curl: same cos curve, but the weaker extensors mean more effort for the same load", () => {
  const o = { ...opts, loadKg: 4 };
  close(analyze(reverse, v(reverse, "seated-dumbbell"), 0, { ...o, peakTorqueNm: 7 }).loadTorque, 4 * G * L);
  const flex = analyze(curl, v(curl, "seated-dumbbell"), 0, { ...o, peakTorqueNm: 12 }).effort;
  const ext = analyze(reverse, v(reverse, "seated-dumbbell"), 0, { ...o, peakTorqueNm: 7 }).effort;
  assert.ok(ext > flex);
});

test("finger roll raises only the finger flexors' share", () => {
  const r = analyze(curl, v(curl, "seated-dumbbell"), 0, opts);
  const plain = Object.fromEntries(muscleActivation(curl, v(curl, "seated-dumbbell"), r, 0).map((m) => [m.id, m.value]));
  const roll = Object.fromEntries(muscleActivation(curl, v(curl, "finger-roll"), r, 0).map((m) => [m.id, m.value]));
  assert.ok(roll.fds > plain.fds && roll.fdp > plain.fdp);
  close(roll.fcu, plain.fcu);
});

// ---------- region drawings ----------
const regionIds = readdirSync(new URL("../data/regions/", import.meta.url)).map((f) => f.replace(/\.json$/, ""));
const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
const exerciseIds = [...main.match(/const EXERCISES = \[([^\]]*)\]/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);

for (const id of regionIds) {
  const region = load(`regions/${id}`);
  test(`region ${id}: well formed`, () => {
    assert.equal(region.id, id);
    assert.equal(region.viewBox.length, 4);
    for (const [mid, m] of Object.entries(region.muscles)) assert.ok(m.name && m.abbr && m.action, mid);
    for (const view of region.views) {
      assert.ok(view.title && view.caption && view.outline.length, view.id);
      for (const m of view.muscles) {
        assert.ok(region.muscles[m.id], `${view.id}: ${m.id} not in the region's muscle list`);
        if (m.d) {
          assert.match(m.d, /^M[\d.,\s LQCZz-]+$/, `${view.id}: ${m.id} outline`);
          assert.ok(m.label?.length === 2, `${view.id}: ${m.id} label position`);
          continue;
        }
        assert.ok(m.belly[0] >= 0 && m.belly[0] < m.belly[1] && m.belly[1] <= 1, `${view.id}: ${m.id} belly`);
        assert.ok(m.w > 0);
        assert.doesNotMatch(bellyPath(m), /NaN/);
      }
    }
  });
}

test("every muscle tagged with a region is drawn in at least one of its views", () => {
  for (const exId of exerciseIds) {
    const ex = load(`exercises/${exId}`);
    for (const rid of regionsOf(ex)) {
      assert.ok(regionIds.includes(rid), `${exId}: unknown region ${rid}`);
      const region = load(`regions/${rid}`);
      const drawn = new Set(region.views.flatMap((vw) => vw.muscles.map((m) => m.id)));
      for (const m of ex.muscles.filter((x) => x.region === rid)) for (const p of pathsOf(m)) assert.ok(drawn.has(p), `${exId}: ${m.id} → ${p}`);
    }
  }
});

test("close-ups pick the views that show the exercise's muscles", () => {
  const forearm = load("regions/forearm");
  const views = (exId) => viewsFor(forearm, load(`exercises/${exId}`)).map((x) => x.id);
  assert.deepEqual(views("wrist-curl"), ["flexor-superficial", "flexor-deep"]);
  // The finger flexors hold the wrist wrench's grip, so the reverse curl shows them too.
  assert.deepEqual(views("reverse-wrist-curl"), ["flexor-superficial", "flexor-deep", "extensor"]);
  assert.deepEqual(views("biceps-curl"), ["flexor-superficial", "extensor"]);
});

test("group muscles colour every head with the group's value and mark it as a group", () => {
  const act = [
    { id: "quadriceps", name: "Quadriceps", region: "thigh", regionPath: ["rectus-femoris", "vastus-lateralis", "vastus-medialis"], value: 0.6 },
    { id: "rectus-femoris", name: "Rectus femoris", region: "thigh", value: 0.8 },
    { id: "lower-traps", name: "Lower trapezius, rhomboids", region: "shoulder", regionPath: ["lower-trapezius", "rhomboids"], value: null },
  ];
  const v = regionValues(act);
  assert.deepEqual(v.get("vastus-lateralis"), { value: 0.6, group: "Quadriceps", share: null, muscleId: "quadriceps" });
  // A muscle of its own with a larger value wins its drawing.
  assert.deepEqual(v.get("rectus-femoris"), { value: 0.8, group: null, share: null, muscleId: "rectus-femoris" });
  assert.equal(v.get("rhomboids").value, null);
});

test("close-ups for the lifts: leg extension resolves rectus femoris vs vasti; a squat shows all three thigh views", () => {
  const thigh = load("regions/thigh");
  const views = (exId) => viewsFor(thigh, load(`exercises/${exId}`)).map((x) => x.id);
  assert.deepEqual(views("leg-extension"), ["front"]);
  assert.deepEqual(views("squat"), ["front", "back", "hip-deep"]);
  const shoulder = load("regions/shoulder");
  assert.ok(viewsFor(shoulder, load("exercises/lateral-raise")).some((x) => x.id === "back-deep"), "supraspinatus");
});

test("measured per-head shares split the hamstrings: RDL from Ono et al. (EMG), leg curl from Messer et al. (MRI)", () => {
  const heads = (exId) => {
    const ex = load(`exercises/${exId}`);
    const m = ex.muscles.find((x) => x.id === "hamstrings");
    assert.ok(m.regionSharesNote && m.regionSharesSource, exId);
    const v = regionValues([{ ...m, value: 0.5 }]);
    for (const p of pathsOf(m)) assert.equal(v.get(p).group, null, `${exId}: ${p} is no longer a hatched group`);
    return Object.fromEntries(pathsOf(m).map((p) => [p, v.get(p).value]));
  };
  const rdl = heads("romanian-deadlift");
  assert.ok(rdl["semitendinosus"] < rdl["biceps-femoris"] && rdl["semitendinosus"] < rdl["semimembranosus"]);
  close(rdl["biceps-femoris"], 0.5);
  close(rdl["semitendinosus"], 0.5 * 33 / 43.5, 0.01); // Ono Fig. 1, lifting phase
  const curl = heads("leg-curl");
  assert.ok(curl["semitendinosus"] > curl["semimembranosus"] && curl["semimembranosus"] > curl["biceps-femoris"]);
  close(curl["semimembranosus"], 0.5 * 33.27 / 57.99, 0.01); // Messer Table, Nordic
});

test("wrist wrench: the strap hangs a handle radius beside the grip at every angle; grip = weight ÷ (1.8 μ × strap side) against grip strength", async () => {
  const { analyze, gripDemand, G } = await import("../js/physics.js");
  for (const id of ["wrist-curl", "reverse-wrist-curl"]) {
    const ex = JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url)));
    const v = ex.variants.find((x) => x.id === "wrist-wrench");
    for (const handle of ["2", "2.375", "4"]) for (const a of [-40, 0, 25, 50]) {
      const d = Number(handle) * 0.0254, opts = { loadKg: 10, bodyMassKg: 75, peakTorqueNm: ex.defaults.peakTorqueNm, placement: { handle, mu: 0.8 } };
      const r = analyze(ex, v, a, opts);
      // Arm hanging: the hand's grip point is L·sin θ to the side, the strap another d/2 beyond it.
      const L = ex.segments.distal;
      assert.ok(Math.abs(r.loadTorque - 10 * G * (L * Math.sin((a * Math.PI) / 180) + d / 2)) < 1e-9, `${id} ${handle} @${a}`);
      assert.ok(Math.abs(r.grip.needN - (10 * G) / (ex.gripStrength.turn * (id === "wrist-curl" ? 0.225 : 1.36))) < 1e-9);
      // Thicker handle and a bent wrist: less grip strength.
      // Size factor only inside the measured ±1 cm, held beyond.
      if (a === 0) assert.ok(Math.abs(r.grip.capacityN - ex.gripStrength.maxN * ex.gripStrength.perCmThicker ** Math.max(-1, Math.min(1, (d - ex.gripStrength.fitDiameter) * 100))) < 1e-9);
    }
    const g = (a, handle) => gripDemand(ex, v, a, { loadKg: 10, placement: { handle, mu: 0.6 }, peakTorqueNm: ex.defaults.peakTorqueNm }).capacityN;
    assert.ok(g(0, "4") < g(0, "2"), "thicker handle, weaker grip");
    const flex = id === "wrist-curl" ? 45 : -45;
    assert.ok(g(flex, "2.375") < 0.6 * g(0, "2.375"), "a flexed wrist weakens the grip");
    // No handle: no grip result.
    assert.equal(analyze(ex, ex.variants[0], 0, { loadKg: 10, bodyMassKg: 75, peakTorqueNm: 10 }).grip, undefined);
  }
});

test("wrist wrench: a hold at its usual wrist angle, its own phases covering the range without gaps", () => {
  for (const id of ["wrist-curl", "reverse-wrist-curl"]) {
    const ex = JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url)));
    const v = ex.variants.find((x) => x.id === "wrist-wrench");
    const [lo, hi] = v.angleRange ?? ex.angleRange;
    // Palm side: slight flexion, as demonstrated. Back of the hand: curled until the strap runs under the wrist, asin(3.02 ÷ 8.5) ≈ 21°.
    assert.equal(v.hold.angle, id === "wrist-curl" ? 10 : -20);
    assert.equal(v.phases[0].range[0], lo);
    assert.equal(v.phases.at(-1).range[1], hi);
    v.phases.slice(1).forEach((p, i) => assert.equal(p.range[0], v.phases[i].range[1], `${id}: phases join`));
  }
});

test("wrist wrench: the most the hand pulls is where the wrist's or the grip's effort reaches 100%", async () => {
  const { analyze } = await import("../js/physics.js");
  for (const id of ["wrist-curl", "reverse-wrist-curl"]) {
    const ex = JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url)));
    const v = ex.variants.find((x) => x.id === "wrist-wrench");
    for (const handle of ["1.9", "2.375", "4"]) for (const a of [-30, 0, 10, 40]) {
      const o = (kg) => ({ loadKg: kg, bodyMassKg: 75, peakTorqueNm: ex.defaults.peakTorqueNm, placement: { handle, mu: 0.6 } });
      const g = analyze(ex, v, a, o(10)).grip;
      if (g.wristMaxKg != null) close(analyze(ex, v, a, o(g.wristMaxKg)).effort, 1, 1e-9);
      close(analyze(ex, v, a, o(g.gripMaxKg)).grip.effort, 1, 1e-9);
      assert.equal(g.maxKg, g.wristMaxKg == null ? g.gripMaxKg : Math.min(g.wristMaxKg, g.gripMaxKg));
    }
  }
});

test("wrist wrench: strength while gripping hard (Seo et al. 2008), and a typical man's best on the hard side below what competitors lift", async () => {
  const { analyze } = await import("../js/physics.js");
  const at = (id, a) => { const ex = JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url))), v = ex.variants.find((x) => x.id === "wrist-wrench");
    return analyze(ex, v, a, { loadKg: 10, bodyMassKg: 75, peakTorqueNm: ex.defaults.peakTorqueNm, placement: { handle: "2.375", mu: 0.6 } }); };
  // Wrist straight: men's five-level mean × (whole group at full grip ÷ its five-level mean).
  close(at("wrist-curl", 0).capacity, 13.7 * 12.2 / ((9.1 + 9.1 + 10.6 + 10.4 + 12.2) / 5), 0.1);
  close(at("reverse-wrist-curl", 0).capacity, 8.4 * 6.0 / ((6.6 + 6.5 + 6.4 + 5.8 + 6.0) / 5), 0.1);
  // GripSport results, men, 2⅜ in: yearly averages 33–41 kg, record 60 kg.
  // They are stronger and bigger-handed than a typical man, so the hard side has to come out lower.
  const best = at("wrist-curl", 10).grip.maxKg;
  assert.ok(best > 10 && best < 33, `${best}`);
});

test("wrist wrench: strap side: by hand, wrist straight, μ 0.6, a 5.3 cm handle: 500 N × 1.8 × 0.21 or 0.81; the switch leads to the other side and back", async () => {
  const { analyze, G } = await import("../js/physics.js");
  const read = (id) => JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url)));
  const max = (id, a, handle, mu = 0.6) => { const ex = read(id), v = ex.variants.find((x) => x.id === "wrist-wrench");
    return analyze(ex, v, a, { loadKg: 10, bodyMassKg: 75, peakTorqueNm: ex.defaults.peakTorqueNm, placement: { handle, mu } }).grip; };
  const fit = String(0.053 / 0.0254);
  close(max("wrist-curl", 0, fit).gripMaxKg, 189 / G, 1e-9); // 19.3 kg
  close(max("reverse-wrist-curl", 0, fit).gripMaxKg, 729 / G, 1e-9); // 74.3 kg
  // At each side's usual hold the grip limits, not the wrist; bent back, the extensors would.
  assert.equal(max("wrist-curl", 10, "2.375").limit, "grip");
  assert.equal(max("reverse-wrist-curl", -20, "2.375").limit, "grip");
  assert.equal(max("reverse-wrist-curl", 10, "2.375").limit, "wrist");
  // More friction never makes a hand hold less.
  for (const [id, a] of [["wrist-curl", 10], ["reverse-wrist-curl", -20]]) for (let mu = 0.3; mu < 1.49; mu += 0.05) assert.ok(max(id, a, "2.375", mu + 0.05).gripMaxKg >= max(id, a, "2.375", mu).gripMaxKg - 1e-9, `${id} μ ${mu}`);
  for (const id of ["wrist-curl", "reverse-wrist-curl"]) {
    const ex = read(id), sw = ex.placement.find((s) => s.key === "strap");
    assert.deepEqual(sw.links[sw.default], { exercise: id, variant: "wrist-wrench" });
    assert.equal(ex.variants.find((v) => v.id === "wrist-wrench").grip.side, sw.default);
    for (const [side] of sw.options) assert.equal(read(sw.links[side].exercise).variants.find((v) => v.id === sw.links[side].variant).grip.side, side);
    assert.deepEqual(ex.gripStrength.sides, read("wrist-curl").gripStrength.sides);
  }
});

test("wrist wrench: its load range holds the default load and the most a typical hand pulls", async () => {
  const { analyze } = await import("../js/physics.js");
  for (const id of ["wrist-curl", "reverse-wrist-curl"]) {
    const ex = JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url))), v = ex.variants.find((x) => x.id === "wrist-wrench");
    const r = analyze(ex, v, v.hold.angle, { loadKg: v.defaultLoadKg, bodyMassKg: 75, peakTorqueNm: ex.defaults.peakTorqueNm, placement: { handle: "1.9", mu: 0.6 } });
    assert.ok(v.loadRange[0] < v.defaultLoadKg && v.defaultLoadKg < r.grip.maxKg && r.grip.maxKg < v.loadRange[1], id);
  }
});

test("wrist wrench close-up: the strap is drawn at the statics' lever; fingers stay on the handle and wrap less of a thicker one", async () => {
  const { wristLayout } = await import("../js/wristfig.js");
  const { analyze } = await import("../js/physics.js");
  for (const id of ["wrist-curl", "reverse-wrist-curl"]) {
    const ex = JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url))), v = ex.variants.find((x) => x.id === "wrist-wrench");
    for (const handle of ["1.9", "4"]) for (const angle of [-60, 0, 10, 50]) {
      const r = analyze(ex, v, angle, { loadKg: 10, bodyMassKg: 75, peakTorqueNm: ex.defaults.peakTorqueNm, placement: { handle, mu: 0.6 } });
      const W = wristLayout({ elbow: r.pose.base, wrist: r.pose.mid, tip: r.pose.tip, diameter: r.grip.diameter, palm: ex.hand.palmSide });
      close((W.centre.x + W.R) * r.force.mag, r.loadTorque, 1e-9);
      close(Math.hypot(W.at(100).x - W.centre.x, W.at(100).y - W.centre.y), r.grip.diameter / 2, 1e-9);
    }
    const wrap = (d) => { const f = wristLayout({ elbow: { x: 0, y: 0.26 }, wrist: { x: 0, y: 0 }, tip: { x: 0, y: -0.085 }, diameter: d, palm: 1 }).fingers; return f[1] - f[0]; };
    assert.ok(wrap(0.1) < wrap(0.05) && wrap(0.048) < 180);
  }
});
