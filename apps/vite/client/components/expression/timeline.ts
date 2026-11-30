// Shared deterministic math + translation choreography (used by 3D scene and DOM codon strip).

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
export const seg = (p: number, a: number, b: number) => clamp01((p - a) / (b - a))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
export const smooth = (t: number) => t * t * (3 - 2 * t)

// Translation (40 s): initiation (the free message has no ribosome or tRNA at first → the small subunit,
// already carrying the initiator tRNA, loads at the 5′ cap and scans to AUG → the large subunit joins),
// 4 elongation cycles, stop codon + release factor, chain release, then recycling: the subunits
// separate and release the last (empty) tRNA and the message. Clear end hold from p = 0.89.
export const TL_INIT_TRNA = [0.035, 0.1] as const
export const TL_SCAN = [0.1, 0.17] as const
export const TL_JOIN = [0.17, 0.225] as const
/** Small subunit + initiator tRNA (pre-initiation complex) arriving at the 5′ cap (0 → 1). */
export const tlInitArrive = (p: number) => easeOut(seg(p, TL_INIT_TRNA[0], TL_INIT_TRNA[1]))
/** Scanning from the cap to the AUG start codon (0 at the cap → 1 at AUG). */
export const tlScan = (p: number) => ease(seg(p, TL_SCAN[0], TL_SCAN[1]))
/** Large subunit joining the initiation complex (0 away → 1 docked). */
export const tlJoin = (p: number) => ease(seg(p, TL_JOIN[0], TL_JOIN[1]))
/** Subunits separating from the message after termination (0 → 1). */
export const tlSplit = (p: number) => ease(seg(p, 0.82, 0.89))

export const CYCLE_START = 0.235
export const CYCLE_LEN = 0.1

export function tlU(k: number, p: number) {
  const s = CYCLE_START + (k - 1) * CYCLE_LEN
  return seg(p, s, s + CYCLE_LEN)
}
export const tlArrive = (k: number, p: number) =>
  k < 1 || k > 4 ? 0 : easeOut(seg(tlU(k, p), 0, 0.4))
export const tlTransfer = (k: number, p: number) =>
  k < 1 || k > 4 ? 0 : ease(seg(tlU(k, p), 0.4, 0.6))
export const tlMove = (k: number, p: number) =>
  k < 1 || k > 4 ? 0 : ease(seg(tlU(k, p), 0.6, 0.9))
export function tlShift(p: number) {
  let s = 0
  for (let k = 1; k <= 4; k++) s += tlMove(k, p)
  return s
}
export const tlRelease = (p: number) => ease(seg(p, 0.69, 0.75))

// Termination (after the fourth cycle ends at 0.635): stop codon in the A site, a release factor
// binds, the chain is freed, and the two remaining tRNAs leave. No amino acid for the stop codon.
export const TL_CYCLES_END = CYCLE_START + 4 * CYCLE_LEN
export const TL_RELEASE_START = 0.69
export const tlFactorIn = (p: number) => easeOut(seg(p, 0.645, 0.69))
export const tlFactorOut = (p: number) => ease(seg(p, 0.765, 0.81))
/** Released chain moves out to an unobstructed presentation pose beside the ribosome. */
export const tlPresent = (p: number) => ease(seg(p, 0.75, 0.82))
/** Departure of the tRNA left in the E site (j = 3) and the P site (j = 4). */
export const tlTerminalExit = (j: number, p: number) =>
  j === 3 ? ease(seg(p, 0.655, 0.72)) : j === 4 ? ease(seg(p, 0.82, 0.88)) : 0

/**
 * Codon currently in the P site (0 = AUG initiator), or −1 when no ribosome sits on a codon: before
 * scanning reaches AUG and after the subunits have separated.
 */
export const pSiteCodon = (p: number) =>
  p < TL_SCAN[1] || tlSplit(p) > 0.5 ? -1 : Math.min(4, Math.round(tlShift(p)))

/** Codon (0–5) in the reading (A) site; −1 until the large subunit has joined and after separation. */
export const readingCodon = (p: number) =>
  p < TL_JOIN[1] || tlSplit(p) > 0.5 ? -1 : Math.min(5, Math.round(tlShift(p)) + 1)

export const CODONS = [
  { codon: "AUG", aa: "Met" },
  { codon: "GCU", aa: "Ala" },
  { codon: "UUC", aa: "Phe" },
  { codon: "GAA", aa: "Glu" },
  { codon: "CUG", aa: "Leu" },
  { codon: "UAA", aa: "Stop" },
]
