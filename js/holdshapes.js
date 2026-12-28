// Shapes of the holding (isometric) muscles for the 3D figure: sheets on the back as the body is drawn, and the
// finger flexors along the forearm. Where they start and end follows general anatomy (origins and insertions by
// spinal level and landmark), set on the drawn body by eye: display only, no loads come from here.
import { strand, trunkBack } from "./body3d.js";

const add = (a, d, k) => ({ x: a.x + d.x * k, y: a.y + d.y * k, z: a.z + d.z * k });
const lerp = (a, b, t) => add(a, { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z }, t);
const SIDES = [1, -1], N = 9;
const thin = (s) => 0.004 + 0.006 * Math.sin(Math.PI * Math.min(1, Math.max(0, s))) ** 0.8; // a flat sheet's edge
const belly = (r) => (s) => 0.35 * r + 0.65 * r * Math.sin(Math.PI * Math.min(1, Math.max(0, s))) ** 0.7;
const both = (make) => SIDES.map((side) => ({ side: side > 0 ? 0 : 1, strands: make(side) }));

/**
 * The back as drawn: `S` shoulders, `mid` and `hips` points on the trunk's axis; `up` / `post` of the upper half
 * (towards the head / behind the back), `postLow` of the lower half, `neckUp` / `neckPost` of a head out of line with it; `right`: the body's right.
 */
export function backShapes({ S, mid, hips, up, post, postLow = post, right, neckUp = up, neckPost = post }) {
  // A point on the back's skin: s = share of the way from the shoulders to the hips, z = m from the midline.
  const at = (s, z) => {
    const c = s < 0.5 ? lerp(S, mid, 2 * s) : lerp(mid, hips, 2 * s - 1), k = Math.max(0, Math.min(1, (s - 0.4) / 0.2));
    return add(add(c, lerp(post, postLow, k), trunkBack(s, z) - 0.004), right, z);
  };
  // Above the shoulders: h m up along the neck.
  const neck = (h, z) => add(add(add(S, neckUp, h), neckPost, 0.07 - 0.02 * Math.min(1, h / 0.1)), right, z);
  return {
    /** The columns beside the spine, sacrum to mid-back. */
    lower: () => both((q) => [strand("es", 0, [at(1, q * 0.02), at(0.75, q * 0.022), at(0.48, q * 0.022)], belly(0.011), undefined, N), strand("es", 1, [at(1, q * 0.04), at(0.75, q * 0.055), at(0.48, q * 0.055)], belly(0.011), undefined, N)]),
    /** The same columns, mid-back to the base of the neck. */
    upper: () => both((q) => [strand("es", 0, [at(0.52, q * 0.02), at(0.25, q * 0.018), at(0.03, q * 0.016)], belly(0.009), undefined, N), strand("es", 1, [at(0.52, q * 0.052), at(0.25, q * 0.044), at(0.03, q * 0.032)], belly(0.009), undefined, N)]),
    /** Splenius and semispinalis: upper back to the skull. */
    neck: () => both((q) => [strand("neck", 0, [at(0.16, q * 0.012), at(0.02, q * 0.014), neck(0.06, q * 0.014), neck(0.13, q * 0.014)], belly(0.009), undefined, N), strand("neck", 1, [at(0.1, q * 0.026), at(0.01, q * 0.032), neck(0.06, q * 0.034), neck(0.125, q * 0.042)], belly(0.009), undefined, N)]),
    /** Latissimus dorsi: from the spine (T7 down) and the pelvis' crest round the ribs to the upper arm. `arms`: per side { side, from, dir } of the upper arm. */
    lats: (arms) => arms.map(({ side: q, from, dir }) => ({ side: q > 0 ? 0 : 1, strands: [[0.36, 0.012], [0.55, 0.012], [0.74, 0.014], [0.9, 0.07]].map(([s, z], i) => strand("lat", i, [at(s, q * z), at(s * 0.72 + 0.03, q * (0.085 + 0.012 * i)), at(0.2 + 0.05 * i, q * 0.138), add(from, dir, 0.06 + 0.012 * i)], thin, undefined, 11)) })),
    /** Trapezius (skull and neck to the shoulder's top, spine to the blade) and rhomboids (spine to the blade's inner edge). */
    traps: () => both((q) => [
      strand("trap", 0, [neck(0.12, q * 0.018), neck(0.05, q * 0.05), add(add(S, right, q * 0.155), post, 0.03)], thin, undefined, N),
      strand("trap", 1, [neck(0.03, q * 0.01), at(0.02, q * 0.08), add(add(S, right, q * 0.16), post, 0.045)], thin, undefined, N),
      strand("trap", 2, [at(0.08, q * 0.01), at(0.09, q * 0.07), at(0.08, q * 0.135)], thin, undefined, N),
      strand("trap", 3, [at(0.22, q * 0.01), at(0.2, q * 0.05), at(0.15, q * 0.09)], thin, undefined, N),
      strand("trap", 4, [at(0.34, q * 0.01), at(0.32, q * 0.04), at(0.3, q * 0.075)], thin, undefined, N),
    ]),
    /** Lower trapezius of one side: spine (T4–T12) up to the blade. */
    lowerTrap: (q) => ({ side: 0, strands: [[0.2, 0.13, 0.1], [0.34, 0.14, 0.085], [0.48, 0.16, 0.075]].map(([s, e, z], i) => strand("trap", i, [at(s, q * 0.01), at((s + e) / 2, q * 0.045), at(e, q * z)], thin, undefined, N)) }),
    /** Serratus anterior: slips from the ribs at the side of the chest back to the blade's inner edge, under the blade. */
    serratus: () => both((q) => [0.2, 0.28, 0.36, 0.45].map((s, i) => { // the side's skin: on the axis' level, 15 cm out
      const c = lerp(S, mid, 2 * s);
      return strand(`serratus${i}`, 0, [add(add(c, right, q * 0.135), post, -0.055), add(add(c, right, q * 0.158), post, 0.01), at(0.16 + 0.05 * i, q * 0.085)], belly(0.009), undefined, N);
    })),
  };
}

/** The finger flexors of forearms { side, from (elbow), to (hand) }: a belly over the upper half, tendons on to the hand. */
export const gripShapes = (arms) => arms.map(({ side, from, to }) => ({ side: side > 0 ? 0 : 1, strands: [strand("flexors", 0, [lerp(from, to, 0.06), lerp(from, to, 0.97)], (s) => 0.006 + 0.016 * Math.sin(Math.PI * Math.min(1, Math.max(0, s / 0.72))) ** 0.8, [0, 0.68], N)] }));

/** Scene lines of a holding muscle: one group per side, drawn like the main muscles (js/view3d.js) in the holding colour. */
export const holdLines = (h, level, title) => h.shape().flatMap(({ side, strands }) => strands.flatMap((s) => s.st.slice(1).map((q, i) => ({
  kind: "line", a: s.st[i].p, b: q.p, w: 2 * Math.max(s.st[i].r, q.r), radii: [s.st[i].r, q.r], cls: "muscle-on hold", opacity: level, title, group: `hold-${h.id}`, side, strands: [s],
}))));
