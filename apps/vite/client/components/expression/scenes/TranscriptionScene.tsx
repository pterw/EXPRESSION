import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { clamp01, easeOut, lerp, seg } from "../timeline"
import { MESSAGE, regionOfBead, TX, txPhase } from "../message"
import {
  blobGeometry,
  cavityShade,
  cylinderMatrix,
  disposeResources,
  fadeMaterial,
  hotspotHandlers,
  mat,
  mergeAndDispose,
  noise3,
  noRaycast,
  rng,
  roleMat,
  smoothstep,
  sphereMatrix,
  sweep,
  useHighlight,
  type BlobOptions,
} from "../three/helpers"
import { meshImplicit, smax, smin, type Prim } from "../three/implicit"
import { MOLECULAR_COLORS as C, ORGANELLE_COLORS as O, PALETTE_FINISH } from "../three/visuals"
import { applySurfaceFinish, finishFor } from "../three/surfaceFinish"
import { applySoftScatter, SCATTER } from "../three/softScatter"
import { isCaptureStill } from "../three/capture"
import { publishInstanceMatrices } from "../three/instanceMatrices"

const IDX = 1
const BP = 84
const SP = 0.17
const R = 0.55
const TW = (2 * Math.PI) / 10.5
const PHASE = 2.5
const X0 = (-(BP - 1) * SP) / 2
const EX0 = -2.6
const EX1 = 2.6
const MAXR = 36
// Incoming NTPs approach cleanly through the open front-right downstream funnel (never penetrating the lower jaw).
const NUC_OFFSETS = [
  new THREE.Vector3(1.25, -0.32, 0.96),
  new THREE.Vector3(1.62, 0.08, 1.12),
  new THREE.Vector3(0.98, -0.44, 1.24),
  new THREE.Vector3(1.48, -0.14, 0.68),
]
const D2 = new THREE.Vector3(-0.82, 0.36, 0.22).normalize()

/** Pol II runs on this far past the cleavage site before it lets go of the DNA. */
const CONT_DX = 0.7
/** Cleavage frozen configuration: bead count / fraction when Pol II reaches the end-of-gene signal. */
const NC_F = (EX1 - EX0) / SP
const NC = Math.floor(NC_F)
const FRAC_C = NC_F - NC
/** Downstream RNA still held by Pol II after cleavage (not part of the product). */
const STUB = 3
const NPROD = NC - STUB
/** Pol II leaves the DNA backwards and up (out of the way of the released product). */
const LIFT = new THREE.Vector3(1.2, 5.5, -3.5)
const S0 = new THREE.Vector3(EX1 + 0.25, -0.22, 0.05)
/** Released product: a free, gently curved strand in front of the DNA (s = arc length from its 3′ end). */
function releasedPath(s: number, out: THREE.Vector3) {
  // Kept in front of Pol II (z > 1.8) and shifted left of Pol II's downstream upper lobe so release clears cleanly.
  return out.set(
    1.45 - 0.93 * s,
    1.55 + 0.2 * Math.sin(s * 1.15),
    2.0 + 0.18 * Math.sin(s * 0.8 + 0.4)
  )
}
/** Domain rest positions (enzyme space) and the direction each one arrives from. */
const DOMAINS: { pos: [number, number, number]; from: [number, number, number] }[] = [
  { pos: [0.1, 0.15, -0.95], from: [0, 0.4, -3.2] }, // core
  { pos: [-0.1, -1.3, 0.12], from: [0, -2.8, 0.6] }, // jaw
  { pos: [1.2, 1.3, -0.9], from: [2.4, 2.4, -0.6] }, // stalk
  { pos: [-1.1, 1.15, -0.55], from: [-2.6, 2.2, -0.2] }, // upper lobe
  { pos: [0.34, 0.24, 0.94], from: [0.3, 1.4, 3.2] }, // clamp (closes last, anchored into jaw & upper core; clears left RNA mouth)
]
const domainIn = (k: number, p: number) => easeOut(seg(p, k * 0.018, 0.05 + k * 0.018))

/** Rest ellipsoid half-extents of each domain blob (same order as DOMAINS). */
const DOMAIN_SCALE: [number, number, number][] = [
  [1.6, 1.35, 1.05], // core
  [1.35, 0.5, 0.8], // jaw
  [0.55, 0.7, 0.5], // stalk
  [0.55, 0.5, 0.55], // upper lobe
  [1.04, 1.0, 0.48], // clamp
]
/** Domain tints: slightly different members of one machine (read when the geometry is built). */
const domainColors = () => [C.machinery, O.polJaw, O.polStalk, O.polKnob, O.polClamp]
/** Colour blend reach either side of a contact, and the outward flare (fillet) at the contact. */
const MELD_R = 0.5
const FILLET = 0.06
const FILLET_R = 0.24

/** Sub-ellipsoids of the hinged Pol II clamp in enzyme space (shield + crown arch + jaw bridge). */
const CLAMP_SUBS: { pos: [number, number, number]; scale: [number, number, number] }[] = [
  { pos: DOMAINS[4].pos, scale: [1.04, 1.0, 0.48] },
  {
    pos: [DOMAINS[4].pos[0] + 0.06, DOMAINS[4].pos[1] + 0.98, DOMAINS[4].pos[2] - 0.8],
    scale: [0.72, 0.3, 0.9],
  },
  {
    pos: [DOMAINS[4].pos[0] - 0.2, DOMAINS[4].pos[1] - 1.18, DOMAINS[4].pos[2] - 0.48],
    scale: [0.8, 0.38, 0.62],
  },
]
function ellipSd(
  o: [number, number, number],
  s: [number, number, number],
  x: number,
  y: number,
  z: number
) {
  const k = Math.hypot((x - o[0]) / s[0], (y - o[1]) / s[1], (z - o[2]) / s[2])
  return (k - 1) * Math.min(s[0], s[1], s[2])
}
function clampSd(x: number, y: number, z: number) {
  let d = ellipSd(CLAMP_SUBS[0].pos, CLAMP_SUBS[0].scale, x, y, z)
  d = smin(d, ellipSd(CLAMP_SUBS[1].pos, CLAMP_SUBS[1].scale, x, y, z), 0.28)
  return smin(d, ellipSd(CLAMP_SUBS[2].pos, CLAMP_SUBS[2].scale, x, y, z), 0.28)
}

/**
 * Melds the assembled Pol II domains into one unit (appearance only; assembly motion unchanged).
 * Each domain's tint is baked into its vertex colours (times the existing cavity shading) and blends
 * towards every neighbour it touches, reaching an exact 50 / 50 mix at the contact, so no colour seam
 * shows where the meshes meet. Domains also flare slightly outward right at the contact, so the join
 * reads as a soft fillet instead of a hard intersection crease. Distances use each neighbour's rest
 * ellipsoid in enzyme space (and exact hinged-clamp sub-ellipsoids for j = 4).
 */
function meldDomains(geos: THREE.BufferGeometry[]) {
  const cols = domainColors().map((h) => new THREE.Color(h))
  const sd = (j: number, x: number, y: number, z: number) =>
    j === 4 ? clampSd(x, y, z) : ellipSd(DOMAINS[j].pos, DOMAIN_SCALE[j], x, y, z)
  const P = new THREE.Vector3()
  const N = new THREE.Vector3()
  geos.forEach((geo, i) => {
    const pos = geo.attributes.position as THREE.BufferAttribute
    const nor = geo.attributes.normal as THREE.BufferAttribute
    let col = geo.attributes.color as THREE.BufferAttribute | undefined
    if (!col) {
      col = new THREE.BufferAttribute(new Float32Array(pos.count * 3).fill(1), 3)
      geo.setAttribute("color", col)
    }
    const o = DOMAINS[i].pos
    let moved = false
    for (let v = 0; v < pos.count; v++) {
      P.fromBufferAttribute(pos, v)
      const x = P.x + o[0]
      const y = P.y + o[1]
      const z = P.z + o[2]
      let r = 0
      let gg = 0
      let b = 0
      let wsum = 0
      let fillet = 0
      for (let j = 0; j < geos.length; j++) {
        if (j === i) continue
        const d = Math.max(0, sd(j, x, y, z))
        const w = 0.5 * (1 - smoothstep(0, MELD_R, d))
        if (w > 0) {
          r += cols[j].r * w
          gg += cols[j].g * w
          b += cols[j].b * w
          wsum += w
        }
        fillet = Math.max(fillet, 1 - smoothstep(0, FILLET_R, d))
      }
      // Never more than half the colour comes from neighbours (exact 50 / 50 at a contact).
      const k = wsum > 0.5 ? 0.5 / wsum : 1
      const own = 1 - wsum * k
      const cav = col.getX(v)
      col.setXYZ(
        v,
        cav * (cols[i].r * own + r * k),
        cav * (cols[i].g * own + gg * k),
        cav * (cols[i].b * own + b * k)
      )
      // The large core does not flare (it is what the other domains settle into).
      if (i !== 0 && fillet > 0) {
        N.fromBufferAttribute(nor, v)
        pos.setXYZ(
          v,
          P.x + N.x * FILLET * fillet,
          P.y + N.y * FILLET * fillet,
          P.z + N.z * FILLET * fillet
        )
        moved = true
      }
    }
    col.needsUpdate = true
    if (moved) {
      pos.needsUpdate = true
      geo.computeVertexNormals()
      geo.computeBoundingSphere()
    }
  })
}

// Deterministic base sequence for the coding strand (A strand); B strand is complementary.
const SEQ = (() => {
  const r = rng(77)
  return Array.from({ length: BP }, () => "ATGC"[Math.floor(r() * 4)])
})()
const PAIR: Record<string, string> = { A: "T", T: "A", G: "C", C: "G" }
const PURINE = (b: string) => b === "A" || b === "G"
/**
 * Deep, saturated base tints: clearly darker than the pale-blue backbones so every rung stands out,
 * and distinct from each other (A teal, T steel blue, G indigo, C deep cyan).
 */
const BASE_TINT: Record<string, string> = { A: "#1E6E73", T: "#2D5F93", G: "#3C3F86", C: "#145A6E" }

function bubble(dx: number) {
  // Flat open plateau across the ~10-bp DNA–RNA hybrid (|dx| <= 0.65), smoothly re-annealing over [0.65, 1.4].
  const s = clamp01((1.4 - Math.abs(dx)) / 0.75)
  return s * s * (3 - 2 * s)
}

/**
 * RNA path measured from the 3′ end at the active site: hybrid → C1 exit channel → trailing strand.
 * The exit curve swings forward (+z) while still inside the open bubble window before rising past
 * Strand A and sweeping up-left, keeping strict clearance from both DNA strands across all p.
 */
function rnaPath(s: number, S: THREE.Vector3, out: THREE.Vector3) {
  if (s <= 0.65) return out.set(S.x - s, S.y, S.z)
  if (s <= 2.15) {
    const u = (s - 0.65) / 1.5
    const o = 1 - u
    const b0 = o * o * o
    const b1 = 3 * o * o * u
    const b2 = 3 * o * u * u
    const b3 = u * u * u
    // Relative control points from S: hybrid tip → open left exit cleft (strictly clearing front clamp & upper lobe).
    const rx = b0 * -0.65 + b1 * -0.98 + b2 * -1.3 + b3 * -1.72
    const ry = b0 * 0.0 + b1 * 0.16 + b2 * 0.92 + b3 * 1.38
    const rz = b0 * 0.0 + b1 * 0.36 + b2 * 0.56 + b3 * 0.72
    return out.set(S.x + rx, S.y + ry, S.z + rz)
  }
  const u = s - 2.15
  return out.set(
    S.x - 1.72 + D2.x * u,
    S.y + 1.38 + D2.y * u + 0.11 * Math.sin(u * 2.1),
    S.z + 0.72 + D2.z * u + 0.16 * Math.sin(u * 1.6 + 0.6)
  )
}

interface NucleosomeSpec {
  center: THREE.Vector3
  quat: THREE.Quaternion
}

/**
 * Builds biologically grounded flanking chromatin for both sides of the active gene:
 * - Organic 8-subunit histone octamer cores (placed along natural zig-zag linker geometry).
 * - Continuous double-stranded DNA flowing with exact phase/position continuity from both ends
 *   of the active gene (x = ±7.055), tapering smoothly into ~1.65 left-handed superhelical turns
 *   around each nucleosome core, linked to the outer nucleosome by continuous linker DNA.
 */
function buildFlankingChromatin() {
  const TURNS = 1.65
  const R_SUP = 0.92
  const H_SUP = 0.28 // half-height of 1.65 gyres along spool axis (pitch ~0.34)
  const R_CHROM = 0.115 // compact double-helix radius along chromatin wrap
  // 0.42π places w1In at the top-tangent rim of N1 with t1In pointing outward (+eMid, gently curving down),
  // matching startTan almost collinearly so the entry linker rolls tangentially onto the spool with zero gyre crossing.
  const TH0 = 0.42 * Math.PI
  const TH1 = TH0 - TURNS * Math.PI * 2
  const Y_UP = new THREE.Vector3(0, 1, 0)

  const nucleosomes: NucleosomeSpec[] = []
  const strandAGeos: THREE.BufferGeometry[] = []
  const strandBGeos: THREE.BufferGeometry[] = []
  const rungGeos: THREE.BufferGeometry[] = []

  const cubic = (
    p0: THREE.Vector3,
    p1: THREE.Vector3,
    p2: THREE.Vector3,
    p3: THREE.Vector3,
    t: number
  ) => {
    const o = 1 - t
    return new THREE.Vector3()
      .addScaledVector(p0, o * o * o)
      .addScaledVector(p1, 3 * o * o * t)
      .addScaledVector(p2, 3 * o * t * t)
      .addScaledVector(p3, t * t * t)
  }

  for (const sgn of [-1, 1] as const) {
    const xEnd = (sgn * ((BP - 1) * SP)) / 2
    const phiEnd = sgn === -1 ? 0 : (BP - 1) * TW
    const startPt = new THREE.Vector3(xEnd, 0, 0)
    const startTan = new THREE.Vector3(sgn, 0, 0)

    // Frame for nucleosome k: eMid points outward away from the gene, ePerp upward-tilted, uAxis = eMid × ePerp.
    const makeCore = (center: THREE.Vector3, eMidIn: THREE.Vector3, ePerpHint: THREE.Vector3) => {
      const eMid = eMidIn.clone().normalize()
      const ePerp = ePerpHint.clone().addScaledVector(eMid, -ePerpHint.dot(eMid)).normalize()
      const uAxis = new THREE.Vector3().crossVectors(eMid, ePerp).normalize()
      const quat = new THREE.Quaternion().setFromUnitVectors(Y_UP, uAxis)
      const pt = (t: number) => {
        const th = lerp(TH0, TH1, t)
        return center
          .clone()
          .addScaledVector(eMid, R_SUP * Math.cos(th))
          .addScaledVector(ePerp, R_SUP * Math.sin(th))
          .addScaledVector(uAxis, lerp(-H_SUP, H_SUP, t))
      }
      const tan = (t: number) => {
        const th = lerp(TH0, TH1, t)
        const dth = -(TURNS * Math.PI * 2)
        return new THREE.Vector3()
          .addScaledVector(eMid, -R_SUP * Math.sin(th) * dth)
          .addScaledVector(ePerp, R_SUP * Math.cos(th) * dth)
          .addScaledVector(uAxis, 2 * H_SUP)
          .normalize()
      }
      return { center, quat, pt, tan }
    }

    // Inner nucleosome: sits cleanly below/outside the gene end so entry arcs over its rim without intersecting.
    const c1 = makeCore(
      new THREE.Vector3(sgn * 8.55, -0.92, -0.35),
      new THREE.Vector3(sgn * 0.96, 0.14, -0.24),
      new THREE.Vector3(0, 0.84, -0.54)
    )
    const w1In = c1.pt(0)
    const t1In = c1.tan(0)
    const w1Out = c1.pt(1)
    const t1Out = c1.tan(1)

    // Outer nucleosome: positioned directly downstream along c1's natural exit ray for an authentic zig-zag fiber.
    const c2Center = w1Out
      .clone()
      .addScaledVector(t1Out, 2.35)
      .add(new THREE.Vector3(sgn * 0.55, 0.15, -0.55))
    const c2 = makeCore(
      c2Center,
      new THREE.Vector3(sgn * 0.86, 0.35, -0.36),
      new THREE.Vector3(-sgn * 0.12, 0.72, 0.68)
    )
    const w2In = c2.pt(0)
    const t2In = c2.tan(0)
    const w2Out = c2.pt(1)
    const t2Out = c2.tan(1)

    nucleosomes.push({ center: c1.center, quat: c1.quat }, { center: c2.center, quat: c2.quat })

    // Assemble continuous centerline samples: entry linker → N1 (1.65 turns) → inter-linker → N2 (1.65 turns) → tail.
    const pts: THREE.Vector3[] = []
    const pushSeg = (list: THREE.Vector3[], skipFirst: boolean) => {
      for (let i = skipFirst ? 1 : 0; i < list.length; i++) pts.push(list[i])
    }

    // 1. Entry linker: smooth cubic Bezier from exact DNA end into N1 back gyre.
    const d1 = startPt.distanceTo(w1In)
    const entryPts: THREE.Vector3[] = []
    const nEntry = 22
    const eP1 = startPt.clone().addScaledVector(startTan, d1 * 0.42)
    const eP2 = w1In.clone().addScaledVector(t1In, -d1 * 0.36)
    for (let i = 0; i <= nEntry; i++) entryPts.push(cubic(startPt, eP1, eP2, w1In, i / nEntry))
    pushSeg(entryPts, false)
    const entryEndIdx = pts.length - 1

    // 2. Nucleosome 1 wrap (1.65 left-handed turns).
    const wrap1Pts: THREE.Vector3[] = []
    for (let i = 0; i <= 68; i++) wrap1Pts.push(c1.pt(i / 68))
    pushSeg(wrap1Pts, true)

    // 3. Inter-nucleosome linker: smooth cubic Bezier from N1 exit to N2 entry.
    const d12 = w1Out.distanceTo(w2In)
    const midPts: THREE.Vector3[] = []
    const mP1 = w1Out.clone().addScaledVector(t1Out, d12 * 0.38)
    const mP2 = w2In.clone().addScaledVector(t2In, -d12 * 0.38)
    for (let i = 0; i <= 24; i++) midPts.push(cubic(w1Out, mP1, mP2, w2In, i / 24))
    pushSeg(midPts, true)

    // 4. Nucleosome 2 wrap (1.65 left-handed turns).
    const wrap2Pts: THREE.Vector3[] = []
    for (let i = 0; i <= 68; i++) wrap2Pts.push(c2.pt(i / 68))
    pushSeg(wrap2Pts, true)

    // 5. Short trailing linker receding beyond N2.
    const tailPts: THREE.Vector3[] = []
    const tailEnd = w2Out.clone().addScaledVector(t2Out, 1.5)
    for (let i = 0; i <= 10; i++) tailPts.push(w2Out.clone().lerp(tailEnd, i / 10))
    pushSeg(tailPts, true)

    // Parallel-transport frame starting from exact active-DNA frame (T = (sgn,0,0), N = +Y, B = +Z).
    const arc: number[] = [0]
    for (let i = 1; i < pts.length; i++) arc.push(arc[i - 1] + pts[i].distanceTo(pts[i - 1]))
    const entryLen = arc[entryEndIdx]

    const aPts: THREE.Vector3[] = []
    const bPts: THREE.Vector3[] = []
    const prevT = startTan.clone()
    const curN = new THREE.Vector3(0, 1, 0)
    const curB = new THREE.Vector3(0, 0, 1)
    const qStep = new THREE.Quaternion()
    const curT = new THREE.Vector3()

    for (let i = 0; i < pts.length; i++) {
      if (i > 0) {
        if (i < pts.length - 1) curT.subVectors(pts[i + 1], pts[i - 1]).normalize()
        else curT.subVectors(pts[i], pts[i - 1]).normalize()
        qStep.setFromUnitVectors(prevT, curT)
        curN.applyQuaternion(qStep).normalize()
        curB.applyQuaternion(qStep).normalize()
        prevT.copy(curT)
      }
      // Match exact phase and radius at i = 0 so both strands join beadsA/beadsB with zero seam.
      const phi = phiEnd + sgn * (arc[i] / SP) * TW
      const rH = lerp(R, R_CHROM, smoothstep(0, entryLen * 0.92, arc[i]))
      const cosA = Math.cos(phi)
      const sinA = Math.sin(phi)
      const cosB = Math.cos(phi + PHASE)
      const sinB = Math.sin(phi + PHASE)
      aPts.push(
        pts[i]
          .clone()
          .addScaledVector(curN, rH * cosA)
          .addScaledVector(curB, rH * sinA)
      )
      bPts.push(
        pts[i]
          .clone()
          .addScaledVector(curN, rH * cosB)
          .addScaledVector(curB, rH * sinB)
      )
    }

    const tubeSegs = Math.min(260, pts.length + 24)
    const entryFrac = entryEndIdx / Math.max(1, pts.length - 1)
    const radFn = (t: number) => lerp(0.075, 0.056, smoothstep(0, entryFrac, t))
    strandAGeos.push(sweep(new THREE.CatmullRomCurve3(aPts), radFn, tubeSegs, 8, false))
    strandBGeos.push(sweep(new THREE.CatmullRomCurve3(bPts), radFn, tubeSegs, 8, false))

    // Cross-rungs connecting the two chromatin backbones along linkers and superhelical gyres.
    const mat4 = new THREE.Matrix4()
    const baseCyl = new THREE.CylinderGeometry(1, 1, 1, 6, 1)
    let nextRungArc = SP
    for (let i = 1; i < pts.length - 1; i++) {
      if (arc[i] < nextRungArc) continue
      const step = lerp(SP, 0.24, smoothstep(0, entryLen, arc[i]))
      nextRungArc = arc[i] + step
      const cyl = baseCyl.clone()
      const rad = lerp(0.052, 0.036, smoothstep(0, entryLen, arc[i]))
      cylinderMatrix(aPts[i], bPts[i], rad, mat4)
      cyl.applyMatrix4(mat4)
      rungGeos.push(cyl)
    }
    baseCyl.dispose()
  }

  return {
    nucleosomes,
    chromA: mergeAndDispose(strandAGeos),
    chromB: mergeAndDispose(strandBGeos),
    chromRungs: mergeAndDispose(rungGeos),
  }
}

/** Fine creases + broad lobes; no scattered bumps. */
const crease = (n: THREE.Vector3, f = 1) =>
  1 - 0.03 * f * Math.pow(Math.abs(Math.sin(n.x * 3.1 + n.y * 1.9 + n.z * 2.4)), 8)

/** Pol II domain blobs (same order as DOMAINS). Shared by the assembling meshes and the fused unit. */
const DOMAIN_BLOBS: BlobOptions[] = [
  {
    // Core: one cohesive asymmetric body with an open DNA cleft on its front face.
    detail: 14,
    scale: [1.6, 1.35, 1.05],
    amp: 0.11,
    freq: 1.7,
    seed: 11,
    cavity: 1.9,
    shape: (n) => {
      const groove = smoothstep(0.05, 0.75, n.z) * (1 - smoothstep(0.25, 0.75, Math.abs(n.y + 0.1)))
      return (1 - 0.5 * groove) * crease(n)
    },
  },
  {
    detail: 10,
    scale: [1.35, 0.5, 0.8],
    amp: 0.12,
    freq: 2,
    seed: 12,
    cavity: 1.6,
    shape: (n) => crease(n, 0.8),
  },
  { detail: 8, scale: [0.55, 0.7, 0.5], amp: 0.14, freq: 2.4, seed: 14, cavity: 1.6 },
  { detail: 8, scale: [0.55, 0.5, 0.55], amp: 0.16, freq: 2.5, seed: 15, cavity: 1.6 },
  {
    detail: 12,
    scale: [1.04, 1.0, 0.48],
    amp: 0.11,
    freq: 2.0,
    seed: 13,
    cavity: 1.7,
    // Hollow the posterior midline slightly so the front shield clears the open DNA bubble.
    shape: (n) => {
      const back = smoothstep(0.05, 0.8, -n.z)
      const cleftHollow = back * (1 - smoothstep(0.2, 0.58, Math.abs(n.y)))
      return (1 - 0.14 * cleftHollow) * crease(n)
    },
  },
]

const CLAMP_CROWN_BLOB: BlobOptions = {
  detail: 8,
  scale: [0.72, 0.3, 0.9],
  amp: 0.08,
  freq: 2.2,
  seed: 31,
  cavity: 1.4,
  shape: (n) => crease(n, 0.7),
}
const CLAMP_JAW_BLOB: BlobOptions = {
  detail: 8,
  scale: [0.8, 0.38, 0.62],
  amp: 0.08,
  freq: 2.1,
  seed: 37,
  cavity: 1.4,
  shape: (n) => crease(n, 0.7),
}
const CLAMP_CROWN_OFF: [number, number, number] = [0.06, 0.98, -0.8]
const CLAMP_JAW_OFF: [number, number, number] = [-0.2, -1.18, -0.48]

/**
 * Smooth-unioned Pol II front clamp in clamp-local coordinates (used during assembly before FUSE_IN).
 */
function clampPolGeometry() {
  const shield = blobField(DOMAIN_BLOBS[4], [0, 0, 0])
  const crownArch = blobField(CLAMP_CROWN_BLOB, CLAMP_CROWN_OFF)
  const jawBridge = blobField(CLAMP_JAW_BLOB, CLAMP_JAW_OFF)
  const parts = [
    { f: shield, cav: DOMAIN_BLOBS[4].cavity ?? 1.7 },
    { f: crownArch, cav: 1.4 },
    { f: jawBridge, cav: 1.4 },
  ]
  const tmp = { r: 1 }
  return meshImplicit(
    parts.map((p) => p.f.prim),
    {
      voxel: 0.055,
      k: 0.28,
      color: (p, out) => {
        let cavSum = 0
        let wsum = 0
        for (let i = 0; i < parts.length; i++) {
          const d = parts[i].f.eval(p.x, p.y, p.z, tmp)
          const t = Math.max(0, d) / 0.12
          const w = 1 / (1 + t * t)
          cavSum += cavityShade(tmp.r - 1, parts[i].cav) * w
          wsum += w
        }
        const c = cavSum / wsum
        out.setRGB(c, c, c)
      },
    }
  )
}

/**
 * Field of one domain blob placed at its rest position (enzyme space): the same radial function as
 * blobGeometry (noise + shape along the direction), as a ray-monotone distance estimate.
 * `out.r` returns the radial factor so the colour pass can reproduce the cavity shading.
 */
function blobField(o: BlobOptions, pos: [number, number, number]) {
  const s = o.scale ?? [1, 1, 1]
  const amp = o.amp ?? 0.12
  const freq = o.freq ?? 1.6
  const seed = o.seed ?? 1
  const ms = Math.min(s[0], s[1], s[2])
  const n = new THREE.Vector3()
  const eval_ = (x: number, y: number, z: number, out?: { r: number }) => {
    const qx = (x - pos[0]) / s[0]
    const qy = (y - pos[1]) / s[1]
    const qz = (z - pos[2]) / s[2]
    const L = Math.hypot(qx, qy, qz)
    if (L < 1e-6) return -ms
    n.set(qx / L, qy / L, qz / L)
    let r = 1 + amp * noise3(n.x * freq, n.y * freq, n.z * freq, seed)
    if (o.shape) r *= o.shape(n)
    if (out) out.r = r
    return (L - r) * ms
  }
  const e = 1 + amp + 0.1
  const prim: Prim = {
    min: [pos[0] - s[0] * e, pos[1] - s[1] * e, pos[2] - s[2] * e],
    max: [pos[0] + s[0] * e, pos[1] + s[1] * e, pos[2] + s[2] * e],
    f: (x, y, z) => eval_(x, y, z),
  }
  return { prim, eval: eval_ }
}

/** Indices of ALL FIVE Pol II domains fused into one continuous sculpted surface once assembled. */
const FUSED = [0, 1, 2, 3, 4]
/** Smooth-union radius of the fused joins, and the colour-blend falloff across them. */
const FUSE_K = 0.3
const FUSE_COL_R = 0.09
/** Fused unit fades in right after the 5th domain (front clamp) finishes landing at p = 0.122. */
const FUSE_IN: [number, number] = [0.124, 0.148]

/**
 * Signed distance to the carved nascent-RNA exit channel + active DNA cleft in enzyme space.
 * Subtracted via `smax` inside `fusedPolGeometry` so neither the nascent RNA nor the unzipped DNA
 * bubble can ever collide with the unified 5-domain Pol II surface.
 */
function buildPolExitChannelCut() {
  // Active-site origin in enzyme space (enz.position.y = +0.10, S.y = -0.22 → S_enz.y = -0.32).
  const sEnz = new THREE.Vector3(0.25, -0.32, 0.05)
  const samples: THREE.Vector3[] = []
  for (let i = 0; i <= 14; i++) {
    const s = 0.55 + (2.05 * i) / 14
    samples.push(rnaPath(s, sEnz, new THREE.Vector3()))
  }
  const segDist2 = (x: number, y: number, z: number, a: THREE.Vector3, b: THREE.Vector3) => {
    const abx = b.x - a.x
    const aby = b.y - a.y
    const abz = b.z - a.z
    const l2 = abx * abx + aby * aby + abz * abz
    let t = l2 > 1e-12 ? ((x - a.x) * abx + (y - a.y) * aby + (z - a.z) * abz) / l2 : 0
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const dx = x - (a.x + abx * t)
    const dy = y - (a.y + aby * t)
    const dz = z - (a.z + abz * t)
    return Math.sqrt(dx * dx + dy * dy + dz * dz)
  }
  const dnaA0 = new THREE.Vector3(-1.35, 0.78, 0.24)
  const dnaA1 = new THREE.Vector3(1.35, 0.78, 0.24)
  const dnaB0 = new THREE.Vector3(-1.35, -0.66, -0.04)
  const dnaB1 = new THREE.Vector3(1.35, -0.66, -0.04)
  return (x: number, y: number, z: number) => {
    let d = 1e3
    for (let i = 0; i < samples.length - 1; i++) {
      const dist = segDist2(x, y, z, samples[i], samples[i + 1]) - 0.27
      if (dist < d) d = dist
    }
    const dA = segDist2(x, y, z, dnaA0, dnaA1) - 0.23
    const dB = segDist2(x, y, z, dnaB0, dnaB1) - 0.23
    if (dA < d) d = dA
    if (dB < d) d = dB
    return d
  }
}

/**
 * One continuous 5-domain Pol II surface (core + jaw + stalk + upper lobe + hinged front clamp)
 * with smooth-union fillets and a carved RNA exit channel. Carries a per-vertex `aClamp` attribute
 * (0 on core/jaw/stalk/lobe → 1 on the front clamp shield) so Reveal smoothly ghosts only the front
 * clamp via GLSL while Overview renders one completely seamless, opaque protein assembly.
 */
function fusedPolGeometry() {
  const cp = DOMAINS[4].pos
  const parts = [
    { f: blobField(DOMAIN_BLOBS[0], DOMAINS[0].pos), dom: 0, cav: DOMAIN_BLOBS[0].cavity ?? 0 },
    { f: blobField(DOMAIN_BLOBS[1], DOMAINS[1].pos), dom: 1, cav: DOMAIN_BLOBS[1].cavity ?? 0 },
    { f: blobField(DOMAIN_BLOBS[2], DOMAINS[2].pos), dom: 2, cav: DOMAIN_BLOBS[2].cavity ?? 0 },
    { f: blobField(DOMAIN_BLOBS[3], DOMAINS[3].pos), dom: 3, cav: DOMAIN_BLOBS[3].cavity ?? 0 },
    { f: blobField(DOMAIN_BLOBS[4], cp), dom: 4, cav: DOMAIN_BLOBS[4].cavity ?? 1.7 },
    {
      f: blobField(CLAMP_CROWN_BLOB, [
        cp[0] + CLAMP_CROWN_OFF[0],
        cp[1] + CLAMP_CROWN_OFF[1],
        cp[2] + CLAMP_CROWN_OFF[2],
      ]),
      dom: 4,
      cav: 1.4,
    },
    {
      f: blobField(CLAMP_JAW_BLOB, [
        cp[0] + CLAMP_JAW_OFF[0],
        cp[1] + CLAMP_JAW_OFF[1],
        cp[2] + CLAMP_JAW_OFF[2],
      ]),
      dom: 4,
      cav: 1.4,
    },
  ]
  const cols = domainColors().map((h) => new THREE.Color(h))
  const channelCut = buildPolExitChannelCut()
  const tmp = { r: 1 }
  const geo = meshImplicit(
    parts.map((p) => p.f.prim),
    {
      voxel: 0.05,
      k: FUSE_K,
      post: (d, x, y, z) => smax(d, -channelCut(x, y, z), 0.14),
      color: (p, out) => {
        let r = 0
        let g = 0
        let b = 0
        let wsum = 0
        for (let idx = 0; idx < parts.length; idx++) {
          const d = parts[idx].f.eval(p.x, p.y, p.z, tmp)
          const t = Math.max(0, d) / FUSE_COL_R
          const w = 1 / (1 + t * t)
          const cav = cavityShade(tmp.r - 1, parts[idx].cav)
          const c = cols[parts[idx].dom]
          r += c.r * cav * w
          g += c.g * cav * w
          b += c.b * cav * w
          wsum += w
        }
        out.setRGB(r / wsum, g / wsum, b / wsum)
      },
    }
  )
  // Per-vertex clamp reveal weight (0 on Core/Jaw/Stalk/Lobe → 1 smoothly across the front clamp).
  const pos = geo.attributes.position as THREE.BufferAttribute
  const aClamp = new Float32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i)
    const z = pos.getZ(i)
    aClamp[i] = smoothstep(0.28, 0.58, z) * (1 - smoothstep(-0.74, -1.04, y))
  }
  geo.setAttribute("aClamp", new THREE.BufferAttribute(aClamp, 1))
  return geo
}

/**
 * Patches the unified Pol II material with a smooth front-clamp Reveal alpha fade driven by the
 * per-vertex `aClamp` attribute and `uClampAlpha` uniform (chains cleanly before finish & scatter).
 */
function polRevealMaterial(m: THREE.MeshPhysicalMaterial) {
  const u = { uClampAlpha: { value: 1 } }
  const prev = m.onBeforeCompile
  m.onBeforeCompile = (sh, r) => {
    prev.call(m, sh, r)
    Object.assign(sh.uniforms, u)
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute float aClamp;\nvarying float vClamp;"
      )
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvClamp = aClamp;")
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        "#include <common>\nuniform float uClampAlpha;\nvarying float vClamp;"
      )
      .replace(
        "#include <alphamap_fragment>",
        `#include <alphamap_fragment>
if (!gl_FrontFacing) diffuseColor.rgb *= 0.82;
diffuseColor.a *= mix(1.0, uClampAlpha, vClamp);`
      )
  }
  m.customProgramCacheKey = () => "pol-fused-reveal-v2"
  return { m, u }
}

export function TranscriptionScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const chromatin = useMemo(() => buildFlankingChromatin(), [])
  const g = useMemo(() => {
    const geo = {
      bead: new THREE.SphereGeometry(1, 22, 16),
      rung: new THREE.CylinderGeometry(1, 1, 1, 14, 1),
      // Pol II domains (assembly) + the fused, filleted unit shown once assembled.
      core: blobGeometry(DOMAIN_BLOBS[0]),
      jaw: blobGeometry(DOMAIN_BLOBS[1]),
      clamp: clampPolGeometry(),
      stalk: blobGeometry(DOMAIN_BLOBS[2]),
      knob: blobGeometry(DOMAIN_BLOBS[3]),
      fused: fusedPolGeometry(),
      // Organic 8-subunit histone octamer spool (rounded hockey-puck disc with subtle subunit lobing).
      histone: blobGeometry({
        detail: 9,
        scale: [0.76, 0.44, 0.76],
        amp: 0.07,
        freq: 2.2,
        seed: 61,
        cavity: 1.6,
        shape: (n) => {
          const eq = Math.sqrt(n.x * n.x + n.z * n.z)
          const disc = 1 - 0.14 * Math.pow(Math.abs(n.y), 2.4) + 0.06 * eq * eq
          const ang = Math.atan2(n.z, n.x)
          return disc * (1 + 0.045 * Math.cos(4 * ang) * eq)
        },
      }),
      chromA: chromatin.chromA,
      chromB: chromatin.chromB,
      chromRungs: chromatin.chromRungs,
      // 5′ cap: same dome as in processing / export (flattened where it meets the RNA).
      capDome: blobGeometry({
        detail: 5,
        scale: [0.13, 0.14, 0.14],
        amp: 0.04,
        freq: 2,
        seed: 44,
        shape: (n) => (n.x < 0 ? 1 - 0.45 * -n.x : 1),
      }),
      capEnzyme: blobGeometry({
        detail: 7,
        scale: [0.3, 0.24, 0.27],
        amp: 0.14,
        freq: 2.4,
        seed: 18,
      }),
    }
    meldDomains([geo.core, geo.jaw, geo.stalk, geo.knob, geo.clamp])
    return geo
  }, [chromatin])
  /** One measured profile for every Pol II part (fused size), so the field matches across the joins. */
  const polFinish = useMemo(() => finishFor("RNA polymerase (all parts)", g.fused), [g])
  const histoneFinish = useMemo(() => finishFor("histone octamer", g.histone), [g])
  const capEnzFinish = useMemo(() => finishFor("transcription: capping enzyme", g.capEnzyme), [g])

  const polReveal = useMemo(() => {
    const rev = polRevealMaterial(
      roleMat("protein", "#ffffff", {
        roughness: 0.56,
        vertexColors: true,
        emissive: C.machinery,
        sheenColor: new THREE.Color(C.machinery),
        transparent: true,
        opacity: 0,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    )
    applySoftScatter(applySurfaceFinish(rev.m, polFinish, { name: "pol-fused" }), SCATTER)
    return rev
  }, [polFinish])

  const m = useMemo(
    () => ({
      // Roles keep this scene's roughness (its contrast is the regression reference) but drop the
      // glazed clearcoat; the white-based rungs (instance-coloured) get no white sheen.
      strandA: roleMat("nucleic", C.dnaAlt, { roughness: 0.48 }),
      strandB: roleMat("nucleic", C.dna, { roughness: 0.48 }),
      rungA: roleMat("nucleic", "#ffffff", {
        roughness: 0.45,
        clearcoat: PALETTE_FINISH.rungCoat,
        sheen: 0,
        emissive: "#5FB3C4",
      }),
      rungB: roleMat("nucleic", "#ffffff", {
        roughness: 0.45,
        clearcoat: PALETTE_FINISH.rungCoat,
        sheen: 0,
        emissive: "#5FB3C4",
      }),
      // Polymerase domains: tint + cavity shading are baked per vertex (meldDomains), so the base is
      // white; emissive / sheen keep each domain's own hue for highlight and the faint protein sheen.
      // Task 04 finish: the offset puts every domain's field in shared enzyme space, so the pattern
      // continues across the joins once assembled.
      core: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", "#ffffff", {
            roughness: 0.55,
            vertexColors: true,
            emissive: C.machinery,
            sheenColor: new THREE.Color(C.machinery),
          }),
          polFinish,
          { name: "pol-core", offset: DOMAINS[0].pos }
        ),
        SCATTER
      ),
      jaw: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", "#ffffff", {
            roughness: 0.58,
            vertexColors: true,
            emissive: O.polJaw,
            sheenColor: new THREE.Color(O.polJaw),
          }),
          polFinish,
          { name: "pol-jaw", offset: DOMAINS[1].pos }
        ),
        SCATTER
      ),
      clamp: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", "#ffffff", {
            roughness: 0.54,
            transparent: true,
            opacity: 1,
            vertexColors: true,
            emissive: O.polClamp,
            sheenColor: new THREE.Color(O.polClamp),
          }),
          polFinish,
          { name: "pol-clamp", offset: DOMAINS[4].pos }
        ),
        SCATTER
      ),
      stalk: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", "#ffffff", {
            roughness: 0.55,
            vertexColors: true,
            emissive: O.polStalk,
            sheenColor: new THREE.Color(O.polStalk),
          }),
          polFinish,
          { name: "pol-stalk", offset: DOMAINS[2].pos }
        ),
        SCATTER
      ),
      knob: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", "#ffffff", {
            roughness: 0.57,
            vertexColors: true,
            emissive: O.polKnob,
            sheenColor: new THREE.Color(O.polKnob),
          }),
          polFinish,
          { name: "pol-knob", offset: DOMAINS[3].pos }
        ),
        SCATTER
      ),
      // Unified 5-domain fused Pol II unit with smooth GLSL front-clamp Reveal fade.
      fused: polReveal.m,
      rna: roleMat("nucleic", C.rna, { roughness: 0.44, emissiveIntensity: 0.06 }),
      // Same logical regions as in processing: intron beads in the intron violet from the start.
      rnaIntron: roleMat("nucleic", C.intron, { roughness: 0.5, emissiveIntensity: 0.04 }),
      // Complementary RNA base stubs inside the DNA–RNA hybrid (instance-coloured exon amber / intron violet).
      rnaPairStub: roleMat("nucleic", "#ffffff", {
        roughness: 0.46,
        clearcoat: PALETTE_FINISH.rungCoat,
        sheen: 0,
      }),
      downstream: roleMat("nucleic", "#B98E5C", { roughness: 0.56, emissiveIntensity: 0.03 }),
      cap: roleMat("nucleic", MESSAGE.colors.cap, { roughness: 0.42 }),
      capEnzyme: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", MESSAGE.colors.capping, { roughness: 0.6 }),
          capEnzFinish,
          { name: "tx-cap-enzyme" }
        ),
        SCATTER
      ),
      flash: new THREE.MeshBasicMaterial({
        color: "#FFF1C9",
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
      nuc: mat("#F3D29E", {
        roughness: 0.5,
        emissiveIntensity: 0.05,
        transparent: true,
        opacity: 0.9,
      }),
      histone: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", "#767A9A", { roughness: 0.72, vertexColors: true }),
          histoneFinish,
          { name: "tx-histone" }
        ),
        SCATTER
      ),
      chromRung: roleMat("nucleic", "#245C72", {
        roughness: 0.52,
        clearcoat: PALETTE_FINISH.rungCoat,
        sheen: 0,
      }),
    }),
    [polFinish, polReveal, histoneFinish, capEnzFinish]
  )
  useEffect(() => () => disposeResources(g), [g])
  useEffect(() => () => disposeResources(m), [m])

  useHighlight("tx.pol", [m.core, m.jaw, m.clamp, m.stalk, m.knob, m.fused], 0.32)
  useHighlight("tx.dna", [m.strandA, m.strandB, m.rungA, m.rungB], 0.38)
  useHighlight("tx.rna", [m.rna, m.rnaIntron, m.downstream], 0.45, 0.05)
  useHighlight("tx.cap", [m.cap, m.capEnzyme], 0.5)

  const beadsA = useRef<THREE.InstancedMesh>(null)
  const beadsB = useRef<THREE.InstancedMesh>(null)
  const segA = useRef<THREE.InstancedMesh>(null)
  const segB = useRef<THREE.InstancedMesh>(null)
  const rungsA = useRef<THREE.InstancedMesh>(null)
  const rungsB = useRef<THREE.InstancedMesh>(null)
  const rnaRef = useRef<THREE.InstancedMesh>(null)
  const intronRef = useRef<THREE.InstancedMesh>(null)
  const stubRef = useRef<THREE.InstancedMesh>(null)
  const linkRef = useRef<THREE.InstancedMesh>(null)
  const intronLinkRef = useRef<THREE.InstancedMesh>(null)
  const rnaStubRef = useRef<THREE.InstancedMesh>(null)
  const capRef = useRef<THREE.Group>(null)
  const capLinkRef = useRef<THREE.Mesh>(null)
  const capEnzRef = useRef<THREE.Mesh>(null)
  const flashRef = useRef<THREE.Mesh>(null)
  const capAnchor = useRef<THREE.Object3D | null>(null)
  const nucRef = useRef<THREE.InstancedMesh>(null)
  const enzRef = useRef<THREE.Group>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const dnaAnchor = useRef<THREE.Object3D | null>(null)
  const rnaAnchor = useRef<THREE.Object3D | null>(null)
  const domainRefs = useRef<(THREE.Mesh | null)[]>([])
  const fusedRef = useRef<THREE.Mesh>(null)
  const setDomain = (k: number) => (el: THREE.Mesh | null) => {
    domainRefs.current[k] = el
  }

  // Per-base colours (set once): each half-rung takes its base's tint.
  useLayoutEffect(() => {
    const ra = rungsA.current
    const rb = rungsB.current
    if (!ra || !rb) return
    const c = new THREE.Color()
    for (let i = 0; i < BP; i++) {
      ra.setColorAt(i, c.set(BASE_TINT[SEQ[i]]))
      rb.setColorAt(i, c.set(BASE_TINT[PAIR[SEQ[i]]]))
    }
    if (ra.instanceColor) ra.instanceColor.needsUpdate = true
    if (rb.instanceColor) rb.instanceColor.needsUpdate = true
  }, [])

  const tmp = useMemo(
    () => ({
      A: new THREE.Vector3(),
      B: new THREE.Vector3(),
      pA: new THREE.Vector3(),
      pB: new THREE.Vector3(),
      T: new THREE.Vector3(),
      E1: new THREE.Vector3(),
      E2: new THREE.Vector3(),
      D: new THREE.Vector3(),
      S: new THREE.Vector3(),
      P: new THREE.Vector3(),
      F: new THREE.Vector3(),
      M: new THREE.Matrix4(),
      X: new THREE.Vector3(1, 0, 0),
      Z: new THREE.Matrix4().makeScale(0, 0, 0),
      colExon: new THREE.Color(C.rna),
      colIntron: new THREE.Color(C.intron),
      colDown: new THREE.Color("#B98E5C"),
      pos: Array.from({ length: MAXR }, () => new THREE.Vector3()),
      on: new Array<boolean>(MAXR).fill(false),
    }),
    []
  )

  // eslint-disable-next-line complexity -- per-frame transcription animation; split each phase into a helper before adding one
  useFrame((_, dt) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const ba = beadsA.current,
      bb = beadsB.current,
      sa = segA.current,
      sb = segB.current
    const ra = rungsA.current,
      rb = rungsB.current,
      rn = rnaRef.current,
      nu = nucRef.current
    if (!ba || !bb || !sa || !sb || !ra || !rb || !rn || !nu) return
    const ri = intronRef.current,
      st = stubRef.current,
      lk = linkRef.current,
      lki = intronLinkRef.current
    if (!ri || !st || !lk || !lki) return
    const { A, B, pA, pB, T, E1, E2, D, S, P, F, M, X, Z, pos, on } = tmp
    const p = store.getProgress()
    const tx = txPhase(p)
    const exEl = lerp(EX0, EX1, tx.elong)
    const ex = exEl + CONT_DX * tx.cont

    // Pol II assembles from its 5 domains, then the unified 5-domain smooth-unioned surface fades in
    // and replaces all 5 individual meshes (zero seam creases). Reveal ghosts only the front clamp via GLSL.
    const fuse = smoothstep(FUSE_IN[0], FUSE_IN[1], p)
    const clampTarget = s.views[IDX] === "b" ? 0.08 : 1
    const instant = s.reducedMotion || isCaptureStill()
    fadeMaterial(m.clamp, clampTarget, dt, instant)
    const curAlpha = polReveal.u.uClampAlpha.value
    polReveal.u.uClampAlpha.value = instant
      ? clampTarget
      : curAlpha + (clampTarget - curAlpha) * Math.min(1, dt * 7)
    const fz = fusedRef.current
    if (fz) {
      fz.visible = fuse > 0.001
      m.fused.opacity = fuse
      const tr = fuse < 0.999 || polReveal.u.uClampAlpha.value < 0.995
      const wantSide = polReveal.u.uClampAlpha.value < 0.995 ? THREE.DoubleSide : THREE.FrontSide
      if (m.fused.transparent !== tr || m.fused.side !== wantSide) {
        m.fused.transparent = tr
        m.fused.side = wantSide
        m.fused.needsUpdate = true
      }
      m.fused.depthWrite = !tr
      fz.renderOrder = tr ? 3 : 1
      fz.userData.aoMaskWeight = tr ? polReveal.u.uClampAlpha.value : 1
    }
    DOMAINS.forEach((d, k) => {
      const el = domainRefs.current[k]
      if (!el) return
      const a = domainIn(k, p)
      el.position.set(
        d.pos[0] + d.from[0] * (1 - a),
        d.pos[1] + d.from[1] * (1 - a),
        d.pos[2] + d.from[2] * (1 - a)
      )
      el.scale.setScalar(0.55 + 0.45 * a)
      el.visible = a > 0.001 && !(FUSED.includes(k) && fuse >= 0.999)
    })
    const clampEl = domainRefs.current[4]
    if (clampEl) clampEl.userData.aoMaskWeight = m.clamp.opacity
    const openK = tx.open

    // DNA: local bubble opens at the enzyme, strands re-pair behind it. Backbones are continuous.
    for (let i = 0; i < BP; i++) {
      const x = X0 + i * SP
      const phi = i * TW
      A.set(x, R * Math.cos(phi), R * Math.sin(phi))
      B.set(x, R * Math.cos(phi + PHASE), R * Math.sin(phi + PHASE))
      const o = bubble(x - (ex + 0.05)) * openK
      A.lerp(T.set(x, 0.88, 0.24), o)
      B.lerp(T.set(x, -0.56, -0.04), o)
      ba.setMatrixAt(i, sphereMatrix(A, 0.1, M))
      bb.setMatrixAt(i, sphereMatrix(B, 0.1, M))
      if (i > 0) {
        sa.setMatrixAt(i - 1, cylinderMatrix(pA, A, 0.075, M))
        sb.setMatrixAt(i - 1, cylinderMatrix(pB, B, 0.075, M))
      }
      pA.copy(A)
      pB.copy(B)
      D.subVectors(B, A)
      const len = D.length()
      // Purines (A, G) are longer than pyrimidines; a small gap marks the hydrogen-bonded pair.
      const fA = PURINE(SEQ[i]) ? 0.57 : 0.43
      const gap = 0.035
      const reachA = lerp(len * fA - gap, 0.24, o)
      // Slightly shorter template-strand rung inside the hybrid leaves a crisp H-bond gap to the paired RNA base stub.
      const reachB = lerp(len * (1 - fA) - gap, 0.175, o)
      D.multiplyScalar(1 / Math.max(len, 1e-5))
      E1.copy(A).addScaledVector(D, reachA)
      E2.copy(B).addScaledVector(D, -reachB)
      ra.setMatrixAt(i, cylinderMatrix(A, E1, 0.066, M))
      rb.setMatrixAt(i, cylinderMatrix(B, E2, 0.066, M))
    }
    publishInstanceMatrices(ba)
    publishInstanceMatrices(bb)
    publishInstanceMatrices(sa)
    publishInstanceMatrices(sb)
    publishInstanceMatrices(ra)
    publishInstanceMatrices(rb)

    const enz = enzRef.current
    if (enz) {
      enz.position.set(ex, 0.1, 0).addScaledVector(LIFT, tx.lift)
      enz.visible = tx.lift < 0.995
    }

    // RNA: grows at its 3′ end in the active site; the earlier product exits. From cleavage on, the
    // product is a pure function of the release fraction: the frozen cleavage pose eases to a free pose
    // (3′ end leaving the channel a little later than the rest). The downstream stub stays with Pol II.
    S.set(ex + 0.25, -0.22, 0.05).addScaledVector(LIFT, tx.lift)
    const nF = tx.cleaved ? NC_F : Math.max(0, (exEl - EX0) / SP)
    const n = Math.min(MAXR - 1, Math.floor(nF))
    const frac = nF - Math.floor(nF)
    const rel = tx.release
    let grow = -1
    for (let j = 0; j < MAXR; j++) {
      on[j] = false
      if (j < n) {
        if (tx.cleaved && j < NPROD) {
          rnaPath((n - 1 - j + frac) * SP, S0, P)
          releasedPath((NPROD - 1 - j) * SP, F)
          const kb = clamp01(rel * 1.25 - 0.25 * (j / (NPROD - 1)))
          const u = kb * kb * (3 - 2 * kb)
          P.lerp(F, u)
          // Smooth outward-left Bezier bow during mid-release so the 3′ end arcs cleanly past Pol II's upper lobe.
          const bow = 4 * u * (1 - u)
          P.x -= 0.7 * bow
          P.y += 0.25 * bow
          P.z += 1.05 * bow
        } else {
          rnaPath((n - 1 - j + frac) * SP, S, P)
        }
        pos[j].copy(P)
        on[j] = !(tx.cleaved && j >= NPROD && tx.lift >= 0.995)
      } else if (j === n && !tx.cleaved && tx.copying) {
        pos[j].copy(S)
        grow = j
      }
    }
    const nProd = tx.cleaved ? NPROD : n
    for (let j = 0; j < MAXR; j++) {
      const isStub = tx.cleaved && j >= NPROD
      const intron = !isStub && regionOfBead(j, NPROD) === "intron"
      const sc = on[j] ? 0.1 : j === grow ? 0.1 * frac : 0
      rn.setMatrixAt(j, !isStub && !intron && sc > 0 ? sphereMatrix(pos[j], sc, M) : Z)
      ri.setMatrixAt(j, intron && sc > 0 ? sphereMatrix(pos[j], sc, M) : Z)
      if (j < STUB + 1) {
        const k = NPROD + j
        st.setMatrixAt(j, tx.cleaved && k < MAXR && on[k] ? sphereMatrix(pos[k], 0.1, M) : Z)
      }
    }
    // Backbone: one continuous chain of short links; no link across the cleavage site.
    for (let j = 0; j < MAXR - 1; j++) {
      const both = on[j] && on[j + 1] && !(tx.cleaved && j === NPROD - 1)
      const mixed = regionOfBead(j, NPROD) === "intron" || regionOfBead(j + 1, NPROD) === "intron"
      const stub = tx.cleaved && j >= NPROD
      const useIntron = both && mixed && !stub
      lk.setMatrixAt(j, both && !useIntron ? cylinderMatrix(pos[j], pos[j + 1], 0.04, M) : Z)
      lki.setMatrixAt(j, useIntron ? cylinderMatrix(pos[j], pos[j + 1], 0.04, M) : Z)
    }
    publishInstanceMatrices(rn)
    publishInstanceMatrices(ri)
    publishInstanceMatrices(st)
    publishInstanceMatrices(lk)
    publishInstanceMatrices(lki)

    // Hybrid base-pairing stubs: short complementary bases on nascent RNA beads inside the DNA–RNA
    // hybrid (s <= 0.65) pointing toward the template strand's unpaired rungs with a clear H-bond gap.
    const rs = rnaStubRef.current
    if (rs) {
      let si = 0
      const showHybrid = openK > 0.25 && tx.lift < 0.1
      if (showHybrid) {
        for (let j = 0; j < MAXR && si < rs.count; j++) {
          if (!on[j] || (tx.cleaved && j < NPROD)) continue
          const sArc = (n - 1 - j + frac) * SP
          if (sArc > 0.68) continue
          const isStub = tx.cleaved && j >= NPROD
          const intron = !isStub && regionOfBead(j, NPROD) === "intron"
          const fadeH = 1 - smoothstep(0.55, 0.68, sArc)
          const stubLen = 0.145 * openK * fadeH
          if (stubLen < 0.02) continue
          // Point down-back along the exact Strand B template normal (-0.98 y, -0.19 z).
          E1.copy(pos[j]).addScaledVector(T.set(0, -0.98, -0.19), stubLen)
          rs.setMatrixAt(si, cylinderMatrix(pos[j], E1, 0.048, M))
          rs.setColorAt(si, isStub ? tmp.colDown : intron ? tmp.colIntron : tmp.colExon)
          si++
        }
      }
      while (si < rs.count) rs.setMatrixAt(si++, Z)
      rs.instanceMatrix.needsUpdate = true
      if (rs.instanceColor) rs.instanceColor.needsUpdate = true
    }

    // 5′ cap: added by a capping enzyme once the front end has left the exit channel; rides on bead 0.
    const cap = capRef.current
    if (cap) {
      const show = tx.cap > 0.01 && n >= 2
      cap.visible = show
      if (show) {
        D.subVectors(pos[0], pos[1]).normalize()
        cap.position.copy(pos[0]).addScaledVector(D, 0.2)
        cap.quaternion.setFromUnitVectors(X, D)
        cap.scale.setScalar(Math.max(0.001, tx.cap))
      }
      const cl = capLinkRef.current
      if (cl) {
        cl.visible = show && tx.cap > 0.25
        if (cl.visible) {
          cylinderMatrix(cap.position, pos[0], 0.036 * tx.cap, M)
          M.decompose(cl.position, cl.quaternion, cl.scale)
        }
      }
      const ce = capEnzRef.current
      if (ce) {
        ce.visible = show && tx.capEnzyme > 0.01
        ce.position.copy(cap.position).add(T.set(0.12, 0.26, 0.2))
        ce.scale.setScalar(Math.max(0.001, tx.capEnzyme))
      }
      const ca = capAnchor.current
      if (ca) {
        ca.visible = show && tx.cap > 0.6
        ca.position.copy(cap.position).add(T.set(0, 0.2, 0))
      }
    }

    // Cleavage flash marks the product's new 3′ end, distinct from the RNA still on Pol II.
    const fl = flashRef.current
    if (fl) {
      const f = Math.sin(Math.PI * seg(p, TX.CLEAVE, TX.CLEAVE + 0.04))
      fl.visible = f > 0.01
      rnaPath((NC - NPROD - 0.5 + FRAC_C) * SP, S0, fl.position)
      fl.scale.setScalar(0.06 + 0.2 * f)
      m.flash.opacity = f * 0.85
    }

    // Stylized incoming nucleotides approach the active site (derived from p only).
    const active = tx.copying
    NUC_OFFSETS.forEach((off, k) => {
      const ph = (p * 40 + k / NUC_OFFSETS.length) % 1
      T.copy(S).add(off)
      P.copy(T).lerp(E1.set(S.x + 0.12, S.y, S.z), easeOut(ph))
      const sc = active ? 0.075 * (ph < 0.85 ? 1 : (1 - ph) / 0.15) : 0
      nu.setMatrixAt(k, sphereMatrix(P, sc, M))
    })
    nu.instanceMatrix.needsUpdate = true

    if (lightRef.current) {
      lightRef.current.position.set(S.x, S.y + 0.3, S.z + 0.7)
      lightRef.current.intensity = active ? 1.2 : 0.4
    }
    // DNA label: a stable segment away from the enzyme (one deliberate switch at mid-gene).
    dnaAnchor.current?.position.set(ex < 0 ? 3.5 : -3.5, 0.75, 0.1)
    const ra2 = rnaAnchor.current
    if (ra2) {
      if (tx.cleaved) {
        ra2.visible = true
        ra2.position.copy(pos[Math.min(nProd - 1, 8)])
        ra2.position.y += 0.15
      } else {
        ra2.visible = n * SP > 3.4
        if (ra2.visible) {
          rnaPath(3.1, S, ra2.position)
          ra2.position.y += 0.15
        }
      }
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})

  return (
    <group visible={visible}>
      <pointLight ref={lightRef} color="#ffc27a" intensity={1.2} distance={3} decay={2} />

      <group {...h("tx.dna")}>
        <instancedMesh ref={beadsA} args={[g.bead, m.strandA, BP]} frustumCulled={false} />
        <instancedMesh ref={beadsB} args={[g.bead, m.strandB, BP]} frustumCulled={false} />
        <instancedMesh ref={segA} args={[g.rung, m.strandA, BP - 1]} frustumCulled={false} />
        <instancedMesh ref={segB} args={[g.rung, m.strandB, BP - 1]} frustumCulled={false} />
        <instancedMesh ref={rungsA} args={[g.rung, m.rungA, BP]} frustumCulled={false} />
        <instancedMesh ref={rungsB} args={[g.rung, m.rungB, BP]} frustumCulled={false} />
      </group>

      {/* Flanking chromatin: continuous double-stranded DNA winding ~1.65 left-handed turns onto histone octamers */}
      <group raycast={noRaycast}>
        {chromatin.nucleosomes.map((nuc, idx) => (
          <mesh
            key={idx}
            geometry={g.histone}
            material={m.histone}
            position={nuc.center}
            quaternion={nuc.quat}
            raycast={noRaycast}
          />
        ))}
        <mesh geometry={g.chromA} material={m.strandA} raycast={noRaycast} />
        <mesh geometry={g.chromB} material={m.strandB} raycast={noRaycast} />
        <mesh geometry={g.chromRungs} material={m.chromRung} raycast={noRaycast} />
      </group>

      {/* RNA polymerase II: core with DNA cleft, lower jaw, front clamp, stalk and upper lobe */}
      <group ref={enzRef} position={[EX0, 0.1, 0]} {...h("tx.pol")}>
        <mesh ref={setDomain(0)} geometry={g.core} material={m.core} position={DOMAINS[0].pos} />
        <mesh ref={setDomain(1)} geometry={g.jaw} material={m.jaw} position={DOMAINS[1].pos} />
        <mesh ref={setDomain(2)} geometry={g.stalk} material={m.stalk} position={DOMAINS[2].pos} />
        <mesh ref={setDomain(3)} geometry={g.knob} material={m.knob} position={DOMAINS[3].pos} />
        <mesh
          ref={setDomain(4)}
          geometry={g.clamp}
          material={m.clamp}
          position={DOMAINS[4].pos}
          renderOrder={3}
        />
        <mesh
          ref={fusedRef}
          geometry={g.fused}
          material={m.fused}
          renderOrder={1}
          visible={false}
        />
        <object3D ref={anchorRef("tx.pol")} position={[0.3, 1.95, -0.6]} />
      </group>

      <group {...h("tx.rna")}>
        <instancedMesh ref={rnaRef} args={[g.bead, m.rna, MAXR]} frustumCulled={false} />
        <instancedMesh ref={intronRef} args={[g.bead, m.rnaIntron, MAXR]} frustumCulled={false} />
        <instancedMesh
          ref={stubRef}
          args={[g.bead, m.downstream, STUB + 1]}
          frustumCulled={false}
        />
        <instancedMesh ref={linkRef} args={[g.rung, m.rna, MAXR - 1]} frustumCulled={false} />
        <instancedMesh
          ref={intronLinkRef}
          args={[g.rung, m.rnaIntron, MAXR - 1]}
          frustumCulled={false}
        />
        <instancedMesh ref={rnaStubRef} args={[g.rung, m.rnaPairStub, 10]} frustumCulled={false} />
      </group>
      <group {...h("tx.cap")}>
        <group ref={capRef} visible={false}>
          <mesh geometry={g.capDome} material={m.cap} />
        </group>
        <mesh ref={capLinkRef} geometry={g.rung} material={m.cap} visible={false} />
        <mesh ref={capEnzRef} geometry={g.capEnzyme} material={m.capEnzyme} visible={false} />
      </group>
      <mesh
        ref={flashRef}
        geometry={g.bead}
        material={m.flash}
        visible={false}
        raycast={noRaycast}
        renderOrder={5}
      />
      <object3D
        ref={(o: THREE.Object3D | null) => {
          capAnchor.current = o
          anchorRef("tx.cap")(o)
        }}
      />
      <instancedMesh
        ref={nucRef}
        args={[g.bead, m.nuc, NUC_OFFSETS.length]}
        frustumCulled={false}
        raycast={noRaycast}
      />

      <object3D
        ref={(o: THREE.Object3D | null) => {
          dnaAnchor.current = o
          anchorRef("tx.dna")(o)
        }}
      />
      <object3D
        ref={(o: THREE.Object3D | null) => {
          rnaAnchor.current = o
          anchorRef("tx.rna")(o)
        }}
      />
    </group>
  )
}
