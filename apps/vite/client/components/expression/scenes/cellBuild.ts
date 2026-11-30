// Cell scene geometry: built once, with an explicit collision / containment audit.
// Continuous membranes (nuclear envelope with real pores, Golgi, smooth ER, mitochondrial inner
// membrane) come from cellParts.ts; this file places everything and validates clearances.
import * as THREE from "three"
import {
  blobGeometry,
  mergeAndDispose,
  noise3,
  pillowGeometry,
  rng,
  shellGeometry,
  shellPoint,
  shellRimGeometry,
  smoothstep,
  sweep,
  tube,
  type ShellOptions,
} from "../three/helpers"
import { MOLECULAR_COLORS as C } from "../three/visuals"
import { PRESETS } from "../SceneDirector"
import {
  applyTriplanarUVs,
  buildEnvelope,
  buildGolgi,
  mitoInnerMembrane,
  poreScaffoldGeometry,
  serNetwork,
} from "./cellParts"
import { firstHit, geoStats, isDev, logAudit } from "../three/geometryAudit"

type V3 = THREE.Vector3
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)

export const N = V(-0.75, 0.1, -0.55) // nucleus (off-centre)
export const F = V(1.85, -0.65, 1.15) // featured free ribosome (enlarged for visibility)
// Golgi: juxtanuclear, on the right-hand side of the nucleus just past the rough-ER wrap, beside the
// centrosome. Same bearing from the nucleus as before (so the stack's orientation is unchanged) but pulled
// in to ≈ 2.3 from the nuclear centre: the cis face now sits ≈ 0.4 off the envelope (was ≈ 0.8), the
// tight juxtanuclear position seen in cells, with ER → Golgi carriers in the gap.
// Previous position (rollback): V(1.37, 0.35, -2.05).
export const G = V(1.12, 0.32, -1.87)
export const CENT = V(0.55, 1.35, -1.45) // centrosome (between nucleus and Golgi, as in cells)
export const MEM: [number, number, number] = [4.1, 3.0, 3.7]
export const TSEG = 120
export const TRAD = 6
export const MEM_IN = 0.965
/** Inner nuclear leaflet: a narrow perinuclear space, so pores stay small relative to the nucleus. */
export const NUC_IN = 0.96

/** Golgi stack scale: ≈ 1/3–2/5 of the nuclear diameter across, as in typical animal cells. */
export const GOLGI_SCALE = 0.85
/**
 * Golgi frame: cis face (local −y) towards the nucleus / ER, trans face (+y) towards the cell surface.
 * The cisternae's long axis (local x) lies across the default view and is turned ~26° towards the
 * camera, so the stack reads as curved stacked sacs from front and oblique views (previously the
 * long axis was vertical, which read as a ribbed slab) and the cut end faces the viewer.
 */
export const G_QUAT = (() => {
  const y = G.clone().sub(N).normalize()
  const cam = V(...PRESETS[0].dir).normalize()
  const cPerp = cam.clone().addScaledVector(y, -cam.dot(y)).normalize()
  const x0 = y.clone().cross(cam).normalize()
  const a = 0.45
  const x = x0.multiplyScalar(Math.cos(a)).addScaledVector(cPerp, Math.sin(a)).normalize()
  const z = x.clone().cross(y)
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z))
})()
export const G_ROT = new THREE.Euler().setFromQuaternion(G_QUAT)
/**
 * Soft local key on the Golgi, on its camera-facing side. (It used to sit beside mitochondrion 0, whose
 * interior it over-lit; it is now closer to the Golgi with a short range.)
 */
export const GOLGI_LIGHT = G.clone().addScaledVector(V(...PRESETS[0].dir).normalize(), 0.68)

/** Source pore of the illustrative RNA message (θ around the nucleus y axis, φ from +y). */
const MSG_PORE = { th: -0.24, phi: 1.78 }
const MSG_R = 0.036

// Cut wedge faces the default camera (+x, +z quadrant).
export const MEM_SHELL: ShellOptions = {
  scale: MEM,
  amp: 0.05,
  freq: 1.2,
  seed: 3,
  gapStart: 0.02,
  gapLength: Math.PI / 2 - 0.04,
  segU: 96,
  segV: 60,
  shape: (n) => 1 + 0.05 * Math.sin(2.1 * n.x + 0.7) * Math.cos(1.6 * n.z) - 0.035 * n.y * n.y,
}
// Reasonable global grid; pores get locally refined patches instead of a denser envelope.
export const NUC_SHELL: ShellOptions = {
  scale: [1.45, 1.38, 1.45],
  amp: 0.04,
  freq: 2,
  seed: 5,
  gapStart: 0.08,
  gapLength: Math.PI / 2 - 0.16,
  segU: 88,
  segV: 56,
}

/* ---------- nuclear pores ---------- */
export const PORE_COUNT = 26
/** Angular radius of the (invisible) pick zone around each pore — larger than the visible pore. */
export const PORE_PICK = 0.085

/** Uniform vertex colour (sRGB hex → linear) so differently coloured parts can share one mesh. */
export function paint(geo: THREE.BufferGeometry, hex: string) {
  const c = new THREE.Color(hex)
  const n = geo.attributes.position.count
  const a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) {
    a[i * 3] = c.r
    a[i * 3 + 1] = c.g
    a[i * 3 + 2] = c.b
  }
  geo.setAttribute("color", new THREE.BufferAttribute(a, 3))
  if (geo.attributes.uv) geo.deleteAttribute("uv")
  return geo
}

/* ---------- rough ER: ONE continuous folded sheet ----------
 * Concentric cisternae joined at alternate ends by rounded turns, so the stack is a single
 * membrane-enclosed sac (ER sheets are continuous). The innermost cisterna starts on the outer nuclear
 * membrane and the stack hugs the envelope (≈ 0.08 clearance) as it wraps ≈ 155° around the nucleus,
 * from the nuclear cutaway's edge round the back. Thin sheets with a narrow lumen; no reveal cut.
 */
export const ER_LAYERS = [
  // The back folds wrap further round the nucleus; the outer pair stops sooner than the inner pair.
  { R: 1.56, H: 0.92, a0: 1.75, a1: 5.15 },
  { R: 1.76, H: 0.86, a0: 5.15, a1: 1.85 },
  { R: 1.96, H: 0.8, a0: 1.85, a1: 4.8 },
  { R: 2.16, H: 0.72, a0: 4.8, a1: 1.95 },
]
export const ER_T = 0.028
const ER_ATTACH = 0.9
const TURN_DENSITY = 3

interface ErSample {
  a: number
  R: number
  H: number
  layer: number
  s: number
  q: number
  s0: number
  s1: number
}
const ER_SAMPLES: ErSample[] = (() => {
  const out: ErSample[] = []
  let s = 0
  let q = 0
  let px = 0
  let pz = 0
  const push = (a: number, R: number, H: number, layer: number) => {
    const x = R * Math.cos(a)
    const z = R * Math.sin(a)
    if (out.length) {
      const d = Math.hypot(x - px, z - pz)
      s += d
      q += d * (layer < 0 ? TURN_DENSITY : 1)
    }
    px = x
    pz = z
    out.push({ a, R, H, layer, s, q, s0: 0, s1: 0 })
  }
  ER_LAYERS.forEach((L, i) => {
    const n = Math.ceil((Math.abs(L.a1 - L.a0) * L.R) / 0.01)
    const start = out.length
    for (let j = i === 0 ? 0 : 1; j <= n; j++)
      push(THREE.MathUtils.lerp(L.a0, L.a1, j / n), L.R, L.H, i)
    const s0 = out[start].s
    const s1 = out[out.length - 1].s
    for (let k = start; k < out.length; k++) {
      out[k].s0 = s0
      out[k].s1 = s1
    }
    const nx = ER_LAYERS[i + 1]
    if (!nx) return
    const dir = Math.sign(L.a1 - L.a0)
    const Rc = (L.R + nx.R) / 2
    const rho = (nx.R - L.R) / 2
    for (let j = 1; j < 40; j++) {
      const t = (Math.PI * j) / 40
      push(
        L.a1 + (dir * rho * Math.sin(t)) / Rc,
        Rc - rho * Math.cos(t),
        THREE.MathUtils.lerp(L.H, nx.H, t / Math.PI),
        -1
      )
    }
  })
  return out
})()
const ER_LEN = ER_SAMPLES[ER_SAMPLES.length - 1].s
const ER_Q = ER_SAMPLES[ER_SAMPLES.length - 1].q

const _es: ErSample = { a: 0, R: 0, H: 0, layer: 0, s: 0, q: 0, s0: 0, s1: 0 }
/** Path sample at parameter u (turns are sampled more densely than the flat cisternae). */
export function erPath(u: number): ErSample {
  const q = THREE.MathUtils.clamp(u, 0, 1) * ER_Q
  let lo = 0
  let hi = ER_SAMPLES.length - 1
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (ER_SAMPLES[m].q <= q) lo = m
    else hi = m
  }
  const A = ER_SAMPLES[lo]
  const B = ER_SAMPLES[hi]
  const t = B.q > A.q ? (q - A.q) / (B.q - A.q) : 0
  _es.a = A.a + (B.a - A.a) * t
  _es.R = A.R + (B.R - A.R) * t
  _es.H = A.H + (B.H - A.H) * t
  _es.s = A.s + (B.s - A.s) * t
  _es.layer = A.layer === B.layer ? A.layer : -1
  _es.s0 = A.s0
  _es.s1 = A.s1
  return _es
}

const _np = V()
/**
 * Horizontal radius of the REAL (noisy) outer nuclear membrane at azimuth a and height y, relative to N —
 * the same surface the envelope mesh is built from, so the buried ER end follows its bumps exactly.
 */
function nucOuterR(a: number, y: number) {
  const [sx, sy, sz] = NUC_SHELL.scale
  let f = 1
  let phi = Math.acos(THREE.MathUtils.clamp(y / sy, -1, 1))
  for (let i = 0; i < 3; i++) {
    shellPoint(NUC_SHELL, a, phi, 1, _np)
    f = Math.hypot(_np.x / sx, _np.y / sy, _np.z / sz)
    phi = Math.acos(THREE.MathUtils.clamp(y / (sy * f), -1, 1))
  }
  return Math.sin(phi) * f * Math.max(sx, sz)
}
/** Depth of the buried ER centreline below the outer nuclear membrane (inside the perinuclear space). */
const ER_BURY = 0.022
/** Thickness factor of the buried end: thin enough to sit strictly between the two nuclear leaflets. */
const ER_BURY_T = 0.42
/** Arched margin lag so top/bottom ER rims stay tucked inside the curved nuclear surface slightly longer. */
const erMarginLag = (v: number) => 0.18 * Math.pow(Math.abs(v - 0.5) * 2, 2.0)

/**
 * Cap of the flared root where the rough ER grows out of the nuclear envelope, as the largest inward
 * shift of the sheet's inner face (× sheet thickness; the inner face can travel 2× this). Raised from
 * 2.2 so the narrow V between the first cisterna and the envelope fills in.
 */
const ER_FILLET_MAX = 4.2

/** Sheet mid-surface before the root fillet (the old erMid). */
function erCore(u: number, v: number, out: V3) {
  const e = erPath(u)
  const a = e.a
  // Gentle height taper at the root; arched margin tuck below handles the curved sphere intersection.
  const rootNeck = e.s < ER_ATTACH ? 0.88 + 0.12 * smoothstep(0, ER_ATTACH, e.s) : 1
  // Height varies gently with angle (same for every layer, so the stack stays parallel).
  const y =
    (v - 0.5) * e.H * rootNeck * (1 + 0.08 * Math.sin(a * 1.6 + 0.7)) + 0.06 * Math.sin(a * 2.2)
  let R = e.R
  let wav = 1
  if (e.s < ER_ATTACH + 0.22) {
    // Arched tangential evagination from the outer nuclear membrane: the equator peels out first
    // while top/bottom margins (v → 0 or 1) stay tucked into the curved nuclear surface slightly
    // longer, forming a smooth organic saddle instead of protruding square slab corners.
    const sLin = smoothstep(0, ER_ATTACH, e.s - erMarginLag(v))
    const s = Math.pow(sLin, 1.55)
    const rn = nucOuterR(a, y) - ER_BURY
    R = THREE.MathUtils.lerp(rn, R, s)
    wav = s
  }
  const rad = R + 0.03 * Math.sin(a * 4 + v * 2) * wav
  return out.set(rad * Math.cos(a), y, rad * Math.sin(a))
}

const _pf = V()
/**
 * One-sided root fillet (world units). Carries the INNER face smoothly down onto the outer nuclear
 * membrane while the outer face sweeps gracefully away, so the sheet grows out of the envelope as one
 * continuous bilayer with no sharp seam or ledge.
 */
function erFillet(u: number, v: number) {
  const e = erPath(u)
  const s = e.s
  const H = e.H
  if (s >= ER_ATTACH + 0.26) return 0
  const base = erBaseProfile(u, v)
  erCore(u, v, _pf)
  const lift = Math.hypot(_pf.x, _pf.z) - nucOuterR(Math.atan2(_pf.z, _pf.x), _pf.y)
  // Gap between the base sheet's inner face and a target 0.012 under the outer membrane (never deeper than inner leaflet).
  const gap = lift - base * ER_T + 0.012
  if (gap <= 0) return 0
  const g2 = (gap * gap) / (gap + 0.01) // C1 start
  const dMax = ER_FILLET_MAX * ER_T
  const d = dMax * (1 - Math.exp(-(g2 / 2) / dMax))
  const fade = (1 - smoothstep(0.04, 0.38, lift)) * (1 - smoothstep(0.1, ER_ATTACH + 0.24, s))
  const dv = (Math.min(v, 1 - v) * H) / (ER_T * 1.4)
  const mv = Math.max(0, 1 - dv)
  const edgeV = Math.sqrt(Math.max(0, 1 - mv * mv))
  return d * fade * edgeV
}

export function erMid(u: number, v: number, out: V3) {
  erCore(u, v, out)
  const d = erFillet(u, v)
  if (d > 0) {
    const r = Math.hypot(out.x, out.z)
    const k = Math.max(0, r - d) / Math.max(1e-6, r)
    out.x *= k
    out.z *= k
  }
  return out
}
/** Ribosome-free stretch at the free margin, where the sheet gives way to the smooth ER. */
export const ER_TAPER = 0.16
/**
 * Flat body, rounded (slightly dilated) margins — the cross-section of an ER cisterna. Band widths and
 * margins are the same everywhere; the free margin is sheathed by the smooth ER's rim tube (buildCell).
 * The attached end has no rounded lip: it is buried, thinned, between the two nuclear leaflets (the ER
 * lumen is continuous with the perinuclear space), following the envelope's real bumps so it never
 * shows through. Where it emerges, the INNER face is carried down onto the outer membrane by a
 * one-sided fillet (erFillet) while the outer face stays put, so the sheet grows out of the membrane
 * with no slit, block or ledge.
 */
export function erProfile(u: number, v: number) {
  return erBaseProfile(u, v) + erFillet(u, v) / ER_T
}

/** Half-thickness profile (× ER_T) without the root fillet. */
function erBaseProfile(u: number, v: number) {
  const e = erPath(u)
  const s = e.s
  const w = ER_T * 1.4
  const du = (ER_LEN - s) / w
  const dv = (Math.min(v, 1 - v) * e.H) / w
  const q = Math.min(1, Math.hypot(Math.max(0, 1 - du), Math.max(0, 1 - dv)))
  const edge = Math.sqrt(Math.max(0, 1 - q * q))
  let prof = edge * (1 + 0.3 * (1 - smoothstep(1, 3.5, Math.min(du, dv))))
  if (s < ER_ATTACH + 0.25) {
    // Match erCore's marginLag so buried top/bottom margins stay thin until they emerge past the outer membrane.
    const sEff = Math.max(0, s - erMarginLag(v))
    prof *= THREE.MathUtils.lerp(ER_BURY_T, 1, smoothstep(0, 0.22, sEff))
  }
  return prof
}
/** Clusters samples near the sheet margins so the rounded rims stay smooth. */
const remap = (t: number) => t - (0.85 * Math.sin(2 * Math.PI * t)) / (2 * Math.PI)

/* ---------- mitochondria ---------- */
export const MITO: { p: [number, number, number]; r: [number, number, number] }[] = [
  { p: [2.3, 0.1, -0.25], r: [0.4, 0.3, 1.2] },
  { p: [-2.6, -1.0, 1.5], r: [1.1, 0.6, 0.2] },
  { p: [0.5, -1.5, 1.7], r: [0.2, 1.3, 1.4] },
]
/** Ambient sway amplitudes used by CellScene (translation x / y, rotation y / z). */
export const MITO_SWAY = { tx: 0.025, ty: 0.03, ry: 0.03, rz: 0.03 }
/** Mitochondrion display scale (shrunk ~15%); the collision capsule below shrinks with it. */
export const MITO_K = 0.85
const MITO_HL = 0.47 * MITO_K // half length of the capsule core
const MITO_R = 0.35 * MITO_K // capsule radius (covers noise + shape)
/** Movement envelope: translation amplitude + rotation sweep of the capsule tip. */
const DRIFT =
  Math.hypot(MITO_SWAY.tx, MITO_SWAY.ty) +
  (MITO_HL + MITO_R) * Math.hypot(MITO_SWAY.ry, MITO_SWAY.rz) +
  0.01
export const MITO_OUTER_IN = 0.93
export const MITO_INNER_K = 0.84

export function mitoOptions(i: number): ShellOptions {
  return {
    scale: [0.3, 0.72, 0.29],
    amp: 0.07,
    freq: 2.2,
    seed: 20 + i,
    gapStart: 0.35 + i * 0.4,
    gapLength: 1.7,
    segU: 40,
    segV: 32,
    shape: (n) => 1 + 0.06 * Math.sin(n.y * 4 + i),
  }
}

/* ---------- collision audit primitives ---------- */
interface Obstacle {
  kind: string
  a: V3
  b: V3
  r: number
}
const _ab = V()
const _ap = V()
function closestOnSeg(p: V3, a: V3, b: V3, out: V3) {
  _ab.subVectors(b, a)
  const l2 = _ab.lengthSq()
  const t = l2 > 1e-12 ? Math.min(1, Math.max(0, _ap.subVectors(p, a).dot(_ab) / l2)) : 0
  return out.copy(a).addScaledVector(_ab, t)
}
const _c = V()
const segDist = (p: V3, a: V3, b: V3) => p.distanceTo(closestOnSeg(p, a, b, _c))

const _q = V()
const _n = V()
const memShapeR = (n: V3) =>
  (1 + 0.05 * noise3(n.x * 1.2, n.y * 1.2, n.z * 1.2, 3)) * MEM_SHELL.shape!(n)
/** Conservative free distance (units) from p to the inner face of the cell membrane (exact radial test). */
function memRoom(p: V3) {
  _q.set(p.x / MEM[0], p.y / MEM[1], p.z / MEM[2])
  const len = _q.length()
  if (len < 1e-6) return 3
  _n.copy(_q).multiplyScalar(1 / len)
  const along = Math.hypot(_n.x * MEM[0], _n.y * MEM[1], _n.z * MEM[2])
  return (memShapeR(_n) * MEM_IN - len) * along * 0.85
}
/** Normalised radius (1 = inner membrane face). */
function memFrac(p: V3) {
  _q.set(p.x / MEM[0], p.y / MEM[1], p.z / MEM[2])
  const len = _q.length()
  if (len < 1e-6) return 0
  return len / (memShapeR(_n.copy(_q).multiplyScalar(1 / len)) * MEM_IN)
}
/** Inside the open cutaway wedge, where there is no membrane in front of the object. */
function inCutWedge(p: V3) {
  const th = Math.atan2(p.z, p.x)
  return th > MEM_SHELL.gapStart! - 0.05 && th < MEM_SHELL.gapStart! + MEM_SHELL.gapLength! + 0.05
}
/**
 * Extent-based containment for small cytoplasmic objects: the whole object clears the membrane, and
 * inside the open wedge it stays well within the cell outline (never floating at the cut edge).
 */
function contained(p: V3, r: number) {
  if (memRoom(p) < r + 0.06) return false
  if (inCutWedge(p) && memFrac(p) > 0.8) return false
  return true
}

// eslint-disable-next-line complexity -- one-time build of every cell part; move the next part into its own builder first
export function buildCell() {
  const t0 = typeof performance !== "undefined" ? performance.now() : 0
  const obstacles: Obstacle[] = []
  const add = (kind: string, a: V3, b: V3, r: number) =>
    obstacles.push({ kind, a: a.clone(), b: b.clone(), r })
  const clearance = (p: V3, skip: string[] = []) => {
    let m = Infinity
    for (const o of obstacles) {
      if (skip.length && skip.includes(o.kind)) continue
      m = Math.min(m, segDist(p, o.a, o.b) - o.r)
    }
    return m
  }
  const P = V()
  const segClear = (a: V3, b: V3, r: number, skip: string[] = [], from = 0.25) => {
    for (let i = 0; i <= 4; i++) {
      P.lerpVectors(a, b, from + ((1 - from) * i) / 4)
      if (memRoom(P) < r + 0.06 || clearance(P, skip) < r + 0.035) return false
    }
    return true
  }

  // ---- membrane
  const memOuter = shellGeometry(MEM_SHELL, 1, false, 3.2)
  const memInner = shellGeometry(MEM_SHELL, MEM_IN, true, 3.2)
  const memRim = shellRimGeometry(MEM_SHELL, MEM_IN)
  const memWhole = shellGeometry({ ...MEM_SHELL, gapStart: 0, gapLength: 0, segU: 96, segV: 64 }, 1)

  // ---- rough ER: one continuous folded sheet (nucleus space)
  const er = pillowGeometry(
    (u, v, out) => erMid(remap(u), remap(v), out),
    (u, v) => erProfile(remap(u), remap(v)),
    ER_T,
    540,
    24
  )
  // Hard perinuclear clamp + junction colour/normal transfer: guarantee every ER vertex stays strictly
  // outside the inner nuclear leaflet (zero nucleoplasmic poke-through), then blend vertex colour and
  // normal smoothly into the outer nuclear membrane across the root saddle.
  {
    const pos = er.attributes.position as THREE.BufferAttribute
    let clampedAny = false
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      const r = Math.hypot(x, z)
      if (r < 1e-6) continue
      const a = Math.atan2(z, x)
      const rOuter = nucOuterR(a, y)
      const rMin = rOuter * NUC_IN + 0.014
      if (r < rMin) {
        const k = rMin / r
        pos.setXYZ(i, x * k, y, z * k)
        clampedAny = true
      }
    }
    if (clampedAny) {
      pos.needsUpdate = true
      er.computeVertexNormals()
    }
    const nor = er.attributes.normal as THREE.BufferAttribute
    const col = new Float32Array(pos.count * 3)
    const cN = new THREE.Color(C.nucleus)
    const cE = new THREE.Color(C.er)
    const tmp = new THREE.Color()
    const nNuc = V()
    const nCur = V()
    const [nsx, nsy, nsz] = NUC_SHELL.scale
    const a0 = ER_LAYERS[0].a0
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      const a = Math.atan2(z, x)
      const aw = ((a - a0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI // signed angle past the root
      const d = Math.hypot(x, z) - nucOuterR(a, y)
      const w =
        (1 - smoothstep(0.02, 0.36, d)) *
        (1 - smoothstep(0.2, 0.78, Math.max(0, aw))) *
        smoothstep(-0.35, -0.18, aw)
      tmp.copy(cE).lerp(cN, w)
      col[i * 3] = tmp.r
      col[i * 3 + 1] = tmp.g
      col[i * 3 + 2] = tmp.b
      // Transfer outward nuclear normal gently across the root saddle so specular & diffuse flow continuously.
      const wn =
        (1 - smoothstep(0.01, 0.22, d)) *
        (1 - smoothstep(0.14, 0.62, Math.max(0, aw))) *
        smoothstep(-0.35, -0.18, aw)
      if (wn > 0.005) {
        nNuc.set(x / (nsx * nsx), y / (nsy * nsy), z / (nsz * nsz)).normalize()
        nCur.fromBufferAttribute(nor, i)
        if (nCur.dot(nNuc) > -0.25) {
          nCur.lerp(nNuc, wn * 0.84).normalize()
          nor.setXYZ(i, nCur.x, nCur.y, nCur.z)
        }
      }
    }
    nor.needsUpdate = true
    er.setAttribute("color", new THREE.BufferAttribute(col, 3))
    applyTriplanarUVs(er, 0.9)
  }
  const A = V()
  const B = V()

  // ---- fixed obstacles: nucleus, ER (+ its ribosomes), Golgi, centrosome, featured ribosome, message path
  add("nucleus", N, N, 1.53)
  for (let i = 0; i <= 130; i++) {
    const u = i / 130
    erMid(u, 0.04, A).add(N)
    erMid(u, 0.96, B).add(N)
    add("er", A, B, ER_T * 1.45 + 0.09)
  }
  const golgi = buildGolgi()
  const golgiCenter = golgi.geo
    .boundingSphere!.center.clone()
    .multiplyScalar(GOLGI_SCALE)
    .applyQuaternion(G_QUAT)
    .add(G)
  add("golgi", golgiCenter, golgiCenter, golgi.geo.boundingSphere!.radius * GOLGI_SCALE)
  add("centrosome", CENT, CENT, 0.28)
  // Explicit centriole barrels so growing microtubules nucleate from the PCM halo and steer cleanly around both centrioles.
  add("centriole", CENT.clone().add(V(0, -0.15, 0)), CENT.clone().add(V(0, 0.15, 0)), 0.12)
  add(
    "centriole",
    CENT.clone().add(V(0.12, 0.06, 0.04)),
    CENT.clone().add(V(0.42, 0.06, 0.04)),
    0.13
  )
  add("featured", F, F, 0.3)

  // ---- nucleus: pore sites (the message's source pore first), then one continuous envelope opened at every pore
  const r = rng(42)
  const poreDirs: V3[] = []
  // Deterministic source pore for the message: on the side facing the featured ribosome, just outside
  // the nuclear cutaway (≥ 0.3 rad from its lip) and facing the default camera.
  poreDirs.push(
    V(
      Math.cos(MSG_PORE.th) * Math.sin(MSG_PORE.phi),
      Math.cos(MSG_PORE.phi),
      Math.sin(MSG_PORE.th) * Math.sin(MSG_PORE.phi)
    )
  )
  const msgPore = 0
  // The pore label points at the same pore the message leaves through.
  const porePick = msgPore
  const pt0 = NUC_SHELL.gapStart! + NUC_SHELL.gapLength! + 0.2
  const span = Math.PI * 2 - NUC_SHELL.gapLength! - 0.4
  for (let attempts = 0; poreDirs.length < PORE_COUNT && attempts < 4000; attempts++) {
    const th = pt0 + r() * span
    const phi = Math.acos(THREE.MathUtils.clamp(1 - 2 * r(), -0.88, 0.88))
    const d = V(Math.cos(th) * Math.sin(phi), Math.cos(phi), Math.sin(th) * Math.sin(phi))
    // No pore where the rough ER joins the outer membrane.
    const thw = ((th % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
    if (thw > 1.62 && thw < 2.2 && Math.abs(d.y * 1.38) < 0.66) continue
    if (poreDirs.some((q) => q.dot(d) > Math.cos(0.42))) continue
    poreDirs.push(d)
  }
  const env = buildEnvelope(NUC_SHELL, NUC_IN, poreDirs, {
    outer: C.nucleus,
    inner: "#3F5F78",
    rim: "#A9C2D3",
    lip: "#A7C3D4",
  })
  const nucleus = env.geo
  const nucParts = { shellTris: env.shellTris }
  const pores = env.frames.map((f) => f.o.clone())
  const H0 = env.frames.reduce((s, f) => s + f.H, 0) / Math.max(1, env.frames.length)
  const Ravg = env.frames.reduce((s, f) => s + f.o.length(), 0) / Math.max(1, env.frames.length)
  const channelR = env.dims.aCh * Ravg
  const poreScaffold = poreScaffoldGeometry(H0, channelR)
  const poreMatrices = env.frames.map((f) =>
    new THREE.Matrix4()
      .makeBasis(f.t, f.b, f.n)
      .setPosition(f.o)
      .multiply(new THREE.Matrix4().makeScale(1, 1, f.H / H0))
  )

  // ---- illustrative message: starts inside the source pore's channel, emerges along the pore axis,
  // then arcs out over the nuclear cutaway to the featured ribosome.
  const src = env.frames[msgPore]
  const pO = src.o.clone().add(N)
  const toF = F.clone().sub(pO)
  const side = toF.clone().addScaledVector(src.n, -toF.dot(src.n)).normalize()
  const curve = new THREE.CatmullRomCurve3(
    [
      pO.clone().addScaledVector(src.n, -src.H * 0.6),
      pO.clone().addScaledVector(src.n, 0.14),
      pO
        .clone()
        .addScaledVector(src.n, 0.42)
        .addScaledVector(side, 0.32)
        .add(V(0, 0.12, 0)),
      pO
        .clone()
        .lerp(F, 0.62)
        .addScaledVector(src.n, 0.3)
        .add(V(0, 0.22, 0.1)),
      F.clone().add(V(-0.16, 0.12, 0.05)),
    ],
    false,
    "centripetal"
  )
  for (let i = 0; i < 16; i++)
    add("thread", curve.getPointAt(i / 16), curve.getPointAt((i + 1) / 16), 0.05)
  // Thin where it threads the pore channel, full width once out in the cytoplasm. Uncapped: same
  // ring/index layout as a TubeGeometry, so the growth draw range is unchanged.
  const thread = sweep(
    curve,
    (t) => MSG_R * (0.42 + 0.58 * smoothstep(0, 0.07, t)),
    TSEG,
    TRAD,
    false
  )

  // ---- mitochondria: resolve positions with the full movement envelope (DRIFT) as clearance
  const mitoP = MITO.map((mi) => V(...mi.p))
  const mitoAx = MITO.map((mi) => V(0, 1, 0).applyEuler(new THREE.Euler(...mi.r)))
  const cp = V()
  const push = V()
  const S = V()
  const Ai = V()
  const Bi = V()
  const Aj = V()
  const Bj = V()
  for (let it = 0; it < 80; it++) {
    let moved = false
    mitoP.forEach((p, i) => {
      const ends = () => {
        Ai.copy(p).addScaledVector(mitoAx[i], -MITO_HL)
        Bi.copy(p).addScaledVector(mitoAx[i], MITO_HL)
      }
      const shift = (v: V3) => {
        p.add(v)
        ends()
        moved = true
      }
      ends()
      for (const o of obstacles) {
        for (let s = 0; s <= 4; s++) {
          S.lerpVectors(o.a, o.b, s / 4)
          closestOnSeg(S, Ai, Bi, cp)
          const d = cp.distanceTo(S)
          const need = o.r + MITO_R + DRIFT
          if (d < need) {
            push.subVectors(cp, S)
            if (push.lengthSq() < 1e-9) push.set(0, 1, 0)
            shift(push.setLength(need - d))
          }
          if (o.a.equals(o.b)) break
        }
      }
      mitoP.forEach((q, j) => {
        if (j === i) return
        Aj.copy(q).addScaledVector(mitoAx[j], -MITO_HL)
        Bj.copy(q).addScaledVector(mitoAx[j], MITO_HL)
        for (let s = 0; s <= 4; s++) {
          S.lerpVectors(Aj, Bj, s / 4)
          closestOnSeg(S, Ai, Bi, cp)
          const d = cp.distanceTo(S)
          const need = 2 * MITO_R + 2 * DRIFT
          if (d < need) {
            push.subVectors(cp, S)
            if (push.lengthSq() < 1e-9) push.set(1, 0, 0)
            shift(push.setLength((need - d) * 0.5))
          }
        }
      })
      for (let s = 0; s <= 4; s++) {
        S.lerpVectors(Ai, Bi, s / 4)
        const room = memRoom(S)
        const need = MITO_R + DRIFT
        if (room < need) shift(push.copy(S).setLength(-(need - room)))
      }
    })
    if (!moved) break
  }
  // Validation of the final placement (worst case over the movement envelope).
  const mitoRows = mitoP.map((p, i) => {
    Ai.copy(p).addScaledVector(mitoAx[i], -MITO_HL)
    Bi.copy(p).addScaledVector(mitoAx[i], MITO_HL)
    let worst = Infinity
    let against = "-"
    for (const o of obstacles) {
      for (let s = 0; s <= 8; s++) {
        S.lerpVectors(o.a, o.b, s / 8)
        const d = S.distanceTo(closestOnSeg(S, Ai, Bi, cp)) - o.r - MITO_R - DRIFT
        if (d < worst) {
          worst = d
          against = o.kind
        }
        if (o.a.equals(o.b)) break
      }
    }
    let mem = Infinity
    for (let s = 0; s <= 8; s++)
      mem = Math.min(mem, memRoom(S.lerpVectors(Ai, Bi, s / 8)) - MITO_R - DRIFT)
    return {
      mito: i,
      minClearance: +worst.toFixed(3),
      nearest: against,
      membraneClearance: +mem.toFixed(3),
    }
  })
  mitoP.forEach((p, i) => {
    add(
      "mito",
      p.clone().addScaledVector(mitoAx[i], -MITO_HL),
      p.clone().addScaledVector(mitoAx[i], MITO_HL),
      MITO_R + DRIFT * 0.6
    )
  })
  const mito = MITO.map((_, i) => {
    const o = mitoOptions(i)
    // Warm roasted amber-sienna matrix boundary graduating to luminous apricot-terracotta cristae crests.
    const inner = mitoInnerMembrane(o, MITO_INNER_K, i + 1, { wall: "#9E6A52", crista: "#F0A478" })
    return {
      outer: shellGeometry(o, 1),
      outerIn: shellGeometry(o, MITO_OUTER_IN, true),
      rim: shellRimGeometry(o, MITO_OUTER_IN, 4),
      inner: inner.geo,
      planes: inner.planes,
    }
  })

  const nucleolus = blobGeometry({
    detail: 6,
    scale: [0.46, 0.4, 0.43],
    amp: 0.14,
    freq: 2.6,
    seed: 8,
  })

  // Chromatin: closed continuous chromosome-territory loops (no floating blunt dead-end tips) with
  // coiled fibre modulation and biological euchromatin (luminous sea-glass turquoise in open interior)
  // → heterochromatin (deeper cerulean-teal near the nuclear lamina and perinucleolar zone) colouring.
  const cEu = new THREE.Color("#92E3DD")
  const cHet = new THREE.Color("#458CA2")
  const nucCtr = V(-0.15, 0.12, -0.15)
  const chromatin: THREE.BufferGeometry[] = []
  for (let k = 0; k < 7; k++) {
    const pts: V3[] = []
    let p = V(r() - 0.5, r() - 0.5, r() - 0.5)
      .normalize()
      .multiplyScalar(0.68 + r() * 0.34)
    const d = V(r() - 0.5, r() - 0.5, r() - 0.5).normalize()
    for (let i = 0; i < 34; i++) {
      pts.push(p.clone())
      d.add(V(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.85)).normalize()
      p = p.clone().addScaledVector(d, 0.16)
      // Steer gently around the nucleolus core so strands drape around it rather than impaling it.
      const toNuc = p.clone().sub(nucCtr)
      if (toNuc.length() < 0.5) {
        toNuc.setLength(0.5)
        p.copy(nucCtr).add(toNuc)
        d.addScaledVector(toNuc.normalize(), 0.7).normalize()
      }
      if (p.length() > 1.07) {
        d.addScaledVector(p.clone().normalize(), -1.25).normalize()
        p.setLength(1.07)
      }
    }
    const chCurve = new THREE.CatmullRomCurve3(pts, true, "centripetal")
    const tmpP = V()
    chromatin.push(
      sweep(
        chCurve,
        (t) => 0.025 * (0.86 + 0.18 * Math.sin(t * 76 + k * 1.9)),
        170,
        6,
        false,
        (t, out) => {
          chCurve.getPointAt(t, tmpP)
          const rLam = smoothstep(0.76, 1.07, tmpP.length())
          const rNuc = 1 - smoothstep(0.46, 0.68, tmpP.distanceTo(nucCtr))
          const het = Math.max(rLam, rNuc * 0.75)
          out.copy(cEu).lerp(cHet, het)
        }
      )
    )
  }

  // ---- smooth ER: a lush, coral-like anastomosing network of plump undulating tubules, rounded
  // 3-way Y-junction swellings, arched loops, and bulbous terminal lobes emerging via softly flared
  // stalks directly from the outer rough-ER cisterna's free margin and sweeping organically around
  // the back-left of the stack. Explicit minimum non-adjacent gap (`SER_MIN_GAP > 2·SER_R + 2·k`)
  // keeps SDF junctions organic and completely free of thin-web pinching artifacts.
  const rs = rng(97)
  const serPaths: { pts: V3[]; r0: number; r1?: number; flare?: boolean; bulbous?: boolean }[] = []
  const toW = (p: V3) => p.clone().add(N)
  /** Plump biological smooth-ER tubule caliber (~1.28× rough-ER half-thickness) with rounded coral tips. */
  const SER_R = ER_T * 1.28
  const SER_TIP_R = ER_T * 1.32
  /** Minimum clearance between non-joined tubule centerlines (> 2·SER_R + k prevents thin-web pinching). */
  const SER_MIN_GAP = 0.152
  let serMaxR = 0
  const serSegClear = (pts: V3[], minGap = SER_MIN_GAP) => {
    const curve = new THREE.CatmullRomCurve3(pts, false, "centripetal")
    const endA = pts[0]
    const endB = pts[pts.length - 1]
    const q = V()
    for (let s = 1; s <= 6; s++) {
      curve.getPointAt(s / 7, q)
      if (q.distanceTo(endA) < 0.105 || q.distanceTo(endB) < 0.105) continue
      for (const existing of serPaths) {
        const ex = existing.pts
        for (let i = 0; i < ex.length - 1; i++) {
          // Allow joining smoothly at shared junction endpoints.
          if (
            ex[i].distanceTo(endA) < 0.07 ||
            ex[i + 1].distanceTo(endA) < 0.07 ||
            ex[i].distanceTo(endB) < 0.07 ||
            ex[i + 1].distanceTo(endB) < 0.07
          ) {
            continue
          }
          if (segDist(q, ex[i], ex[i + 1]) < minGap) return false
        }
      }
    }
    return true
  }
  const addPath = (
    pts: V3[],
    r0: number,
    r1 = r0,
    obstacle = true,
    flare = false,
    bulbous = false
  ) => {
    serMaxR = Math.max(serMaxR, r0, r1)
    serPaths.push({ pts, r0, r1, flare, bulbous })
    if (obstacle)
      for (let i = 0; i < pts.length - 1; i++)
        add("ser", toW(pts[i]), toW(pts[i + 1]), Math.max(r0, r1) * 1.18)
  }
  const T = V()
  const uAt = (layer: number, a: number) => {
    let best = 0
    let bd = Infinity
    for (let i = 0; i <= 2000; i++) {
      const e = erPath(i / 2000)
      if (e.layer !== layer) continue
      const dd = Math.abs(e.a - a)
      if (dd < bd) {
        bd = dd
        best = i / 2000
      }
    }
    return best
  }
  /**
   * Point on the billowing organic manifold outside the outermost rough-ER cisterna, clearing its
   * docked ribosomes while allowing graceful 3D radial undulation (`extra`) so tubules weave like coral.
   */
  const HUG = ER_T * 1.3 + 0.095 + SER_R + 0.04
  const HUG_LO = 1.98
  const HUG_HI = 4.74
  const YAX = V(0, 1, 0)
  const hug = (a: number, v: number, extra = 0) => {
    const ac = THREE.MathUtils.clamp(a, HUG_LO, HUG_HI)
    const p = erMid(uAt(3, ac), v, V())
    let pull = 0
    if (a !== ac) {
      p.applyAxisAngle(YAX, -(a - ac))
      if (a < HUG_LO) pull = 0.1 * smoothstep(0, 0.14, HUG_LO - a)
    }
    return p.addScaledVector(V(p.x, 0, p.z).normalize(), HUG + extra - pull)
  }
  const okPt = (p: V3, rr: number) =>
    contained(toW(p), rr + 0.025) && clearance(toW(p), ["er", "ser"]) > rr + 0.035
  const okSeg = (a: V3, b: V3, rr: number) => segClear(toW(a), toW(b), rr, ["er", "ser"], 0)

  // Roots embedded slightly inside the rough-ER free margin for continuous colour & membrane transitions.
  const uRim = 1 - 0.04 / ER_Q
  const roots: V3[] = []
  for (let i = 0; i <= 8; i++) roots.push(erMid(uRim, 0.1 + (0.8 * i) / 8, V()))

  // Spacious staggered hexagonal degree-3 nodes (10 cols × 3 rows): alternating vertical waves and
  // radial billowing turn rows into plush ~120° coral-like polygons without parallel pipe crowding.
  const A0 = 1.88
  const A1 = 4.62
  const COLS = 10
  const ROWS = 3
  const nodes: ({ p: V3; a: number; v: number; ex: number } | null)[][] = []
  for (let c = 0; c < COLS; c++) {
    const col: ({ p: V3; a: number; v: number; ex: number } | null)[] = []
    for (let rI = 0; rI < ROWS; rI++) {
      const a = A0 + ((A1 - A0) * (c + 0.35 + (rs() - 0.5) * 0.22)) / COLS
      const vWave = (c + rI) % 2 === 0 ? -0.105 : 0.105
      const v = THREE.MathUtils.clamp(
        0.15 + (0.7 * rI) / (ROWS - 1) + vWave + (rs() - 0.5) * 0.055,
        0.06,
        0.94
      )
      // Gentle outward coral billowing strongest toward the front-left cytoplasmic bay while staying clear around the back.
      const frontBloom = 0.055 * (1 - c / (COLS - 1))
      const ex = frontBloom + (rs() - 0.5) * 0.11 + 0.05 * Math.sin(c * 1.25 + rI * 2.0)
      const p = hug(a, v, ex)
      col.push(okPt(p, SER_R) ? { p, a, v, ex } : null)
    }
    nodes.push(col)
  }
  let serEdges = 0
  let serNodes = 0
  const linked = new Set<string>()
  const deg = new Map<string, number>()
  const bumpDeg = (k: string) => deg.set(k, (deg.get(k) ?? 0) + 1)
  const link = (c0: number, r0: number, c1: number, r1: number) => {
    const n0 = nodes[c0]?.[r0]
    const n1 = nodes[c1]?.[r1]
    if (!n0 || !n1) return
    const bowV = (rs() - 0.5) * 0.09
    const bowA = (rs() - 0.5) * 0.055
    const bowEx = (rs() - 0.5) * 0.09 + 0.03
    const m1 = hug(
      THREE.MathUtils.lerp(n0.a, n1.a, 0.34) + bowA,
      THREE.MathUtils.lerp(n0.v, n1.v, 0.34) + bowV,
      THREE.MathUtils.lerp(n0.ex, n1.ex, 0.34) + bowEx
    )
    const m2 = hug(
      THREE.MathUtils.lerp(n0.a, n1.a, 0.66) - bowA * 0.6,
      THREE.MathUtils.lerp(n0.v, n1.v, 0.66) + bowV * 0.6,
      THREE.MathUtils.lerp(n0.ex, n1.ex, 0.66) + bowEx * 0.4
    )
    const pts = [n0.p.clone(), m1, m2, n1.p.clone()]
    if (
      !okSeg(n0.p, m1, SER_R) ||
      !okSeg(m1, m2, SER_R) ||
      !okSeg(m2, n1.p, SER_R) ||
      !serSegClear(pts)
    )
      return
    const rad = SER_R * (0.94 + rs() * 0.16)
    addPath(pts, rad, rad * (0.94 + rs() * 0.14))
    linked.add(`${c0},${r0}`)
    linked.add(`${c1},${r1}`)
    bumpDeg(`${c0},${r0}`)
    bumpDeg(`${c1},${r1}`)
    serEdges++
  }
  for (let c = 0; c < COLS; c++) {
    const fade = 1 - 0.14 * (c / (COLS - 1))
    for (let rI = 0; rI < ROWS; rI++) {
      // Undulating coral-like honeycomb zigzags + alternating cross-links → plush 3-way loops.
      if (c < COLS - 1 && rs() < 0.92 * fade) link(c, rI, c + 1, rI)
      if (rI < ROWS - 1 && (c + rI) % 2 === 1 && rs() < 0.9 * fade) link(c, rI, c, rI + 1)
    }
  }
  serNodes = linked.size

  // Direct broadly flared sheet-to-tubule transitions: all 3 rows emerge organically out of the
  // outer rough-ER free margin in sweeping curves (no sharp 90° wire bends).
  let serHairpins = 0
  for (let rI = 0; rI < ROWS; rI++) {
    let best: { p: V3; v: number; key: string } | null = null
    let bd = Infinity
    const vRef = 0.16 + (0.68 * rI) / (ROWS - 1)
    const pRef = erMid(uRim, vRef, V())
    for (let c = 0; c < 4; c++) {
      const n = nodes[c]?.[rI]
      if (!n || !linked.has(`${c},${rI}`)) continue
      const dd = pRef.distanceTo(n.p)
      if (dd < bd) {
        bd = dd
        best = { p: n.p, v: n.v, key: `${c},${rI}` }
      }
    }
    if (!best) continue
    const vRoot = THREE.MathUtils.clamp(best.v, 0.14, 0.86)
    const p0 = erMid(uRim, vRoot, V())
    erMid(1, vRoot, T)
    const along = T.clone().sub(p0).normalize()
    const out = V(p0.x, 0, p0.z).normalize()
    const p1 = p0.clone().addScaledVector(along, 0.075).addScaledVector(out, 0.085)
    const p2 = p1.clone().lerp(best.p, 0.55).addScaledVector(out, 0.065)
    const pts = [p0, p1, p2, best.p.clone()]
    if (!okSeg(p1, p2, SER_R) || !okSeg(p2, best.p, SER_R) || !serSegClear(pts, SER_MIN_GAP * 0.55))
      continue
    addPath(pts, ER_T * 1.3, SER_R, true, true)
    bumpDeg(best.key)
    serHairpins++
  }

  // Plump coral-like bulbous terminal lobes & arched loops curling organically off top/bottom margins.
  const buds: { p: V3; r: number; neck: V3 }[] = []
  const BUD_R = ER_T * 1.18
  let serTips = 0
  for (let c = 0; c < COLS - 1 && serTips < 9; c++) {
    const rI = c % 2 === 0 ? 0 : ROWS - 1
    const n = nodes[c][rI]
    if (!n || !linked.has(`${c},${rI}`)) continue
    const sg = rI === 0 ? -1 : 1
    const aMid = n.a + (rs() - 0.5) * 0.16
    const aEnd = aMid + (rs() - 0.5) * 0.18
    const mid = hug(aMid, n.v + sg * 0.14, n.ex + 0.055)
    const end = hug(aEnd, n.v + sg * 0.27, n.ex + 0.095)
    const pts = [n.p.clone(), mid, end]
    if (
      !okPt(end, SER_TIP_R) ||
      !okSeg(n.p, mid, SER_TIP_R) ||
      !okSeg(mid, end, SER_TIP_R) ||
      !serSegClear(pts)
    )
      continue
    addPath(pts, SER_R, SER_TIP_R, true, false, true)
    bumpDeg(`${c},${rI}`)
    serTips++
    if (serTips % 2 === 0 && buds.length < 4) {
      const bc = hug(aEnd, n.v + sg * 0.36, n.ex + 0.11)
      if (okPt(bc, BUD_R)) {
        buds.push({ p: bc, r: BUD_R, neck: end.clone() })
        add("ser", toW(bc), toW(bc), BUD_R)
      }
    }
  }
  // Soft organic node pillows at every degree >= 2 junction so Y-branches read as plush coral swellings.
  const serJunctions: { p: V3; r: number }[] = []
  for (const [k, d] of deg) {
    if (d < 2) continue
    const [ci, ri] = k.split(",").map(Number)
    const n = nodes[ci]?.[ri]
    if (n) serJunctions.push({ p: n.p, r: SER_R * (d >= 3 ? 1.18 : 1.06) })
  }
  const ser = serNetwork(
    serPaths,
    0.018,
    0.044,
    buds,
    { roots, from: C.er, to: "#70BFC8", near: 0.05, far: 0.48 },
    serJunctions
  )
  const anchorNode =
    nodes[3]?.find((n) => n) ?? nodes[1]?.find((n) => n) ?? nodes[0]?.find((n) => n)
  const serAnchor = (anchorNode?.p ?? V(-1.2, 0, 2.2)).clone()

  // ---- vesicles: Golgi carriers (cis incoming, trans outgoing), ER → Golgi carriers, two near the surface
  const vesicles: { p: V3; s: number }[] = []
  const tryVesicle = (gen: () => V3, s: number, skip: string[] = [], tries = 40) => {
    for (let t = 0; t < tries; t++) {
      const p = gen()
      if (contained(p, s) && clearance(p, skip) > s + 0.04) {
        vesicles.push({ p, s })
        add("vesicle", p, p, s)
        return
      }
    }
  }
  const gW = (l: V3) => l.clone().multiplyScalar(GOLGI_SCALE).applyQuaternion(G_QUAT).add(G)
  const golgiBudsW = golgi.budCenters.map(gW)
  const clearOfGolgiBuds = (p: V3, s: number) =>
    golgiBudsW.every((b) => p.distanceTo(b) > s + 0.055 * GOLGI_SCALE + 0.07)
  for (const l of [...golgi.incoming, ...golgi.outgoing]) {
    tryVesicle(
      () => {
        const p = gW(l.clone().add(V((r() - 0.5) * 0.08, (r() - 0.5) * 0.05, (r() - 0.5) * 0.08)))
        return clearOfGolgiBuds(p, 0.1) ? p : V(99, 99, 99)
      },
      0.08 + r() * 0.018,
      ["golgi"]
    )
  }
  // Carriers gathered in the gap between the nucleus / ER and the cis face.
  const cisW = gW(V(0, -0.82, 0))
  const toNuc = N.clone().sub(cisW).normalize()
  for (let i = 0; i < 3; i++) {
    tryVesicle(() => {
      const p = cisW
        .clone()
        .addScaledVector(toNuc, 0.06 + i * 0.08)
        .add(V((r() - 0.5) * 0.42, (r() - 0.5) * 0.34, (r() - 0.5) * 0.42))
      return clearOfGolgiBuds(p, 0.08) ? p : V(99, 99, 99)
    }, 0.078)
  }
  for (const d of [
    [-0.55, 0.6, -0.58],
    [0.25, -0.72, -0.64],
  ]) {
    const v = V(d[0], d[1], d[2]).normalize()
    tryVesicle(() => {
      const k = 0.74 + r() * 0.06
      return V(v.x * MEM[0] * k, v.y * MEM[1] * k, v.z * MEM[2] * k)
    }, 0.11)
  }

  // ---- lysosomes: few, small and quiet
  const lysosomes: { p: V3; s: number }[] = []
  for (let lg = 0; lysosomes.length < 3 && lg < 4000; lg++) {
    // Larger than before (≈ vesicle-to-small-organelle range) so they read as their own class.
    const s = 0.1 + r() * 0.03
    const p = V((r() * 2 - 1) * MEM[0], (r() * 2 - 1) * MEM[1], (r() * 2 - 1) * MEM[2])
    if (!contained(p, s + 0.04) || clearance(p) < s + 0.12) continue
    lysosomes.push({ p, s })
    add("lysosome", p, p, s)
  }

  // ---- peroxisomes: oxidative organelles containing a dense crystalline urate-oxidase core (proteins
  // imported post-translationally from free cytosolic ribosomes — contrasting with the ER/Golgi pathway).
  const peroxisomes: { p: V3; s: number; rot: [number, number, number] }[] = []
  for (let pg = 0; peroxisomes.length < 3 && pg < 4000; pg++) {
    const s = 0.105 + r() * 0.02
    const p = V((r() * 2 - 1) * MEM[0], (r() * 2 - 1) * MEM[1], (r() * 2 - 1) * MEM[2])
    if (!contained(p, s + 0.28) || clearance(p) < s + 0.18) continue
    // Keep the lead peroxisome prominently framed in the cutaway interior (not tucked by the outer rim).
    if (
      peroxisomes.length === 0 &&
      (p.y < -0.6 || p.y > 1.3 || p.x > 1.8 || p.x < -1.2 || p.z < -2.2)
    )
      continue
    peroxisomes.push({ p, s, rot: [r() * Math.PI, r() * Math.PI, r() * Math.PI] })
    add("peroxisome", p, p, s)
  }

  // ---- ribosomes: bound ones sit on the cytosolic faces of the rough ER (with their attachment
  // normal), free ones in open cytoplasm. Scale is fixed here so placement accounts for extent.
  const ribos: V3[] = []
  const riboS: number[] = []
  const riboN: (V3 | null)[] = []
  const Pu = V()
  const Pv = V()
  const Nn = V()
  const riboFree = (p: V3) => ribos.every((q) => q.distanceTo(p) > 0.095)
  // Rough ER: rich, realistic ribosome studding — every cytosolic face gets a proportional quota,
  // with each ribosome's large subunit seated snugly onto the ER bilayer (Sec61 translocon docking).
  const RIBO_BOUND = 148
  const TURN_RHO = (ER_LAYERS[1].R - ER_LAYERS[0].R) / 2
  const faceArea = ER_LAYERS.map((L) => Math.abs(L.a1 - L.a0) * L.R * L.H * 2)
  const turnArea = ER_LAYERS.slice(0, -1).map(
    (L, k) => Math.PI * TURN_RHO * ((L.H + ER_LAYERS[k + 1].H) / 2) * 1.5
  )
  const areaSum = [...faceArea, ...turnArea].reduce((s, x) => s + x, 0)
  const quota = faceArea.map((x) => Math.round((RIBO_BOUND * x) / areaSum / 2))
  const turnQuota = turnArea.map((x) => Math.max(3, Math.round((RIBO_BOUND * x) / areaSum)))
  const faceCount = ER_LAYERS.map(() => [0, 0])
  const turnCount = turnArea.map(() => 0)
  const Pa = V()
  const Pb = V()
  // Even spacing along the bands: best-candidate sampling — each ribosome goes to whichever of ~20 valid
  // candidate spots is farthest from the ribosomes already on the same side of the sheet.
  const nBefore = ribos.length
  type RiboCand = {
    q: V3
    s: number
    n: V3
    turn: boolean
    tk: number
    layer: number
    side: number
  }
  const riboCandidate = (strict: boolean): RiboCand | null => {
    const u = r()
    const e = erPath(u)
    if (e.s < ER_ATTACH + 0.1 || ER_LEN - e.s < ER_TAPER) return null
    const turn = e.layer < 0
    const layer = e.layer
    let tk = -1
    if (turn) {
      let bd = Infinity
      for (let k = 0; k < ER_LAYERS.length - 1; k++) {
        const dd = Math.abs(e.a - ER_LAYERS[k].a1)
        if (dd < bd) {
          bd = dd
          tk = k
        }
      }
      if (strict && turnCount[tk] >= turnQuota[tk]) return null
    } else {
      if (e.s - e.s0 < 0.085 || e.s1 - e.s < 0.085) return null
      // Cisterna 0's inner face sits right against the nuclear envelope; its quota lives on the outer cytosolic face.
      const maxOuter = layer === 0 ? quota[layer] : quota[layer]
      const maxInner = layer === 0 ? 0 : quota[layer]
      if (strict && faceCount[layer][0] >= maxOuter && faceCount[layer][1] >= maxInner) return null
    }
    const v = 0.12 + r() * 0.76
    erMid(u, v, P)
    erMid(Math.min(1, u + 0.0015), v, Pu).sub(P)
    erMid(u, v + 0.004, Pv).sub(P)
    Nn.crossVectors(Pu, Pv).normalize()
    let faceSide = 0
    if (turn) {
      // Convex (outer) side of the fold: opposite the path's curvature vector.
      const dq = 0.05 / ER_Q
      erMid(u - dq, v, Pa)
      erMid(u + dq, v, Pb)
      const cx = Pa.x + Pb.x - 2 * P.x
      const cz = Pa.z + Pb.z - 2 * P.z
      if (Nn.x * cx + Nn.z * cz > 0) Nn.negate()
    } else {
      if (Nn.x * P.x + Nn.z * P.z < 0) Nn.negate() // Nn now points outwards (away from the nucleus)
      const fc = faceCount[layer]
      if (layer === 0) {
        faceSide = 0
      } else {
        // The side lagging behind its quota is placed first.
        faceSide = !strict
          ? fc[0] <= fc[1]
            ? 0
            : 1
          : fc[0] >= quota[layer]
            ? 1
            : fc[1] >= quota[layer]
              ? 0
              : fc[0] <= fc[1]
                ? 0
                : 1
        if (faceSide === 1) Nn.negate()
      }
    }
    const s = 0.038 + r() * 0.008
    const n = Nn.clone()
    // Seat the large subunit (extent +0.94s toward the membrane) snugly into the cytosolic ER leaflet
    // so bound ribosomes physically dock on the rough ER rather than hovering above it.
    const q = P.clone()
      .addScaledVector(n, ER_T * erProfile(u, v) + s * 0.54)
      .add(N)
    const rq = Math.hypot(q.x - N.x, q.z - N.z)
    // Account for ER radial waviness (±0.03) + large-subunit protrusion so bound ribosomes never crowd adjacent cisternae.
    if (
      !turn &&
      ER_LAYERS.some((L, j) => j !== layer && Math.abs(rq - L.R) < ER_T * 1.55 + s * 1.65 + 0.035)
    )
      return null
    if (q.distanceTo(N) < 1.49 + s) return null
    // Generous clearance against vesicles (accounting for ribosome extent + vesicle drift) so bound
    // ribosomes never poke into nearby cis-Golgi carriers.
    if (!riboFree(q) || clearance(q, ["er"]) < s * 1.45 + 0.06) return null
    return { q, s, n, turn, tk, layer, side: faceSide }
  }
  const sideGap = (c: RiboCand) => {
    let d = Infinity
    for (let i = nBefore; i < ribos.length; i++) {
      const ni = riboN[i]
      if (ni && ni.dot(c.n) > 0.3) d = Math.min(d, ribos[i].distanceTo(c.q))
    }
    return d
  }
  let strictQuota = true
  while (ribos.length - nBefore < RIBO_BOUND) {
    let best: RiboCand | null = null
    let bestGap = -1
    for (let tries = 0, valid = 0; tries < 4000 && valid < 20; tries++) {
      const c = riboCandidate(strictQuota)
      if (!c) continue
      valid++
      const gap = sideGap(c)
      if (gap > bestGap) {
        bestGap = gap
        best = c
      }
    }
    if (!best) {
      // Quotas exhausted by rounding: fill the remainder anywhere on the sheet.
      if (strictQuota) {
        strictQuota = false
        continue
      }
      break
    }
    ribos.push(best.q)
    riboS.push(best.s)
    riboN.push(best.n)
    if (best.turn) turnCount[best.tk]++
    else faceCount[best.layer][best.side]++
  }
  const nBound = ribos.length
  // Free ribosomes (35): best-candidate sampling — each one goes to the open-cytoplasm spot farthest from
  // those already placed, kept away from the membrane and the Golgi, so they spread evenly.
  const golgiKeep = golgi.geo.boundingSphere!.radius * GOLGI_SCALE + 0.42
  for (let k = 0; k < 35; k++) {
    let best: V3 | null = null
    let bestD = -1
    let bestS = 0
    for (let c = 0, valid = 0; c < 6000 && valid < 30; c++) {
      const p = V((r() * 2 - 1) * MEM[0], (r() * 2 - 1) * MEM[1], (r() * 2 - 1) * MEM[2])
      const s = 0.036 + r() * 0.008
      if (memFrac(p) > 0.8 || !contained(p, s * 1.2)) continue
      if (
        clearance(p) < 0.14 ||
        p.distanceTo(golgiCenter) < golgiKeep ||
        !golgiBudsW.every((b) => p.distanceTo(b) > s * 2.5 + 0.24) ||
        !riboFree(p)
      ) {
        continue
      }
      valid++
      let d = Infinity
      for (let i = nBound; i < ribos.length; i++) d = Math.min(d, ribos[i].distanceTo(p))
      if (d > bestD) {
        bestD = d
        best = p
        bestS = s
      }
    }
    if (!best) break
    ribos.push(best)
    riboS.push(bestS)
    riboN.push(null)
  }

  // ---- cytoskeleton (toggle, built lazily on first activation so default startup pays 0 ms).
  // Microtubules radiate from the pericentriolar cloud around the centrosome, steer smoothly around
  // organelles, and bend to hug beneath the plasma membrane; cortical actin microfilaments form a
  // finer sub-membrane mesh. Neither enters the cutaway wedge.
  const buildCytoskeleton = () => {
    const rx = rng(131)
    const toN = N.clone().sub(CENT).normalize()
    const shellAt = (dir: V3, room: number) => {
      let lo = 0
      let hi = 1.1
      const q = V()
      for (let k = 0; k < 22; k++) {
        const m = (lo + hi) / 2
        q.set(dir.x * MEM[0] * m, dir.y * MEM[1] * m, dir.z * MEM[2] * m)
        if (memRoom(q) > room) lo = m
        else hi = m
      }
      return V(dir.x * MEM[0] * lo, dir.y * MEM[1] * lo, dir.z * MEM[2] * lo)
    }
    const dirOf = (p: V3) => V(p.x / MEM[0], p.y / MEM[1], p.z / MEM[2]).normalize()
    const freeAt = (p: V3, rr: number, skip: string[] = []) => clearance(p, skip) > rr + 0.03
    const MT_ROOM = 0.13
    const ACTIN_ROOM = 0.065
    const PCM_R = 0.21
    const SKIP_C = ["centrosome"]
    const gtmp = V()
    const probe = V()
    const gradC = (p: V3) => {
      const e = 0.03
      const c0 = clearance(p, SKIP_C)
      gtmp.set(
        clearance(probe.set(p.x + e, p.y, p.z), SKIP_C) - c0,
        clearance(probe.set(p.x, p.y + e, p.z), SKIP_C) - c0,
        clearance(probe.set(p.x, p.y, p.z + e), SKIP_C) - c0
      )
      return gtmp.lengthSq() > 1e-12 ? gtmp.normalize() : gtmp
    }
    const growMt = (d0: V3, room: number, hugSteps: number): V3[] | null => {
      const dir = d0.clone()
      // Nucleate on the pericentriolar material (γ-TuRC) outer shell so microtubules never pierce either centriole.
      const start = CENT.clone().addScaledVector(d0, PCM_R)
      if (clearance(start, SKIP_C) < 0.025) return null
      const run: V3[] = []
      let p = start.clone()
      for (let s = 0; s < 170; s++) {
        if (memRoom(p) < room + 0.06) break
        const c = clearance(p, SKIP_C)
        if (c < 0.015) return null
        if (c < 0.32) dir.addScaledVector(gradC(p), 0.3 * (1 - c / 0.32)).normalize()
        else dir.lerp(d0, 0.03).normalize()
        p = p.clone().addScaledVector(dir, 0.045)
        run.push(p)
      }
      if (run.length < 10) return null
      const end = run[run.length - 1]
      if (inCutWedge(end) || memFrac(end) < 0.6) return null
      const nrm = V(end.x / MEM[0] ** 2, end.y / MEM[1] ** 2, end.z / MEM[2] ** 2).normalize()
      const tan = dir.clone().addScaledVector(nrm, -dir.dot(nrm))
      if (tan.lengthSq() < 1e-3) tan.copy(V(0, 1, 0).cross(nrm))
      tan.normalize()
      const hugPts: V3[] = []
      let h = end.clone()
      for (let s = 0; s < hugSteps; s++) {
        const q = shellAt(dirOf(h.clone().addScaledVector(tan, 0.28)), room)
        if (inCutWedge(q) || !freeAt(q, 0.008)) break
        tan.copy(q).sub(h).normalize()
        h = q
        hugPts.push(q)
      }
      if (hugPts.length < 3) return null
      const pts = [start]
      for (let k = 3; k < run.length - 3; k += 4) pts.push(run[k])
      pts.push(...hugPts)
      return pts
    }
    const mts: THREE.BufferGeometry[] = []
    const NDIR = 96
    const ga = Math.PI * (3 - Math.sqrt(5))
    const jit = rx() * Math.PI * 2
    for (let i = 0; i < NDIR && mts.length < 26; i++) {
      const y = 1 - (2 * (i + 0.5)) / NDIR
      const rr = Math.sqrt(1 - y * y)
      const d = V(Math.cos(i * ga + jit) * rr, y, Math.sin(i * ga + jit) * rr)
      if (d.dot(toN) > 0.2) continue
      const pts = growMt(d, MT_ROOM, 9)
      if (!pts) continue
      // Golden-ratio stagger so microtubules burst organically outward from the centrosome MTOC.
      const delay = ((mts.length * 0.6180339) % 1) * 0.85
      mts.push(
        sweep(
          new THREE.CatmullRomCurve3(pts),
          (t) => 0.0075 * (0.45 + 0.55 * smoothstep(0, 0.07, t)),
          pts.length * 10,
          6,
          true,
          undefined,
          delay
        )
      )
    }
    // Cortical actin microfilaments: fine mesh of smooth arcs hugging immediately beneath the plasma membrane.
    // Oriented from the centrosome-facing end outward so cortical actin weaves into place behind arriving microtubules.
    const actinDelay = (pts: V3[]) => {
      if (pts[0].distanceToSquared(CENT) > pts[pts.length - 1].distanceToSquared(CENT))
        pts.reverse()
      return THREE.MathUtils.clamp((pts[0].distanceTo(CENT) - 1.1) / 5.4, 0, 1)
    }
    const afs: THREE.BufferGeometry[] = []
    for (let tries = 0; tries < 280 && afs.length < 26; tries++) {
      const a = V(rx() - 0.5, rx() - 0.5, rx() - 0.5).normalize()
      const axis = V(rx() - 0.5, rx() - 0.5, rx() - 0.5)
        .cross(a)
        .normalize()
      const span = 0.7 + rx() * 0.5
      const pts: V3[] = []
      for (let k = 0; k <= 14; k++) {
        const dd = a.clone().applyAxisAngle(axis, (span * k) / 14)
        const q = shellAt(dd, ACTIN_ROOM)
        if (inCutWedge(q) || !freeAt(q, 0.005)) break
        pts.push(q)
      }
      if (pts.length < 6) continue
      afs.push(tube(pts, 0.0045, pts.length * 6, 4, actinDelay(pts)))
    }
    // Translucent-only front-wedge cortical actin patch: completes the 360° sub-membrane mesh without entering Cutaway.
    const afsWedge: THREE.BufferGeometry[] = []
    for (let tries = 0; tries < 200 && afsWedge.length < 11; tries++) {
      const th = (MEM_SHELL.gapStart ?? 0) + rx() * (MEM_SHELL.gapLength ?? Math.PI / 2)
      const phi = 0.25 + rx() * (Math.PI - 0.5)
      const a = V(
        Math.cos(th) * Math.sin(phi),
        Math.cos(phi),
        Math.sin(th) * Math.sin(phi)
      ).normalize()
      const axis = V(rx() - 0.5, rx() - 0.5, rx() - 0.5)
        .cross(a)
        .normalize()
      const span = 0.55 + rx() * 0.45
      const pts: V3[] = []
      for (let k = -6; k <= 6; k++) {
        const dd = a.clone().applyAxisAngle(axis, (span * k) / 12)
        const q = shellAt(dd, ACTIN_ROOM)
        if (!inCutWedge(q) || !freeAt(q, 0.005)) continue
        pts.push(q)
      }
      if (pts.length < 5) continue
      afsWedge.push(tube(pts, 0.0045, pts.length * 6, 4, actinDelay(pts)))
    }
    return {
      microtubules: mts.length ? mergeAndDispose(mts) : new THREE.BufferGeometry(),
      microfilaments: afs.length ? mergeAndDispose(afs) : new THREE.BufferGeometry(),
      microfilamentsWedge: afsWedge.length ? mergeAndDispose(afsWedge) : new THREE.BufferGeometry(),
      pcm: blobGeometry({ detail: 4, scale: [PCM_R, PCM_R, PCM_R], amp: 0.1, freq: 2.4, seed: 91 }),
    }
  }

  // Centrioles: a pair of short cylinders of nine microtubule triplets, at right angles.
  const triplets: THREE.BufferGeometry[] = []
  for (let i = 0; i < 9; i++) {
    const th = (i / 9) * Math.PI * 2
    for (let j = 0; j < 3; j++) {
      const rr = 0.062 + j * 0.016
      const a = th + j * 0.22
      triplets.push(
        new THREE.CylinderGeometry(0.011, 0.011, 0.3, 8).translate(
          rr * Math.cos(a),
          0,
          rr * Math.sin(a)
        )
      )
    }
  }
  const centriole = mergeAndDispose(triplets)

  // Ribosome: two subunits (large over small) with cavity shading. +y (large subunit) docks snugly onto the ER.
  const riboGeo = mergeAndDispose([
    blobGeometry({
      detail: 3,
      scale: [1, 0.72, 0.92],
      amp: 0.14,
      freq: 2.5,
      seed: 71,
      cavity: 1.7,
    }).translate(0, 0.24, 0),
    blobGeometry({
      detail: 3,
      scale: [0.82, 0.46, 0.68],
      amp: 0.14,
      freq: 2.5,
      seed: 72,
      cavity: 1.7,
    }).translate(0.05, -0.48, 0.04),
  ])

  // The Golgi stack is shown complete (no end slice); the ER reveal is a scooped window (erCutMaterial).
  // Rollback: restore the plane at local x = GOLGI_CUT_X (cellParts.ts) to bring back the lumen end cut.
  const golgiClip: THREE.Plane[] = []

  // ---- diagnostics (dev only)
  if (isDev()) {
    const memMerged = mergeAndDispose([
      memOuter.clone().deleteAttribute("color"),
      memInner.clone().deleteAttribute("color"),
      memRim.clone(),
    ])
    const memStats = geoStats("membrane (cutaway, 3 parts)", memMerged)
    memMerged.dispose()
    const rows = [
      memStats,
      geoStats("nuclear envelope + pores", nucleus),
      { ...geoStats(`pore scaffold ×${pores.length}`, poreScaffold) },
      geoStats("rough ER sheet", er),
      geoStats("smooth ER network", ser),
      geoStats("Golgi stack", golgi.geo),
      ...mito.map((m, i) => geoStats(`mito ${i} inner membrane`, m.inner)),
      geoStats("ribosome (per instance)", riboGeo),
    ]
    let minChannel = Infinity
    env.frames.forEach((f) => {
      const o = f.o.clone().addScaledVector(f.n, 0.3)
      minChannel = Math.min(minChannel, firstHit(nucleus, o, f.n.clone().negate(), 5))
    })
    const scaffoldHit = firstHit(poreScaffold, V(0, 0, 0.3), V(0, 0, -1), 0.6)
    let worstBound = 0
    riboN.forEach((n, i) => {
      if (!n) return
      worstBound = Math.max(worstBound, Math.abs(n.length() - 1))
      void i
    })
    const outside = [
      ...ribos.map((p, i) => memRoom(p) - riboS[i]),
      ...vesicles.map((v) => memRoom(v.p) - v.s),
      ...lysosomes.map((l) => memRoom(l.p) - l.s),
      ...peroxisomes.map((px) => memRoom(px.p) - px.s),
    ].filter((d) => d < 0).length
    logAudit(
      "cell",
      rows.map((x) => ({ ...x })),
      [
        `Pore through-channel: nearest envelope hit along each pore axis starting 0.30 outside = ${minChannel.toFixed(3)} (> 0.4 means the channel is open; the next hit is the far side of the nucleus).`,
        `Pore scaffold axis ray: ${Number.isFinite(scaffoldHit) ? `blocked at ${scaffoldHit.toFixed(3)}` : "open"}.`,
        `Pores: ${pores.length}, channel radius ${channelR.toFixed(3)}, leaflet half-gap ${H0.toFixed(3)}, nuclear diameter ≈ ${(2 * Ravg).toFixed(2)}.`,
        `Smooth ER: ${serNodes} junctions, ${serEdges} tubules, ${serHairpins} hairpin folds from the sheet rim, ${serTips} free tips, ${buds.length} buds; max tubule radius ${serMaxR.toFixed(3)} (rim = sheet margin ${(ER_T * 1.22).toFixed(3)}).`,
        `Message source: pore ${msgPore}; curve starts ${curve.getPointAt(0).distanceTo(pO).toFixed(3)} inside its channel (thread radius there ${(MSG_R * 0.42).toFixed(3)} < channel ${channelR.toFixed(3)}).`,
        `Golgi: scale ${GOLGI_SCALE}, clearance radius ${(golgi.geo.boundingSphere!.radius * GOLGI_SCALE).toFixed(2)}, distance to nucleus centre ${golgiCenter.distanceTo(N).toFixed(2)}.`,
        `Ribosomes: ${nBound} ER-bound (normal-aligned; per cisterna outer/inner ${faceCount.map((f) => f.join("/")).join(", ")}; folds ${turnCount.join("/")}), ${ribos.length - nBound} free; objects breaching the membrane by extent: ${outside}.`,
        `Vesicles ${vesicles.length}, lysosomes ${lysosomes.length}, peroxisomes ${peroxisomes.length}. Mitochondria envelope DRIFT = ${DRIFT.toFixed(3)}.`,
        `Build time ${(performance.now() - t0).toFixed(0)} ms.`,
      ]
    )
    logAudit("mitochondria clearance (movement envelope included; ≥ 0 means no contact)", mitoRows)
  }

  return {
    memOuter,
    memInner,
    memRim,
    memWhole,
    nucleus,
    nucParts,
    nucleolus,
    chromatin,
    er,
    ser,
    serAnchor,
    golgi: golgi.geo,
    golgiClip,
    pores,
    poreDirs,
    porePick,
    msgPore,
    poreScaffold,
    poreMatrices,
    ribos,
    riboS,
    riboN,
    nBound,
    vesicles,
    lysosomes,
    peroxisomes,
    curve,
    thread,
    mito,
    mitoP,
    buildCytoskeleton,
    centriole,
    lysoGeo: blobGeometry({ detail: 4, amp: 0.06, freq: 2.2, seed: 81, cavity: 1.2 }),
    peroxiCoreGeo: new THREE.OctahedronGeometry(0.46, 0),
    sphere: new THREE.SphereGeometry(1, 28, 20),
    riboGeo,
    featuredLarge: blobGeometry({
      detail: 5,
      scale: [0.2, 0.15, 0.18],
      amp: 0.12,
      freq: 2.4,
      seed: 61,
      cavity: 1.7,
    }),
    featuredSmall: blobGeometry({
      detail: 5,
      scale: [0.16, 0.09, 0.13],
      amp: 0.12,
      freq: 2.6,
      seed: 62,
      cavity: 1.7,
    }),
  }
}

export type CellGeometry = ReturnType<typeof buildCell>
