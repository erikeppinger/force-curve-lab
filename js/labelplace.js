// Where the 3D figures' force and lever labels go: beside the body, off the working muscles, the arrows,
// the levers and each other. Pure geometry in screen units (y down), so it can be tested without a page.

const TURNS = Array.from({ length: 16 }, (_, i) => [Math.cos((i * Math.PI) / 8), Math.sin((i * Math.PI) / 8)]);
const STEPS = [10, 22, 38, 60, 90, 130, 180, 240]; // px from the line to the label's edge
const COST = { muscle: 60, line: 25, body: 3 }; // per covered sample point; distance costs 1 per px

const overlap = (a, b, m) => a.x < b.x + b.width + m && b.x < a.x + a.width + m && a.y < b.y + b.height + m && b.y < a.y + a.height + m;
/** The point of box b nearest to p. */
export const nearest = (b, p) => ({ x: Math.max(b.x, Math.min(b.x + b.width, p.x)), y: Math.max(b.y, Math.min(b.y + b.height, p.y)) });

/**
 * labels: [{ id, width, height, a, b }] (a–b: the arrow or lever it names); points: [{ x, y, r, kind }] with
 * kind muscle | line | body; blocked: boxes no label may touch; frame: { x, y, width, height }; k: units per
 * pixel; last: Map id → offset, the previous choice, kept while nearly as good so labels stay still in motion.
 * Returns [{ x, y, width, height, anchor }] in the order given.
 */
export function placeLabels(labels, points, { frame, k = 1, blocked = [], last = new Map() }) {
  const placed = [], pad = 2 * k;
  return labels.map((l) => {
    // The cost of a box, or Infinity once it can no longer beat `limit`.
    const cost = (box, limit) => {
      if (box.x < frame.x + pad || box.y < frame.y + pad || box.x + box.width > frame.x + frame.width - pad || box.y + box.height > frame.y + frame.height - pad) return Infinity;
      let c = 0;
      for (const o of placed) if (overlap(box, o, pad)) c += 2000;
      for (const o of blocked) if (overlap(box, o, pad)) c += 2000;
      for (const q of points) {
        const r = q.r + pad, dx = q.x < box.x ? box.x - q.x : q.x > box.x + box.width ? q.x - box.x - box.width : 0;
        if (dx >= r) continue;
        const dy = q.y < box.y ? box.y - q.y : q.y > box.y + box.height ? q.y - box.y - box.height : 0;
        if (dx * dx + dy * dy < r * r && (c += COST[q.kind]) >= limit) return Infinity;
      }
      return c;
    };
    let best = null;
    const consider = (anchor, dx, dy, bonus = 0) => {
      const box = { x: anchor.x + dx, y: anchor.y + dy, width: l.width, height: l.height };
      const n = nearest(box, anchor), far = Math.hypot(n.x - anchor.x, n.y - anchor.y) / k - bonus;
      if (best && far >= best.c) return; // too far to win, whatever it covers
      const c = cost(box, best ? best.c - far : Infinity) + far;
      if (!best || c < best.c) best = { c, box, anchor, dx, dy, t: anchor.t };
    };
    const at = (t) => ({ x: l.a.x + (l.b.x - l.a.x) * t, y: l.a.y + (l.b.y - l.a.y) * t, t });
    const old = last.get(l.id);
    if (old) consider(at(old.t), old.dx * k, old.dy * k, 30);
    for (const t of [0.5, 0.85, 0.15]) for (const s of STEPS) for (const [c, n] of TURNS) {
      // The label's edge s away from the anchor in this direction.
      consider(at(t), c * s * k + (c - 1) * 0.5 * l.width, n * s * k + (n - 1) * 0.5 * l.height);
    }
    if (!Number.isFinite(best.c)) { // larger than the free frame: at least inside it
      const m = at(0.5);
      best.box = { x: Math.max(frame.x + pad, Math.min(frame.x + frame.width - l.width - pad, m.x)), y: Math.max(frame.y + pad, Math.min(frame.y + frame.height - l.height - pad, m.y)), width: l.width, height: l.height };
    } else last.set(l.id, { dx: best.dx / k, dy: best.dy / k, t: best.t });
    placed.push(best.box);
    return { ...best.box, anchor: best.anchor };
  });
}
