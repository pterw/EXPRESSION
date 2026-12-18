import * as THREE from "three"
import type { Vector3 } from "three"
import { cavityShade, noise3, smoothstep, type BlobOptions } from "../three/helpers"
import { meshImplicit, smax, smin, type Prim } from "../three/implicit"
import { getPalette } from "../three/visuals"

/** Domain rest positions (enzyme space) and the direction each one arrives from. */
export const DOMAINS: { pos: [number, number, number]; from: [number, number, number] }[] = [
  { pos: [0.1, 0.15, -0.95], from: [0, 0.4, -3.2] }, // core
  { pos: [-0.1, -1.3, 0.12], from: [0, -2.8, 0.6] }, // jaw
  { pos: [1.2, 1.3, -0.9], from: [2.4, 2.4, -0.6] }, // stalk
  { pos: [-1.1, 1.15, -0.55], from: [-2.6, 2.2, -0.2] }, // upper lobe
  { pos: [0.34, 0.24, 0.94], from: [0.3, 1.4, 3.2] }, // clamp (closes last, anchored into jaw & upper core; clears left RNA mouth)
]

/** Rest ellipsoid half-extents of each domain blob (same order as DOMAINS). */
export const DOMAIN_SCALE: [number, number, number][] = [
  [1.6, 1.35, 1.05], // core
  [1.35, 0.5, 0.8], // jaw
  [0.55, 0.7, 0.5], // stalk
  [0.55, 0.5, 0.55], // upper lobe
  [1.04, 1.0, 0.48], // clamp
]

/** Sub-ellipsoids of the hinged Pol II clamp in enzyme space (shield + crown arch + jaw bridge). */
export const CLAMP_SUBS: { pos: [number, number, number]; scale: [number, number, number] }[] = [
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

/** Fine creases + broad lobes; no scattered bumps. */
const crease = (n: Vector3, f = 1) =>
  1 - 0.03 * f * Math.pow(Math.abs(Math.sin(n.x * 3.1 + n.y * 1.9 + n.z * 2.4)), 8)

/** Pol II domain blobs (same order as DOMAINS). Shared by the assembling meshes and the fused unit. */
export const DOMAIN_BLOBS: BlobOptions[] = [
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
    // Hollow the posterior midline so the front shield clears the open DNA bubble, and gently indent the
    // upper-front cleft so Overview hints at DNA-RNA engagement without fragmenting solid form.
    shape: (n) => {
      const back = smoothstep(0.05, 0.8, -n.z)
      const cleftHollow = back * (1 - smoothstep(0.2, 0.58, Math.abs(n.y)))
      const frontCleft =
        smoothstep(0.15, 0.85, n.z) *
        smoothstep(-0.65, 0.25, n.x) *
        (1 - smoothstep(0.18, 0.72, Math.abs(n.y - 0.12)))
      return (1 - 0.14 * cleftHollow - 0.12 * frontCleft) * crease(n)
    },
  },
]

export const CLAMP_CROWN_BLOB: BlobOptions = {
  detail: 8,
  scale: [0.72, 0.3, 0.9],
  amp: 0.08,
  freq: 2.2,
  seed: 31,
  cavity: 1.4,
  shape: (n) => crease(n, 0.7),
}
export const CLAMP_JAW_BLOB: BlobOptions = {
  detail: 8,
  scale: [0.8, 0.38, 0.62],
  amp: 0.08,
  freq: 2.1,
  seed: 37,
  cavity: 1.4,
  shape: (n) => crease(n, 0.7),
}
export const CLAMP_CROWN_OFF: [number, number, number] = [0.06, 0.98, -0.8]
export const CLAMP_JAW_OFF: [number, number, number] = [-0.2, -1.18, -0.48]

export const D2 = new THREE.Vector3(-0.82, 0.36, 0.22).normalize()
export const FUSE_K = 0.3
export const FUSE_COL_R = 0.09

const CLAMP_START = 0.24

/** Pure z-only cutaway weight on the fused Pol II front clamp (0 back core -> 1 front clamp, independent of y). */
export function polClampWeight(z: number): number {
  return smoothstep(CLAMP_START, 0.52, z)
}

/** Resulting Reveal alpha multiplier at enzyme-space coordinate `z` for a given `uClampAlpha`. */
export function polRevealAlpha(z: number, uClampAlpha: number): number {
  return 1 - (1 - uClampAlpha) * polClampWeight(z)
}

/** Domain tints: slightly different members of one machine (read when geometry is built). */
export function domainColors(): string[] {
  const { molecular: C, organelle: O } = getPalette()
  return [C.machinery, O.polJaw, O.polStalk, O.polKnob, O.polClamp]
}

/**
 * RNA path measured from the 3′ end at the active site: hybrid → C1 exit channel → trailing strand.
 * The exit curve swings forward (+z) while still inside the open bubble window before rising past
 * Strand A and sweeping up-left, keeping strict clearance from both DNA strands across all p.
 */
export function rnaPath(s: number, S: THREE.Vector3, out: THREE.Vector3) {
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

/**
 * Field of one domain blob placed at its rest position (enzyme space): the same radial function as
 * blobGeometry (noise + shape along the direction), as a ray-monotone distance estimate.
 * `out.r` returns the radial factor so the colour pass can reproduce the cavity shading.
 */
export function blobField(o: BlobOptions, pos: [number, number, number]) {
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

// The RNA origin lies on the open base-pair axis two rungs downstream.
const bp = 84
const sp = 0.17
const x0 = (-(bp - 1) * sp) / 2
const strandA = new THREE.Vector3(0, 0.88, 0.24)
const strandB = new THREE.Vector3(0, -0.56, -0.04)
const sY = -0.22
export const TX_HYBRID_GRID = {
  bp,
  sp,
  x0,
  strandA,
  strandB,
  ex0: x0 + 26 * sp,
  ex1: x0 + 57 * sp,
  sOffX: 2 * sp,
  sY,
  sZ: THREE.MathUtils.lerp(strandB.z, strandA.z, (sY - strandB.y) / (strandA.y - strandB.y)),
}
export const RNA_HYBRID_STUB_DIR = strandB.clone().sub(strandA).normalize()
export const TX_REVEAL_CLAMP_ALPHA = 0.26
export const polRevealConfig = { side: THREE.FrontSide, castNucleicShadows: false } as const

/**
 * Signed distance to the carved nascent-RNA exit channel + active DNA cleft in enzyme space.
 * Subtracted via `smax` inside `fusedPolGeometry` so neither the nascent RNA nor the unzipped DNA
 * bubble can ever collide with the unified 5-domain Pol II surface.
 */
export function buildPolExitChannelCut() {
  // Active-site origin in enzyme space (enz.position.y = +0.10, S.y = -0.22 → S_enz.y = -0.32).
  const { sOffX, sZ } = TX_HYBRID_GRID
  const sEnz = new THREE.Vector3(sOffX, -0.32, sZ)
  const samples = [sEnz]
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
  const radius = 0.27
  const blend = 0.14
  return (surface: number, x: number, y: number, z: number) => {
    // The deepest possible cut is the RNA channel radius. Beyond the blend
    // band the smooth maximum would return the original field unchanged.
    if (surface >= radius + blend) return surface
    let d = 1e3
    for (let i = 0; i < samples.length - 1; i++) {
      const dist = segDist2(x, y, z, samples[i], samples[i + 1]) - radius
      if (dist < d) d = dist
    }
    const dA = segDist2(x, y, z, dnaA0, dnaA1) - 0.23
    const dB = segDist2(x, y, z, dnaB0, dnaB1) - 0.23
    if (dA < d) d = dA
    if (dB < d) d = dB
    return smax(surface, -d, blend)
  }
}

/**
 * One continuous 5-domain Pol II surface (core + jaw + stalk + upper lobe + hinged front clamp)
 * with smooth-union fillets and a carved RNA exit channel. Carries a continuous `z`-only `aClamp`
 * attribute (0 on back core -> 1 on front clamp) so Reveal cleanly opens the front cutaway window.
 */
export function fusedPolGeometry() {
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
      voxel: 0.0625,
      k: FUSE_K,
      post: channelCut,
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
  const pos = geo.attributes.position as THREE.BufferAttribute
  const aBacking = new Float32Array(pos.count)
  const aClamp = new Float32Array(pos.count)
  for (let i = 0; i < pos.count; i++) {
    aClamp[i] = polClampWeight(pos.getZ(i))
    if (!aClamp[i]) continue
    // Where crown and jaw join the core there is no interior front face.
    // Sample the carved solid at the cut plane so only the cleft transmits.
    const x = pos.getX(i)
    const y = pos.getY(i)
    let d = Infinity
    for (const part of parts) d = smin(d, part.f.prim.f(x, y, CLAMP_START), FUSE_K)
    aBacking[i] = 1 - smoothstep(-0.17, 0.08, channelCut(d, x, y, CLAMP_START))
  }
  geo.setAttribute("aBacking", new THREE.BufferAttribute(aBacking, 1))
  geo.setAttribute("aClamp", new THREE.BufferAttribute(aClamp, 1))
  return geo
}
