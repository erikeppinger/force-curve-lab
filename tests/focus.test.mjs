// Picking out one muscle in a figure (js/focus.js): shapes and labels find their exercise muscle.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { muscleIdsOf } from "../js/focus.js";

const muscles = (id) => JSON.parse(readFileSync(new URL(`../data/exercises/${id}.json`, import.meta.url))).muscles;

test("titles and labels name their muscle", () => {
  const squat = muscles("squat"), calf = muscles("calf-raise"), fly = muscles("chest-fly"), raise = muscles("lateral-raise"), wrist = muscles("wrist-curl");
  assert.deepEqual(muscleIdsOf("Vastus lateralis · part of Quadriceps: 40%", squat), ["quadriceps"]);
  assert.deepEqual(muscleIdsOf("Calves (soleus, gastrocnemius): 12%", squat), ["calves"]);
  assert.deepEqual(muscleIdsOf("Adductor magnus: 12%", squat), ["adductor-magnus"]);
  assert.deepEqual(muscleIdsOf("Soleus 40%", calf), ["soleus"]);
  assert.deepEqual(muscleIdsOf("Gastrocnemius", calf), ["gastroc-medial", "gastroc-lateral"]);
  assert.deepEqual(muscleIdsOf("Front deltoid 20%", fly), ["anterior-deltoid"]);
  assert.deepEqual(muscleIdsOf("Biceps 9%", fly), ["biceps"]);
  assert.deepEqual(muscleIdsOf("Lateral deltoid: 50%", raise), ["lateral-deltoid"]);
  assert.deepEqual(muscleIdsOf("Finger flexors 33%", wrist).sort(), ["fdp", "fds"]);
  assert.ok(muscleIdsOf("Wrist flexors 33%", wrist).includes("fcr"));
});

test("other texts name none", () => {
  const squat = muscles("squat");
  for (const t of ["lever 12 cm", "weight per leg 200 N", "Sartorius (not estimated here)", "Quadricepsish", ""]) assert.deepEqual(muscleIdsOf(t, squat), [], t);
});
