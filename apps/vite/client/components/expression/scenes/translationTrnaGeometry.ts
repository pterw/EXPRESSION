import * as THREE from "three"
import { capsulePrim, curvePrims, meshImplicit, spherePrim, type Prim } from "../three/implicit"
import { geoStats, isDev, logAudit } from "../three/geometryAudit"
import { smoothstep } from "../three/helpers"
import { getPalette } from "../three/visuals"
import {
  CODONS,
  TL,
  tlArrive,
  tlInitArrive,
  tlMove,
  tlPhase as _tlPhase,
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
  anchorH: number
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
    anchorH: 0,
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
  // Lazy import-free call via top-level tlPhase import below.
  const phase = _tlPhase(p)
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
  out.anchorH = h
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
      const rr = (r0 + ((r1 - r0) * tc) / L) * (0.82 + 0.18 * h.ridge)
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
  const antiArm = helixArm(P(0, 0.34, 0.09), P(-0.08, 0.75, 0.33), 0.1, 0.105, 0)
  const accArm = helixArm(P(-0.04, 0.96, 0.34), P(0.22, 1.33, -0.04), 0.105, 0.095, 1.1)
  const dArm = helixArm(P(-0.1, 0.6, 0.3), P(-0.28, 0.72, 0.45), 0.072, 0.07, 2.0)
  const accEnd = ACC.clone().addScaledVector(
    ACC.clone()
      .sub(P(0.22, 1.33, -0.04))
      .normalize(),
    -0.08
  )
  const prims: Prim[] = [
    antiArm.prim,
    accArm.prim,
    dArm.prim,
    capsulePrim(P(-0.19, 0.24, 0.08), P(0.19, 0.24, 0.08), 0.072),
    ...[-0.2, 0, 0.2].map((x) => capsulePrim(P(x, 0.22, 0.09), P(x, 0.145, 0.1), 0.038, 0.034)),
    spherePrim(P(-0.33, 0.76, 0.5), 0.088),
    spherePrim(P(-0.12, 0.9, 0.42), 0.135),
    spherePrim(P(-0.02, 0.97, 0.31), 0.118),
    ...curvePrims(
      new THREE.CatmullRomCurve3([P(0.22, 1.33, -0.04), P(0.27, 1.41, -0.11), accEnd]),
      (t) => 0.04 - 0.01 * t,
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
      const shade = bd < 0.14 ? 0.8 + 0.2 * best.ridge(p) : 0.94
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
