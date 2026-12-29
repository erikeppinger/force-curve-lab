#!/usr/bin/env python3
"""Pinch-block postures with the fingers lying along the block's face, from the ARMS hand model.

    python tools/arms_pinch_contact.py Hand_Wrist_Model_for_development.osim candidates.json [widths]
    node tools/pinch-posture.mjs candidates.json [more.json ...]

widths (optional): comma-separated block widths in mm (default 20-80 in 10 mm steps). The widths don't
depend on each other: run one process per width at the same time, one output file each (about
a minute). The second step picks one thumb posture per width and writes the app's data.

The four-finger pinch block grip: the fingers nearly straight, lying on one face, the thumb on the
other. For each block width (20-80 mm) the index finger takes the posture with the MOST of the
finger on the face that still lets the thumb reach across: straight (PIP = DIP = 0: contact up to
the knuckle), else bent at the PIP only (contact up to the PIP), else bent at the DIP too
(the distal phalanx alone); within that, the least PIP + DIP bending, then the least knuckle
bending (the hand stays above the block, its web on the top edge, as in a plate pinch; bending the
knuckles hangs the hand off one side). For these fingers, and with the knuckles bent one step
(5°) more, every thumb base that reaches across with its pad facing the block (PAD_OFF; the thumb is
turned about its own length, arms_thumb.py) at most SIDE outside the index pad is written (abduction in 0.5° steps);
tools/pinch-posture.mjs takes the one with which the whole hand holds the largest block. (Until 2026-12-24 the thumb with the hardest squeeze of its own was taken
here: on blocks up to 52 mm that put its pad high on the face, where the hand holds less, and the
largest block jumped between 52 and 55 mm.) The face lies on the index's distal phalanx (its pad 60% along it, facing as the bone's
palm side does); the thumb pad must lie the width + 16 mm of soft tissue (estimate) straight
across it (within 1 mm), below the face's top edge (the last joint on the face) and with the
thumb's MP joint outside the block, and the thumb's base 4° inside ARMS's ranges (at their ends it is
weak; estimate). The middle, ring and little fingers take the index's PIP and
DIP; their knuckles are set so that their pads lie on the same face. The thumb's MP and IP stay at
Vigouroux et al.'s wide-object values. This only asks what the ARMS hand can reach (an estimate,
no measured block postures exist). Then, as tools/arms_pinch_span.py does, every muscle's moment
arms about COORDS and its active force at full activation are written, and the face (ground
frame: point = the index pad, n towards the thumb, up = along the face towards the knuckles, top
= the top edge's height above the pad) for tools/arms_hand_export.py.
LICENCE: ARMS is NON-COMMERCIAL only; the JSON says so.
"""
import json
import math
import sys

import numpy as np
import opensim as osim
from arms_thumb import PAD_OFF, TILT, TURN, load_model, pad_off

src, out = sys.argv[1:3]
TISSUE = 0.016
THUMB = {"mp_flexion": 3.5, "ip_flexion": 13.3}  # Vigouroux et al. 2011, wide objects
WIDTHS = [float(x) if "." in x else int(x) for x in sys.argv[3].split(",")] if len(sys.argv) > 3 else list(range(20, 81, 10))  # wider: only the fingertips reach, with the little finger's knuckle bent back 35° at 90 mm; none at 100-110 mm
FLS, ABS = np.arange(-41, 11.1, 2), np.arange(-21, 21.1, 0.5)
KNUCKLE_STEP = 5
SIDE = 0.022  # m: how far the thumb pad may lie to the outside of the index pad (the pads still overlap the index finger's side of the face; estimate)
DIGITS = "2345"

model, state = load_model(src)
cs = model.getCoordinateSet()
for i in range(cs.getSize()):
    cs.get(i).setClamped(state, False)
muscles = model.getMuscles()
bodies = model.getBodySet()
names = [muscles.get(i).getName() for i in range(muscles.getSize())]
COORDS = ["cmc_flexion", "cmc_abduction", "mp_flexion", "ip_flexion"] + [f"{d}{j}_flexion" for d in DIGITS for j in ("mcp", "pm", "md")]


def set_pose(values):
    for i in range(cs.getSize()):
        c = cs.get(i)
        if not c.isConstrained(state):
            c.setValue(state, math.radians(values.get(c.getName(), TILT if c.getName().endswith("mcp_abduction") else 0.0)), False)
    model.assemble(state)
    model.realizePosition(state)


def g(body):
    p = bodies.get(body).getPositionInGround(state)
    return np.array([p.get(0), p.get(1), p.get(2)])


def tip_offset(prox, dist, length):
    """The tip in the distal body's frame: `length` along the distal bone's line, all joints straight."""
    set_pose({})
    a, b = g(prox), g(dist)
    d = (b - a) / np.linalg.norm(b - a) * length
    return model.getGround().expressVectorInAnotherFrame(state, osim.Vec3(*d), bodies.get(dist))


LEN = {"2": 0.0187, "3": 0.0186, "4": 0.0185, "5": 0.0170}  # distal phalanges, as tools/arms_hand_export.py
TIPS = {**{f"{d}distph": tip_offset(f"{d}midph", f"{d}distph", LEN[d]) for d in DIGITS},
        "distal_thumb": tip_offset("proximal_thumb", "distal_thumb", 0.025)}


def tip(dist):
    t = bodies.get(dist).findStationLocationInGround(state, TIPS[dist])
    return np.array([t.get(0), t.get(1), t.get(2)])


def pad(dist):
    return g(dist) + 0.6 * (tip(dist) - g(dist))


def face(pose):
    """The index pad, the face normal (towards the palm side of the distal phalanx) and 'up' along it."""
    set_pose({**pose, "2md_flexion": pose["2md_flexion"] + 2})
    t1 = tip("2distph")
    set_pose(pose)
    t0, p = tip("2distph"), pad("2distph")
    up = g("2distph") - t0
    up /= np.linalg.norm(up)
    n = t1 - t0  # the tip moves to the palm side as the DIP bends
    n -= (n @ up) * up
    return p, n / np.linalg.norm(n), up


def mode_of(pip, dip):
    return "mcp" if pip == 0 and dip == 0 else "pip" if dip == 0 else "dip"


def towards_middle(n, up):
    """Along the row of fingers, from the index towards the middle finger (current pose)."""
    lat = np.cross(up, n)
    return lat * np.sign(lat @ (g("3proxph") - g("2proxph")))


def thumb_table():
    """The thumb on its base's grid (abduction x flexion): pad, MP joint and the way its pad faces, in the ground
    frame. They depend only on the thumb's own angles, so the finger search needs no further thumb poses."""
    T = np.zeros((len(ABS), len(FLS), 3, 3))
    for i, ab in enumerate(ABS):
        for k, fl in enumerate(FLS):
            T[i, k] = thumb_at(float(fl), float(ab))
    return T


def thumb_at(fl, ab):
    v = {**THUMB, "cmc_flexion": fl, "cmc_abduction": ab}
    set_pose({**v, "ip_flexion": v["ip_flexion"] + 2})
    t1 = tip("distal_thumb")
    set_pose(v)
    t0, j = tip("distal_thumb"), g("distal_thumb")
    ax = (t0 - j) / np.linalg.norm(t0 - j)
    pulp = t1 - t0  # the tip moves to the pad's side as the IP bends
    pulp -= (pulp @ ax) * ax
    return pad("distal_thumb"), g("proximal_thumb"), pulp / np.linalg.norm(pulp)


def thumb_fit(fingers, mm):
    """Thumb bases that put its pad `mm` across the face, facing it (PAD_OFF), all along the abduction range,
    and the face's top edge above the index pad. None if none."""
    p, n, up = face(fingers)
    lat = towards_middle(n, up)
    top = {"mcp": g("2proxph"), "pip": g("2midph"), "dip": g("2distph")}[mode_of(fingers["2pm_flexion"], fingers["2md_flexion"])]
    top_up = (top - p) @ up
    want = mm / 1000 + TISSUE
    gap = (TABLE[:, :, 0] - p) @ n - want
    found = []
    for i, k in np.argwhere(gap[:, :-1] * gap[:, 1:] < 0):  # the flexion that reaches: between the grid's points
        u = gap[i, k] / (gap[i, k] - gap[i, k + 1])
        q, m, pulp = TABLE[i, k] + u * (TABLE[i, k + 1] - TABLE[i, k])
        if (q - p) @ up < top_up - 0.005 and (m - p) @ n > want - TISSUE / 2 - 0.003 and (q - p) @ lat >= -SIDE and pad_off(pulp / np.linalg.norm(pulp), n) <= PAD_OFF:
            found.append({"cmc_flexion": round(float(FLS[k] + u * (FLS[k + 1] - FLS[k])), 1), "cmc_abduction": float(ABS[i])})
    return (found, top_up) if found else None


def others_onto_face(pose):
    """Middle, ring and little: their PIP and DIP as the index's, their knuckle set so their pads lie on its face."""
    pose = dict(pose)
    for d in "345":
        pose[f"{d}pm_flexion"], pose[f"{d}md_flexion"] = pose["2pm_flexion"], pose["2md_flexion"]
        for _ in range(5):  # Newton on the knuckle
            set_pose(pose)
            p, n, _ = face(pose)
            o = (pad(f"{d}distph") - p) @ n
            q = {**pose, f"{d}mcp_flexion": pose[f"{d}mcp_flexion"] + 1}
            set_pose(q)
            slope = (pad(f"{d}distph") - p) @ n - o
            pose[f"{d}mcp_flexion"] = round(pose[f"{d}mcp_flexion"] - o / slope, 1)
    return pose


CANDIDATES = {"mcp": [(0, 0)], "pip": [(p, 0) for p in range(5, 61, 5)], "dip": [(p, d) for d in range(5, 41, 5) for p in range(0, 61, 10)]}


def fingers_for(mm):
    """The finger posture with the most of the finger on the face that lets the thumb reach across: (mode, fingers) or None."""
    for mode in ("mcp", "pip", "dip"):
        for pip, dip in sorted(CANDIDATES[mode], key=lambda c: c[0] + c[1]):
            for mcp in sorted(range(-10, 91, KNUCKLE_STEP), key=abs):  # the least knuckle bending first
                fingers = {f"{d}{j}_flexion": v for d in DIGITS for j, v in (("mcp", mcp), ("pm", pip), ("md", dip))}
                if thumb_fit(fingers, mm):
                    return mode, fingers
    return None


TABLE = thumb_table()
res = {"thumbTurn": TURN, "licence": "Derived from the ARMS hand and wrist model (McFarland DC, Binder-Markey BI, Nichols JA, Wohlman SJ, de Bruin M, Murray WM (2021). bioRxiv 2021.12.28.474357): NON-COMMERCIAL use only.",
       "coords": COORDS, "widths": {}, "candidates": {}}
for mm in WIDTHS:
    found = fingers_for(mm)
    if not found:
        print(f"{mm} mm: the thumb can't reach across")
        continue
    mode, first = found
    out_list, bases = [], []
    for more in (0, KNUCKLE_STEP):  # the least knuckle bending, and one step more (there the thumb isn't at the edge of its reach)
        fingers = {**first, **{f"{d}mcp_flexion": first["2mcp_flexion"] + more for d in DIGITS}}
        fit = thumb_fit(fingers, mm)
        if not fit:
            continue
        thumbs, top_up = fit
        base = others_onto_face({**fingers, **THUMB, **thumbs[0]})
        bases.append((fingers["2mcp_flexion"], [float(base[f"{d}mcp_flexion"]) for d in "345"], len(thumbs)))
        for thumb in thumbs:
            pose = {**base, **thumb, **{f"{d}mcp_abduction": TILT for d in DIGITS}}
            set_pose(pose)
            p, n, up = face(pose)
            for m in names:
                muscles.get(m).setActivation(state, 1.0)
            model.equilibrateMuscles(state)
            model.realizeDynamics(state)
            posture = {"pose": pose, "contact": mode,
                       "face": {"point": [round(v, 6) for v in p], "n": [round(v, 6) for v in n], "up": [round(v, 6) for v in up], "top": round(float(top_up), 5)},
                       "muscles": {m: {"active": round(muscles.get(m).getActiveFiberForceAlongTendon(state), 2),
                                       "max": round(muscles.get(m).getMaxIsometricForce(), 1),
                                       "arms": {c: round(muscles.get(m).computeMomentArm(state, cs.get(c)), 6) for c in COORDS}} for m in names}}
            t = pad("distal_thumb")
            out_list.append({"posture": posture, "thumbBase": {**thumb, "gapMm": round(float((t - p) @ n - TISSUE) * 1000, 1), "alongFaceMm": round(float((t - p) @ up) * 1000, 1),
                                                                  "sideMm": round(float((t - p) @ towards_middle(n, up)) * 1000, 1), "padOffDeg": round(float(pad_off(thumb_at(thumb["cmc_flexion"], thumb["cmc_abduction"])[2], n)), 1)}})
    res["widths"][f"w{mm}"] = mm
    res["candidates"][f"w{mm}"] = out_list
    print(f"{mm} mm: contact to the {mode.upper()}; PIP {first['2pm_flexion']}, DIP {first['2md_flexion']};",
          "; ".join(f"index MCP {m} (middle/ring/little {o}): {n} thumb postures" for m, o, n in bases))
with open(out, "w") as f:
    json.dump(res, f)
print(f"wrote {out}")
