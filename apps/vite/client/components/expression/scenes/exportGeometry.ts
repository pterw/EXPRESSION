import * as THREE from "three"
import { clamp01, lerp } from "../timeline"
import { meshImplicit, smax, type Prim } from "../three/implicit"
import { blobGeometry, noise3, smoothstep, mergeAndDispose } from "../three/helpers"

export const RC = 16 // envelope curvature radius (nucleus lies below)
export const MEM_Y = 0.3 // half-distance between the two membranes (perinuclear space)
export const BIL = 0.065 // half thickness of each membrane bilayer
export const PORE_R = 1.11 // mid-line radius of the fused membrane lip (channel face = 1.045)
export const R_MAX = 6.8

// Cut-away sector aligned dead-center in the open bays between NPC spokes, leaving a 90° viewing window.
export const CUT_START = (5 * Math.PI) / 8 - 0.2
export const CUT_LEN = 1.5 * Math.PI
export const PHI_START = Math.PI / 2 - CUT_START - CUT_LEN
export const PHI_LEN = CUT_LEN
export const ENV_SEGS = 96

export const FADE_R0 = 4.6
export const FADE_R1 = R_MAX * 0.96
export const FADE_SHADER_R0 = FADE_R0 + BIL + 0.01

export function exportRadialFade(r: number) {
  return 1 - smoothstep(FADE_SHADER_R0, FADE_R1, r)
}

export const EX_CYTO_ANCHOR = [-1.626, 2.25, 1.005] as const
export const EX_PORE_ANCHOR = [1.196, 0.4, -0.242] as const

/** Smooth rounded edge-bevel radius & profile steps unifying Lathe membranes and cutaway caps. */
export const CUT_BEVEL_RADIUS = 0.028
export const CUT_BEVEL_STEPS = 4
/** Inner channel clearance radius of the NPC scaffold spokes inside the fused membrane lip. */
export const NPC_PORE_CLEARANCE = 0.755

export const curv = (r: number) => (-r * r) / (2 * RC)

export interface SeamSamplePair {
  angle: number
  region: "core" | "band"
  kind: "ext" | "lum"
  envGeo: "envCore" | "envUpper" | "envLower"
  envVertIndex: number
  capGeo: "capCore" | "capCoreBack" | "capBand" | "capBandBack"
  capVertIndex: number
  bevelJoinCapVertIndex: number
}

export interface ExportCutawayBundle {
  envelope: THREE.LatheGeometry
  envCore: THREE.BufferGeometry
  envUpper: THREE.BufferGeometry
  envLower: THREE.BufferGeometry
  capCore: THREE.BufferGeometry
  capCoreBack: THREE.BufferGeometry
  capBand: THREE.BufferGeometry
  capBandBack: THREE.BufferGeometry
  capAngle0: number
  capAngle1: number
  seamSamples: {
    bevelRadius: number
    bevelSteps: number
    poreClearanceRadius: number
    membraneInnerLipRadius: number
    pairs: SeamSamplePair[]
  }
}

/** Mid-line `(r, y)` of the double nuclear envelope with shared ring indices `s0` / `s1` at `FADE_R0`. */
export function envelopeMidParts() {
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
 * true outward-facing normals on `LatheGeometry`.
 */
export function envelopeWalls(mid: THREE.Vector2[]) {
  const lum: THREE.Vector2[] = []
  const ext: THREE.Vector2[] = []
  const lumNormals: THREE.Vector2[] = []
  const extNormals: THREE.Vector2[] = []
  const tan = new THREE.Vector2()
  for (let i = 0; i < mid.length; i++) {
    tan.subVectors(mid[Math.min(mid.length - 1, i + 1)], mid[Math.max(0, i - 1)]).normalize()
    const nLum = new THREE.Vector2(-tan.y, tan.x) // inward to lumen side of the closed loop (outward from bilayer into lumen)
    const nExt = new THREE.Vector2(tan.y, -tan.x) // outward to cytoplasm / channel / nucleoplasm
    lum.push(mid[i].clone().addScaledVector(nLum, BIL))
    ext.push(mid[i].clone().addScaledVector(nExt, BIL))
    lumNormals.push(nLum)
    extNormals.push(nExt)
  }
  return {
    ext,
    lum,
    extNormals,
    lumNormals,
    closed: [...ext, ...lum.slice().reverse(), ext[0].clone()],
  }
}

/** Clone a cap geometry with mirrored Z positions/normals and reversed triangle winding for the opposite cutaway face. */
function flipCapWindingAndMirrorZ(src: THREE.BufferGeometry) {
  const geo = src.clone()
  const pos = geo.attributes.position
  if (pos) {
    for (let i = 0; i < pos.count; i++) pos.setZ(i, -pos.getZ(i))
    pos.needsUpdate = true
  }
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
    for (let i = 0; i < norm.count; i++) norm.setZ(i, -norm.getZ(i))
    norm.needsUpdate = true
  }
  geo.computeBoundingSphere()
  return geo
}

/**
 * Builds one front-facing (+Z) rounded-edge bevelled cross-section cap across `[i0..i1]` of `walls`
 * without creating internal walls at `FADE_R0` boundaries (`s0` / `s1`), plus exact seam vertex
 * lookup maps for paired normal and position verification.
 */
function buildBevelledCapSlice(
  walls: ReturnType<typeof envelopeWalls>,
  i0: number,
  i1: number,
  bevelRadius: number,
  bevelSteps: number
) {
  const extIn = walls.ext
    .slice(i0, i1 + 1)
    .map((p, k) => p.clone().addScaledVector(walls.extNormals[i0 + k], -bevelRadius))
  const lumIn = walls.lum
    .slice(i0, i1 + 1)
    .map((p, k) => p.clone().addScaledVector(walls.lumNormals[i0 + k], -bevelRadius))

  // Flat inner cross-section at z = +bevelRadius facing +Z.
  const flat = new THREE.ShapeGeometry(new THREE.Shape([...extIn, ...lumIn.slice().reverse()]), 1)
  const flatPos = flat.attributes.position
  for (let i = 0; i < flatPos.count; i++) flatPos.setZ(i, bevelRadius)
  flatPos.needsUpdate = true
  if (!flat.index) {
    const seq = Array.from({ length: flatPos.count }, (_, idx) => idx)
    flat.setIndex(seq)
  }

  // Smooth quarter-round bevel skirt along ext[i0..i1] and lum[i1..i0] connecting z=0 (Lathe seam) to z=+bevelRadius (flat cap perimeter).
  const pos: number[] = []
  const norm: number[] = []
  const uv: number[] = []
  const idx: number[] = []

  const extSeamVert: number[] = []
  const extJoinVert: number[] = []
  const lumSeamVert: number[] = []
  const lumJoinVert: number[] = []

  const addRibbon = (
    pts: THREE.Vector2[],
    outNormals: THREE.Vector2[],
    seamOut: number[],
    joinOut: number[]
  ) => {
    const startVert = pos.length / 3
    const stride = bevelSteps + 1
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k]
      const n = outNormals[k]
      const pinX = p.x - n.x * bevelRadius
      const pinY = p.y - n.y * bevelRadius
      for (let s = 0; s <= bevelSteps; s++) {
        const th = (s / bevelSteps) * (Math.PI / 2)
        const c = Math.cos(th)
        const si = Math.sin(th)
        const vIdx = pos.length / 3
        pos.push(pinX + n.x * bevelRadius * c, pinY + n.y * bevelRadius * c, bevelRadius * si)
        norm.push(n.x * c, n.y * c, si)
        uv.push(p.x, p.y)
        if (s === 0) seamOut.push(vIdx)
        if (s === bevelSteps) joinOut.push(vIdx)
      }
    }
    for (let k = 0; k < pts.length - 1; k++) {
      for (let s = 0; s < bevelSteps; s++) {
        const a0 = startVert + k * stride + s
        const a1 = startVert + (k + 1) * stride + s
        const b1 = a1 + 1
        const b0 = a0 + 1
        idx.push(a0, a1, b1, a0, b1, b0)
      }
    }
  }

  // ext runs in increasing index order (CCW tangent T × (+Z) = outward nExt).
  addRibbon(
    walls.ext.slice(i0, i1 + 1),
    walls.extNormals.slice(i0, i1 + 1),
    extSeamVert,
    extJoinVert
  )
  // lum is reversed so its tangent along the closed perimeter satisfies T × (+Z) = outward nLum.
  addRibbon(
    walls.lum.slice(i0, i1 + 1).reverse(),
    walls.lumNormals.slice(i0, i1 + 1).reverse(),
    lumSeamVert,
    lumJoinVert
  )
  lumSeamVert.reverse()
  lumJoinVert.reverse()

  const skirt = new THREE.BufferGeometry()
  skirt.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  skirt.setAttribute("normal", new THREE.Float32BufferAttribute(norm, 3))
  skirt.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2))
  skirt.setIndex(idx)

  // Match UVs on flat if needed, then merge skirt + flat preserving vertex order (skirt comes first).
  const geo = mergeAndDispose([skirt, flat])
  geo.computeBoundingSphere()

  return {
    geo,
    extSeamVert,
    extJoinVert,
    lumSeamVert,
    lumJoinVert,
  }
}

/**
 * Pure Ch3 cutaway nuclear envelope builder shared between ExportScene rendering and Node seam tests.
 * Builds a continuous rounded-bevel cutaway lip (`CUT_BEVEL_RADIUS` across `CUT_BEVEL_STEPS`) so
 * both cutaway faces meet the lathed bilayer surfaces with matched positions and smooth normals.
 */
export function buildExportCutawayGeometry(): ExportCutawayBundle {
  const midParts = envelopeMidParts()
  const walls = envelopeWalls(midParts.full)
  const nMid = midParts.full.length
  const nProf = walls.closed.length // 2 * nMid + 1
  const envelope = new THREE.LatheGeometry(walls.closed, ENV_SEGS, PHI_START, PHI_LEN)

  // Geometrically partition the lathe by profile segment index j (shared vertex rings at s0 / s1)
  // into 3 disjoint index sets: opaque core (r <= FADE_R0), plus upper and lower fading outer bands,
  // omitting the two R_MAX outer-rim end quads (j = nMid - 1 and j = 2 * nMid - 1, already alpha=0)
  // so 90-degree rim end-plugs never distort smooth membrane vertex normals at R_MAX.
  const envIdx = envelope.index!
  const cleanAllIx: number[] = []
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
    if (j === nMid - 1 || j === 2 * nMid - 1) continue
    cleanAllIx.push(a, b, c)
    let list: number[]
    if (j < s0 || j > 2 * nMid - 1 - s0) list = upperIx
    else if (j < s1 || (j >= 2 * nMid - 1 - s1 && j < 2 * nMid - 1 - s0)) list = coreIx
    else list = lowerIx
    list.push(a, b, c)
  }
  envelope.setIndex(cleanAllIx)
  envelope.computeVertexNormals()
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

  const capAngle0 = PHI_START - Math.PI / 2
  const capAngle1 = PHI_START + PHI_LEN - Math.PI / 2

  const coreSlice = buildBevelledCapSlice(walls, s0, s1, CUT_BEVEL_RADIUS, CUT_BEVEL_STEPS)
  const upperSlice = buildBevelledCapSlice(walls, 0, s0, CUT_BEVEL_RADIUS, CUT_BEVEL_STEPS)
  const lowerSlice = buildBevelledCapSlice(walls, s1, nMid - 1, CUT_BEVEL_RADIUS, CUT_BEVEL_STEPS)

  const upperVertCount = upperSlice.geo.attributes.position.count
  const capCore = coreSlice.geo
  const capCoreBack = flipCapWindingAndMirrorZ(capCore)
  const capBand = mergeAndDispose([upperSlice.geo, lowerSlice.geo])
  const capBandBack = flipCapWindingAndMirrorZ(capBand)

  // Map exact paired vertices on both sides of the Lathe <-> Cap seam at both capAngle0 and capAngle1.
  // LatheGeometry column stride: column col starts at col * nProf, closed[k] = ext[k] (0..nMid-1)
  // and lum[m] = closed[2 * nMid - 1 - m] (0..nMid-1).
  const latheCol0 = 0
  const latheCol1 = ENV_SEGS * nProf
  const pairs: SeamSamplePair[] = []

  const addPairsForRange = (
    iStart: number,
    iEnd: number,
    region: "core" | "band",
    envGeo: "envCore" | "envUpper" | "envLower",
    slice: {
      extSeamVert: number[]
      extJoinVert: number[]
      lumSeamVert: number[]
      lumJoinVert: number[]
    },
    vertOffset: number
  ) => {
    for (let k = iStart; k <= iEnd; k++) {
      const localIdx = k - iStart
      const extProf = k
      const lumProf = 2 * nMid - 1 - k
      const frontCapGeo = region === "core" ? "capCore" : "capBand"
      const backCapGeo = region === "core" ? "capCoreBack" : "capBandBack"

      pairs.push({
        angle: capAngle0,
        region,
        kind: "ext",
        envGeo,
        envVertIndex: latheCol0 + extProf,
        capGeo: frontCapGeo,
        capVertIndex: slice.extSeamVert[localIdx] + vertOffset,
        bevelJoinCapVertIndex: slice.extJoinVert[localIdx] + vertOffset,
      })
      pairs.push({
        angle: capAngle0,
        region,
        kind: "lum",
        envGeo,
        envVertIndex: latheCol0 + lumProf,
        capGeo: frontCapGeo,
        capVertIndex: slice.lumSeamVert[localIdx] + vertOffset,
        bevelJoinCapVertIndex: slice.lumJoinVert[localIdx] + vertOffset,
      })
      pairs.push({
        angle: capAngle1,
        region,
        kind: "ext",
        envGeo,
        envVertIndex: latheCol1 + extProf,
        capGeo: backCapGeo,
        capVertIndex: slice.extSeamVert[localIdx] + vertOffset,
        bevelJoinCapVertIndex: slice.extJoinVert[localIdx] + vertOffset,
      })
      pairs.push({
        angle: capAngle1,
        region,
        kind: "lum",
        envGeo,
        envVertIndex: latheCol1 + lumProf,
        capGeo: backCapGeo,
        capVertIndex: slice.lumSeamVert[localIdx] + vertOffset,
        bevelJoinCapVertIndex: slice.lumJoinVert[localIdx] + vertOffset,
      })
    }
  }

  addPairsForRange(s0, s1, "core", "envCore", coreSlice, 0)
  addPairsForRange(0, s0, "band", "envUpper", upperSlice, 0)
  addPairsForRange(s1, nMid - 1, "band", "envLower", lowerSlice, upperVertCount)

  return {
    envelope,
    envCore,
    envUpper,
    envLower,
    capCore,
    capCoreBack,
    capBand,
    capBandBack,
    capAngle0,
    capAngle1,
    seamSamples: {
      bevelRadius: CUT_BEVEL_RADIUS,
      bevelSteps: CUT_BEVEL_STEPS,
      poreClearanceRadius: NPC_PORE_CLEARANCE,
      membraneInnerLipRadius: PORE_R - BIL,
      pairs,
    },
  }
}

/* ---------- phospholipids on the cut faces: one row of molecules per leaflet ---------- */
const HEAD_R = 0.019
const TAIL_LEN = 0.026
const LIPID_SP = 0.05
const LIPID_END_R = R_MAX - HEAD_R * 1.5
const UP = new THREE.Vector3(0, 1, 0)

/**
 * Each membrane in the cut face is drawn as a bilayer: heads line both faces, pairs of fatty tails
 * point inward and meet in the middle. Matrices for both cut planes (rotated about the pore axis).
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

export function createExportMrnaPath() {
  // Long enough on the nuclear side that the whole capped message (body + tail) exists at p = 0,
  // while sweeping cleanly through the nucleoplasm (y >= -3.8) so emerging strands clear EventCaption
  // on desktop and mobile while preserving all pore/basket crossings along the vertical channel.
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-9.5, -3.85, 2.6),
    new THREE.Vector3(-7.5, -3.68, 2.0),
    new THREE.Vector3(-5.6, -3.48, 1.45),
    new THREE.Vector3(-3.8, -3.28, 0.95),
    new THREE.Vector3(-2.1, -3.12, 0.5),
    new THREE.Vector3(-0.75, -2.9, 0.16),
    new THREE.Vector3(0, -2.58, 0),
    new THREE.Vector3(0, -2.15, 0),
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

  return { curve, L, sPore }
}

/** Bead pose on the path; a gentle lateral wobble away from the channel (a = ambient time, 0 = rest). */
export function boundPoseOn(
  g: ReturnType<typeof createExportMrnaPath>,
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

const radialHint = new THREE.Vector3(0.86, 0, 0.51).normalize()

/** The fixed hint stays transverse along this path, so seeks need no previous pose. */
export function exportCurveFrame(
  curve: THREE.Curve<THREE.Vector3>,
  u: number,
  out = { normal: new THREE.Vector3(), binormal: new THREE.Vector3(), tangent: new THREE.Vector3() }
) {
  const { normal, binormal, tangent } = out
  curve.getTangentAt(u, tangent)
  normal.copy(radialHint).addScaledVector(tangent, -radialHint.dot(tangent)).normalize()
  binormal.crossVectors(tangent, normal)
  return out
}

export const ADAPTOR_OFFSET = 0.21
export const RECEPTOR_OFFSET = 0.48

export function buildExportReceptor() {
  return blobGeometry({ detail: 8, scale: [0.19, 0.2, 0.2], amp: 0.11, freq: 2.5, seed: 41 })
}

/**
 * Sculpted SDF export adaptor (local +X points radially away from mRNA): concave -X cradle hugs
 * the r = 0.10 mRNA bead with +0.018 clearance; concave +X socket seats the rose export receptor
 * flush at +0.27 along +X with zero interpenetration.
 */
export function buildExportAdaptor() {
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
      const dRna = Math.hypot(x + ADAPTOR_OFFSET, y, z) - 0.118
      d = smax(d, -dRna, 0.035)
      const dRec =
        (Math.hypot((x - (RECEPTOR_OFFSET - ADAPTOR_OFFSET)) / 0.208, y / 0.215, z / 0.215) - 1) *
        0.208
      return smax(d, -dRec, 0.045)
    },
  }
  return meshImplicit([prim], { voxel: 0.015 })
}
