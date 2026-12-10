// One illustrative message followed through the whole journey, plus the deterministic phase contracts
// that the scenes, captions and guided camera all read. Pure: no DOM, no Three.js, same p → same result.
//
// Representation: a single logical example (5′ cap · exon 1 · intron · exon 2 · poly(A) tail, then a
// short coding window). Each scene samples it at its own scale, so one rendered bead is NOT one
// nucleotide outside the translation close-up. Region order, polarity, cap, tail and colours stay fixed.
import { clamp01, ease, easeOut, lerp, seg, TL, tlFactorIn, tlPhase } from "./timeline"

/* ---------- logical message ---------- */
export type RegionId = "exon1" | "intron" | "exon2"
export const MESSAGE = {
  /** Relative region sizes of the pre-mRNA (processing samples them 1 : 1 as beads). */
  regions: [
    { id: "exon1" as RegionId, kind: "exon" as const, units: 14 },
    { id: "intron" as RegionId, kind: "intron" as const, units: 16 },
    { id: "exon2" as RegionId, kind: "exon" as const, units: 12 },
  ],
  tailUnits: 8,
  colors: {
    cap: "#E8F0EC",
    tail: "#F1C88A",
    adaptor: "#B98A9C",
    pap: "#9C9AC0",
    capping: "#A3A1C4",
  },
}
export const PRE_UNITS = MESSAGE.regions.reduce((s, r) => s + r.units, 0)

/** Region of the pre-mRNA at fraction f (0 = 5′ end, 1 = 3′ end). */
export function regionAt(f: number): RegionId {
  let acc = 0
  for (const r of MESSAGE.regions) {
    acc += r.units / PRE_UNITS
    if (f < acc - 1e-9) return r.id
  }
  return "exon2"
}
/** Region of bead j when the pre-mRNA is drawn with n beads (5′ = bead 0). */
export const regionOfBead = (j: number, n: number) => regionAt((j + 0.5) / Math.max(1, n))

const bell = (p: number, a: number, b: number) => Math.sin(Math.PI * seg(p, a, b))

/* ---------- transcription (26 s) ---------- */
export const TX = {
  ASSEMBLE_END: 0.12,
  START: 0.14,
  ELONG_END: 0.72,
  CAP: [0.38, 0.47] as const,
  CLEAVE: 0.72,
  RELEASE: [0.73, 0.81] as const,
  CONT: [0.78, 0.84] as const,
  LIFT: [0.83, 0.89] as const,
  HOLD: 0.89,
  // Named offsets keep animation handoffs tied to their owning event as its timing is tuned.
  OPEN_START_OFFSET: 0.01,
  OPEN_END_OFFSET: 0.02,
  CAP_FORM_START_OFFSET: 0.02,
  CAP_FORM_END_OFFSET: 0.06,
  DNA_CLOSE_END_OFFSET: 0.01,
}
export type TxPhaseId = "assemble" | "open" | "elongate" | "cap" | "release" | "terminate" | "hold"
export interface TxPhase {
  id: TxPhaseId
  /** Bubble opening (0 closed → 1 open), already including the final re-annealing. */
  open: number
  /** Elongation fraction along the gene (0 → 1). */
  elong: number
  /** Capping enzyme presence (0 → 1 → 0). */
  capEnzyme: number
  /** 5′ cap formed (0 → 1); stays 1. */
  cap: number
  /** True from the cleavage moment on: the product is cut free of the Pol II-bound RNA. */
  cleaved: boolean
  /** Released product: attached pose (0) → free pose (1). */
  release: number
  /** Brief downstream continuation of Pol II after cleavage (0 → 1). */
  cont: number
  /** Pol II leaving the DNA (0 → 1). */
  lift: number
  /** Incoming nucleotides are drawn only while Pol II is actually copying. */
  copying: boolean
}
export function txPhase(p: number): TxPhase {
  const close = ease(seg(p, TX.LIFT[0], TX.LIFT[1] - TX.DNA_CLOSE_END_OFFSET))
  const id: TxPhaseId =
    p < TX.ASSEMBLE_END - TX.OPEN_START_OFFSET
      ? "assemble"
      : p < TX.START + TX.OPEN_END_OFFSET
        ? "open"
        : p >= TX.CAP[0] && p < TX.CAP[1]
          ? "cap"
          : p < TX.CLEAVE
            ? "elongate"
            : // RNA release and Pol II continuation overlap; narration turns to termination as Pol II continues.
              p < TX.CONT[0]
              ? "release"
              : p < TX.HOLD
                ? "terminate"
                : "hold"
  return {
    id,
    open:
      ease(seg(p, TX.ASSEMBLE_END - TX.OPEN_START_OFFSET, TX.START + TX.OPEN_END_OFFSET)) *
      (1 - close),
    elong: seg(p, TX.START, TX.ELONG_END),
    capEnzyme: bell(p, TX.CAP[0], TX.CAP[1]),
    cap: easeOut(seg(p, TX.CAP[0] + TX.CAP_FORM_START_OFFSET, TX.CAP[0] + TX.CAP_FORM_END_OFFSET)),
    cleaved: p >= TX.CLEAVE,
    release: seg(p, TX.RELEASE[0], TX.RELEASE[1]),
    cont: ease(seg(p, TX.CONT[0], TX.CONT[1])),
    lift: ease(seg(p, TX.LIFT[0], TX.LIFT[1])),
    copying: (p > TX.START && p < TX.ELONG_END) || (p > TX.CONT[0] && p < TX.CONT[1]),
  }
}

/* ---------- RNA processing (30 s) ---------- */
export type PrPhaseId =
  | "intact"
  | "recognition"
  | "activation"
  | "reaction1"
  | "reaction2"
  | "departure"
  | "polyA"
  | "recruitment"
  | "mature"
export const PR = {
  RECOGNITION: 0.08,
  ACTIVATION: 0.22,
  REACTION1: 0.31,
  CUT1: 0.32,
  REACTION2: 0.44,
  CUT2: 0.45,
  DEPARTURE: 0.57,
  POLYA: 0.67,
  RECRUIT: 0.79,
  MATURE: 0.9,
}
export interface PrPhase {
  id: PrPhaseId
  signals: number
  u1In: number
  /** U1 leaving during activation (0 bound → 1 gone). */
  u1Out: number
  u2: number
  body: number
  /** Spliceosome rearranging into its active form (0 → 1 → 0 pulse). */
  activate: number
  /** First reaction: exon 1 – intron junction broken. */
  cut1: boolean
  /** Intron folding into the lariat (its free 5′ end swings to the branch A). */
  swing: number
  /** Branch bond (intron 5′ end – branch A) exists. */
  branchBond: boolean
  /** Second reaction: intron – exon 2 junction broken. */
  cut2: boolean
  /** Exons sliding together. */
  join: number
  /** Exon 1 – exon 2 bond exists. */
  ligated: boolean
  flash1: number
  flash2: number
  flashLig: number
  /** Lariat + spliceosome leaving (0 → 1); shape is frozen, it is not shrunk. */
  depart: number
  /** Poly(A) polymerase present (0 → 1 → 0). */
  pap: number
  /** Adaptor bound at carrier site k. */
  adaptor: (k: number) => number
  /** Export receptor bound at carrier site k. */
  receptor: (k: number) => number
  /** Growth of tail bead j (0 → 1). */
  tail: (j: number) => number
}
const TAIL_STEP = 0.0095
export function processingPhase(p: number): PrPhase {
  const id: PrPhaseId =
    p < PR.RECOGNITION
      ? "intact"
      : p < PR.ACTIVATION
        ? "recognition"
        : p < PR.REACTION1
          ? "activation"
          : p < PR.REACTION2
            ? "reaction1"
            : p < PR.DEPARTURE
              ? "reaction2"
              : p < PR.POLYA
                ? "departure"
                : p < PR.RECRUIT
                  ? "polyA"
                  : p < PR.MATURE
                    ? "recruitment"
                    : "mature"
  const swing = ease(seg(p, 0.33, 0.43))
  const join = ease(seg(p, 0.46, 0.55))
  return {
    id,
    signals: easeOut(seg(p, 0.08, 0.13)),
    u1In: easeOut(seg(p, 0.09, 0.15)),
    u1Out: ease(seg(p, 0.235, 0.3)),
    u2: easeOut(seg(p, 0.13, 0.19)),
    body: easeOut(seg(p, 0.17, 0.22)),
    activate: bell(p, 0.24, 0.31),
    cut1: p >= PR.CUT1,
    swing,
    branchBond: swing >= 0.97,
    cut2: p >= PR.CUT2,
    join,
    ligated: join >= 0.98,
    flash1: bell(p, 0.31, 0.35),
    flash2: bell(p, 0.44, 0.48),
    flashLig: bell(p, 0.53, 0.57),
    depart: ease(seg(p, PR.DEPARTURE, 0.66)),
    pap: easeOut(seg(p, 0.67, 0.695)) * (1 - ease(seg(p, 0.77, 0.79))),
    adaptor: (k) => easeOut(seg(p, 0.79 + k * 0.012, 0.825 + k * 0.012)),
    receptor: (k) => easeOut(seg(p, 0.83 + k * 0.014, 0.865 + k * 0.014)),
    tail: (j) => easeOut(seg(p, 0.69 + j * TAIL_STEP, 0.69 + (j + 1) * TAIL_STEP)),
  }
}

/* ---------- nuclear export (16 s) ---------- */
/**
 * Transport model shared by the export scene, its captions and its guided camera. All lengths are arc
 * length along the transport path, measured from the pore centre (negative = nuclear side). Near the
 * pore the path runs straight along the pore axis, so arc length there equals height above the pore
 * midplane and the channel faces are the ring faces of the pore complex.
 */
export const EXPORT = {
  /** Beads in the drawn message (body + poly(A) tail) and their arc spacing. */
  NB: 34,
  BSP: 0.2,
  /** The 5′ cap leads the first bead by this much. */
  CAP_LEAD: 0.24,
  /** Beads that carry an export receptor (5′ → 3′). */
  CARRIERS: [4, 14, 24] as const,
  /** Leading bead: waiting below the basket → parked in the cytoplasm. */
  // Cap (HEAD_START + CAP_LEAD = -2.31) waits just below the basket's distal ring (y = -1.9), not inside it.
  HEAD_START: -2.55,
  HEAD_END: 1.5 + 34 * 0.2,
  /** Nuclear and cytoplasmic faces of the central channel (pore ring faces). */
  NUC_FACE: -0.45,
  CYTO_FACE: 0.45,
  /** A receptor starts letting go this far past the pore centre and is fully off after RELEASE_SPAN. */
  RELEASE_AFTER: 1.3,
  RELEASE_SPAN: 1.1,
  /** The 3′ end counts as clear of the pore this far past the cytoplasmic face. */
  TAIL_CLEAR: 0.3,
  /** Progress window of the transport (finishes before the chapter fade). */
  TRAVEL: [0.04, 0.8] as const,
}
/** Arc progress of the message through the pore (0 = waiting at the basket, 1 = free in the cytoplasm). */
export const exportTravel = (p: number) => ease(seg(p, EXPORT.TRAVEL[0], EXPORT.TRAVEL[1]))
/** Arc position (relative to the pore centre) of the leading bead at progress p. */
export const exportHead = (p: number) => lerp(EXPORT.HEAD_START, EXPORT.HEAD_END, exportTravel(p))
/** Receptor k: 0 = bound to its bead, 1 = fully let go (derived from where its bead is on the path). */
export const exportRelease = (p: number, k: number) =>
  easeOut(
    clamp01(
      (exportHead(p) - EXPORT.CARRIERS[k] * EXPORT.BSP - EXPORT.RELEASE_AFTER) / EXPORT.RELEASE_SPAN
    )
  )
/** Leading-bead positions at which each physical event happens. */
const lastCarrier = EXPORT.CARRIERS[EXPORT.CARRIERS.length - 1]
export const EX_EVENT_HEAD = {
  /** Cap reaches the nuclear face of the channel. */
  enter: EXPORT.NUC_FACE - EXPORT.CAP_LEAD,
  /** Cap passes the cytoplasmic face. */
  emerge: EXPORT.CYTO_FACE - EXPORT.CAP_LEAD,
  /** The leading receptor starts to let go. */
  release: EXPORT.RELEASE_AFTER + EXPORT.CARRIERS[0] * EXPORT.BSP,
  /** Every receptor is off and the 3′ tail end has cleared the pore. */
  free: Math.max(
    EXPORT.RELEASE_AFTER + EXPORT.RELEASE_SPAN + lastCarrier * EXPORT.BSP,
    EXPORT.CYTO_FACE + EXPORT.TAIL_CLEAR + (EXPORT.NB - 1) * EXPORT.BSP
  ),
}
export type ExPhaseId = "basket" | "channel" | "emerge" | "release" | "free"
export const exportPhaseId = (p: number): ExPhaseId => {
  const h = exportHead(p)
  const e = EX_EVENT_HEAD
  return h < e.enter
    ? "basket"
    : h < e.emerge
      ? "channel"
      : h < e.release
        ? "emerge"
        : h < e.free
          ? "release"
          : "free"
}
/** Progress at which an export event happens (exact inverse of the monotone transport; cached). */
const _exEventP: Partial<Record<keyof typeof EX_EVENT_HEAD, number>> = {}
export function exportEventP(id: keyof typeof EX_EVENT_HEAD): number {
  const cached = _exEventP[id]
  if (cached !== undefined) return cached
  let lo: number = EXPORT.TRAVEL[0]
  let hi: number = EXPORT.TRAVEL[1]
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (exportHead(mid) < EX_EVENT_HEAD[id]) lo = mid
    else hi = mid
  }
  _exEventP[id] = hi
  return hi
}
/**
 * Concluding export shot, measured by the export scene from the final (p = 1) pose of the cap, every
 * bead and every released receptor, so the whole message stays in frame.
 */
let exportFinal: Shot | null = null
export function setExportFinal(shot: Shot | null) {
  exportFinal = shot
}

/* ---------- guided camera shots (target + distance factor of the chapter fit) ---------- */
/**
 * Cell chapter: live position of the message's leading end at journey fraction f (registered by the
 * cell scene, which owns the curve), so the guided camera can follow it out to the ribosome.
 */
let cellFollow: ((f: number, out: [number, number, number]) => void) | null = null
export function setCellFollow(fn: typeof cellFollow) {
  cellFollow = fn
}
/** Journey fraction of the cell-chapter message at progress p (shared by the scene and the camera). */
export const cellTravel = (p: number) => ease(seg(p, 0.08, 0.72))
const _follow: [number, number, number] = [0, 0, 0]
export interface Shot {
  target: [number, number, number]
  k: number
}
const mix = (a: Shot, b: Shot, t: number): Shot => ({
  target: [
    lerp(a.target[0], b.target[0], t),
    lerp(a.target[1], b.target[1], t),
    lerp(a.target[2], b.target[2], t),
  ],
  k: lerp(a.k, b.k, t),
})
/** A few deliberate, slow moves per chapter, sampled by p (used only during guided playback). */
export function guidedShot(
  chapter: number,
  p: number,
  home: [number, number, number]
): Shot | null {
  const base: Shot = { target: home, k: 1 }
  switch (chapter) {
    case 0: {
      if (!cellFollow) return null
      // Ease in from the overview, then follow the message's leading end while slowly closing in, and
      // hold on the ribosome it reaches.
      cellFollow(cellTravel(p), _follow)
      const follow: Shot = {
        target: [_follow[0], _follow[1], _follow[2]],
        k: lerp(0.95, 0.34, ease(seg(p, 0.1, 0.74))),
      }
      return mix(base, follow, ease(seg(p, 0.02, 0.2)))
    }
    case 1: {
      const tx = txPhase(p)
      const ex = lerp(-2.6, 2.6, tx.elong)
      const cleft: Shot = { target: [ex * 0.55, 0.15, 0], k: 0.86 }
      const product: Shot = { target: [0.1, 1.15, 1.2], k: 0.92 }
      if (p < TX.START) return mix(base, cleft, seg(p, 0.08, TX.START))
      if (p < TX.CLEAVE) return cleft
      return mix(cleft, product, ease(seg(p, TX.CLEAVE, 0.82)))
    }
    case 2: {
      const splice: Shot = { target: [0, 0.65, 0], k: 0.84 }
      const tail: Shot = { target: [2.0, 0.35, 0], k: 0.88 }
      // Mature message: a slow, wide settle that frames the whole escorted mRNA (no snap back to the
      // opening frame) and holds through the chapter fade.
      const mature: Shot = { target: [0.7, 0.45, 0], k: 0.97 }
      if (p < PR.DEPARTURE) return mix(base, splice, seg(p, PR.RECOGNITION, PR.ACTIVATION))
      if (p < PR.RECRUIT) return mix(splice, tail, ease(seg(p, PR.POLYA - 0.03, PR.POLYA + 0.03)))
      return mix(tail, mature, ease(seg(p, PR.RECRUIT, 0.88)))
    }
    case 3: {
      // Moves are keyed to the transport's physical events (same source as the captions).
      const channel: Shot = { target: [0, 0, 0], k: 0.86 }
      const emerge: Shot = { target: [0.9, 1.4, 0], k: 0.9 }
      const final: Shot = exportFinal ?? { target: [3.2, 2.5, 0.1], k: 1.0 }
      const pEnter = exportEventP("enter")
      const pEmerge = exportEventP("emerge")
      const pRelease = exportEventP("release")
      const pFree = exportEventP("free")
      if (p < pEnter) return mix(base, channel, ease(seg(p, 0, pEnter)))
      if (p < pEmerge) return channel
      if (p < pRelease) return mix(channel, emerge, ease(seg(p, pEmerge, pRelease)))
      return mix(emerge, final, ease(seg(p, pRelease, pFree)))
    }
    case 4: {
      // Initiation: frame the cap end and the arriving initiator tRNA, then settle on the full ribosome.
      const init: Shot = { target: [-0.4, 0.5, 0.2], k: 0.9 }
      const release: Shot = { target: [-0.7, 1.9, 0.3], k: 1.02 }
      if (p < 0.2) return mix(init, base, ease(seg(p, 0.15, 0.2)))
      return mix(base, release, ease(seg(p, 0.74, 0.84)))
    }
    default:
      return null
  }
}

/* ---------- dev-only contract checks (no test framework; results go to the console) ---------- */
export function runPhaseAudit(): string[] {
  const fails: string[] = []
  const unit = (name: string, v: number) => {
    if (!Number.isFinite(v) || v < -1e-9 || v > 1 + 1e-9) fails.push(`${name} out of [0,1]: ${v}`)
  }
  for (let i = 0; i <= 400; i++) {
    const p = i / 400
    const t = txPhase(p)
    ;(["open", "elong", "capEnzyme", "cap", "release", "cont", "lift"] as const).forEach((k) =>
      unit(`tx.${k}@${p}`, t[k])
    )
    const r = processingPhase(p)
    ;(
      [
        "signals",
        "u1In",
        "u1Out",
        "u2",
        "body",
        "activate",
        "swing",
        "join",
        "depart",
        "pap",
      ] as const
    ).forEach((k) => unit(`pr.${k}@${p}`, r[k]))
    for (let k = 0; k < 3; k++) unit(`pr.receptor${k}@${p}`, r.receptor(k))
    for (let j = 0; j < MESSAGE.tailUnits; j++) unit(`pr.tail${j}@${p}`, r.tail(j))
    unit(`ex.travel@${p}`, exportTravel(p))
    for (let k = 0; k < EXPORT.CARRIERS.length; k++)
      unit(`ex.release${k}@${p}`, exportRelease(p, k))
  }
  // Export captions follow the physical events, in order, and the message is free before the fade.
  const exOrder: ExPhaseId[] = ["basket", "channel", "emerge", "release", "free"]
  let exLast = 0
  for (let i = 0; i <= 400; i++) {
    const p = i / 400
    const o = exOrder.indexOf(exportPhaseId(p))
    if (o < exLast) fails.push(`export phase goes backwards at ${p}`)
    exLast = Math.max(exLast, o)
    if (
      exportPhaseId(p) === "free" &&
      EXPORT.CARRIERS.some((_, k) => exportRelease(p, k) < 1 - 1e-6)
    )
      fails.push(`export 'free' while a receptor is bound at ${p}`)
    if (exportPhaseId(p) === "channel" && exportHead(p) + EXPORT.CAP_LEAD < EXPORT.NUC_FACE)
      fails.push(`export 'channel' before the cap enters at ${p}`)
  }
  if (exportPhaseId(0) !== "basket" || exportPhaseId(1) !== "free")
    fails.push("export start/end phase wrong")
  if (exportEventP("free") > EXPORT.TRAVEL[1] - 0.005)
    fails.push("export message not free before transport ends")
  const t1 = txPhase(1)
  if (t1.open !== 0 || t1.lift !== 1 || t1.release !== 1 || t1.copying || t1.cap !== 1)
    fails.push("transcription terminal state incomplete")
  const t0 = txPhase(0)
  if (t0.open !== 0 || t0.elong !== 0 || t0.cleaved) fails.push("transcription initial state wrong")
  const r1 = processingPhase(1)
  if (!r1.ligated || !r1.branchBond || r1.u1Out !== 1 || r1.depart !== 1 || r1.pap !== 0)
    fails.push("processing terminal state incomplete")
  if ([0, 1, 2].some((k) => r1.receptor(k) !== 1) || r1.tail(MESSAGE.tailUnits - 1) !== 1)
    fails.push("processing terminal carriers / tail incomplete")
  // Continuity across phase boundaries (smooth fields must not jump).
  const e = 1e-6
  for (const b of [
    TX.START,
    TX.CLEAVE,
    TX.RELEASE[0],
    TX.RELEASE[1],
    TX.CONT[0],
    TX.LIFT[0],
    TX.HOLD,
  ]) {
    const a = txPhase(b - e)
    const c = txPhase(b + e)
    ;(["open", "elong", "release", "cont", "lift"] as const).forEach((k) => {
      if (Math.abs(a[k] - c[k]) > 0.01) fails.push(`tx.${k} jumps at ${b}`)
    })
  }
  for (const b of Object.values(PR)) {
    const a = processingPhase(b - e)
    const c = processingPhase(b + e)
    ;(["swing", "join", "depart", "u1Out"] as const).forEach((k) => {
      if (Math.abs(a[k] - c[k]) > 0.01) fails.push(`pr.${k} jumps at ${b}`)
    })
  }
  // Order independence: evaluating p in arbitrary order gives identical results.
  const ps = [0.9, 0.1, 0.5, 1, 0, 0.73, 0.4]
  const first = ps.map((p) => JSON.stringify(txPhase(p)))
  const again = [...ps]
    .reverse()
    .map((p) => JSON.stringify(txPhase(p)))
    .reverse()
  if (first.some((s, i) => s !== again[i])) fails.push("txPhase is order dependent")
  // Reaction ordering: the second cut never precedes the branch bond; ligation follows cut 2.
  for (let i = 0; i <= 400; i++) {
    const r = processingPhase(i / 400)
    if (r.cut2 && !r.branchBond) fails.push(`cut 2 before branch bond at ${i / 400}`)
    if (r.ligated && !r.cut2) fails.push(`ligation before cut 2 at ${i / 400}`)
    if (r.branchBond && !r.cut1) fails.push(`branch bond before cut 1 at ${i / 400}`)
  }

  function auditTranslation() {
    const free = tlPhase(0)
    if (
      free.id !== "free" ||
      free.residues !== 0 ||
      free.holder.kind !== "none" ||
      free.pSite !== -1 ||
      free.aSite !== -1
    )
      fails.push("translation: initial message is not free")

    const join = tlPhase(TL.JOIN[0])
    if (TL.SCAN[1] > TL.JOIN[0] || join.pSite !== 0 || join.aSite !== -1 || join.residues !== 1)
      fails.push("translation: Met is not seated at AUG before the large subunit joins")
    if (TL.JOIN[1] > TL.CYCLE_START)
      fails.push("translation: large subunit joins after the first cycle starts")
    if (tlFactorIn(TL.RELEASE[0]) !== 1)
      fails.push("translation: release factor is not bound when the chain is released")
    if (TL.RELEASE[1] > TL.SPLIT[0])
      fails.push("translation: subunits separate before chain release finishes")

    const done = tlPhase(1)
    if (
      done.id !== "done" ||
      done.residues !== 5 ||
      done.holder.kind !== "released" ||
      done.pSite !== -1 ||
      done.aSite !== -1
    )
      fails.push(
        "translation: final state lacks a released five-residue chain or has occupied sites"
      )

    const cycleStarts = Array.from(
      { length: TL.CYCLES + 1 },
      (_, i) => TL.CYCLE_START + i * TL.CYCLE_LEN
    )
    const order = ["free:0", "load:0", "scan:0", "join:0"]
    const samples = new Set([
      ...Array.from({ length: 401 }, (_, i) => i / 400),
      ...TL.LOAD,
      ...TL.SCAN,
      ...TL.JOIN,
      ...TL.FACTOR_IN,
      ...TL.E_EXIT,
      ...TL.RELEASE,
      ...TL.PRESENT,
      ...TL.FACTOR_OUT,
      ...TL.SPLIT,
      ...TL.P_EXIT,
      (TL.SPLIT[0] + TL.SPLIT[1]) / 2,
      ...cycleStarts,
    ])
    for (let k = 1; k <= TL.CYCLES; k++) {
      const start = cycleStarts[k - 1]
      if (tlPhase(start).residues !== k || tlPhase(cycleStarts[k]).residues !== k + 1)
        fails.push(`translation: cycle ${k} does not add one residue`)
      order.push(`arrive:${k}`, `bond:${k}`, `move:${k}`)
      for (const u of [...TL.ARRIVE, ...TL.TRANSFER, ...TL.MOVE])
        samples.add(start + u * TL.CYCLE_LEN)
      samples.add(start + (TL.CYCLE_LEN * (TL.TRANSFER[0] + TL.TRANSFER[1])) / 2)
    }
    order.push("stop:0", "release:0", "drift:0", "separate:0", "done:0")
    const ranks = new Map(order.map((key, rank) => [key, rank]))
    const seen = new Set<string>()
    let lastRank = 0
    let lastResidues = 0
    for (const p of [...samples].sort((a, b) => a - b)) {
      const { id, cycle, residues, aSite } = tlPhase(p)
      const key = `${id}:${cycle}`
      const rank = ranks.get(key) ?? -1
      if (rank < lastRank) fails.push(`translation: phase order goes backwards at ${p}`)
      lastRank = Math.max(lastRank, rank)
      seen.add(key)
      if (residues < lastResidues || residues > lastResidues + 1)
        fails.push(`translation: chain length changes out of order at ${p}`)
      lastResidues = residues
      if (
        (id === "arrive" && residues !== cycle) ||
        (id === "move" && residues !== cycle + 1) ||
        (id === "bond" && residues !== cycle && residues !== cycle + 1)
      )
        fails.push(`translation: chain length disagrees with cycle ${cycle} ${id} at ${p}`)
      if (id === "stop" && (aSite !== 5 || residues !== 5))
        fails.push(`translation: stop lacks UAA in the A site or changes chain length at ${p}`)
    }
    for (const key of order) if (!seen.has(key)) fails.push(`translation: missing phase ${key}`)
  }
  auditTranslation()
  return fails
}
export const clampUnit = clamp01

if ((import.meta as { env?: { DEV?: boolean } }).env?.DEV) {
  const fails = runPhaseAudit()
  if (fails.length) console.warn("[EXPRESSION] phase audit failures:", fails)
  else console.info("[EXPRESSION] phase audit: all checks passed")
}
