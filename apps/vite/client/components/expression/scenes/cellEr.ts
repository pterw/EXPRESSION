import * as THREE from "three"
import { shellPoint, smoothstep, type ShellOptions } from "../three/helpers"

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

/* ---------- rough ER: ONE continuous folded sheet ----------
 * Concentric cisternae joined at alternate ends by rounded turns, so the stack is a single
 * membrane-enclosed sac (ER sheets are continuous). The innermost cisterna starts on the outer nuclear
 * membrane and the stack hugs the envelope (≈ 0.08 clearance) as it wraps ≈ 155° around the nucleus,
 * from the nuclear cutaway's edge round the back. Thin sheets with a narrow lumen; no reveal cut.
 */
export const ER_LAYERS = [
  // The back folds wrap further round the nucleus; the outer pair stops sooner than the inner pair.
  { R: 1.56, H: 0.96, a0: 1.75, a1: 5.15 },
  { R: 1.78, H: 0.84, a0: 5.15, a1: 1.85 },
  { R: 2.02, H: 0.72, a0: 1.85, a1: 4.8 },
  { R: 2.26, H: 0.58, a0: 4.8, a1: 1.95 },
]
export const ER_T = 0.028
export const ER_ATTACH = 0.9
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
export const ER_LEN = ER_SAMPLES[ER_SAMPLES.length - 1].s
/** Total path distance with extra weight on turns, for converting q back to normalized u. */
export const ER_Q = ER_SAMPLES[ER_SAMPLES.length - 1].q

const _es: ErSample = { a: 0, R: 0, H: 0, layer: 0, s: 0, q: 0, s0: 0, s1: 0 }
/** Sample the folded path at u clamped to [0, 1]. Copy fields before the next call reuses the result. */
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

const _np = new THREE.Vector3()
/**
 * Horizontal radius of the REAL (noisy) outer nuclear membrane at azimuth a and height y, relative to N —
 * the same surface the envelope mesh is built from, so the buried ER end follows its bumps exactly.
 */
export function nucOuterR(a: number, y: number) {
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
function erCore(u: number, v: number, out: THREE.Vector3) {
  const e = erPath(u)
  const a = e.a
  // Gentle height taper at the root; arched margin tuck below handles the curved sphere intersection.
  const rootNeck = e.s < ER_ATTACH ? 0.88 + 0.12 * smoothstep(0, ER_ATTACH, e.s) : 1
  // Phase the scallops by distance along the sheet. Each connecting turn
  // carries the sheet up or down a short helical ramp to its next terrace.
  const terrace = (e.R - ER_LAYERS[0].R) / (ER_LAYERS[3].R - ER_LAYERS[0].R)
  const crest = 0.12 * Math.sin(5 * a + 7 * terrace) + 0.055 * Math.cos(9 * a - 4 * terrace)
  const y =
    (v - 0.5) * e.H * rootNeck * (1 + crest) +
    0.06 * Math.sin(a * 2.2 + terrace * 3) +
    0.105 * Math.sin(terrace * Math.PI * 3.5)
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
  const rad =
    R +
    (0.036 * Math.sin(a * 4 + v * 2 + terrace * 3) + 0.026 * Math.cos(a * 7 - terrace * 4 + v)) *
      wav
  return out.set(rad * Math.cos(a), y, rad * Math.sin(a))
}

const _pf = new THREE.Vector3()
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

export function erMid(u: number, v: number, out: THREE.Vector3) {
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
 * Flat body, rounded (slightly dilated) margins — the cross-section of an ER cisterna. The lumen narrows toward the free end; the free margin is sheathed by the smooth ER's rim tube (buildCell).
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
  let prof =
    (1.14 - 0.31 * u + 0.085 * Math.sin(3 * e.a + v * 4)) *
    edge *
    (1 + 0.3 * (1 - smoothstep(1, 3.5, Math.min(du, dv))))
  if (s < ER_ATTACH + 0.25) {
    // Match erCore's marginLag so buried top/bottom margins stay thin until they emerge past the outer membrane.
    const sEff = Math.max(0, s - erMarginLag(v))
    prof *= THREE.MathUtils.lerp(ER_BURY_T, 1, smoothstep(0, 0.22, sEff))
  }
  return prof
}
