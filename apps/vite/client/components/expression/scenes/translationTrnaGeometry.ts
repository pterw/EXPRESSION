import * as THREE from "three"
import {
  capsulePrim,
  curvePrims,
  meshImplicit,
  smax,
  spherePrim,
  type Prim,
} from "../three/implicit"
import { geoStats, isDev, logAudit } from "../three/geometryAudit"
import { roleMat, blobGeometry, noise3, smoothstep } from "../three/helpers"
import { getPalette } from "../three/visuals"
import {
  CODONS,
  TL,
  tlArrive,
  tlInitArrive,
  tlMove,
  tlPhase,
  tlJoin,
  tlSplit,
  smooth,
  clamp01,
  tlPresent,
  tlRelease,
  tlTerminalExit,
  tlTransfer,
} from "../timeline"

/** Position of the amino-acid attachment in tRNA local coordinates. Copy before transforming. */
export const ACC = new THREE.Vector3(0.3, 1.52, -0.2)

/** Codon spacing across E / P / A sites (A = +CW, P = 0, E = -CW). */
export const CW = 0.66
export const NT = CODONS.filter((c) => c.aa !== "Stop").length
export const PEPTIDE_BEAD_RADIUS = 0.12
export const PEPTIDE_BOND_RADIUS = 0.038
export const RES_SP = 0.32
export const RELEASE_TRAVEL = 0.9
export const PRESENT_AT = new THREE.Vector3(-2.05, 3.0, 0.7)
export const PRESENT_DIR = new THREE.Vector3(-1, 0.25, 0.1).normalize()
export const PRESENT_SP = 0.38
export const TUNNEL_DIR = new THREE.Vector3(-0.075, 0.99, -0.09).normalize()
export const TUNNEL = [
  new THREE.Vector3(0.45, 1.95, -0.3),
  new THREE.Vector3(0.3, 2.45, -0.5),
  new THREE.Vector3(0.05, 2.95, -0.6),
] as const
export const EXT = new THREE.Vector3(-0.3, 0.95, -0.1).normalize()

export const U5 = 6
export const NT_SP = 0.2
export const NCODING = CODONS.length * 3
export const CAP_GAP = 0.155
export const UTR_BEAD_R = 0.072
export const UTR_SP = 0.145

/** q=0 is the A of AUG. Only the upstream untranslated beads are compressed. */
export function ntX(q: number) {
  if (q < 0) return -NT_SP - 0.18 + (q + 1) * UTR_SP
  const c = Math.floor(q / 3)
  return c * CW + (q - 3 * c - 1) * NT_SP
}
export const LOAD_Q = -U5 + 1
export const SCAN_CODONS = (ntX(1) - ntX(LOAD_Q)) / CW
export const CAP_AT_LOAD = ntX(-U5) - ntX(LOAD_Q) + ntX(1) - CAP_GAP
export const TL_RIBOSOME_ANCHOR = [1.55, 1.75, -0.25] as const
export const TL_RIBOSOME_FOCUS_CENTER = [0.15, 0.8, -0.1] as const
export const ERF1_PIVOT = [CW, 0, 0.18] as const
export const BASE_HIGHLIGHT_COLORS = {
  A: "#56B4E9",
  U: "#D55E00",
  C: "#009E73",
  G: "#CC79A7",
} as const

/** A triplet moves with its tRNA. Fade the outgoing P pair as it moves to E.
 * Release factor recognition never lights a triplet. */
export function codingBaseHighlightWeights(
  p: number,
  out: Float32Array = new Float32Array(NCODING)
) {
  out.fill(0)
  const phase = tlPhase(p)
  if (phase.pSite < 0) return out
  for (let j = 0; j < NT; j++) {
    const arrived = j === 0 ? tlInitArrive(p) : tlArrive(j, p)
    const leaving = Math.max(tlMove(j + 1, p), tlTerminalExit(j, p))
    out.fill(smoothstep(0.85, 1, arrived) * (1 - leaving), 3 * j, 3 * j + 3)
  }
  return out
}

export function codingMaterials(rna: string) {
  const finish = { roughness: 0.44, emissiveIntensity: 0.06 }
  return {
    coding: roleMat("nucleic", "#ffffff", { ...finish, emissive: rna, sheen: 0 }),
    codingLink: roleMat("nucleic", rna, finish),
  }
}

const LARGE_AWAY = new THREE.Vector3(0.3, 2, -1)
const LARGE_SPLIT = new THREE.Vector3(0.45, 1.5, -1.5)
export function largeOffset(p: number, out: THREE.Vector3) {
  return out
    .copy(LARGE_AWAY)
    .multiplyScalar(1 - tlJoin(p))
    .addScaledVector(LARGE_SPLIT, tlSplit(p))
}

/** Smooth surface bump towards unit direction d (for lobes fused into a subunit surface). */
const lobe = (n: THREE.Vector3, d: THREE.Vector3, amp: number, w: number) =>
  amp * Math.exp(-(1 - n.dot(d)) / w)
const LOBE_CP = new THREE.Vector3(0.28, 0.88, -0.41).normalize()
const LOBE_L = new THREE.Vector3(-0.97, 0.22, -0.1).normalize()
const LOBE_P = new THREE.Vector3(0.99, 0.16, 0.04).normalize()
const LOBE_HEAD = new THREE.Vector3(-0.97, -0.03, 0.23).normalize()
const LOBE_PLAT = new THREE.Vector3(0.89, -0.23, -0.39).normalize()

export function smallGeometry() {
  return blobGeometry({
    detail: 12,
    scale: [1.45, 0.55, 1.15],
    amp: 0.13,
    freq: 2.1,
    seed: 22,
    cavity: 1.8,
    // Head and platform are part of the same small-subunit surface.
    shape: (n) =>
      (1 -
        0.12 * smooth(clamp01((n.y - 0.5) / 0.3)) * smooth(clamp01((0.35 - Math.abs(n.z)) / 0.2))) *
      (1 + lobe(n, LOBE_HEAD, 0.16, 0.11) + lobe(n, LOBE_PLAT, 0.12, 0.09)),
  })
}

const dir = new THREE.Vector3()
function largeShape(n: THREE.Vector3) {
  const dTun = n.dot(TUNNEL_DIR)
  const collar = 0.06 * Math.exp(-Math.pow((dTun - 0.84) / 0.045, 2))
  const crater = 1 - 0.42 * smoothstep(0.84, 0.994, dTun) + collar
  return (
    crater *
    (1 + lobe(n, LOBE_CP, 0.3, 0.105) + lobe(n, LOBE_L, 0.24, 0.075) + lobe(n, LOBE_P, 0.18, 0.075))
  )
}

const throat = capsulePrim(new THREE.Vector3(0.41, 1.38, -0.26), TUNNEL[1], 0.33, 0.29)
/** In assembled coordinates, cut a continuous passage from the transfer pocket
 * to the dorsal crater. A radial dent alone still seals the tunnel floor. */
export function largeField(x: number, y: number, z: number) {
  const length = dir.set((x - 0.25) / 1.75, (y - 1.35) / 1.05, (z + 0.4) / 1.45).length()
  dir.divideScalar(length || 1)
  const skin =
    length - largeShape(dir) * (1 + 0.12 * noise3(dir.x * 1.9, dir.y * 1.9, dir.z * 1.9, 21))
  // A flared underside leaves room for the displaced CCA ends during exit.
  const side = Math.abs(x - 0.12)
  const front = z + 0.355 - 0.1 * side * side - 0.5 * smoothstep(1.04, 1.65, side)
  // A shallow notch in the near rim keeps the dark mouth visible at eye level.
  const lip =
    0.27 *
    smoothstep(-0.5, 0.06, z) *
    Math.exp(-((x - 0.46) ** 2) / 0.18) *
    smoothstep(1.72, 2.17, y)
  const cleft = (front - 1.92 * smax(y - 1.55, 0, 0.22)) * 0.45
  return smax(smax(skin + lip, cleft, 0.16), -throat.f(x, y, z), 0.09)
}

export function largeGeometry() {
  const floor = new THREE.Color("#2B243D")
  const shell: Prim = { min: [-2.3, -0.1, -2.25], max: [2.75, 3.1, 1.45], f: largeField }
  return meshImplicit([shell], {
    voxel: 0.061,
    color: (v, out) => {
      const r = Math.hypot(v.x - 0.3, v.z + 0.5)
      const wall = 1 - smoothstep(0.35, 0.78, r)
      const recess = smoothstep(1.45, 1.75, v.y) * wall
      out.setScalar(0.87 + 0.13 * smoothstep(-0.4, 0.4, v.z)).lerp(floor, recess)
    },
  }).translate(-0.25, -1.35, 0.4)
}

/** Model in assembled A-site coordinates. The arrival group scales about ERF1_PIVOT. */
export function erf1Geometry() {
  const tip = new THREE.Vector3(CW, 0.195, 0.16)
  const read = new THREE.Vector3(CW - 0.035, 0.39, 0.2)
  const hinge = new THREE.Vector3(CW + 0.025, 0.83, 0.22)
  const shoulder = new THREE.Vector3(CW + 0.3, 0.86, 0.28)
  const arm = new THREE.Vector3(0.57, 1.26, 0.016)
  const ggq = new THREE.Vector3(0.4, 1.46, -0.155)
  return meshImplicit(
    [
      capsulePrim(tip, read, 0.042, 0.14),
      capsulePrim(read, hinge, 0.16, 0.092),
      spherePrim(new THREE.Vector3(0.72, 0.51, 0.15), 0.122),
      capsulePrim(hinge, shoulder, 0.12, 0.145),
      capsulePrim(shoulder, new THREE.Vector3(0.89, 1.045, 0.24), 0.125, 0.09),
      capsulePrim(hinge, arm, 0.113, 0.088),
      capsulePrim(arm, ggq, 0.09, 0.061),
    ],
    { voxel: 0.024, k: 0.056 }
  )
}

const ARRIVE_OFF = new THREE.Vector3(1.5, 2.3, 2.4)
const EXIT_OFF = new THREE.Vector3(-1.4, 1.5, 1.9)
const DEPART = new THREE.Vector3(-0.4, 1.8, 2.4)
const SMALL_AWAY = new THREE.Vector3(-1.0, -0.15, 2.6)
const SMALL_APPROACH = new THREE.Vector3(-0.6, -0.1, 1.2)
const _pic = new THREE.Vector3()
const _seg = new THREE.Vector3()
const _dockB = new THREE.Vector3()
const _exitA = Array.from({ length: NT }, () => new THREE.Vector3())
const _exitB = Array.from({ length: NT }, () => new THREE.Vector3())
const _uDir = new THREE.Vector3()
const _vDir = new THREE.Vector3()
const _step = new THREE.Vector3()

/**
 * Pre-initiation complex pose at arrival `a` (0 far -> 1 docked on the loading region).
 * Writes the small subunit group's offset and returns its scale.
 */
export function picPose(a: number, out: THREE.Vector3) {
  const u = 1 - a
  out
    .copy(SMALL_AWAY)
    .multiplyScalar(u * u)
    .addScaledVector(SMALL_APPROACH, 2 * u * a)
  return 0.6 + 0.4 * a
}

export function trnaSigma(j: number, p: number) {
  if (j === 0) return 1 + tlMove(1, p) + tlMove(2, p)
  return tlMove(j, p) + tlMove(j + 1, p) + tlMove(j + 2, p)
}

/**
 * Writes tRNA `j` base position at progress `p` and returns its scale (`0` = hidden).
 * `terminal = false` returns the docked pose holding the chain attachment point during release.
 */
export function trnaPose(j: number, p: number, out: THREE.Vector3, terminal = true) {
  const sig = trnaSigma(j, p)
  const a = j === 0 ? tlInitArrive(p) : tlArrive(j, p)
  const x = terminal ? tlTerminalExit(j, p) : 0
  if (a <= 0 || sig >= 2.98 || x >= 0.98) {
    out.set(0, -50, 0)
    return 0
  }
  out.set(CW - CW * Math.min(sig, 2), 0, 0.18)
  let sc = 1
  if (sig > 2) {
    const e = sig - 2
    out.addScaledVector(EXIT_OFF, e)
    sc = 1 - 0.85 * e
  }
  if (a < 1) {
    if (j === 0) {
      const s = picPose(a, _pic)
      out.multiplyScalar(s).add(_pic)
      sc *= s
    } else {
      out.addScaledVector(ARRIVE_OFF, 1 - a)
      sc *= 0.25 + 0.75 * a
    }
  }
  if (x > 0) {
    out.addScaledVector(j === 3 ? EXIT_OFF : DEPART, x)
    sc *= 1 - 0.85 * x
  }
  return sc
}

/** Point at arc distance `d` along the 60S polypeptide exit tunnel and dorsal extension. */
export function chainPoint(B: THREE.Vector3, d: number, out: THREE.Vector3 = new THREE.Vector3()) {
  let prev = B
  let rest = d
  for (const pt of TUNNEL) {
    const len = _seg.subVectors(pt, prev).length()
    if (rest <= len) return out.copy(prev).addScaledVector(_seg.normalize(), rest)
    rest -= len
    prev = pt
  }
  return out.copy(prev).addScaledVector(EXT, rest)
}

/** Canonical settled released position for amino-acid index `r` (alternating zigzag `±0.09` in Y). */
export function releasedResiduePos(r: number, out: THREE.Vector3 = new THREE.Vector3()) {
  out.copy(PRESENT_AT).addScaledVector(PRESENT_DIR, (2 - r) * PRESENT_SP)
  out.y += r % 2 === 0 ? 0.09 : -0.09
  return out
}

export interface PeptideResidueState {
  position: THREE.Vector3
  radius: number
  scale: number
  visible: boolean
}

export interface PeptideBondState {
  linked: boolean
  a: THREE.Vector3
  b: THREE.Vector3
  radius: number
}

export interface PeptideFrameState {
  p: number
  residuesCount: number
  holder: ReturnType<typeof import("../timeline").tlPhase>["holder"]
  tau: number
  rel: number
  present: number
  labelPosition: THREE.Vector3
  residues: PeptideResidueState[]
  bonds: PeptideBondState[]
  _acc: THREE.Vector3[]
  _accDock: THREE.Vector3[]
  _sc: number[]
  _poseTmp: THREE.Vector3
}

export function createPeptideFrameState(): PeptideFrameState {
  return {
    p: 0,
    residuesCount: 0,
    holder: { kind: "none" },
    tau: 1,
    rel: 0,
    present: 0,
    labelPosition: new THREE.Vector3(),
    residues: Array.from({ length: NT }, () => ({
      position: new THREE.Vector3(),
      radius: PEPTIDE_BEAD_RADIUS,
      scale: PEPTIDE_BEAD_RADIUS,
      visible: false,
    })),
    bonds: Array.from({ length: NT - 1 }, () => ({
      linked: false,
      a: new THREE.Vector3(),
      b: new THREE.Vector3(),
      radius: PEPTIDE_BOND_RADIUS,
    })),
    _acc: Array.from({ length: NT }, () => new THREE.Vector3()),
    _accDock: Array.from({ length: NT }, () => new THREE.Vector3()),
    _sc: new Array<number>(NT).fill(0),
    _poseTmp: new THREE.Vector3(),
  }
}

/**
 * Pure sole source of Ch4 nascent peptide bead `position` / `radius` / `scale` / `visible` and
 * covalent bond gating (`r + 1 < phase.residues`) shared verbatim by `TranslationScene` and tests.
 */
export function computePeptideFrame(
  p: number,
  rig?: { acc: THREE.Vector3[]; accDock: THREE.Vector3[]; sc: number[] },
  out: PeptideFrameState = createPeptideFrameState()
): PeptideFrameState {
  const phase = tlPhase(p)
  let acc: THREE.Vector3[]
  let accDock: THREE.Vector3[]
  let sc: number[]
  if (rig) {
    acc = rig.acc
    accDock = rig.accDock
    sc = rig.sc
  } else {
    acc = out._acc
    accDock = out._accDock
    sc = out._sc
    for (let j = 0; j < NT; j++) {
      sc[j] = trnaPose(j, p, out._poseTmp)
      acc[j].copy(ACC).multiplyScalar(sc[j]).add(out._poseTmp)
      const scDock = trnaPose(j, p, out._poseTmp, false)
      accDock[j].copy(ACC).multiplyScalar(scDock).add(out._poseTmp)
    }
  }

  const { holder } = phase
  const h = holder.kind === "trna" ? holder.codon : holder.kind === "released" ? TL.CYCLES : 0
  const tau = h > 0 ? tlTransfer(h, p) : 1
  const rel = tlRelease(p)
  const pres = tlPresent(p)

  if (h === 0) _dockB.copy(accDock[0])
  else _dockB.copy(accDock[h - 1]).lerp(accDock[h], tau)

  for (let r = 0; r < NT; r++) {
    const res = out.residues[r]
    if (r < h) {
      chainPoint(_dockB, (h - 1 - r + tau) * RES_SP + rel * RELEASE_TRAVEL, res.position)
      res.visible = true
    } else if (r === h) {
      if (tau >= 1) chainPoint(accDock[h], rel * RELEASE_TRAVEL, res.position)
      else res.position.copy(acc[h])
      res.visible = h > 0 || sc[0] > 0.001
    } else {
      res.position.copy(acc[r])
      res.visible = sc[r] > 0.001
    }
    const radiusScale = PEPTIDE_BEAD_RADIUS * (r > h || h === 0 ? Math.max(0.001, sc[r]) : 1)
    res.radius = PEPTIDE_BEAD_RADIUS
    res.scale = radiusScale
  }

  if (pres > 0) {
    // Interpolate bond directions around center residue 2 while preserving exact chain step lengths,
    // preventing mid-drift chord pinch while matching tunnel exit (pres=0) and releasedResiduePos (pres=1).
    for (let r = 0; r < NT; r++) {
      _exitA[r].copy(out.residues[r].position)
      releasedResiduePos(r, _exitB[r])
    }
    out.residues[2].position.copy(_exitA[2]).lerp(_exitB[2], pres)
    const applyStep = (
      fromIdx: number,
      toIdx: number,
      stepFn: (a: THREE.Vector3, b: THREE.Vector3) => void
    ) => {
      _uDir.subVectors(_exitA[toIdx], _exitA[fromIdx])
      _vDir.subVectors(_exitB[toIdx], _exitB[fromIdx])
      const uLen = _uDir.length()
      const vLen = _vDir.length()
      if (uLen > 1e-6) _uDir.multiplyScalar(1 / uLen)
      if (vLen > 1e-6) _vDir.multiplyScalar(1 / vLen)
      _step.copy(_uDir).lerp(_vDir, pres)
      if (_step.lengthSq() > 1e-6) _step.normalize()
      else _step.copy(_vDir)
      const stepLen = uLen + (vLen - uLen) * pres
      stepFn(out.residues[fromIdx].position, _step.multiplyScalar(stepLen))
    }
    for (let r = 1; r >= 0; r--) {
      applyStep(r + 1, r, (anchor, delta) => out.residues[r].position.copy(anchor).add(delta))
    }
    for (let r = 3; r < NT; r++) {
      applyStep(r - 1, r, (anchor, delta) => out.residues[r].position.copy(anchor).add(delta))
    }
  }

  for (let r = 0; r < NT - 1; r++) {
    const bond = out.bonds[r]
    bond.linked = r + 1 < phase.residues
    bond.radius = PEPTIDE_BOND_RADIUS
    bond.a.copy(out.residues[r].position)
    bond.b.copy(out.residues[r + 1].position)
  }

  out.p = p
  out.residuesCount = phase.residues
  out.holder = holder
  out.tau = tau
  out.rel = rel
  out.present = pres
  // Track the tip during transfer, then the middle of the displayed chain.
  out.labelPosition.copy(out.residues[pres > 0.5 ? 2 : 0].position)
  out.labelPosition.y += 0.27
  return out
}

// One authoritative source for the tRNA body / anticodon (palette in three/visuals.ts); read when the
// geometry is built so the dev palette comparison can swap them.
const trnaBody = () => new THREE.Color(getPalette().molecular.trna)
const trnaAnticodon = () => new THREE.Color(getPalette().organelle.trnaAnticodon)
const PITCH = 0.3

/** A-form helical arm: rounded ends, two backbone ridges winding around major/minor grooves. */
function helixArm(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, phase: number) {
  const ax = b.clone().sub(a)
  const L = ax.length()
  const d = ax.clone().normalize()
  const u = new THREE.Vector3(0, 1, 0).cross(d)
  if (u.lengthSq() < 1e-6) u.set(1, 0, 0)
  u.normalize()
  const v = d.clone().cross(u)
  const R = Math.max(r0, r1)
  const ridge = (x: number, y: number, z: number) => {
    const px = x - a.x
    const py = y - a.y
    const pz = z - a.z
    const s = px * d.x + py * d.y + pz * d.z
    const qx = px - d.x * s
    const qy = py - d.y * s
    const qz = pz - d.z * s
    const ph =
      Math.atan2(qx * v.x + qy * v.y + qz * v.z, qx * u.x + qy * u.y + qz * u.z) -
      (Math.PI * 2 * s) / PITCH +
      phase
    const c1 = 0.5 + 0.5 * Math.cos(ph)
    const c2 = 0.5 + 0.5 * Math.cos(ph - 2.3)
    return {
      s,
      rho: Math.sqrt(qx * qx + qy * qy + qz * qz),
      ridge: Math.pow(Math.max(c1, c2), 1.5),
    }
  }
  const prim: Prim = {
    min: [Math.min(a.x, b.x) - R, Math.min(a.y, b.y) - R, Math.min(a.z, b.z) - R],
    max: [Math.max(a.x, b.x) + R, Math.max(a.y, b.y) + R, Math.max(a.z, b.z) + R],
    f: (x, y, z) => {
      const h = ridge(x, y, z)
      const tc = Math.min(L, Math.max(0, h.s))
      const rr = (r0 + ((r1 - r0) * tc) / L) * (0.75 + 0.25 * h.ridge)
      return Math.sqrt(h.rho * h.rho + (h.s - tc) ** 2) - rr
    },
  }
  const axisDist = (p: THREE.Vector3) => {
    const s = Math.min(L, Math.max(0, p.clone().sub(a).dot(d)))
    return p.distanceTo(a.clone().addScaledVector(d, s))
  }
  return { prim, ridge: (p: THREE.Vector3) => ridge(p.x, p.y, p.z).ridge, axisDist }
}

/**
 * tRNA as a sculpted folded-RNA surface (after the L-shaped tertiary fold, e.g. PDB 4TNA).
 * Built to the existing rig: anticodon bases over the codon at x = −0.2, 0, 0.2; CCA end at ACC.
 */
export function trnaGeometry() {
  const P = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z)
  const elbow = P(-0.18, 1.22, 0.43)
  const wrist = P(0.2, 1.46, -0.08)
  const antiArm = helixArm(P(0, 0.255, 0.09), elbow, 0.062, 0.068, 0)
  const accArm = helixArm(elbow, wrist, 0.068, 0.058, 1.1)
  const dArm = helixArm(P(-0.12, 0.9, 0.32), P(-0.29, 1.01, 0.36), 0.052, 0.046, 2)
  const accEnd = ACC.clone().lerp(wrist, 0.33)
  const prims: Prim[] = [
    antiArm.prim,
    accArm.prim,
    dArm.prim,
    capsulePrim(P(-0.19, 0.24, 0.08), P(0.19, 0.24, 0.08), 0.052),
    ...[-0.2, 0, 0.2].map((x) => capsulePrim(P(x, 0.22, 0.09), P(x, 0.145, 0.1), 0.038, 0.034)),
    capsulePrim(P(-0.29, 1.01, 0.36), elbow, 0.05, 0.073),
    spherePrim(elbow, 0.078),
    ...curvePrims(
      new THREE.CatmullRomCurve3([wrist, P(0.24, 1.49, -0.12), accEnd]),
      (t) => 0.042 - 0.012 * t,
      0.025
    ),
  ]
  const arms = [antiArm, accArm, dArm]
  const TRNA_BODY = trnaBody()
  const TRNA_ANTICODON = trnaAnticodon()
  return meshImplicit(prims, {
    voxel: 0.018,
    k: 0.04,
    color: (p, out) => {
      let best = arms[0]
      let bd = Infinity
      for (const a of arms) {
        const dd = a.axisDist(p)
        if (dd < bd) {
          bd = dd
          best = a
        }
      }
      const shade = bd < 0.14 ? 0.64 + 0.36 * best.ridge(p) : 0.94
      out
        .copy(TRNA_BODY)
        .lerp(TRNA_ANTICODON, 1 - smoothstep(0.24, 0.38, p.y))
        .multiplyScalar(shade)
    },
  })
}

/** Dev-only rig check: the CCA end must sit inside the amino acid and the bases over the codon. */
export function auditTrna(geo: THREE.BufferGeometry) {
  if (!isDev()) return geo
  const pos = geo.attributes.position as THREE.BufferAttribute
  const v = new THREE.Vector3()
  let accGap = Infinity
  const low = [Infinity, Infinity, Infinity]
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    accGap = Math.min(accGap, v.distanceTo(ACC))
    ;[-0.2, 0, 0.2].forEach((x, k) => {
      if (Math.abs(v.x - x) < 0.03) low[k] = Math.min(low[k], v.y)
    })
  }
  logAudit(
    "tRNA",
    [{ ...geoStats("tRNA (shared by 5 instances)", geo) }],
    [
      `Nearest surface point to ACC: ${accGap.toFixed(3)} (amino-acid radius ${PEPTIDE_BEAD_RADIUS} → attached when < ${PEPTIDE_BEAD_RADIUS}).`,
      `Lowest anticodon base under x = −0.2 / 0 / 0.2: ${low.map((y) => y.toFixed(3)).join(" / ")} (codon bead tops at y = 0.10).`,
    ]
  )
  return geo
}
