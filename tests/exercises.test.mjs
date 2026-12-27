// Data checks for every exercise file listed in js/main.js, and model-wide invariants.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analyze, sampleCurve, gravityOf, camOf } from "../js/physics.js";
import { screenRotation, insideLimb } from "../js/figure.js";

const main = readFileSync(new URL("../js/main.js", import.meta.url), "utf8");
const ids = [...main.match(/const EXERCISES = \[([^\]]*)\]/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
const load = (id) => JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url)));
const sorted = (pts) => pts.every((p, i) => i === 0 || p[0] > pts[i - 1][0]);
const opts = (ex) => ({ loadKg: ex.defaults.loadKg, peakTorqueNm: ex.defaults.peakTorqueNm, bodyMassKg: 75 });

test("main.js lists every exercise once", () => {
  assert.ok(ids.length >= 17);
  assert.equal(new Set(ids).size, ids.length);
});

const single = ids.filter((id) => !load(id).model); // "multi" and "finger" have their own tests
const multi = ids.filter((id) => load(id).model === "multi");

for (const id of multi) {
  const ex = load(id);
  test(`${id}: multi-joint shape`, () => {
    assert.equal(ex.id, id);
    assert.ok(["standing", "split", "plank", "pallof", "chop", "backExtension", "nordic", "copenhagen", "legPress3d", "hipThrust", "squat3d", "bench3d", "pushUp3d", "press3d", "seatedRow", "hinge3d", "split3d", "hipThrust3d", "row3d", "pull3d", "pullOne3d"].includes(ex.solver));
    assert.ok(ex.joints.length >= 1);
    for (const j of ex.joints) {
      assert.ok(sorted(j.strength.points) && j.strength.note && j.strength.source, j.id);
      if (!j.passive) assert.ok(j.peakTorqueNm > 0 && (!j.negative || j.negative.peakTorqueNm > 0), j.id);
      if (j.negative?.points) assert.ok(sorted(j.negative.points) && j.negative.note && j.negative.source, `${j.id}: negative curve`);
    }
    for (const m of ex.muscles) {
      assert.ok(m.note && sorted(m.weight), m.id);
      if (!["none", "follows"].includes(m.driver)) for (const id of m.joints ?? [m.joint]) assert.ok(ex.joints.some((j) => j.id === id), `${m.id}: joint ${id}`);
      if (m.follows || m.driver === "follows") assert.ok(ex.muscles.some((x) => x.id === m.follows?.muscle && x !== m) && sorted(m.follows.ratio), `${m.id}: follows`);
    }
    assert.ok(ex.variants.some((v) => v.id === ex.defaults.variant));
    const [lo, hi] = ex.angleRange;
    assert.equal(ex.phases[0].range[0], lo);
    assert.equal(ex.phases.at(-1).range[1], hi);
  });
}

for (const id of single) {
  const ex = load(id);

  test(`${id}: basic shape`, () => {
    assert.equal(ex.id, id);
    assert.ok(["distal", "proximal"].includes(ex.movingJoint ?? "distal"));
    assert.ok(["side", "front", "top"].includes(ex.view ?? "side"));
    assert.ok([1, -1].includes(ex.angleSense ?? 1));
    assert.ok(["increase", "decrease"].includes(ex.concentric ?? "increase"));
    assert.ok(ex.angleLabel && ex.joint, "angleLabel and joint");
    assert.ok(ex.segments.proximal > 0 && ex.segments.distal > 0 && ex.segments.names.length === 2);
    assert.ok(ex.variants.some((v) => v.id === ex.defaults.variant), "default variant exists");
    assert.equal(new Set(ex.variants.map((v) => v.id)).size, ex.variants.length, "unique variant ids");
    for (const v of ex.variants) {
      if (v.posture) assert.ok(ex.postures?.[v.posture], `${v.id}: posture ${v.posture}`);
    }
  });

  test(`${id}: phases cover the range of motion`, () => {
    const [lo, hi] = ex.angleRange;
    assert.equal(ex.phases[0].range[0], lo);
    assert.equal(ex.phases.at(-1).range[1], hi);
    ex.phases.forEach((p, i) => i && assert.equal(p.range[0], ex.phases[i - 1].range[1]));
  });

  test(`${id}: curated numbers are sorted and carry a note and source`, () => {
    assert.ok(sorted(ex.strengthCurve.points));
    assert.ok(ex.strengthCurve.note && ex.strengthCurve.source);
    if (ex.segments.massFractions) {
      assert.equal(ex.segments.massFractions.length, 2);
      assert.equal(ex.segments.comFractions.length, 2);
      assert.ok(ex.segments.massNote && ex.segments.massSource);
    }
    for (const m of ex.muscles) {
      // Hip-model muscles take their share from the OpenSim geometry (`osim` parts) instead of a weight table.
      if (m.driver === "hipModel") assert.ok(ex.hipModel?.source && Array.isArray(m.osim), `${m.id} osim`);
      else assert.ok(sorted(m.weight), m.id);
      assert.ok(m.note, `${m.id} note`);
      assert.ok(["jointEffort", "stabiliserDemand", "hipModel", "none", "follows"].includes(m.driver), `${m.id} driver`);
      if (m.driver === "stabiliserDemand") assert.ok(ex.stabiliserCapacityNm > 0);
      if (m.draw) assert.ok(m.draw.points || (["proximal", "distal"].includes(m.draw.seg) && (m.draw.along?.length === 2 || (m.draw.origin?.length === 2 && Number.isFinite(m.draw.insert)))), `${m.id} draw`);
    }
    for (const v of ex.variants) {
      for (const k of Object.keys(v.muscleModifiers ?? {})) assert.ok(ex.muscles.some((m) => m.id === k), `${v.id}: ${k}`);
      if (v.strengthScale) {
        const sc = v.strengthScale;
        assert.ok(sc.note && sc.source, `${v.id}: strength scale note and source`);
        // Up to 2: the wrist wrench's 1.72 (measured while gripping hard, another device). Points may go higher: they reshape the curve (e.g. the knee-straight calf near the top of the raise).
        assert.ok(sc.points ? sorted(sc.points) && sc.points.every(([, f]) => f > 0.3 && f < 3) : sc.factor > 0.3 && sc.factor < 2, `${v.id}: strength scale`);
      }
      if (v.load.type === "machine") {
        // Every cam shape on offer: sorted points, a note and a source; ids unique, labels for the choice.
        const cams = v.load.camProfiles ?? [camOf(v.load)];
        for (const cam of cams) assert.ok(sorted(cam.points) && cam.note && cam.source && (cams.length === 1 || (cam.id && cam.label)), `${v.id} cam ${cam.id}`);
        assert.equal(new Set(cams.map((c) => c.id)).size, cams.length, `${v.id}: cam ids`);
        assert.ok(v.load.padDistance > 0);
      }
    }
  });

  test(`${id}: variant load types are known`, () => {
    for (const v of ex.variants) {
      assert.ok(["gravity", "cable", "machine", "reaction", "band"].includes(v.load.type), v.id);
      if (v.load.type === "band") assert.ok(v.load.refLength > v.load.restLength && v.load.restLength > 0, `${v.id}: band lengths`);
      if (v.load.type === "cable") assert.ok(Number.isFinite(v.load.pulley.x) && Number.isFinite(v.load.pulley.y));
      if (v.load.type === "reaction") assert.ok(v.load.bodyWeight >= 0 && v.load.bodyWeight <= 1);
    }
  });

  test(`${id}: every variant gives finite results across the range`, () => {
    for (const v of ex.variants) {
      for (const s of sampleCurve(ex, v, opts(ex), 5)) {
        for (const k of ["jointTorque", "loadTorque", "limbTorque", "momentArm", "effort", "capacity"]) {
          assert.ok(Number.isFinite(s[k]), `${v.id} @${s.angle}: ${k} = ${s[k]}`);
        }
        assert.ok(s.capacity > 0 && s.effort >= 0);
      }
    }
  });

  test(`${id}: machines always resist the lift`, () => {
    for (const v of ex.variants.filter((x) => x.load.type === "machine")) {
      for (const s of sampleCurve(ex, v, opts(ex), 5)) assert.ok(s.loadTorque > 0, `${v.id} @${s.angle}`);
    }
  });

  test(`${id}: the figure turns gravity to point down the screen`, () => {
    for (const v of ex.variants) {
      const g = gravityOf(v);
      const r = screenRotation(v);
      const down = { x: Math.cos(r) * g.x - Math.sin(r) * g.y, y: Math.sin(r) * g.x + Math.cos(r) * g.y };
      const len = Math.hypot(g.x, g.y);
      if (len > 0) {
        assert.ok(Math.abs(down.x) < 1e-9 && down.y < 0, `${v.id}`);
      } else {
        assert.equal(r, 0, `${v.id}: top view stays unrotated`);
      }
    }
  });
}

test("limb weight adds nothing when gravity is perpendicular to the plane of motion", () => {
  const ex = load("chest-fly");
  for (const id of ["cable", "pec-deck"]) {
    const v = ex.variants.find((x) => x.id === id);
    assert.equal(analyze(ex, v, 30, opts(ex)).limbTorque, 0);
  }
});

test("references: every cited paper is listed, and every listed paper is cited", () => {
  const refs = JSON.parse(readFileSync(new URL("../data/references.json", import.meta.url)));
  const sources = [];
  const walk = (o) => {
    if (Array.isArray(o)) o.forEach(walk);
    else if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) (k === "source" || /Source$/.test(k)) && typeof v === "string" ? sources.push(v) : walk(v);
  };
  for (const id of ids) walk(load(id));
  walk(JSON.parse(readFileSync(new URL("../data/body.json", import.meta.url))));
  // A cited paper = a source segment with a year in brackets.
  const cited = sources.flatMap((s) => s.split(/;\s*/)).filter((seg) => /\((19|20)\d\d/.test(seg));
  for (const seg of cited) assert.ok(refs.references.some((r) => seg.includes(r.match)), `not in references.json: ${seg.slice(0, 80)}`);
  for (const r of refs.references) {
    assert.ok(sources.some((s) => s.includes(r.match)), `${r.key} is listed but never cited`);
    assert.ok(r.citation && r.usedFor && r.group, r.key);
    if (r.url) assert.match(r.url, /^https:\/\//);
  }
  assert.equal(new Set(refs.references.map((r) => r.key)).size, refs.references.length);
});

test("references: every paper says who it measured (sex and sample), unchecked ones say TODO", () => {
  const refs = JSON.parse(readFileSync(new URL("../data/references.json", import.meta.url)));
  for (const r of refs.references) {
    assert.ok(["men", "women", "both", "none", "unknown"].includes(r.sex), `${r.key}: sex "${r.sex}"`);
    assert.ok(typeof r.sample === "string" && r.sample.length > 3, `${r.key}: no sample`);
    if (r.sex === "unknown") assert.ok(/TODO|not given/.test(r.sample), `${r.key}: unknown sex needs TODO or "not given"`);
    if (r.uses) assert.equal(r.sex, "both", `${r.key}: \`uses\` is for mixed studies`);
  }
});

test("single-joint exercises name the limb whose own weight is counted (the readout says so)", () => {
  for (const id of ids) {
    const ex = load(id);
    if (ex.model || ex.hand || ex.closeUp === "ankle") continue; // the hand; the calf's floor carries the foot
    assert.ok(ex.segments.massLabel, id);
  }
});

test("2D figure: a muscle drawn on a limb stays inside the limb's outline; one that fits keeps its place", () => {
  for (const id of ids) for (const m of load(id).muscles) {
    if (load(id).model || !m.draw?.seg) continue;
    for (const half of [0.034, 0.056, 0.08]) {
      const { offset, w } = insideLimb(m.draw, half);
      assert.ok(Math.abs(offset) + w / 2 <= half - 0.004 + 1e-9, `${id} ${m.id}`);
    }
  }
  assert.deepEqual(insideLimb({ offset: 0.02, w: 0.03 }, 0.056), { offset: 0.02, w: 0.03 });
});
