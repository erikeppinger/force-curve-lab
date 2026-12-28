// Where the 3D figures' muscle, force and lever labels go: one place each for a whole lift, beside the body,
// off the working muscles, the arrows, the levers and each other in every position of it. The figure moves,
// the labels stand still and their thin leaders follow. Pure geometry in screen units (y down), so it can be
// tested without a page.

const COST = { muscle: 900, line: 120, body: 40 }; // for a label fully covered; distance costs 1 per px
const CELL = 4; // px, the grid what is covered is noted on
const STEP = { x: 8, y: 6 }; // px between the places tried

const overlap = (a, b, m, mx = m) => a.x < b.x + b.width + mx && b.x < a.x + a.width + mx && a.y < b.y + b.height + m && b.y < a.y + a.height + m;
/** The point of box b nearest to p. */
export const nearest = (b, p) => ({ x: Math.max(b.x, Math.min(b.x + b.width, p.x)), y: Math.max(b.y, Math.min(b.y + b.height, p.y)) });
const side = (a, b, c) => Math.sign((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
const cross = (a, b, c, d) => side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
/** Does the line a–b run through the box? */
const through = (box, a, b) => {
  const [p, q, r, s] = [[0, 0], [1, 0], [1, 1], [0, 1]].map(([i, j]) => ({ x: box.x + i * box.width, y: box.y + j * box.height }));
  return cross(a, b, p, r) || cross(a, b, q, s);
};

/** What the points of all positions cover, as a cost per grid cell, summed up from the top left. */
function coverage(poses, frame, k) {
  const c = CELL * k, nx = Math.ceil(frame.width / c), ny = Math.ceil(frame.height / c), cost = new Float64Array(nx * ny);
  const rank = { body: 1, line: 2, muscle: 3 }, muscle = new Uint8Array(nx * ny);
  for (const points of poses) {
    const kind = new Uint8Array(nx * ny);
    for (const q of points) {
      const r = q.r + 2 * k, X = (q.x - frame.x) / c, Y = (q.y - frame.y) / c, R = r / c;
      for (let j = Math.max(0, Math.floor(Y - R)); j <= Math.min(ny - 1, Math.floor(Y + R)); j++) {
        for (let i = Math.max(0, Math.floor(X - R)); i <= Math.min(nx - 1, Math.floor(X + R)); i++) {
          const dx = Math.max(i - X, 0, X - i - 1), dy = Math.max(j - Y, 0, Y - j - 1);
          if (dx * dx + dy * dy <= R * R) kind[j * nx + i] = Math.max(kind[j * nx + i], rank[q.kind]);
        }
      }
    }
    // A muscle there in any position counts in full, the rest by how long it is there.
    kind.forEach((v, n) => { if (v === 3) muscle[n] = 1; else if (v) cost[n] += (v === 2 ? COST.line : COST.body) / poses.length; });
  }
  const sum = new Float64Array((nx + 1) * (ny + 1));
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    sum[(j + 1) * (nx + 1) + i + 1] = (muscle[j * nx + i] ? COST.muscle : cost[j * nx + i]) + sum[j * (nx + 1) + i + 1] + sum[(j + 1) * (nx + 1) + i] - sum[j * (nx + 1) + i];
  }
  /** Mean cost under a box. */
  return (b) => {
    const at = (v, n) => Math.max(0, Math.min(n, v));
    const i0 = at(Math.floor((b.x - frame.x) / c), nx), i1 = at(Math.ceil((b.x + b.width - frame.x) / c), nx), j0 = at(Math.floor((b.y - frame.y) / c), ny), j1 = at(Math.ceil((b.y + b.height - frame.y) / c), ny);
    const w = nx + 1, n = (i1 - i0) * (j1 - j0);
    return n > 0 ? (sum[j1 * w + i1] - sum[j0 * w + i1] - sum[j1 * w + i0] + sum[j0 * w + i0]) / n : 0;
  };
}

/**
 * labels: [{ id, width, height, anchors }], `anchors` the point it names in each position ({ x, y } or null where
 * it isn't drawn); poses: per position the points to keep off, [{ x, y, r, kind }] with kind muscle | line | body;
 * blocked: boxes no label may touch; frame: { x, y, width, height }; k: units per pixel.
 * Returns a Map id → { x, y, width, height }.
 */
export function layoutLabels(labels, poses, { frame, k = 1, blocked = [] }) {
  const covered = coverage(poses, frame, k), pad = 2 * k, gap = 5 * k, out = new Map();
  const items = labels.map((l) => {
    const pts = l.anchors.filter(Boolean), n = pts.length || 1;
    return { ...l, pts, mean: { x: pts.reduce((s, p) => s + p.x, 0) / n, y: pts.reduce((s, p) => s + p.y, 0) / n } };
  });
  const spots = new Map();
  const place = (l) => {
    const others = items.filter((o) => o !== l && out.has(o.id)).map((o) => { const b = out.get(o.id); return { b, mean: o.mean, end: nearest(b, o.mean) }; });
    const size = `${l.width},${l.height}`;
    if (!spots.has(size)) {
      const list = [];
      for (let y = frame.y + pad; y + l.height <= frame.y + frame.height - pad; y += STEP.y * k) for (let x = frame.x + pad; x + l.width <= frame.x + frame.width - pad; x += STEP.x * k) {
        const box = { x, y, width: l.width, height: l.height };
        if (!blocked.some((b) => overlap(box, b, pad))) list.push({ box, c: covered(box) });
      }
      spots.set(size, list);
    }
    let best = null;
    for (const { box, c: base } of spots.get(size)) {
      let c = base;
      if (best && c >= best.c) continue;
      for (const p of l.pts) { const n = nearest(box, p); c += Math.hypot(n.x - p.x, n.y - p.y) / k / l.pts.length; }
      if (best && c >= best.c) continue;
      const end = nearest(box, l.mean);
      for (const o of others) {
        if (overlap(box, o.b, gap, 2.4 * gap)) c += 2000;
        if (through(o.b, end, l.mean) || through(box, o.end, o.mean)) c += 90; // a leader through a label
        else if (cross(end, l.mean, o.end, o.mean)) c += 50; // two leaders crossing
      }
      if (!best || c < best.c) best = { c, box };
    }
    // Larger than the free frame: at least inside it.
    out.set(l.id, best?.box ?? { x: Math.max(frame.x + pad, Math.min(frame.x + frame.width - l.width - pad, l.mean.x)), y: Math.max(frame.y + pad, Math.min(frame.y + frame.height - l.height - pad, l.mean.y)), width: l.width, height: l.height });
  };
  for (let round = 0; round < 3; round++) items.forEach(place); // again, now that the others have their place
  return out;
}
