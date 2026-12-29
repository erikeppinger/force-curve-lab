"""The ARMS hand model with its thumb turned about its own long axis (pronation), for the pinch grips.

ARMS's thumb has no such movement: its base only flexes and abducts, so its pad can't face the fingers'
(at best 57-77 deg off on a block) and the search laid the thumb on the block with its side. A real thumb
turns as it opposes the fingers. Here the metacarpal is turned at the base joint and the proximal phalanx
at the MP joint, each about its own length, by a fixed angle; the muscles' points turn with their bones.
The angles are an estimate: the joints' whole ranges of this turn are about 40-50 deg (base) and 34 deg
(MP), but no study of a hand on a block was found.
"""
import numpy as np
import opensim as osim

TURN = {"base": 30.0, "mp": 20.0}  # deg, towards the fingers (estimate: about two thirds of each range)
TILT = -10.0  # deg: the fingers tilted sideways at the knuckles, towards the thumb (ARMS allows 15; estimate)
PAD_OFF = 35  # deg: how far the thumb's pad may face away from straight at the block's face (estimate)


def _matrix(axis, deg):
    a, t = axis / np.linalg.norm(axis), np.radians(deg)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    return np.eye(3) + np.sin(t) * K + (1 - np.cos(t)) * K @ K


def _xyz(R):
    """Body-fixed x-y-z angles of a rotation matrix (OpenSim's frame orientation)."""
    return osim.Vec3(float(np.arctan2(-R[1, 2], R[2, 2])), float(np.arcsin(np.clip(R[0, 2], -1, 1))), float(np.arctan2(-R[0, 1], R[0, 0])))


def load_model(path, turn=None):
    """(model, state) with the thumb turned; turn: other angles than TURN."""
    turn = TURN if turn is None else turn
    model = osim.Model(path)
    state = model.initSystem()
    bodies = model.getBodySet()
    todo = []
    for joint, bone, nxt, deg in (("CMC1b", None, "proximal_thumb", turn["base"]), ("MCP", "proximal_thumb", "distal_thumb", turn["mp"])):
        frame = osim.PhysicalOffsetFrame.safeDownCast(model.getJointSet().get(joint).getChildFrame())
        body = frame.getParentFrame()
        # The bone's length: from its joint's centre to the next joint's, in the bone's own frame.
        o = bodies.get(nxt).findStationLocationInAnotherFrame(state, osim.Vec3(0), body)
        p = frame.get_translation()
        axis = np.array([o.get(i) - p.get(i) for i in range(3)])
        # The child frame turned back by the angle turns the bone forward by it about its joint's centre.
        assert max(abs(frame.get_orientation().get(i)) for i in range(3)) < 1e-9
        todo.append((frame, _xyz(_matrix(axis, deg))))
    for frame, xyz in todo:
        frame.set_orientation(xyz)
    model.finalizeConnections()
    return model, model.initSystem()


def pad_off(pulp, n):
    """How far (deg) the thumb's pad direction is from straight into its face; n: across the block, fingers to thumb."""
    return np.degrees(np.arccos(np.clip(-(pulp @ n), -1, 1)))
