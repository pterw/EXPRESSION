// Shared deterministic math + translation choreography (used by 3D scene and DOM codon strip).

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
export const seg = (p: number, a: number, b: number) => clamp01((p - a) / (b - a))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)
export const smooth = (t: number) => t * t * (3 - 2 * t)

// Translation: load and scan to AUG, join, elongate, release the chain, then recycle the subunits.
// The stop codon adds no amino acid. The final state holds from TL.SPLIT[1] (0.89).
export const TL = {
  LOAD: [0.035, 0.1],
  SCAN: [0.1, 0.17],
  JOIN: [0.17, 0.225],
  CYCLE_START: 0.235,
  CYCLE_LEN: 0.1,
  CYCLES: 4,
  ARRIVE: [0, 0.4],
  TRANSFER: [0.4, 0.6],
  MOVE: [0.6, 0.9],
  /** Eased transfer fraction past which the new peptide bond exists. */
  BOND: 0.5,
  FACTOR_IN: [0.645, 0.69],
  E_EXIT: [0.655, 0.72],
  RELEASE: [0.69, 0.75],
  PRESENT: [0.75, 0.82],
  FACTOR_OUT: [0.765, 0.81],
  SPLIT: [0.82, 0.89],
  P_EXIT: [0.82, 0.88],
  /** Eased split fraction past which neither ribosome site holds a codon. */
  UNSEAT: 0.5,
} as const

const tlCyclesEnd = TL.CYCLE_START + TL.CYCLES * TL.CYCLE_LEN

/** Small subunit + initiator tRNA (pre-initiation complex) arriving at the 5′ cap (0 → 1). */
export const tlInitArrive = (p: number) => easeOut(seg(p, ...TL.LOAD))
/** Scanning from the cap to the AUG start codon (0 at the cap → 1 at AUG). */
export const tlScan = (p: number) => ease(seg(p, ...TL.SCAN))
/** Large subunit joining the initiation complex (0 away → 1 docked). */
export const tlJoin = (p: number) => ease(seg(p, ...TL.JOIN))
/** Subunits separating from the message after termination (0 → 1). */
export const tlSplit = (p: number) => ease(seg(p, ...TL.SPLIT))

function tlU(k: number, p: number) {
  const s = TL.CYCLE_START + (k - 1) * TL.CYCLE_LEN
  return seg(p, s, s + TL.CYCLE_LEN)
}
export const tlArrive = (k: number, p: number) =>
  k < 1 || k > TL.CYCLES ? 0 : easeOut(seg(tlU(k, p), ...TL.ARRIVE))
export const tlTransfer = (k: number, p: number) =>
  k < 1 || k > TL.CYCLES ? 0 : ease(seg(tlU(k, p), ...TL.TRANSFER))
export const tlMove = (k: number, p: number) =>
  k < 1 || k > TL.CYCLES ? 0 : ease(seg(tlU(k, p), ...TL.MOVE))
export function tlShift(p: number) {
  let s = 0
  for (let k = 1; k <= TL.CYCLES; k++) s += tlMove(k, p)
  return s
}
export const tlRelease = (p: number) => ease(seg(p, ...TL.RELEASE))
export const tlFactorIn = (p: number) => easeOut(seg(p, ...TL.FACTOR_IN))
export const tlFactorOut = (p: number) => ease(seg(p, ...TL.FACTOR_OUT))
/** Released chain moves out to an unobstructed presentation pose beside the ribosome. */
export const tlPresent = (p: number) => ease(seg(p, ...TL.PRESENT))
/**
 * Exit of tRNA index j. TL.CYCLES - 1 leaves the E site and TL.CYCLES leaves the P site.
 */
export const tlTerminalExit = (j: number, p: number) =>
  j === TL.CYCLES - 1
    ? ease(seg(p, ...TL.E_EXIT))
    : j === TL.CYCLES
      ? ease(seg(p, ...TL.P_EXIT))
      : 0

export const CODONS = [
  { codon: "AUG", aa: "Met" },
  { codon: "GCU", aa: "Ala" },
  { codon: "UUC", aa: "Phe" },
  { codon: "GAA", aa: "Glu" },
  { codon: "CUG", aa: "Leu" },
  { codon: "UAA", aa: "Stop" },
]

export type TlPhaseId =
  | "free"
  | "load"
  | "scan"
  | "join"
  | "arrive"
  | "bond"
  | "move"
  | "stop"
  | "release"
  | "drift"
  | "separate"
  | "done"

export type ChainHolder = { kind: "none" } | { kind: "trna"; codon: number } | { kind: "released" }

export interface TlPhase {
  id: TlPhaseId
  cycle: number
  /** P-site codon index, or -1 before the scan reaches AUG or after unseating during separation. */
  pSite: number
  /** A-site codon index, or -1 before the large subunit joins or after unseating. */
  aSite: number
  /** Amino acids in the chain, counting Met from its arrival. */
  residues: number
  /** The tRNA holding the chain, or the state before the chain forms or after release. */
  holder: ChainHolder
}

export function tlPhase(p: number): TlPhase {
  const split = tlSplit(p)
  let id: TlPhaseId
  let cycle = 0
  if (p < TL.LOAD[0]) id = "free"
  else if (p < TL.SCAN[0]) id = "load"
  else if (p < TL.SCAN[1]) id = "scan"
  else if (p < TL.CYCLE_START) id = "join"
  else if (p < tlCyclesEnd) {
    cycle = Math.min(TL.CYCLES, Math.floor((p - TL.CYCLE_START) / TL.CYCLE_LEN) + 1)
    const u = tlU(cycle, p)
    id = u < TL.ARRIVE[1] ? "arrive" : u < TL.TRANSFER[1] ? "bond" : "move"
  } else if (p < TL.RELEASE[0]) id = "stop"
  else {
    const present = tlPresent(p)
    if (present <= 0) id = "release"
    else if (present < 1) id = "drift"
    else id = split < 1 ? "separate" : "done"
  }

  const unseated = split > TL.UNSEAT
  const shift = Math.round(tlShift(p))
  const pSite = p < TL.SCAN[1] || unseated ? -1 : Math.min(CODONS.length - 2, shift)
  const aSite = p < TL.JOIN[1] || unseated ? -1 : Math.min(CODONS.length - 1, shift + 1)

  let residues = 0
  let codon = 0
  if (tlInitArrive(p) > 0) {
    residues = 1
    for (let k = 1; k <= TL.CYCLES; k++) {
      const transfer = tlTransfer(k, p)
      if (transfer > 0) codon = k
      if (transfer > TL.BOND) residues++
    }
  }
  const holder: ChainHolder =
    p >= TL.RELEASE[0]
      ? { kind: "released" }
      : residues === 0
        ? { kind: "none" }
        : { kind: "trna", codon }
  return { id, cycle, pSite, aSite, residues, holder }
}
