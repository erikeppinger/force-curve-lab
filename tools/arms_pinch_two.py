#!/usr/bin/env python3
"""Two-finger pinch: thumb postures that truly oppose the index and middle pads, from the ARMS hand model.

    python tools/arms_pinch_two.py Hand_Wrist_Model_for_development.osim table thumb.npz
    python tools/arms_pinch_two.py Hand_Wrist_Model_for_development.osim thumb.npz candidates.json widths

Step 1 tabulates the thumb (about a minute): its pad and joints depend only on its own angles, a
finger's only on the finger's, so the search in step 2 runs on numbers and the model moves only
for the postures kept. widths: comma-separated, mm; run one process per width.

For each block width the index finger starts from the posture measured on objects 3.5-7.5 cm wide
and the thumb from its measured MP 3.5 deg and IP 13.3 deg (Vigouroux et al. 2011). The face lies on
the index's distal phalanx. Kept are the postures whose thumb pad lies the width + 16 mm of soft
tissue (estimate) straight across, within 6 mm of the finger pads' height, at most SIDE outside the
index pad, and faces the block (PAD_OFF; the thumb is turned about its own length, arms_thumb.py), the
thumb's MP joint outside the block, its base 4 deg inside ARMS's ranges.
Of these, the ones within SLACK degrees of the smallest total change (root of the summed squares over
the index's three joints, the thumb's MP and IP, how far its pad faces away and its sideways place) are written with every muscle's moment arms and
force. The middle finger takes the index's PIP and DIP, its knuckle set so its pad lies on the face;
ring and little don't touch and keep the index's angles (drawing only).
What the ARMS hand can reach (an estimate): no two-finger posture on a hanging block has been measured.
LICENCE: ARMS is NON-COMMERCIAL only; the JSON says so.
"""
import json
import math
import sys

import numpy as np
import opensim as osim
from arms_thumb import PAD_OFF, TILT, TURN, load_model, pad_off

TISSUE, SLACK, KEEP = 0.016, 6, 24
SIDE, PER_MM = 0.020, 1  # m: how far the thumb pad may lie to the outside of the index pad; degrees of change each mm of it counts as
MEASURED = {"mcp": [[35, 55.6], [75, 38.6]], "pip": [[35, 22.1], [45, 17.2], [55, 12.6], [65, 11.2], [75, 13.8]], "dip": [[35, 20.9], [75, 29.6]]}
MP0, IP0 = 3.5, 13.3
MPS, IPS = [3.5, 10, 17.5, 25], [-10, 0, 13.3, 20]
FL, AB = np.arange(-41, 11.1, 2), np.arange(-21, 21.1, 3)

model, state = load_model(sys.argv[1])
cs, bodies, muscles = model.getCoordinateSet(), model.getBodySet(), model.getMuscles()
for i in range(cs.getSize()):
    cs.get(i).setClamped(state, False)


def set_pose(v):
    for i in range(cs.getSize()):
        c = cs.get(i)
        if not c.isConstrained(state):
            c.setValue(state, math.radians(v.get(c.getName(), TILT if c.getName().endswith("mcp_abduction") else 0.0)), False)
    model.assemble(state)
    model.realizePosition(state)


def vec(p):
    return np.array([p.get(0), p.get(1), p.get(2)])


def g(b):
    return vec(bodies.get(b).getPositionInGround(state))


def tip_offset(prox, dist, length):
    set_pose({})
    d = g(dist) - g(prox)
    d *= length / np.linalg.norm(d)
    return model.getGround().expressVectorInAnotherFrame(state, osim.Vec3(*d), bodies.get(dist))


TIPS = {"2distph": tip_offset("2midph", "2distph", 0.0187), "3distph": tip_offset("3midph", "3distph", 0.0186),
        "distal_thumb": tip_offset("proximal_thumb", "distal_thumb", 0.025)}


def tip(b):
    return vec(bodies.get(b).findStationLocationInGround(state, TIPS[b]))


def pad(b):
    return g(b) + 0.6 * (tip(b) - g(b))


def thumb_values(mp, ip, fl, ab):
    return {"cmc_flexion": float(fl), "cmc_abduction": float(ab), "mp_flexion": float(mp), "ip_flexion": float(ip)}


def thumb_points(v):
    """The thumb's pad, its MP joint and the way its pad faces."""
    set_pose({**v, "ip_flexion": v["ip_flexion"] + 2})
    t1 = tip("distal_thumb")
    set_pose(v)
    t0, j = tip("distal_thumb"), g("distal_thumb")
    ax = (t0 - j) / np.linalg.norm(t0 - j)
    pulp = t1 - t0  # the tip moves to the pad's side as the IP bends
    pulp -= (pulp @ ax) * ax
    return pad("distal_thumb"), g("proximal_thumb"), pulp / np.linalg.norm(pulp)


if sys.argv[2] == "table":
    T = np.zeros((len(MPS), len(IPS), len(AB), len(FL), 3, 3))
    for i, mp in enumerate(MPS):
        for j, ip in enumerate(IPS):
            for k, ab in enumerate(AB):
                for m, fl in enumerate(FL):
                    T[i, j, k, m] = [*thumb_points(thumb_values(mp, ip, fl, ab))]
    np.savez(sys.argv[3], T=T)
    print("wrote", sys.argv[3])
    sys.exit()

T = np.load(sys.argv[2])["T"]


def index_values(m, p, d):
    return {"2mcp_flexion": float(m), "2pm_flexion": float(p), "2md_flexion": float(d)}


def face(v):
    """Index pad, face normal (palm side of the distal phalanx), up along it, the DIP's height and the sideways direction (index to middle)."""
    set_pose({**v, "2md_flexion": v["2md_flexion"] + 2})
    t1 = tip("2distph")
    set_pose(v)
    t0, j = tip("2distph"), g("2distph")
    side = g("3proxph") - g("2proxph")
    up = (j - t0) / np.linalg.norm(j - t0)
    n = t1 - t0
    n -= (n @ up) * up
    n /= np.linalg.norm(n)
    lat = np.cross(up, n)
    return pad("2distph"), n, up, float((j - pad("2distph")) @ up), lat * np.sign(lat @ side)


def middle_onto_face(v):
    """The middle finger's knuckle that lays its pad on the index's face, and its pad's sideways place."""
    p, n, _, _, lat = face(v)
    q = {**v, "3mcp_flexion": v["2mcp_flexion"], "3pm_flexion": v["2pm_flexion"], "3md_flexion": v["2md_flexion"]}
    for _ in range(5):
        set_pose(q)
        o = (pad("3distph") - p) @ n
        set_pose({**q, "3mcp_flexion": q["3mcp_flexion"] + 1})
        q["3mcp_flexion"] -= o / ((pad("3distph") - p) @ n - o)
    set_pose(q)
    return round(float(q["3mcp_flexion"]), 1), float((pad("3distph") - p) @ lat)


res = {"thumbTurn": TURN, "licence": "Derived from the ARMS hand and wrist model (McFarland DC, Binder-Markey BI, Nichols JA, Wohlman SJ, de Bruin M, Murray WM (2021). bioRxiv 2021.12.28.474357): NON-COMMERCIAL use only.",
       "coords": ["cmc_flexion", "cmc_abduction", "mp_flexion", "ip_flexion"] + [f"{d}{j}_flexion" for d in "2345" for j in ("mcp", "pm", "md")],
       "widths": {}, "candidates": {}}
for mm in [int(x) for x in sys.argv[4].split(",")]:
    base = [float(np.interp(mm, *zip(*MEASURED[j]))) for j in ("mcp", "pip", "dip")]
    want = mm / 1000 + TISSUE
    hits = []
    offsets = [(a, b, c) for a in range(-60, 21, 5) for b in range(-20, 21, 5) for c in range(-20, 21, 5) if base[1] + b >= 0 and base[2] + c >= 0]
    best = math.inf
    for off in sorted(offsets, key=lambda o: math.hypot(*o)):
        if math.hypot(*off) > best + SLACK:
            break
        v = index_values(*(x + o for x, o in zip(base, off)))
        p, n, up, top, lat = face(v)
        gap = (T[..., 0, :] - p) @ n - want
        cross = np.argwhere(gap[..., :-1] * gap[..., 1:] < 0)
        if not len(cross):
            continue
        mid, span = middle_onto_face(v)
        for i, j, k, m in cross:
            u = gap[i, j, k, m] / (gap[i, j, k, m] - gap[i, j, k, m + 1])
            P = T[i, j, k, m] + u * (T[i, j, k, m + 1] - T[i, j, k, m])
            r = P[0] - p
            if abs(r @ up) > 0.006 or r @ up > top or not -SIDE <= r @ lat <= span or (P[1] - p) @ n < want - TISSUE / 2 - 0.003:
                continue
            faces = float(pad_off(P[2] / np.linalg.norm(P[2]), n))
            if faces > PAD_OFF:
                continue
            c = math.sqrt(sum(o * o for o in off) + (MPS[i] - MP0) ** 2 + (IPS[j] - IP0) ** 2 + (PER_MM * 1000 * min(0.0, r @ lat)) ** 2 + faces ** 2)
            best = min(best, c)
            hits.append((c, off, v, mid, span, thumb_values(MPS[i], IPS[j], round(float(FL[m] + u * (FL[m + 1] - FL[m])), 1), AB[k])))
    hits = sorted((h for h in hits if h[0] <= best + SLACK), key=lambda h: h[0])
    if not hits:
        print(f"{mm} mm: the thumb can't oppose the fingers")
        continue
    if len(hits) > KEEP:  # evenly over the list, so every kind of posture stays in
        hits = [hits[round(i * (len(hits) - 1) / (KEEP - 1))] for i in range(KEEP)]
    out = []
    for c, off, v, mid, span, th in hits:
        pose = {**v, "3mcp_flexion": mid, **{f"{d}mcp_flexion": v["2mcp_flexion"] for d in "45"},
                **{f"{d}{j}_flexion": v[f"2{j}_flexion"] for d in "345" for j in ("pm", "md")}, **{f"{d}mcp_abduction": TILT for d in "2345"}, **th}
        p, n, up, top, lat = face(v)
        set_pose(pose)
        r = pad("distal_thumb") - p
        faces = float(pad_off(thumb_points(pose)[2], n))
        for i in range(muscles.getSize()):
            muscles.get(i).setActivation(state, 1.0)
        model.equilibrateMuscles(state)
        model.realizeDynamics(state)
        ms = {}
        for i in range(muscles.getSize()):
            m = muscles.get(i)
            ms[m.getName()] = {"active": round(m.getActiveFiberForceAlongTendon(state), 2), "max": round(m.getMaxIsometricForce(), 1),
                               "arms": {q: round(m.computeMomentArm(state, cs.get(q)), 6) for q in res["coords"]}}
        out.append({"posture": {"pose": pose, "contact": "dip", "face": {"point": [round(float(x), 6) for x in p], "n": [round(float(x), 6) for x in n], "up": [round(float(x), 6) for x in up], "top": round(top, 5)}, "muscles": ms},
                    "thumbBase": {**th, "gapMm": round(float(r @ n - TISSUE) * 1000, 1), "alongFaceMm": round(float(r @ up) * 1000, 1), "sideMm": round(float(r @ lat) * 1000, 1), "middleMm": round(span * 1000, 1), "padOffDeg": round(faces, 1), "change": round(c, 1), "offsets": list(off)}})
    res["widths"][f"w{mm}"] = mm
    res["candidates"][f"w{mm}"] = out
    b = out[0]["thumbBase"]
    print(f"{mm} mm: {len(out)} kept, least change {best:.0f} deg {b['offsets']}, thumb MP {b['mp_flexion']} IP {b['ip_flexion']} base {b['cmc_flexion']}/{b['cmc_abduction']}, gap {b['gapMm']}, up {b['alongFaceMm']}, side {b['sideMm']} of {b['middleMm']} mm")
with open(sys.argv[3], "w") as f:
    json.dump(res, f)
