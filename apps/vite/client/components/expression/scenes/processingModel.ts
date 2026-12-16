import * as THREE from "three"
import { MESSAGE, PR, processingPhase, type PrPhase } from "../message"
import { seg } from "../timeline"

// The same logical pre-mRNA as in transcription (message.ts), sampled one bead per unit here.
export const E1 = MESSAGE.regions[0].units
export const NI = MESSAGE.regions[1].units
export const E2 = MESSAGE.regions[2].units
export const NT = MESSAGE.tailUnits
export const N = E1 + NI + E2
export const SPC = 0.21
/** Share of the intron that forms the lariat loop; the rest is its 3' tail. */
export const LOOP_FRAC = 0.8
export const LINK_R = 0.035

/** Splice signals inside the intron (bead indices): GU at the 5' site, branch-point A, AG at the 3' site. */
export const SITE5 = [0, 1] as const
export const BRANCH = 12
export const SITE3 = [NI - 2, NI - 1] as const
export const MARKERS = [...SITE5, BRANCH, ...SITE3] as const
export const isMarker = (j: number) => (MARKERS as readonly number[]).includes(j)
export const REC_BEADS = [3, 10, E1 + NI + 4] as const
/** Lariat + spliceosome departure direction. */
export const AWAY = new THREE.Vector3(0, 1.8, -1.4)

export const PR_ANCHOR_IDS = [
  "pr.exon",
  "pr.site5",
  "pr.branch",
  "pr.site3",
  "pr.u1",
  "pr.u2",
  "pr.spliceosome",
  "pr.intron",
  "pr.cap",
  "pr.tail",
  "pr.pap",
  "pr.adaptor",
  "pr.receptor",
  "pr.mature",
] as const

export type PrAnchorId = (typeof PR_ANCHOR_IDS)[number]
export type LinkPair = [THREE.Vector3, THREE.Vector3]

export interface AnchorState {
  visible: boolean
  position: THREE.Vector3
}

export interface ProcessingFrameState {
  p: number
  amb: number
  ph: PrPhase
  gone: boolean
  newest: number
  ePos: THREE.Vector3[]
  beads: THREE.Vector3[]
  tPos: THREE.Vector3[]
  A0: THREE.Vector3
  B0: THREE.Vector3
  A: THREE.Vector3
  B: THREE.Vector3
  Cc: THREE.Vector3
  K: THREE.Vector3
  first: THREE.Vector3
  last: THREE.Vector3
  capPos: THREE.Vector3
  u1Pos: THREE.Vector3
  u2Pos: THREE.Vector3
  bodyPos: THREE.Vector3
  bodyScale: number
  bodyRotZ: number
  u1Scale: number
  u1Opacity: number
  u2Scale: number
  u2Opacity: number
  bodyOpacity: number
  fadeI: number
  papPos: THREE.Vector3
  papScale: number
  rp: THREE.Vector3[]
  adPos: THREE.Vector3[]
  adScale: number[]
  recPos: THREE.Vector3[]
  recScale: number[]
  recRot: [number, number, number][]
  flash1Pos: THREE.Vector3
  flash2Pos: THREE.Vector3
  flash3Pos: THREE.Vector3
  tailOn: boolean
  tailFocusPos: THREE.Vector3
  exonLinks: LinkPair[]
  intronLinks: LinkPair[]
  anchors: Record<PrAnchorId, AnchorState>
  _exonPool: LinkPair[]
  _intronPool: LinkPair[]
}

const base = (i: number) => (i - (N - 1) / 2) * SPC
const unitSmooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

const _S = new THREE.Vector3()
const _L = new THREE.Vector3()

/** Allocates a reusable processing frame buffer so per-frame scene evaluation allocates nothing. */
export function createProcessingFrameState(): ProcessingFrameState {
  const anchors = Object.fromEntries(
    PR_ANCHOR_IDS.map((id) => [id, { visible: false, position: new THREE.Vector3() }])
  ) as Record<PrAnchorId, AnchorState>

  return {
    p: 0,
    amb: 0,
    ph: processingPhase(0),
    gone: false,
    newest: -1,
    ePos: Array.from({ length: E1 + E2 }, () => new THREE.Vector3()),
    beads: Array.from({ length: NI }, () => new THREE.Vector3()),
    tPos: Array.from({ length: NT }, () => new THREE.Vector3()),
    A0: new THREE.Vector3(),
    B0: new THREE.Vector3(),
    A: new THREE.Vector3(),
    B: new THREE.Vector3(),
    Cc: new THREE.Vector3(),
    K: new THREE.Vector3(),
    first: new THREE.Vector3(),
    last: new THREE.Vector3(),
    capPos: new THREE.Vector3(),
    u1Pos: new THREE.Vector3(),
    u2Pos: new THREE.Vector3(),
    bodyPos: new THREE.Vector3(),
    bodyScale: 0.001,
    bodyRotZ: 0,
    u1Scale: 0.001,
    u1Opacity: 0,
    u2Scale: 0.001,
    u2Opacity: 0,
    bodyOpacity: 0,
    fadeI: 1,
    papPos: new THREE.Vector3(),
    papScale: 0.5,
    rp: REC_BEADS.map(() => new THREE.Vector3()),
    adPos: REC_BEADS.map(() => new THREE.Vector3()),
    adScale: REC_BEADS.map(() => 0.5),
    recPos: REC_BEADS.map(() => new THREE.Vector3()),
    recScale: REC_BEADS.map(() => 0.45),
    recRot: REC_BEADS.map(() => [0, 0, 0]),
    flash1Pos: new THREE.Vector3(),
    flash2Pos: new THREE.Vector3(),
    flash3Pos: new THREE.Vector3(),
    tailOn: false,
    tailFocusPos: new THREE.Vector3(),
    exonLinks: [],
    intronLinks: [],
    anchors,
    _exonPool: Array.from({ length: E1 + E2 - 1 }, () => [
      new THREE.Vector3(),
      new THREE.Vector3(),
    ]),
    _intronPool: Array.from({ length: NI + 2 }, () => [new THREE.Vector3(), new THREE.Vector3()]),
  }
}

/**
 * Pure deterministic Ch2 processing kinematics shared between R3F rendering and Node geometry tests.
 * Consumes `processingPhase` / `PR` directly and computes exon/intron 3D arc staging, spliceosome
 * cradle poses, explicit covalent link pairs, and all 14 `pr.*` anchor visibility/positions.
 */
export function evaluateProcessingFrame(
  p: number,
  amb = 0,
  out: ProcessingFrameState = createProcessingFrameState()
): ProcessingFrameState {
  const ph = processingPhase(p)
  out.p = p
  out.amb = amb
  out.ph = ph

  const wave = (x: number) => 0.1 * Math.sin(x * 1.4 + amb)
  const shift = (ph.join * ((NI + 1) * SPC - SPC)) / 2
  // Smooth engagement ramp bringing exon 1, intron, and exon 2 into a cohesive 3D crescent around
  // the spliceosome before cut 1, then relaxing into the ligated linear mRNA as exons join.
  const comp = unitSmooth(PR.RECOGNITION, PR.ACTIVATION, p)
  const pull = comp * (1 - ph.join)

  for (let i = 0; i < E1; i++) {
    const u = (E1 - 1 - i) / (E1 - 1)
    const x = base(i) + shift + pull * (0.92 + 0.28 * u)
    const y = wave(x) + pull * 0.24 * Math.sin(u * Math.PI)
    const z = pull * (0.22 - 0.46 * u)
    out.ePos[i].set(x, y, z)
  }
  for (let i = 0; i < E2; i++) {
    const v = i / (E2 - 1)
    const x = base(E1 + NI + i) - shift - pull * (0.52 + 0.16 * v)
    const y = wave(x) + pull * 0.14 * Math.sin(v * Math.PI)
    const z = pull * (0.2 - 0.38 * v)
    out.ePos[E1 + i].set(x, y, z)
  }

  out.first.copy(out.ePos[0])
  out.last.copy(out.ePos[E1 + E2 - 1])
  out.A.copy(out.ePos[E1 - 1])
  out.B.copy(out.ePos[E1])
  REC_BEADS.forEach((b, n) => out.rp[n].copy(b < E1 ? out.ePos[b] : out.ePos[b - NI]))

  // Unshifted post-engagement intron anchor positions preserve continuity across cut1/cut2 and keep
  // the excised lariat's shape frozen while departing.
  const xa = base(E1 - 1) + comp * 0.92
  const xb = base(E1 + NI) - comp * 0.52
  out.A0.set(xa, wave(xa), 0.22 * comp)
  out.B0.set(xb, wave(xb) + 0.3 * ph.join, 0.2 * comp - 0.24 * ph.join)

  const Rl = (LOOP_FRAC * (NI + 1) * SPC) / (2 * Math.PI)
  out.Cc.addVectors(out.A0, out.B0)
    .multiplyScalar(0.5)
    .add(_L.set(0, Rl + 0.16, 0.32 * comp + 0.24 * (1 - comp) - 0.12 * ph.join))
  out.K.copy(out.Cc).add(_L.set(0, -Rl, 0))

  const gone = ph.depart >= 0.999
  out.gone = gone
  for (let j = 0; j < NI; j++) {
    const f = (j + 1) / (NI + 1)
    _S.lerpVectors(out.A0, out.B0, f)
    _S.y += 0.08 * Math.sin(f * Math.PI) * comp
    _S.z += 0.14 * Math.sin(f * Math.PI) * comp
    if (f <= LOOP_FRAC) {
      const th = -Math.PI / 2 - 2 * Math.PI * (f / LOOP_FRAC)
      _L.set(out.Cc.x + Rl * Math.cos(th), out.Cc.y + Rl * Math.sin(th), out.Cc.z)
    } else {
      _L.lerpVectors(out.K, out.B0, (f - LOOP_FRAC) / (1 - LOOP_FRAC))
    }
    out.beads[j].copy(_S).lerp(_L, ph.swing).addScaledVector(AWAY, ph.depart)
  }
  out.fadeI = 1 - ph.depart * 0.75

  // Explicit exon & intron covalent links (produced directly from the positions above).
  let eCount = 0
  const pushExonLink = (a: THREE.Vector3, b: THREE.Vector3) => {
    const pair = out._exonPool[eCount++]
    pair[0].copy(a)
    pair[1].copy(b)
    out.exonLinks.push(pair)
  }
  out.exonLinks.length = 0
  for (let i = 0; i < E1 - 1; i++) pushExonLink(out.ePos[i], out.ePos[i + 1])
  for (let i = E1; i < E1 + E2 - 1; i++) pushExonLink(out.ePos[i], out.ePos[i + 1])
  if (ph.ligated) pushExonLink(out.A, out.B)

  let qCount = 0
  const pushIntronLink = (a: THREE.Vector3, b: THREE.Vector3) => {
    const pair = out._intronPool[qCount++]
    pair[0].copy(a)
    pair[1].copy(b)
    out.intronLinks.push(pair)
  }
  out.intronLinks.length = 0
  if (!gone) {
    for (let j = 0; j < NI - 1; j++) pushIntronLink(out.beads[j], out.beads[j + 1])
    if (!ph.cut1) pushIntronLink(out.A, out.beads[0])
    if (!ph.cut2) pushIntronLink(out.beads[NI - 1], out.B)
    if (ph.branchBond) pushIntronLink(out.beads[0], out.beads[BRANCH])
  }

  // Spliceosome sub-parts + body seated around the 5' site & branch point.
  out.u1Pos
    .copy(out.beads[0])
    .add(_L.set(-0.05, 0.05, -0.37))
    .add(_S.set(-0.9, 1.5, 0.9).multiplyScalar(ph.u1Out))
  out.u1Scale = Math.max(0.001, ph.u1In)
  out.u1Opacity = ph.u1In * (1 - seg(ph.u1Out, 0.55, 1))

  out.u2Pos.copy(out.beads[BRANCH]).add(_L.set(0.05, -0.04, -0.39))
  out.u2Scale = Math.max(0.001, ph.u2)
  out.u2Opacity = ph.u2 * (1 - 0.85 * ph.depart)

  const branchBaseX = out.beads[BRANCH].x - AWAY.x * ph.depart
  const branchBaseZ = out.beads[BRANCH].z - AWAY.z * ph.depart
  const bx = THREE.MathUtils.lerp(branchBaseX - 0.05, out.Cc.x, ph.swing)
  const bz = branchBaseZ - 1.04 + 0.06 * ph.swing
  out.bodyPos
    .set(bx, out.Cc.y - 0.06 - Rl * 0.4 * (1 - ph.swing), bz)
    .addScaledVector(AWAY, ph.depart)
  out.bodyScale = Math.max(0.001, ph.body * (1 + 0.08 * ph.activate))
  out.bodyRotZ = 0.12 * seg(p, 0.24, 0.31)
  out.bodyOpacity = ph.body * (1 - 0.85 * ph.depart)

  // Reaction flashes: cut 1, cut 2, and ligation.
  out.flash1Pos.copy(out.A0).add(_L.set(0.1, 0, 0.12))
  out.flash2Pos.copy(out.B0).add(_L.set(-0.1, 0, 0.12))
  out.flash3Pos
    .copy(out.A)
    .lerp(out.B, 0.5)
    .add(_L.set(0, 0, 0.12))

  // 5' cap leading exon 1.
  const cx = out.first.x - 0.2
  out.capPos.set(cx, wave(cx) + (out.first.y - wave(out.first.x)), out.first.z)

  // Poly(A) tail + PAP.
  let newest = -1
  for (let j = 0; j < NT; j++) {
    const gr = ph.tail(j)
    const x = out.last.x + (j + 1) * 0.17
    out.tPos[j].set(x, wave(x) - 0.015 * Math.pow(j + 1, 1.5), out.last.z)
    if (gr > 0.5) newest = j
  }
  out.newest = newest
  out.papPos
    .copy(newest >= 0 ? out.tPos[newest] : out.last)
    .add(_L.set(0.18, 0.32, -0.04))
    .add(_S.set(0.4, 0.9, 0.6).multiplyScalar(1 - ph.pap))
  out.papScale = Math.max(0.001, 0.5 + 0.5 * ph.pap)

  // Export adaptors and receptors.
  REC_BEADS.forEach((_, n) => {
    const a = ph.adaptor(n)
    out.adPos[n]
      .copy(out.rp[n])
      .add(_L.set(0, 0.21, 0.05))
      .add(_S.set(-0.3 * (1 - a), 1.0 * (1 - a), 0.7 * (1 - a)))
    out.adScale[n] = Math.max(0.001, 0.5 + 0.5 * a)

    const b = ph.receptor(n)
    out.recPos[n]
      .copy(out.rp[n])
      .add(_L.set(0.04, 0.525, 0.18))
      .add(_S.set((n - 1) * 0.5 * (1 - b), 1.3 * (1 - b), 0.9 * (1 - b)))
    out.recScale[n] = Math.max(0.001, 0.45 + 0.55 * b)
    out.recRot[n][0] = 0.06 * Math.sin(amb * 0.4 + n)
    out.recRot[n][1] = 0.16 * (n - 1)
    out.recRot[n][2] = 0
  })

  out.tailOn = newest >= 0
  if (newest >= 0) out.tailFocusPos.copy(out.tPos[Math.floor(newest / 2)])

  // Labels: every pin sits ON its structure, and only while that structure is part of the action.
  const place = (id: PrAnchorId, v: THREE.Vector3, on: boolean, dy = 0.1) => {
    const anchor = out.anchors[id]
    anchor.visible = on
    anchor.position.copy(v)
    anchor.position.y += dy
  }

  const sigOn = p > PR.RECOGNITION && p < 0.2
  place("pr.exon", out.ePos[5], p < PR.REACTION1 || (p >= PR.REACTION2 && p < PR.POLYA))
  place("pr.site5", out.beads[0], sigOn)
  place("pr.branch", out.beads[BRANCH], sigOn)
  place("pr.site3", out.beads[NI - 1], sigOn)
  place("pr.u1", out.u1Pos, ph.u1In > 0.5 && ph.u1Out < 0.3 && !sigOn, 0.25)
  place("pr.u2", out.u2Pos, ph.u2 > 0.5 && p < PR.REACTION2 && !sigOn, 0.27)
  place(
    "pr.spliceosome",
    _S.copy(out.bodyPos).add(_L.set(-0.24, 0.72, 0.05)),
    ph.body > 0.5 && ph.depart < 0.5 && p >= PR.ACTIVATION,
    0
  )
  place("pr.intron", out.beads[3], p >= PR.REACTION1 && ph.depart < 0.6, 0.085)
  place("pr.cap", out.capPos, p < PR.RECOGNITION || p >= PR.MATURE, 0.16)
  place("pr.tail", out.tPos[Math.max(0, newest)], newest >= 3 && p < PR.RECRUIT, 0.12)
  place("pr.pap", out.papPos, ph.pap > 0.6, 0.26)
  place("pr.adaptor", out.adPos[1], ph.adaptor(1) > 0.6 && p < 0.86, 0.17)
  place("pr.receptor", out.recPos[1], ph.receptor(1) > 0.6, 0.22)
  place("pr.mature", _S.copy(out.last).add(_L.set(0.6, 0.2, 0)), p >= PR.MATURE, 0)

  return out
}
