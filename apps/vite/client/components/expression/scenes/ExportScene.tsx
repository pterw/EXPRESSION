import { useEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { clamp01, lerp } from "../timeline"
import { EXPORT, exportHead, exportRelease, MESSAGE, setExportFinal } from "../message"
import { PRESETS } from "../SceneDirector"
import {
  blobGeometry,
  cylinderMatrix,
  disposeResources,
  hotspotHandlers,
  mergeAndDispose,
  noise3,
  rng,
  roleMat,
  smoothstep,
  sphereMatrix,
  tube,
  useHighlight,
} from "../three/helpers"
import {
  capsulePrim,
  curvePrims,
  meshImplicit,
  smax,
  spherePrim,
  type Prim,
} from "../three/implicit"
import { MOLECULAR_COLORS as C } from "../three/visuals"
import { applySurfaceFinish, finishFor } from "../three/surfaceFinish"
import { applySoftScatter, SCATTER } from "../three/softScatter"
import { isCaptureStill } from "../three/capture"
import { publishInstanceMatrices } from "../three/instanceMatrices"

const IDX = 3
const RC = 16 // envelope curvature radius (nucleus lies below)
const MEM_Y = 0.3 // half-distance between the two membranes (perinuclear space)
const BIL = 0.065 // half thickness of each membrane bilayer
const PORE_R = 1.11 // mid-line radius of the fused membrane lip (channel face = 1.045, hugging NPC inner ring cleanly)
const R_MAX = 6.8
// Transport constants come from the shared model (message.ts), which also drives captions and camera.
const NB = EXPORT.NB
const BSP = EXPORT.BSP
/** Same poly(A) tail length as processing and translation (one logical message): 26 exon beads + 8. */
const TAIL = MESSAGE.tailUnits
const CARRIERS = EXPORT.CARRIERS
const RELEASE_AFTER = EXPORT.RELEASE_AFTER // arc length past the pore centre where receptors let go

type Path = { curve: THREE.CatmullRomCurve3; L: number }
/** Bead pose on the path; a gentle lateral wobble away from the channel (a = ambient time, 0 = rest). */
function boundPoseOn(
  g: Path & { sPore: number },
  i: number,
  sArc: number,
  a: number,
  out: THREE.Vector3
) {
  g.curve.getPointAt(clamp01(sArc / g.L), out)
  const away = clamp01((Math.abs(sArc - g.sPore) - 1) / 1.5)
  out.x += Math.sin(i * 0.8 + a * 1.2) * 0.06 * away
  out.z += Math.cos(i * 0.6 + a) * 0.06 * away
  return out
}
const _radHint = new THREE.Vector3(0.86, 0.0, 0.51).normalize()
const _tan = new THREE.Vector3()
/** Unit radial direction perpendicular to the mRNA curve at arc position `sArc` (faces viewer-right). */
function radialDirAt(g: Path, sArc: number, out: THREE.Vector3) {
  g.curve.getTangentAt(clamp01(sArc / g.L), _tan)
  out.copy(_radHint).addScaledVector(_tan, -_radHint.dot(_tan))
  if (out.lengthSq() < 1e-4) out.set(1, 0, 0)
  return out.normalize()
}

/** Distinct cytoplasmic dispersal vectors per released receptor/adaptor so none clump or clip filaments. */
const REC_DISP: [number, number, number][] = [
  [-0.55, 1.35, 0.95],
  [0.25, 1.65, 1.15],
  [-0.95, 1.15, -0.35],
]
const AD_DISP: [number, number, number][] = [
  [-0.35, 0.95, 0.55],
  [0.05, 1.15, 0.7],
  [-0.65, 0.82, -0.58],
]

/**
 * Export adaptor k pose: cradles its mRNA bead in a sculpted underside saddle (r = 0.21 radial
 * offset → zero mRNA collision) and bridges the mRNA to its export receptor. Releases slightly
 * after the receptor on the cytoplasmic side along a distinct dispersal arc (zero clumping).
 */
function adaptorPoseOn(
  g: Path & { sPore: number },
  k: number,
  head: number,
  dRec: number,
  a: number,
  outPos: THREE.Vector3,
  outRad: THREE.Vector3
) {
  const bi = CARRIERS[k]
  const dAd = clamp01((dRec - 0.16) / 0.84)
  const sArc = dAd <= 0 ? head - bi * BSP : g.sPore + RELEASE_AFTER + 0.15 * k
  boundPoseOn(g, bi, sArc, a, outPos)
  radialDirAt(g, sArc, outRad)
  outPos.addScaledVector(outRad, 0.21)
  const disp = AD_DISP[k]
  outPos.x += dAd * disp[0]
  outPos.y += dAd * disp[1]
  outPos.z += dAd * disp[2]
  return dAd
}

/**
 * Receptor k pose: docked flush into its export adaptor's sculpted outer socket (radial offset 0.48
 * from mRNA centerline → zero mRNA or adaptor collision, while clearing the r = 0.74 distal basket
 * ring and r = 0.755 NPC inner channel). Fans cleanly into open cytoplasm above filaments when d > 0.
 */
function carrierPoseOn(
  g: Path & { sPore: number },
  k: number,
  head: number,
  d: number,
  a: number,
  out: THREE.Vector3,
  outRad?: THREE.Vector3
) {
  const bi = CARRIERS[k]
  const sArc = d <= 0 ? head - bi * BSP : g.sPore + RELEASE_AFTER + 0.15 * k
  boundPoseOn(g, bi, sArc, a, out)
  const rad = outRad ?? _radTmp
  radialDirAt(g, sArc, rad)
  out.addScaledVector(rad, 0.48)
  const disp = REC_DISP[k]
  out.x += d * disp[0]
  out.y += d * disp[1]
  out.z += d * disp[2]
  return out
}
const _radTmp = new THREE.Vector3()
const _posX = new THREE.Vector3(1, 0, 0)
const carrierScale = (d: number) => 1 - 0.22 * d

/**
 * Sculpted SDF export adaptor (local +X points radially away from mRNA): concave -X cradle hugs
 * the r = 0.10 mRNA bead with +0.018 clearance; concave +X socket seats the rose export receptor
 * flush at +0.27 along +X with zero interpenetration.
 */
function buildExportAdaptor() {
  const sx = 0.155
  const sy = 0.175
  const sz = 0.175
  const ms = Math.min(sx, sy, sz)
  const prim: Prim = {
    min: [-sx * 1.25, -sy * 1.25, -sz * 1.25],
    max: [sx * 1.25, sy * 1.25, sz * 1.25],
    f: (x, y, z) => {
      const L = Math.hypot(x / sx, y / sy, z / sz)
      const n =
        L > 1e-6 ? noise3((x / sx / L) * 2.4, (y / sy / L) * 2.4, (z / sz / L) * 2.4, 47) : 0
      let d = (L - (1 + 0.08 * n)) * ms
      const dRna = Math.hypot(x + 0.21, y, z) - 0.118
      d = smax(d, -dRna, 0.035)
      const dRec = (Math.hypot((x - 0.27) / 0.208, y / 0.215, z / 0.215) - 1) * 0.208
      return smax(d, -dRec, 0.045)
    },
  }
  return meshImplicit([prim], { voxel: 0.015 })
}
// Cut-away sector aligned dead-center in the open bays between NPC spokes (k=0/7 at +11.0° and k=5/6 at +101.0°),
// leaving an exact 90° viewing window with 22.5° clearance to every flanking spoke.
const CUT_START = (5 * Math.PI) / 8 - 0.2
const CUT_LEN = 1.5 * Math.PI
const PHI_START = Math.PI / 2 - CUT_START - CUT_LEN
const PHI_LEN = CUT_LEN

const curv = (r: number) => (-r * r) / (2 * RC)

/**
 * Radial fade of the outer envelope band (r >= FADE_R0): starts at alpha = 1 along the shared vertex
 * ring at FADE_R0 (seamless with the opaque geometric core) and dissolves smoothly to 0 at FADE_R1,
 * so the patch reads as part of a larger envelope instead of a hard-edged disc. Because core and band
 * are geometrically disjoint, neither uses fragment discard and the GTAO G-buffer never sees the outer
 * faded band. Hooked first; surface finish / soft scattering chain after it.
 */
const FADE_R0 = 3.6
const FADE_R1 = R_MAX * 0.95 - 0.05 // reaches 0% about 5% sooner than the rim
// Start alpha falloff just outside the normal-offset seam ring (FADE_R0 + BIL) so every shared seam vertex has alpha === 1.
const FADE_SHADER_R0 = FADE_R0 + BIL + 0.01
function radialFade<T extends THREE.Material>(material: T, mode: "lathe" | "cap"): T {
  material.transparent = true
  material.depthWrite = false
  const r0 = FADE_SHADER_R0.toFixed(3)
  const r1 = FADE_R1.toFixed(3)
  const prev = material.onBeforeCompile
  material.onBeforeCompile = (sh, r) => {
    prev.call(material, sh, r)
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vEnvFadeR;")
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>\nvEnvFadeR = ${mode === "lathe" ? "length(position.xz)" : "abs(position.x)"};`
      )
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying float vEnvFadeR;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>\ndiffuseColor.a *= 1.0 - smoothstep(${r0}, ${r1}, vEnvFadeR);`
      )
  }
  material.customProgramCacheKey = () => `env-fade-${mode}-band-v4`
  return material
}

/** Mid-line (r, y) of the envelope with exact sample rings at FADE_R0 (core/band split indices s0, s1). */
function envelopeMidParts() {
  const rc = PORE_R + MEM_Y
  const upperBand: THREE.Vector2[] = []
  for (let i = 0; i <= 14; i++) {
    const r = lerp(R_MAX, FADE_R0, i / 14)
    upperBand.push(new THREE.Vector2(r, MEM_Y + curv(r)))
  }
  const core: THREE.Vector2[] = []
  for (let i = 0; i <= 16; i++) {
    const r = lerp(FADE_R0, rc, i / 16)
    core.push(new THREE.Vector2(r, MEM_Y + curv(r)))
  }
  for (let i = 1; i < 16; i++) {
    const a = Math.PI / 2 + (Math.PI * i) / 16
    core.push(new THREE.Vector2(rc + MEM_Y * Math.cos(a), curv(rc) + MEM_Y * Math.sin(a)))
  }
  for (let i = 0; i <= 16; i++) {
    const r = lerp(rc, FADE_R0, i / 16)
    core.push(new THREE.Vector2(r, -MEM_Y + curv(r)))
  }
  const lowerBand: THREE.Vector2[] = []
  for (let i = 0; i <= 14; i++) {
    const r = lerp(FADE_R0, R_MAX, i / 14)
    lowerBand.push(new THREE.Vector2(r, -MEM_Y + curv(r)))
  }
  const full = [...upperBand, ...core.slice(1), ...lowerBand.slice(1)]
  const s0 = upperBand.length - 1
  const s1 = s0 + core.length - 1
  return { full, core, upperBand, lowerBand, s0, s1 }
}

/**
 * Bilayer wall polylines from a mid-line: `ext` faces cytoplasm / pore channel / nucleoplasm,
 * `lum` faces the perinuclear lumen. Ordering `[...ext, ...lum.reverse(), ext[0]]` produces
 * true outward-facing normals on `LatheGeometry` so FrontSide eliminates transparent self-overdraw.
 */
function envelopeWalls(mid: THREE.Vector2[]) {
  const lum: THREE.Vector2[] = []
  const ext: THREE.Vector2[] = []
  const tan = new THREE.Vector2()
  for (let i = 0; i < mid.length; i++) {
    tan.subVectors(mid[Math.min(mid.length - 1, i + 1)], mid[Math.max(0, i - 1)]).normalize()
    const n = new THREE.Vector2(-tan.y, tan.x) // left normal (into the perinuclear lumen)
    lum.push(mid[i].clone().addScaledVector(n, BIL))
    ext.push(mid[i].clone().addScaledVector(n, -BIL))
  }
  return { ext, lum, closed: [...ext, ...lum.slice().reverse(), ext[0].clone()] }
}

/** Clone a flat XY cap geometry with reversed winding and -Z normal for the opposite cutaway plane. */
function flipCapWinding(src: THREE.BufferGeometry) {
  const geo = src.clone()
  const idx = geo.index
  if (idx) {
    for (let i = 0; i < idx.count; i += 3) {
      const b = idx.getX(i + 1)
      idx.setX(i + 1, idx.getX(i + 2))
      idx.setX(i + 2, b)
    }
    idx.needsUpdate = true
  }
  const norm = geo.attributes.normal
  if (norm) {
    for (let i = 0; i < norm.count; i++) norm.setXYZ(i, -norm.getX(i), -norm.getY(i), -norm.getZ(i))
    norm.needsUpdate = true
  }
  return geo
}

/* ---------- phospholipids on the cut faces: one row of molecules per leaflet ---------- */
const HEAD_R = 0.019
const TAIL_LEN = 0.026
const LIPID_SP = 0.05
/** Lipids run to the visible end of the cross-section, leaving only head-radius terminal clearance. */
const LIPID_END_R = R_MAX - HEAD_R * 1.5
const UP = new THREE.Vector3(0, 1, 0)

/**
 * Each membrane in the cut face is drawn as a bilayer: heads line both faces, pairs of fatty tails
 * point inward and meet in the middle. Matrices for both cut planes (rotated about the pore axis).
 * Not rendered at present (the cut faces show as plain membrane); kept for a possible close-up view.
 */
export function lipidMatrices(mid: THREE.Vector2[], angles: number[]) {
  const heads: THREE.Matrix4[] = []
  const tails: THREE.Matrix4[] = []
  const cum = [0]
  for (let i = 1; i < mid.length; i++) cum.push(cum[i - 1] + mid[i].distanceTo(mid[i - 1]))
  const total = cum[cum.length - 1]
  const rots = angles.map((a) => new THREE.Matrix4().makeRotationY(a))
  const local = new THREE.Matrix4()
  const one = new THREE.Vector3(1, 1, 1)
  const hs = new THREE.Vector3(HEAD_R, HEAD_R * 0.9, HEAD_R)
  let j = 0
  for (let s = LIPID_SP / 2; s < total; s += LIPID_SP) {
    while (j < cum.length - 2 && cum[j + 1] < s) j++
    const t = (s - cum[j]) / Math.max(1e-6, cum[j + 1] - cum[j])
    const M = mid[j].clone().lerp(mid[j + 1], t)
    if (M.x > LIPID_END_R) continue
    const tan = mid[j + 1].clone().sub(mid[j]).normalize()
    const nx = -tan.y
    const ny = tan.x
    for (const sg of [1, -1]) {
      const head = new THREE.Vector3(
        M.x + nx * sg * (BIL - HEAD_R),
        M.y + ny * sg * (BIL - HEAD_R),
        0
      )
      const inward = new THREE.Vector3(-nx * sg, -ny * sg, 0)
      const q = new THREE.Quaternion().setFromUnitVectors(UP, inward)
      const hq = new THREE.Quaternion().setFromUnitVectors(UP, inward.clone().negate())
      for (const rot of rots) {
        heads.push(rot.clone().multiply(local.compose(head, hq, hs)))
        for (const off of [-1, 1]) {
          const c = head
            .clone()
            .addScaledVector(inward, HEAD_R * 0.6 + (TAIL_LEN + 0.011) / 2)
            .add(new THREE.Vector3(tan.x * off * 0.0075, tan.y * off * 0.0075, 0))
          tails.push(rot.clone().multiply(local.compose(c, q, one)))
        }
      }
    }
  }
  return { heads, tails }
}

/**
 * Continuous sculpted 8-fold Nuclear Pore Complex: cytoplasmic ring (seated on the outer nuclear
 * membrane shoulder), continuous inner spoke ring (flush against the r = 1.045 fused pore membrane
 * lip without breaching the r >= 1.175 perinuclear lumen), nuclear ring (seated against the inner
 * nuclear membrane shoulder), 8 curved cytoplasmic filaments, 8 nuclear basket struts, and a wide
 * r = 0.80 distal basket ring all melded into ONE organic implicit surface (`smin`) while keeping
 * the central transport channel clear (inner radius >= 0.75).
 */
function buildNpcScaffold() {
  const prims: Prim[] = []
  const ringPt = (k: number, r: number, y: number, dAng = 0) => {
    const a = -((k * Math.PI) / 4) - 0.2 + dAng
    return new THREE.Vector3(Math.cos(a) * r, y, Math.sin(a) * r)
  }
  const rotY = (v: THREE.Vector3, ang: number) => {
    const c = Math.cos(ang)
    const s = Math.sin(ang)
    return new THREE.Vector3(v.x * c + v.z * s, v.y, -v.x * s + v.z * c)
  }
  const filBase = [
    new THREE.Vector3(1.21, 0.44, 0),
    new THREE.Vector3(1.35, 0.96, 0.12),
    new THREE.Vector3(1.44, 1.46, 0.24),
    new THREE.Vector3(1.63, 1.9, 0.18),
    new THREE.Vector3(1.91, 2.25, 0.06),
  ]
  const baskBase = [
    new THREE.Vector3(1.17, -0.52, 0),
    new THREE.Vector3(1.1, -1.06, 0.04),
    new THREE.Vector3(0.95, -1.52, 0),
    new THREE.Vector3(0.8, -1.9, 0),
  ]
  for (let k = 0; k < 8; k++) {
    const aK = -((k * Math.PI) / 4) - 0.2
    // Cytoplasmic ring lobe + continuous arc linker resting cleanly on the outer nuclear membrane shoulder.
    const cL = ringPt(k, 1.22, 0.4, -0.14)
    const cR = ringPt(k, 1.22, 0.4, 0.14)
    const cNext = ringPt((k + 1) % 8, 1.22, 0.4, -0.14)
    prims.push(capsulePrim(cL, cR, 0.145, 0.145))
    prims.push(capsulePrim(cR, cNext, 0.102, 0.102))

    // Nuclear ring lobe + continuous arc linker resting cleanly against the inner nuclear membrane shoulder.
    const nL = ringPt(k, 1.2, -0.5, -0.14)
    const nR = ringPt(k, 1.2, -0.5, 0.14)
    const nNext = ringPt((k + 1) % 8, 1.2, -0.5, -0.14)
    prims.push(capsulePrim(nL, nR, 0.14, 0.14))
    prims.push(capsulePrim(nR, nNext, 0.098, 0.098))

    // Central inner spoke column (channel face stays at r >= 0.755 so mRNA + adaptor + receptor clear cleanly)
    // seated flush against the fused nuclear envelope lip (r_lip_inner = 1.045) with zero perinuclear lumen breach.
    const spTop = ringPt(k, 0.9, 0.12)
    const spBot = ringPt(k, 0.9, -0.22)
    prims.push(capsulePrim(spTop, spBot, 0.145, 0.145))
    prims.push(capsulePrim(spTop, ringPt(k, 1.18, 0.37), 0.105, 0.115))
    prims.push(capsulePrim(spBot, ringPt(k, 1.16, -0.47), 0.105, 0.115))
    prims.push(spherePrim(ringPt(k, 0.93, -0.05), 0.135))
    // Smooth circular inner spoke ring bridging adjacent octants inside the pore lip (r <= 1.028 < 1.045).
    const midBay = ringPt(k, 0.94, -0.05, -Math.PI / 8)
    prims.push(capsulePrim(ringPt(k, 0.93, -0.05), midBay, 0.088, 0.084))
    prims.push(capsulePrim(midBay, ringPt((k + 1) % 8, 0.93, -0.05), 0.084, 0.088))

    // Cytoplasmic filament: fused directly out of the cytoplasmic ring lobe with organic flared base.
    const filCurve = new THREE.CatmullRomCurve3(filBase.map((p) => rotY(p, aK)))
    prims.push(...curvePrims(filCurve, (t) => 0.044 + 0.034 * (1 - smoothstep(0, 0.16, t)), 0.09))

    // Nuclear basket strut: fused directly into both the nuclear ring lobe and the distal basket ring.
    const baskCurve = new THREE.CatmullRomCurve3(baskBase.map((p) => rotY(p, aK)))
    prims.push(
      ...curvePrims(
        baskCurve,
        (t) => 0.042 + 0.028 * (1 - smoothstep(0, 0.16, t)) + 0.018 * smoothstep(0.84, 1, t),
        0.08
      )
    )
  }
  // Distal basket ring (r = 0.80, y = -1.9): inner radius 0.752 matches channel clearance for mRNA + adaptors + receptors.
  const DISTAL_SEGS = 24
  for (let i = 0; i < DISTAL_SEGS; i++) {
    const a0 = (i / DISTAL_SEGS) * Math.PI * 2
    const a1 = ((i + 1) / DISTAL_SEGS) * Math.PI * 2
    prims.push(
      capsulePrim(
        new THREE.Vector3(Math.cos(a0) * 0.8, -1.9, Math.sin(a0) * 0.8),
        new THREE.Vector3(Math.cos(a1) * 0.8, -1.9, Math.sin(a1) * 0.8),
        0.048,
        0.048
      )
    )
  }
  const cOuter = new THREE.Color(C.machineryAlt)
  const cInner = new THREE.Color("#7B7EA4")
  const cStrand = new THREE.Color(C.machinery)
  const tmp = new THREE.Color()
  return meshImplicit(prims, {
    voxel: 0.048,
    k: 0.095,
    color: (p, out) => {
      const r = Math.hypot(p.x, p.z)
      // Subtle deeper cavity tint along the inner transport wall, transitioning smoothly into the
      // slightly deeper filament & nuclear basket tone away from the main ring plane.
      tmp.copy(cInner).lerp(cOuter, smoothstep(0.76, 1.16, r))
      const strandW = Math.max(smoothstep(0.52, 0.92, p.y), smoothstep(-0.56, -0.96, p.y))
      out.copy(tmp).lerp(cStrand, strandW)
    },
  })
}

export function ExportScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(() => {
    // Long enough on the nuclear side that the whole capped message (body + tail) exists at p = 0.
    // Entry: the message rises from the nucleoplasm and runs straight up the pore axis from well below
    // the basket's distal ring (y = -1.9), so it threads through the ring and up between the basket
    // strands into the channel, instead of cutting in sideways through the basket cage.
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-8.0, -6.0, 2.9),
      new THREE.Vector3(-6.1, -5.7, 2.4),
      new THREE.Vector3(-4.3, -5.25, 1.8),
      new THREE.Vector3(-2.7, -4.7, 1.2),
      new THREE.Vector3(-1.3, -4.05, 0.6),
      new THREE.Vector3(-0.4, -3.45, 0.18),
      new THREE.Vector3(0, -2.9, 0),
      new THREE.Vector3(0, -2.3, 0),
      new THREE.Vector3(0, -1.6, 0),
      new THREE.Vector3(0, -0.85, 0),
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 1.15, 0),
      // Rise cleanly above the cytoplasmic filament crown (y = 2.25) before sweeping out so mRNA never clips a filament.
      new THREE.Vector3(0.38, 2.08, 0.06),
      new THREE.Vector3(1.65, 2.65, 0.14),
      new THREE.Vector3(3.25, 2.9, 0.12),
      new THREE.Vector3(4.8, 3.05, 0.25),
      new THREE.Vector3(6.6, 3.18, 0.65),
      new THREE.Vector3(8.4, 3.22, 1.15),
    ])
    const L = curve.getLength()
    let best = 0
    let bestD = Infinity
    for (let i = 0; i <= 400; i++) {
      const d = curve.getPointAt(i / 400).length()
      if (d < bestD) {
        bestD = d
        best = i / 400
      }
    }
    const sPore = best * L

    // Concluding shot measured from the final (p = 1, rest) pose of cap, beads and released receptors,
    // projected onto the export preset's view axes, so the whole free message stays inside the frame.
    const pre = PRESETS[IDX]
    const fwd = new THREE.Vector3(...pre.dir).normalize()
    const right = new THREE.Vector3(fwd.z, 0, -fwd.x).normalize()
    const up = new THREE.Vector3().crossVectors(fwd, right).normalize()
    const path = { curve, L, sPore }
    const headF = sPore + exportHead(1)
    const pts: { v: THREE.Vector3; r: number }[] = []
    for (let i = 0; i < NB; i++)
      pts.push({ v: boundPoseOn(path, i, headF - i * BSP, 0, new THREE.Vector3()), r: 0.12 })
    pts.push({ v: curve.getPointAt(clamp01((headF + EXPORT.CAP_LEAD) / L)), r: 0.16 })
    CARRIERS.forEach((_, k) =>
      pts.push({
        v: carrierPoseOn(path, k, headF, exportRelease(1, k), 0, new THREE.Vector3()),
        r: 0.27,
      })
    )
    const ext = { r0: Infinity, r1: -Infinity, u0: Infinity, u1: -Infinity, f: 0 }
    for (const { v, r: pr } of pts) {
      const a = v.dot(right)
      const b = v.dot(up)
      ext.r0 = Math.min(ext.r0, a - pr)
      ext.r1 = Math.max(ext.r1, a + pr)
      ext.u0 = Math.min(ext.u0, b - pr)
      ext.u1 = Math.max(ext.u1, b + pr)
      ext.f += v.dot(fwd) / pts.length
    }
    const centre = new THREE.Vector3()
      .addScaledVector(right, (ext.r0 + ext.r1) / 2)
      .addScaledVector(up, (ext.u0 + ext.u1) / 2)
      .addScaledVector(fwd, ext.f)
    // 15% margin covers perspective (parts of the strand sit nearer the camera than the target plane).
    const kFit =
      Math.max((ext.r1 - ext.r0) / 2 / pre.half[0], (ext.u1 - ext.u0) / 2 / pre.half[1]) * 1.15
    const finalShot = {
      target: [centre.x, centre.y, centre.z] as [number, number, number],
      k: THREE.MathUtils.clamp(kFit, 0.8, 1.6),
    }

    const midParts = envelopeMidParts()
    const walls = envelopeWalls(midParts.full)
    const nMid = midParts.full.length
    const nProf = walls.closed.length // 2 * nMid + 1
    const ENV_SEGS = 96
    const envelope = new THREE.LatheGeometry(walls.closed, ENV_SEGS, PHI_START, PHI_LEN)
    envelope.computeVertexNormals()
    // Geometrically partition the lathe by exact profile segment index j (shared vertex rings at s0 / s1)
    // into 3 disjoint index sets: opaque core (r <= FADE_R0), plus upper and lower fading outer bands.
    const envIdx = envelope.index!
    const coreIx: number[] = []
    const upperIx: number[] = []
    const lowerIx: number[] = []
    const { s0, s1 } = midParts
    const segsPerCol = nProf - 1 // 2 * nMid
    for (let i = 0; i < envIdx.count; i += 3) {
      const a = envIdx.getX(i)
      const b = envIdx.getX(i + 1)
      const c = envIdx.getX(i + 2)
      const quad = Math.floor(i / 6)
      const j = quad % segsPerCol
      let list: number[]
      if (j < s0 || j >= 2 * nMid - 1 - s0) list = upperIx
      else if (j < s1 || (j >= 2 * nMid - 1 - s1 && j < 2 * nMid - 1 - s0)) list = coreIx
      else list = lowerIx
      list.push(a, b, c)
    }
    const envLayer = (ix: number[]) => {
      const geo = new THREE.BufferGeometry()
      for (const k of Object.keys(envelope.attributes)) geo.setAttribute(k, envelope.attributes[k])
      geo.setIndex(ix)
      geo.computeBoundingSphere()
      return geo
    }
    const envCore = envLayer(coreIx)
    const envUpper = envLayer(upperIx)
    const envLower = envLayer(lowerIx)
    // Cutaway end-caps built from the exact shared wall polylines so there is zero seam or kink at FADE_R0.
    const capSlice = (i0: number, i1: number) =>
      new THREE.ShapeGeometry(
        new THREE.Shape([...walls.ext.slice(i0, i1 + 1), ...walls.lum.slice(i0, i1 + 1).reverse()]),
        1
      )
    const capCore = capSlice(s0, s1)
    const capCoreBack = flipCapWinding(capCore)
    const capBand = mergeAndDispose([capSlice(0, s0), capSlice(s1, nMid - 1)])
    const capBandBack = flipCapWinding(capBand)

    // Central transport barrier: loose FG-nucleoporin fibres with both ends physically anchored into
    // the 8 inner spoke faces (r = 0.78, y in [-0.20, +0.12]) so no fibre floats in an inter-spoke gap.
    const r = rng(404)
    const fg = mergeAndDispose(
      Array.from({ length: 20 }, (_, fi) => {
        const k0 = fi % 8
        const k1 = (k0 + 3 + Math.floor(r() * 3)) % 8
        const a0 = -((k0 * Math.PI) / 4) - 0.2 + (r() - 0.5) * 0.12
        const a1 = -((k1 * Math.PI) / 4) - 0.2 + (r() - 0.5) * 0.12
        const y0 = -0.2 + r() * 0.32
        const y1 = -0.2 + r() * 0.32
        const pts = [
          new THREE.Vector3(Math.cos(a0) * 0.78, y0, Math.sin(a0) * 0.78),
          new THREE.Vector3(
            (r() - 0.5) * 0.44,
            (y0 + y1) / 2 + (r() - 0.5) * 0.16,
            (r() - 0.5) * 0.44
          ),
          new THREE.Vector3(Math.cos(a1) * 0.78, y1, Math.sin(a1) * 0.78),
        ]
        return tube(pts, 0.014, 18, 5)
      })
    )

    return {
      curve,
      L,
      sPore,
      finalShot,
      envelope,
      envCore,
      envUpper,
      envLower,
      capCore,
      capCoreBack,
      capBand,
      capBandBack,
      fg,
      // 5′ cap: a smooth dome leading the message (flattened where it meets the RNA).
      capDome: blobGeometry({
        detail: 5,
        scale: [0.13, 0.14, 0.14],
        amp: 0.04,
        freq: 2,
        seed: 44,
        shape: (n) => (n.x < 0 ? 1 - 0.45 * -n.x : 1),
      }),
      npcScaffold: buildNpcScaffold(),
      bead: new THREE.SphereGeometry(1, 22, 16),
      link: new THREE.CylinderGeometry(1, 1, 1, 10, 1),
      adaptor: buildExportAdaptor(),
      carrier: blobGeometry({ detail: 8, scale: [0.19, 0.2, 0.2], amp: 0.11, freq: 2.5, seed: 41 }),
    }
  }, [])

  // Surface finish + soft scattering, same uniform profile as the cell / transcription families
  // (measured from geometry). Cut faces, fibres, FG mesh, RNA, cap and receptors stay clean.
  const m = useMemo(
    () => ({
      // Opaque core of the envelope (r <= FADE_R0, geometrically split — no discard, clean GTAO G-buffer).
      // True outward-facing manifold normals allow FrontSide, eliminating transparent bilayer self-overdraw.
      membraneCore: applySoftScatter(
        applySurfaceFinish(
          roleMat("membrane", C.nucleus, { roughness: 0.55, side: THREE.FrontSide }),
          finishFor("export: nuclear envelope", g.envelope),
          {
            name: "export-envelope-core",
          }
        ),
        SCATTER
      ),
      membrane: applySoftScatter(
        applySurfaceFinish(
          radialFade(
            roleMat("membrane", C.nucleus, { roughness: 0.55, side: THREE.FrontSide }),
            "lathe"
          ),
          finishFor("export: nuclear envelope", g.envelope),
          {
            name: "export-envelope",
          }
        ),
        SCATTER
      ),
      // Cut face: a plain deeper membrane tone (core opaque, outer band faded; FrontSide outward into cutaway).
      cutCore: roleMat("lipid", "#56788A", { roughness: 0.75, side: THREE.FrontSide }),
      cut: radialFade(
        roleMat("lipid", "#56788A", { roughness: 0.75, side: THREE.FrontSide }),
        "cap"
      ),
      ring: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", "#ffffff", {
            roughness: 0.6,
            vertexColors: true,
            emissive: C.machineryAlt,
            sheenColor: new THREE.Color(C.machineryAlt),
          }),
          finishFor("export: NPC scaffold", g.npcScaffold),
          { name: "export-pore-ring" }
        ),
        SCATTER
      ),
      fg: roleMat("fibre", C.machinery, {
        roughness: 0.7,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
      rna: roleMat("nucleic", C.rna, { roughness: 0.44, emissiveIntensity: 0.06 }),
      tail: roleMat("nucleic", MESSAGE.colors.tail, { roughness: 0.46, emissiveIntensity: 0.04 }),
      capM: roleMat("nucleic", MESSAGE.colors.cap, { roughness: 0.42 }),
      adaptor: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", MESSAGE.colors.adaptor, { roughness: 0.6 }),
          finishFor("export: export adaptor", g.adaptor),
          { name: "export-adaptor" }
        ),
        SCATTER
      ),
      carrier: applySoftScatter(
        applySurfaceFinish(
          roleMat("protein", C.receptor, { roughness: 0.56 }),
          finishFor("export: export receptor", g.carrier),
          { name: "export-receptor" }
        ),
        SCATTER
      ),
    }),
    [g]
  )
  useEffect(() => () => disposeResources(g), [g])
  useEffect(() => () => disposeResources(m), [m])

  useHighlight("ex.envelope", [m.membraneCore, m.membrane, m.cutCore, m.cut], 0.35)
  useHighlight("ex.pore", [m.ring, m.fg], 0.4)
  useHighlight("ex.mrna", [m.rna, m.tail, m.capM], 0.5, 0.06)
  useHighlight("ex.adaptor", [m.adaptor], 0.5)
  useHighlight("ex.receptor", [m.carrier], 0.5)

  useEffect(() => {
    setExportFinal(g.finalShot)
    return () => setExportFinal(null)
  }, [g])

  const rnaRef = useRef<THREE.InstancedMesh>(null)
  const tailRef = useRef<THREE.InstancedMesh>(null)
  const linkRef = useRef<THREE.InstancedMesh>(null)
  const tailLinkRef = useRef<THREE.InstancedMesh>(null)
  const capRef = useRef<THREE.Group>(null)
  const capLinkRef = useRef<THREE.Mesh>(null)
  const adaptorRefs = useRef<(THREE.Mesh | null)[]>([])
  const carrierRefs = useRef<(THREE.Mesh | null)[]>([])
  const rnaAnchor = useRef<THREE.Object3D | null>(null)
  const adAnchor = useRef<THREE.Object3D | null>(null)
  const recAnchor = useRef<THREE.Object3D | null>(null)
  const capAnchor = useRef<THREE.Object3D | null>(null)
  const envUpperRef = useRef<THREE.Mesh>(null)
  const envLowerRef = useRef<THREE.Mesh>(null)

  const t = useMemo(
    () => ({
      P: new THREE.Vector3(),
      Q: new THREE.Vector3(),
      M: new THREE.Matrix4(),
      positions: Array.from({ length: NB }, () => new THREE.Vector3()),
    }),
    []
  )

  useFrame((state) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    // Envelope layers: the one on the camera's side draws last, so the far layer is never hidden by it.
    const eu = envUpperRef.current
    const el = envLowerRef.current
    if (eu && el) {
      const cam = eu.worldToLocal(t.Q.copy(state.camera.position))
      const above = cam.y > curv(Math.hypot(cam.x, cam.z))
      eu.renderOrder = above ? 1 : 0
      el.renderOrder = above ? 0 : 1
    }
    const rn = rnaRef.current
    const tl = tailRef.current
    if (!rn || !tl) return
    const { P, Q, M, positions } = t
    const p = store.getProgress()
    const amb = s.reducedMotion || isCaptureStill() ? 0 : state.clock.elapsedTime
    // Shared transport model: travel completes at p = 0.8, leaving the free message in clear view
    // before the chapter fade. Captions and guided camera read the same head position.
    const head = g.sPore + exportHead(p)
    const boundPose = (i: number, sArc: number, a: number, out: THREE.Vector3) =>
      boundPoseOn(g, i, sArc, a, out)

    // mRNP: the 5′ cap leads; the strand narrows to single file inside the channel.
    for (let i = 0; i < NB; i++) {
      const sArc = head - i * BSP
      const mesh = i >= NB - TAIL ? tl : rn
      const idx = i >= NB - TAIL ? i - (NB - TAIL) : i
      if (sArc < 0 || sArc > g.L) {
        mesh.setMatrixAt(idx, sphereMatrix(P.set(0, -50, 0), 0, M))
        positions[i].copy(P)
        continue
      }
      boundPose(i, sArc, amb, P)
      mesh.setMatrixAt(idx, sphereMatrix(P, i >= NB - TAIL ? 0.08 : 0.1, M))
      positions[i].copy(P)
    }
    publishInstanceMatrices(rn)
    publishInstanceMatrices(tl)
    // Continuous backbone (same treatment as transcription / processing / translation).
    const lk = linkRef.current
    const tk = tailLinkRef.current
    if (lk && tk) {
      for (let i = 0; i < NB - 1; i++) {
        const on = positions[i].y > -40 && positions[i + 1].y > -40
        const tailSeg = i >= NB - TAIL - 1
        const mx = on
          ? cylinderMatrix(positions[i], positions[i + 1], tailSeg ? 0.03 : 0.035, M)
          : M.makeScale(0, 0, 0)
        if (tailSeg) tk.setMatrixAt(i - (NB - TAIL - 1), mx)
        else lk.setMatrixAt(i, mx)
      }
      publishInstanceMatrices(lk)
      publishInstanceMatrices(tk)
    }

    const cap = capRef.current
    if (cap) {
      const sCap = head + EXPORT.CAP_LEAD
      cap.visible = sCap > 0 && sCap < g.L
      if (cap.visible) {
        g.curve.getPointAt(sCap / g.L, cap.position)
        g.curve.getTangentAt(sCap / g.L, Q)
        cap.quaternion.setFromUnitVectors(P.set(1, 0, 0), Q)
      }
      const cl = capLinkRef.current
      if (cl) {
        cl.visible = cap.visible && positions[0].y > -40
        if (cl.visible) {
          cylinderMatrix(cap.position, positions[0], 0.034, M)
          M.decompose(cl.position, cl.quaternion, cl.scale)
        }
      }
      const ca = capAnchor.current
      if (ca) {
        ca.visible = cap.visible
        ca.position.copy(cap.position).add(P.set(0, 0.26, 0))
      }
    }

    // Export adaptors (TREX/AlyRef) cradle the mRNA and bridge it to the rose export receptors (NXF1:NXT1)
    // through the pore channel; on the cytoplasmic side, receptors release first and adaptors remodel right behind them.
    CARRIERS.forEach((bi, k) => {
      const d = exportRelease(p, k)
      const ad = adaptorRefs.current[k]
      if (ad) {
        const dAd = adaptorPoseOn(g, k, head, d, amb, ad.position, Q)
        ad.visible = dAd > 0 || positions[bi].y > -40
        ad.scale.setScalar(carrierScale(dAd))
        ad.quaternion.setFromUnitVectors(_posX, Q)
      }
      const c = carrierRefs.current[k]
      if (c) {
        carrierPoseOn(g, k, head, d, amb, c.position, Q)
        c.visible = d > 0 || positions[bi].y > -40
        c.scale.setScalar(carrierScale(d))
        c.quaternion.setFromUnitVectors(_posX, Q)
        if (d > 0) c.rotateY(d * 1.1)
      }
    })

    const ra = rnaAnchor.current
    if (ra) {
      const q = positions[9]
      ra.visible = q.y > -40
      ra.position.set(q.x, q.y + 0.24, q.z)
    }
    const aa = adAnchor.current
    const a0 = adaptorRefs.current[1]
    if (aa && a0) {
      aa.visible = a0.visible
      aa.position.copy(a0.position).add(P.set(0, 0.24, 0))
    }
    const rc = recAnchor.current
    const c0 = carrierRefs.current[1]
    if (rc && c0) {
      rc.visible = c0.visible
      rc.position.copy(c0.position).add(P.set(0, 0.28, 0))
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})
  const capAngle0 = PHI_START - Math.PI / 2
  const capAngle1 = PHI_START + PHI_LEN - Math.PI / 2

  return (
    <group visible={visible}>
      {/* Slightly warmer cytoplasmic side, cooler nuclear side — positioned outside the filament ring so no single filament blows out. */}
      <pointLight
        color="#ffcf8a"
        intensity={1.5}
        distance={7.5}
        decay={2}
        position={[1.5, 2.9, 2.6]}
      />
      <pointLight
        color="#9cc7e0"
        intensity={1.1}
        distance={6.5}
        decay={2}
        position={[-0.6, -2.0, 1.8]}
      />

      {/* Nuclear envelope: two bilayers joined in one continuous lip around the pore; cut faces show the cross-section */}
      <group {...h("ex.envelope")}>
        <mesh geometry={g.envCore} material={m.membraneCore} />
        <mesh ref={envLowerRef} geometry={g.envLower} material={m.membrane} />
        <mesh ref={envUpperRef} geometry={g.envUpper} material={m.membrane} renderOrder={1} />
        <mesh geometry={g.capCore} material={m.cutCore} rotation={[0, capAngle0, 0]} />
        <mesh geometry={g.capCoreBack} material={m.cutCore} rotation={[0, capAngle1, 0]} />
        <mesh geometry={g.capBand} material={m.cut} rotation={[0, capAngle0, 0]} renderOrder={2} />
        <mesh
          geometry={g.capBandBack}
          material={m.cut}
          rotation={[0, capAngle1, 0]}
          renderOrder={2}
        />
      </group>

      {/* Nuclear pore complex: one unified SDF-melded eightfold scaffold, filaments, basket, distal ring + FG mesh */}
      <group {...h("ex.pore")}>
        <mesh geometry={g.npcScaffold} material={m.ring} />
        <mesh geometry={g.fg} material={m.fg} renderOrder={3} />
      </group>
      {/* Side labels sit on the geometry, so they stay truthful from any orbit angle. */}
      <object3D ref={anchorRef("ex.nuc")} position={[0.45, -2.1, 0.3]} />
      <object3D ref={anchorRef("ex.cyto")} position={[-1.2, 2.2, 0.6]} />

      <group {...h("ex.mrna")}>
        <instancedMesh ref={rnaRef} args={[g.bead, m.rna, NB - TAIL]} frustumCulled={false} />
        <instancedMesh ref={tailRef} args={[g.bead, m.tail, TAIL]} frustumCulled={false} />
        <instancedMesh ref={linkRef} args={[g.link, m.rna, NB - TAIL - 1]} frustumCulled={false} />
        <instancedMesh ref={tailLinkRef} args={[g.link, m.tail, TAIL]} frustumCulled={false} />
        <group ref={capRef}>
          <mesh geometry={g.capDome} material={m.capM} />
        </group>
        <mesh ref={capLinkRef} geometry={g.link} material={m.capM} visible={false} />
      </group>
      <group {...h("ex.adaptor")}>
        {CARRIERS.map((_, k) => (
          <mesh
            key={k}
            ref={(el) => {
              adaptorRefs.current[k] = el
            }}
            geometry={g.adaptor}
            material={m.adaptor}
          />
        ))}
      </group>
      <group {...h("ex.receptor")}>
        {CARRIERS.map((_, k) => (
          <mesh
            key={k}
            ref={(el) => {
              carrierRefs.current[k] = el
            }}
            geometry={g.carrier}
            material={m.carrier}
          />
        ))}
      </group>

      <object3D ref={anchorRef("ex.envelope")} position={[-2.6, 0.05, -1.45]} />
      <object3D ref={anchorRef("ex.pore")} position={[-0.8, 0.8, -0.75]} />
      <object3D
        ref={(o: THREE.Object3D | null) => {
          rnaAnchor.current = o
          anchorRef("ex.mrna")(o)
        }}
      />
      <object3D
        ref={(o: THREE.Object3D | null) => {
          adAnchor.current = o
          anchorRef("ex.adaptor")(o)
        }}
      />
      <object3D
        ref={(o: THREE.Object3D | null) => {
          recAnchor.current = o
          anchorRef("ex.receptor")(o)
        }}
      />
      <object3D
        ref={(o: THREE.Object3D | null) => {
          capAnchor.current = o
          anchorRef("ex.cap")(o)
        }}
      />
    </group>
  )
}
