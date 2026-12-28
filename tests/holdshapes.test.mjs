// The holding muscles' shapes lie on the drawn body, in every 3D lift that has them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { analyzeMulti } from "../js/multijoint.js";
import { holdLines } from "../js/holdshapes.js";

const read = (p) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url)));
const body = read("data/body.json"), dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
/** Distance of p from the line a–b. */
const off = (p, a, b) => { const l = dist(a, b) ** 2, t = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y) + (p.z - a.z) * (b.z - a.z)) / l)); return dist(p, { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t }); };

test("holding muscles: finite shapes on the trunk or along the drawn forearm", () => {
  let seen = 0;
  for (const f of readdirSync(new URL("../data/exercises", import.meta.url))) {
    const ex = read(`data/exercises/${f}`);
    if (ex.view !== "3d") continue;
    for (const m of [ex.legModel, ex.armModel]) if (m?.data) m.geometry = read(m.data);
    if (ex.lumbarModel) ex.lumbarModel.data = read("data/opensim/lumbar-muscles.json");
    for (const v of ex.variants) for (const t of [0, 0.5, 1]) {
      const [a, b] = v.angleRange ?? ex.angleRange, r = analyzeMulti(ex, v, a + (b - a) * t, { loadKg: 40, bodyMassKg: 75, body });
      const lines = r.scene.filter((p) => p.kind === "line" && /(^| )body( |$)/.test(p.cls)), trunk = lines.filter((p) => p.w >= 0.2), arm = lines.filter((p) => p.w >= 0.055 && p.w <= 0.075).flatMap((p) => (p.elbow ? [{ a: p.a, b: p.elbow }, { a: p.elbow, b: p.b }] : [p]));
      for (const h of r.holding ?? []) {
        if (!h.shape) continue;
        for (const p of holdLines(h, 0.5, "")) {
          seen++;
          const where = `${ex.id} ${v.id} ${t} ${h.id}`;
          for (const q of [p.a, p.b]) {
            assert.ok([q.x, q.y, q.z].every(Number.isFinite), where);
            if (h.id === "grip") assert.ok(Math.min(...arm.map((l) => off(q, l.a, l.b))) < 0.03, `${where} ${Math.min(...arm.map((l) => off(q, l.a, l.b)))}`);
            else if (trunk.length) assert.ok(Math.min(...trunk.map((l) => off(q, l.a, l.b))) < 0.24, `${where} ${Math.min(...trunk.map((l) => off(q, l.a, l.b)))}`);
          }
        }
      }
    }
  }
  assert.ok(seen > 1000);
});
