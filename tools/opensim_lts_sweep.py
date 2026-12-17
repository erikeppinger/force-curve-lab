#!/usr/bin/env python3
"""Sweep the hip muscles' tendon slack length in an OpenSim model: active fibre force at given postures.

    python -I tools/opensim_lts_sweep.py Rajagopal2016.osim out.json

For each tendon slack change d (the model's tendon slack length + d x the muscle's optimal fibre
length, all right-leg hip muscles at once; each muscle's fibre-tendon equilibrium is independent of the others) and each posture
(hip flexion, hip adduction, knee angle), it stores every muscle's active fibre force along the
tendon at full activation divided by its max isometric force. tools/hip-fit.mjs interpolates
these to fit each muscle group's tendon slack length and max force to measured hip strength.
A longer tendon leaves the fibres shorter: they then work further up the rising side of their
force-length curve, losing force faster as the muscle shortens. Only the JSON belongs in the repo.
"""

import json
import math
import sys

import opensim as osim

POSTURES = (
    [(0, -x, 0) for x in (-15, -10, 0, 10, 15, 20, 25, 30, 40)]  # hip straight, abduction x
    + [(f, 0, 90) for f in (45, 60, 90)]  # hip bent, knee bent 90 degrees
    + [(f, 0, 0) for f in (45, 60, 90)]
)
DELTAS = [-0.3, -0.2, -0.1, 0.0, 0.1, 0.2, 0.3]
HIP = ["glmed1", "glmed2", "glmed3", "glmin1", "glmin2", "glmin3", "tfl", "piri", "glmax1", "glmax2", "glmax3",
       "sart", "recfem", "addbrev", "addlong", "addmagProx", "addmagMid", "addmagDist", "addmagIsch", "grac",
       "iliacus", "psoas", "semimem", "semiten", "bflh"]


def main(src, out):
    model = osim.Model(src)
    muscles = model.getMuscles()
    base, lopt = {}, {}
    for name in HIP:
        m = muscles.get(f"{name}_r")
        base[name] = m.getTendonSlackLength()
        lopt[name] = m.getOptimalFiberLength()
    table = {name: [] for name in HIP}
    for d in DELTAS:
        for name in HIP:
            muscles.get(f"{name}_r").setTendonSlackLength(base[name] + d * lopt[name])
        state = model.initSystem()
        cs = model.getCoordinateSet()
        coords = {k: cs.get(k) for k in ("hip_flexion_r", "hip_adduction_r", "hip_rotation_r", "knee_angle_r")}
        for c in coords.values():
            c.setClamped(state, False)
        rows = {name: [] for name in HIP}
        for flex, add, knee in POSTURES:
            coords["hip_flexion_r"].setValue(state, math.radians(flex), False)
            coords["hip_adduction_r"].setValue(state, math.radians(add), False)
            coords["hip_rotation_r"].setValue(state, 0.0, False)
            coords["knee_angle_r"].setValue(state, math.radians(knee), False)
            model.assemble(state)
            model.realizePosition(state)
            for name in HIP:
                muscles.get(f"{name}_r").setActivation(state, 1.0)
            model.equilibrateMuscles(state)
            model.realizeDynamics(state)
            for name in HIP:
                m = muscles.get(f"{name}_r")
                rows[name].append(round(m.getActiveFiberForceAlongTendon(state) / m.getMaxIsometricForce(), 4))
        for name in HIP:
            table[name].append(rows[name])
        print(f"tendon slack + {d} x optimal fibre length done", file=sys.stderr)
    with open(out, "w", encoding="utf-8") as f:
        json.dump({
            "note": "active[muscle][delta][posture] = active fibre force along the tendon at full activation / max isometric force, "
                    "with every listed muscle's tendon slack length + delta x its optimal fibre length. Postures: [hip flexion, hip adduction (+ = adducted), knee angle] in degrees.",
            "model": src.replace("\\", "/").split("/")[-1],
            "opensim": osim.GetVersion(),
            "deltas": DELTAS,
            "postures": [list(p) for p in POSTURES],
            "tendonSlack": {k: round(v, 5) for k, v in base.items()},
            "optimalFiber": {k: round(v, 5) for k, v in lopt.items()},
            "active": table,
        }, f, indent=1)


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
