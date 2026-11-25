// Shared deterministic math + translation choreography (used by 3D scene and DOM codon strip).

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
export const seg = (p: number, a: number, b: number) => clamp01((p - a) / (b - a))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
export const smooth = (t: number) => t * t * (3 - 2 * t)

// Translation (24 s): 4 elongation cycles, then stop codon + release, then a clear end hold (p ≥ 0.92).
export const CYCLE_START = 0.04
export const CYCLE_LEN = 0.165

export function tlU(k: number, p: number) {
  const s = CYCLE_START + (k - 1) * CYCLE_LEN
  return seg(p, s, s + CYCLE_LEN)
}
export const tlArrive = (k: number, p: number) => (k < 1 || k > 4 ? 0 : easeOut(seg(tlU(k, p), 0, 0.4)))
export const tlTransfer = (k: number, p: number) => (k < 1 || k > 4 ? 0 : ease(seg(tlU(k, p), 0.4, 0.6)))
export const tlMove = (k: number, p: number) => (k < 1 || k > 4 ? 0 : ease(seg(tlU(k, p), 0.6, 0.9)))
export function tlShift(p: number) {
  let s = 0
  for (let k = 1; k <= 4; k++) s += tlMove(k, p)
  return s
}
export const tlRelease = (p: number) => ease(seg(p, 0.78, 0.86))

// Termination (after the fourth cycle ends at 0.70): stop codon in the A site, a release factor
// binds, the chain is freed, and the two remaining tRNAs leave. No amino acid for the stop codon.
export const TL_CYCLES_END = CYCLE_START + 4 * CYCLE_LEN
export const TL_RELEASE_START = 0.78
export const tlFactorIn = (p: number) => easeOut(seg(p, 0.72, 0.78))
export const tlFactorOut = (p: number) => ease(seg(p, 0.86, 0.91))
/** Released chain moves out to an unobstructed presentation pose beside the ribosome. */
export const tlPresent = (p: number) => ease(seg(p, 0.85, 0.92))
/** Departure of the tRNA left in the E site (j = 3) and the P site (j = 4). */
export const tlTerminalExit = (j: number, p: number) =>
  j === 3 ? ease(seg(p, 0.74, 0.83)) : j === 4 ? ease(seg(p, 0.83, 0.9)) : 0

/** Codon index currently in the P site (0 = AUG initiator). */
export const pSiteCodon = (p: number) => Math.min(4, Math.round(tlShift(p)))

/** Index (0–5) of the codon currently in the reading (A) position. */
export const readingCodon = (p: number) => Math.min(5, Math.round(tlShift(p)) + 1)

export const CODONS = [
  { codon: "AUG", aa: "Met" },
  { codon: "GCU", aa: "Ala" },
  { codon: "UUC", aa: "Phe" },
  { codon: "GAA", aa: "Glu" },
  { codon: "CUG", aa: "Leu" },
  { codon: "UAA", aa: "Stop" },
]
