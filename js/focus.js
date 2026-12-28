// One muscle picked out in a figure (`state.focus`): which exercise muscles a shape or label stands for, and
// dimming the others. The 3D overview draws the picked muscle alone itself (view3d.js); this serves the 2D
// figures, the single-joint and trunk 3D views, and the detailed 3D view. The figures say what a shape is in
// its title ("Vastus lateralis · part of Quadriceps: 40%", "Soleus") and in their labels ("Soleus 40%").

// Names in the figures that aren't the exercise's own names for its muscles.
const ALSO = {
  "Gastrocnemius": ["gastroc-medial", "gastroc-lateral", "gastrocnemius"], "Front deltoid": ["anterior-deltoid"], "Biceps": ["biceps"],
};
const GROUPS = { "Wrist flexors": false, "Wrist extensors": false, "Finger flexors": true }; // by the muscles' `grip` flag

/** Ids of the exercise muscles a title or label names; [] when it names none. */
export function muscleIdsOf(text, muscles) {
  const t = text.replace(/^.* · part of /, "").trim();
  const begins = (name) => t.startsWith(name) && !/^[\w-]/.test(t.slice(name.length)); // whole words
  const own = muscles.filter((m) => begins(m.name)).sort((a, b) => b.name.length - a.name.length)[0];
  if (own) return [own.id];
  for (const [name, grip] of Object.entries(GROUPS)) if (begins(name)) return muscles.filter((m) => Boolean(m.grip) === grip).map((m) => m.id);
  for (const [name, ids] of Object.entries(ALSO)) if (begins(name)) return ids.filter((id) => muscles.some((m) => m.id === id));
  return [];
}

/** Mark the figure's muscles and their labels (`data-muscle`, for taps) and dim all but `focus` (null: none). */
export function markMuscles(svg, muscles, focus) {
  const known = new Map(), idsOf = (t) => { if (!known.has(t)) known.set(t, muscleIdsOf(t, muscles)); return known.get(t); };
  const mark = (n, ids) => {
    if (ids.length) n.dataset.muscle = ids.includes(focus) ? focus : ids[0];
    n.classList.toggle("m-off", Boolean(focus) && !ids.includes(focus));
  };
  for (const title of svg.querySelectorAll("title")) {
    const n = title.parentElement, ids = idsOf(title.textContent);
    if (ids.length || /not (estimated|modelled) here/.test(title.textContent)) mark(n, ids);
  }
  for (const n of svg.querySelectorAll("text.fig-label")) { const ids = idsOf(n.textContent); if (ids.length) mark(n, ids); }
}

/** The muscle at a point of the screen, by its shape or label; round a finger also just beside them. Null: none. */
export function muscleAt(svg, x, y, touch = false) {
  const shape = (px, py) => document.elementsFromPoint(px, py).map((n) => n.closest?.("[data-muscle]")).find((n) => n && svg.contains(n))?.dataset.muscle;
  const label = (pad) => [...svg.querySelectorAll("text[data-muscle]")].map((n) => {
    const r = n.getBoundingClientRect(), dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
    return { id: n.dataset.muscle, d: Math.hypot(dx, dy) };
  }).filter((q) => q.d <= pad).sort((a, b) => a.d - b.d)[0]?.id;
  const near = () => { for (let i = 0; i < 8; i++) { const id = shape(x + 10 * Math.cos((i * Math.PI) / 4), y + 10 * Math.sin((i * Math.PI) / 4)); if (id) return id; } return null; };
  return label(0) ?? shape(x, y) ?? label(touch ? 14 : 4) ?? (touch ? near() : null);
}
