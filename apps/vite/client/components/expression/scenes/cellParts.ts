// Continuous-membrane builders for the cell scene: nuclear envelope with genuine pores, the Golgi
// stack, the mitochondrial inner membrane and the smooth ER network. Pure geometry (no React).
import * as THREE from "three"
import {
  mergeAndDispose,
  noise3,
  shellPoint,
  shellRimGeometry,
  sweep,
  smoothstep,
  type ShellOptions,
} from "../three/helpers"
import {
  capsulePrim,
  curvePrims,
  meshImplicit,
  smax,
  smin,
  spherePrim,
  type Prim,
} from "../three/implicit"
import { rng } from "../three/helpers"

type V3 = THREE.Vector3
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const TAU = Math.PI * 2

/**
 * Generates distortion-free triplanar UVs on an indexed BufferGeometry (such as implicit-surface
 * or pillow-sheet organelle meshes) by assigning each triangle to its dominant normal axis and
 * duplicating only vertices shared across axis seams, preserving all original smooth normals and
 * vertex colours.
 */
export function applyTriplanarUVs(geo: THREE.BufferGeometry, scale = 1): THREE.BufferGeometry {
  const index = geo.index
  const pos = geo.attributes.position as THREE.BufferAttribute
  const nor = geo.attributes.normal as THREE.BufferAttribute
  const col = geo.attributes.color as THREE.BufferAttribute | undefined
  if (!index || !pos || !nor) return geo

  const outPos: number[] = []
  const outNor: number[] = []
  const outCol: number[] | null = col ? [] : null
  const outUv: number[] = []
  const outIdx: number[] = []
  // Map (origVertex * 3 + axis) -> new vertex index so vertices stay shared within each axis chart.
  const remap = new Map<number, number>()

  const emit = (vi: number, axis: number) => {
    const k = vi * 3 + axis
    const hit = remap.get(k)
    if (hit !== undefined) return hit
    const ni = outPos.length / 3
    const x = pos.getX(vi)
    const y = pos.getY(vi)
    const z = pos.getZ(vi)
    outPos.push(x, y, z)
    outNor.push(nor.getX(vi), nor.getY(vi), nor.getZ(vi))
    if (outCol && col) outCol.push(col.getX(vi), col.getY(vi), col.getZ(vi))
    if (axis === 0) outUv.push(z * scale, y * scale)
    else if (axis === 1) outUv.push(x * scale, z * scale)
    else outUv.push(x * scale, y * scale)
    remap.set(k, ni)
    return ni
  }

  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i)
    const b = index.getX(i + 1)
    const c = index.getX(i + 2)
    const nx = Math.abs(nor.getX(a) + nor.getX(b) + nor.getX(c))
    const ny = Math.abs(nor.getY(a) + nor.getY(b) + nor.getY(c))
    const nz = Math.abs(nor.getZ(a) + nor.getZ(b) + nor.getZ(c))
    const axis = nx >= ny && nx >= nz ? 0 : ny >= nz ? 1 : 2
    outIdx.push(emit(a, axis), emit(b, axis), emit(c, axis))
  }

  geo.setAttribute("position", new THREE.Float32BufferAttribute(outPos, 3))
  geo.setAttribute("normal", new THREE.Float32BufferAttribute(outNor, 3))
  if (outCol) geo.setAttribute("color", new THREE.Float32BufferAttribute(outCol, 3))
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(outUv, 2))
  geo.setIndex(outIdx)
  geo.computeBoundingSphere()
  return geo
}

/* =====================================================================================
 * Nuclear envelope: two leaflets on one global grid, opened at every pore. Around each opening a
 * locally refined patch carries the outer leaflet over a curved fusion rim into the inner leaflet,
 * so both membranes are one continuous surface with a real through-channel (no painted holes).
 * ===================================================================================== */

export interface PoreDims {
  /** Angular radius of the open channel at the fusion-rim apex. */
  aCh: number
  /** Angular half-gap between the leaflets (radius of the fusion rim). */
  w: number
  /** Outermost refined ring of the patch. */
  aOut: number
  /** Grid triangles with a vertex inside this angle are replaced by the patch. */
  aRm: number
  /** Azimuthal samples per ring (multiple of 8). */
  M: number
}
export const poreDims = (kIn: number): PoreDims => ({
  aCh: 0.019,
  w: (1 - kIn) / 2,
  aOut: 0.064,
  aRm: 0.08,
  M: 24,
})

export interface PoreFrame {
  /** Mid-plane centre of the pore (between the leaflets). */
  o: V3
  n: V3
  t: V3
  b: V3
  /** Local half-gap (outer leaflet height above the mid-plane). */
  H: number
}

function surf(o: ShellOptions, dir: V3, k: number, out: V3) {
  return shellPoint(
    o,
    Math.atan2(dir.z, dir.x),
    Math.acos(THREE.MathUtils.clamp(dir.y, -1, 1)),
    k,
    out
  )
}
function poreBasis(d: V3) {
  const e1 = V(0, 1, 0).cross(d)
  if (e1.lengthSq() < 1e-6) e1.set(1, 0, 0)
  e1.normalize()
  const e2 = d.clone().cross(e1).normalize()
  return { e1, e2 }
}
function dirAt(d: V3, e1: V3, e2: V3, a: number, al: number, out: V3) {
  const s = Math.sin(a)
  return out
    .copy(d)
    .multiplyScalar(Math.cos(a))
    .addScaledVector(e1, Math.cos(al) * s)
    .addScaledVector(e2, Math.sin(al) * s)
}

/** Zips a ring (ascending azimuth) to an arbitrary star-shaped boundary loop into a closed band. */
function zipper(R: number[], rAng: number[], L: number[], lAng: number[], out: number[]) {
  const M = R.length
  const n = L.length
  if (n < 3) return
  const base = rAng[0]
  const norm = (x: number) => {
    let y = x - base
    while (y < 0) y += TAU
    while (y >= TAU) y -= TAU
    return y
  }
  const ra = rAng.map(norm)
  const order = L.map((_, i) => i).sort((a, b) => norm(lAng[a]) - norm(lAng[b]))
  const lp = order.map((i) => L[i])
  const la = order.map((i) => norm(lAng[i]))
  const rAt = (i: number) => (i < M ? ra[i] : TAU)
  const lAt = (j: number) => (j < n ? la[j] : la[0] + TAU)
  let i = 0
  let j = 0
  while (i < M || j < n) {
    const advRing = j >= n || (i < M && rAt(i + 1) <= lAt(j + 1))
    if (advRing) {
      out.push(R[i % M], R[(i + 1) % M], lp[j % n])
      i++
    } else {
      out.push(R[i % M], lp[(j + 1) % n], lp[j % n])
      j++
    }
  }
}

export function buildEnvelope(
  o: ShellOptions,
  kIn: number,
  dirs: V3[],
  colors: { outer: string; inner: string; rim: string; lip: string }
) {
  const D = poreDims(kIn)
  const { segU = 96, segV = 64, gapStart = 0, gapLength = 0 } = o
  const t0 = gapStart + gapLength
  const tl = TAU - gapLength
  const kMid = (1 + kIn) / 2
  const hw = (1 - kIn) / 2
  const pos: number[] = []
  const ref: number[] = []
  const col: number[] = []
  const cO = new THREE.Color(colors.outer)
  const cI = new THREE.Color(colors.inner)
  const cR = new THREE.Color(colors.rim)
  const cc = new THREE.Color()
  const P = V()
  const Dn = V()
  const nG = (segU + 1) * (segV + 1)
  const near = new Int32Array(nG).fill(-1)
  const gridDir: V3[] = []
  const cosRm = Math.cos(D.aRm)

  for (const leaf of [0, 1]) {
    const k = leaf ? kIn : 1
    const c = leaf ? cI : cO
    const sg = leaf ? -1 : 1
    for (let u = 0; u <= segU; u++) {
      const th = t0 + (tl * u) / segU
      for (let v = 0; v <= segV; v++) {
        const phi = (Math.PI * v) / segV
        shellPoint(o, th, phi, k, P)
        const sp = Math.sin(phi)
        Dn.set(Math.cos(th) * sp, Math.cos(phi), Math.sin(th) * sp)
        if (leaf === 0) {
          const gi = u * (segV + 1) + v
          for (let j = 0; j < dirs.length; j++) if (Dn.dot(dirs[j]) > cosRm) near[gi] = j
          gridDir.push(Dn.clone())
        }
        pos.push(P.x, P.y, P.z)
        ref.push(Dn.x * sg, Dn.y * sg, Dn.z * sg)
        col.push(c.r, c.g, c.b)
      }
    }
  }

  // Global grid minus the pore patches (both leaflets share the same openings).
  const tris: number[] = []
  const boundary: Set<number>[] = dirs.map(() => new Set<number>())
  const pushTri = (a: number, b: number, c: number) => {
    const p = near[a] >= 0 ? near[a] : near[b] >= 0 ? near[b] : near[c]
    if (p >= 0) {
      for (const x of [a, b, c]) if (near[x] < 0) boundary[p].add(x)
      return
    }
    tris.push(a, b, c, a + nG, b + nG, c + nG)
  }
  for (let u = 0; u < segU; u++) {
    for (let v = 0; v < segV; v++) {
      const a = u * (segV + 1) + v
      const b = a + segV + 1
      if (v > 0) pushTri(a, b, a + 1)
      if (v < segV - 1) pushTri(b, b + 1, a + 1)
    }
  }

  // Ring profile: outer leaflet → fusion rim (semicircle) → inner leaflet.
  const aC = D.aCh + D.w
  const rings: { a: number; t: number }[] = [
    { a: D.aOut, t: 0 },
    { a: (D.aOut + aC) / 2, t: 0 },
  ]
  const NS = 10
  for (let i = 0; i <= NS; i++) {
    const t = (Math.PI * i) / NS
    rings.push({ a: aC - D.w * Math.sin(t), t })
  }
  rings.push({ a: (D.aOut + aC) / 2, t: Math.PI }, { a: D.aOut, t: Math.PI })

  const frames: PoreFrame[] = []
  const Q = V()
  const T = V()
  const rd = V()
  dirs.forEach((d, pi) => {
    const { e1, e2 } = poreBasis(d)
    const base = pos.length / 3
    const ang: number[] = []
    for (let m = 0; m < D.M; m++) ang.push((TAU * m) / D.M)
    for (const r of rings) {
      const f = Math.cos(r.t)
      for (let m = 0; m < D.M; m++) {
        const al = ang[m]
        dirAt(d, e1, e2, r.a, al, rd)
        surf(o, rd, kMid + f * hw, P)
        pos.push(P.x, P.y, P.z)
        // outward tangent (away from the pore axis) and the reference normal of the rim profile
        T.copy(d)
          .multiplyScalar(-Math.sin(r.a))
          .addScaledVector(e1, Math.cos(al) * Math.cos(r.a))
          .addScaledVector(e2, Math.sin(al) * Math.cos(r.a))
        Q.copy(rd).multiplyScalar(Math.cos(r.t)).addScaledVector(T, -Math.sin(r.t))
        ref.push(Q.x, Q.y, Q.z)
        const s = Math.sin(r.t)
        if (r.t <= Math.PI / 2)
          cc.copy(cO).lerp(cR, Math.max(s, r.t === 0 ? 0.25 * smoothstep(D.aOut, aC, r.a) : 0))
        else cc.copy(cI).lerp(cR, s)
        col.push(cc.r, cc.g, cc.b)
      }
    }
    for (let r = 0; r < rings.length - 1; r++) {
      for (let m = 0; m < D.M; m++) {
        const a = base + r * D.M + m
        const b = base + r * D.M + ((m + 1) % D.M)
        tris.push(a, b, a + D.M, b, b + D.M, a + D.M)
      }
    }
    // Zip both ends of the strip into the grid openings.
    const loop = [...boundary[pi]]
    const lAng = loop.map((gi) => Math.atan2(gridDir[gi].dot(e2), gridDir[gi].dot(e1)))
    const ringO = ang.map((_, m) => base + m)
    const ringI = ang.map((_, m) => base + (rings.length - 1) * D.M + m)
    zipper(ringO, ang, loop, lAng, tris)
    zipper(
      ringI,
      ang,
      loop.map((gi) => gi + nG),
      lAng,
      tris
    )

    // Pore frame: mid-plane centre, surface normal from the actual outer surface.
    const oc = surf(o, d, kMid, V())
    const po = surf(o, d, 1, V())
    const eps = 0.004
    const p1 = surf(o, dirAt(d, e1, e2, eps, 0, V()), 1, V()).sub(
      surf(o, dirAt(d, e1, e2, eps, Math.PI, V()), 1, V())
    )
    const p2 = surf(o, dirAt(d, e1, e2, eps, Math.PI / 2, V()), 1, V()).sub(
      surf(o, dirAt(d, e1, e2, eps, -Math.PI / 2, V()), 1, V())
    )
    const n = p1.clone().cross(p2).normalize()
    if (n.dot(d) < 0) n.negate()
    const t = p1.clone().addScaledVector(n, -p1.dot(n)).normalize()
    frames.push({ o: oc, n, t, b: n.clone().cross(t), H: po.distanceTo(oc) })
  })

  // Wind every triangle to agree with its reference normal (outer: out, rim: into the channel, inner: in).
  const A = V()
  const B = V()
  const C = V()
  for (let i = 0; i < tris.length; i += 3) {
    const a = tris[i]
    const b = tris[i + 1]
    const c = tris[i + 2]
    A.fromArray(pos, a * 3)
    B.fromArray(pos, b * 3).sub(A)
    C.fromArray(pos, c * 3).sub(A)
    B.cross(C)
    const r =
      B.x * (ref[a * 3] + ref[b * 3] + ref[c * 3]) +
      B.y * (ref[a * 3 + 1] + ref[b * 3 + 1] + ref[c * 3 + 1]) +
      B.z * (ref[a * 3 + 2] + ref[b * 3 + 2] + ref[c * 3 + 2])
    if (r < 0) {
      tris[i + 1] = c
      tris[i + 2] = b
    }
  }
  const shellTris = tris.length / 3

  // Cut lip joining the leaflets along the cutaway meridians.
  const lip = shellRimGeometry(o, kIn)
  const lb = pos.length / 3
  const lp = lip.attributes.position as THREE.BufferAttribute
  const cL = new THREE.Color(colors.lip)
  for (let i = 0; i < lp.count; i++) {
    pos.push(lp.getX(i), lp.getY(i), lp.getZ(i))
    col.push(cL.r, cL.g, cL.b)
  }
  const li = lip.index!
  for (let i = 0; i < li.count; i++) tris.push(li.getX(i) + lb)
  lip.dispose()

  const geo = new THREE.BufferGeometry()
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3))
  geo.setIndex(tris)
  geo.computeVertexNormals()
  geo.computeBoundingSphere()
  return { geo, shellTris, frames, dims: D }
}

/** Lobed torus (ring axis = local z): an eightfold scaffold ring with an elliptical tube section. */
function lobedRing(
  R0: number,
  rT: number,
  rA: number,
  z: number,
  lobes: number,
  amp: number,
  segs: number,
  tube: number
) {
  const pos: number[] = []
  const idx: number[] = []
  for (let i = 0; i < segs; i++) {
    const ph = (TAU * i) / segs
    const f = 1 + amp * Math.cos(lobes * ph)
    const cx = Math.cos(ph)
    const cy = Math.sin(ph)
    for (let j = 0; j < tube; j++) {
      const ps = (TAU * j) / tube
      const r = R0 + rT * f * Math.cos(ps)
      pos.push(r * cx, r * cy, z + rA * f * Math.sin(ps))
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < tube; j++) {
      const a = i * tube + j
      const b = ((i + 1) % segs) * tube + j
      const c = i * tube + ((j + 1) % tube)
      const d = ((i + 1) % segs) * tube + ((j + 1) % tube)
      idx.push(a, b, c, b, d, c)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/**
 * Nuclear pore complex scaffold in the pore frame (z = surface normal, z = 0 mid-plane, ±H0 leaflets):
 * cytoplasmic and nuclear eightfold rings seated on the fusion rim, and an eightfold inner ring lining
 * the channel wall. The centre stays open.
 */
export function poreScaffoldGeometry(H0: number, channelR: number) {
  return mergeAndDispose([
    // Slightly smaller and seated lower than before: each face ring sinks ~1/3 of its height into the
    // leaflet / fusion rim, so the complex reads as embedded in the envelope rather than placed on it.
    lobedRing(channelR + 0.023, 0.0098, 0.0078, H0 + 0.0015, 8, 0.3, 32, 6),
    lobedRing(channelR + 0.022, 0.009, 0.0074, -H0 - 0.0015, 8, 0.3, 32, 6),
    lobedRing(channelR + 0.004, 0.0064, 0.012, 0, 8, 0.26, 32, 6),
  ])
}

/* =====================================================================================
 * Golgi apparatus: two stacks of individually shaped cisternae on curved ribbon mid-surfaces (cis → trans
 * along local +y), each a flattened sac with a dilated tubular rim, real fenestrations, budding
 * profiles with narrow necks and a tubular trans-Golgi network. Meshed as continuous surfaces.
 * ===================================================================================== */

interface Cis {
  y: number
  a: number
  b: number
  ox: number
  cx: number
  cz: number
  tb: number
  rr: number
  holes: number
  seed: number
}
export const GOLGI_CIS: Cis[] = [
  // Golgi stacks are juxtanuclear (beside the nucleus, round the centrosome), 6 organically undulating
  // flattened cisternae: thin central lumen (`tb`) swelling into bulbous, scalloped dilated margins (`rr`),
  // convex cis face toward the ER/nucleus and concave trans face outward toward the plasma membrane.
  {
    y: -0.42,
    a: 0.44,
    b: 0.34,
    ox: 0.03,
    cx: 0.44,
    cz: 0.2,
    tb: 0.023,
    rr: 0.045,
    holes: 2,
    seed: 1,
  },
  {
    y: -0.252,
    a: 0.53,
    b: 0.39,
    ox: 0.0,
    cx: 0.24,
    cz: 0.16,
    tb: 0.023,
    rr: 0.046,
    holes: 2,
    seed: 2,
  },
  {
    y: -0.084,
    a: 0.6,
    b: 0.42,
    ox: -0.02,
    cx: 0.06,
    cz: 0.1,
    tb: 0.024,
    rr: 0.047,
    holes: 2,
    seed: 3,
  },
  {
    y: 0.084,
    a: 0.6,
    b: 0.41,
    ox: 0.0,
    cx: -0.06,
    cz: 0.04,
    tb: 0.024,
    rr: 0.048,
    holes: 3,
    seed: 4,
  },
  {
    y: 0.252,
    a: 0.54,
    b: 0.37,
    ox: 0.03,
    cx: -0.28,
    cz: -0.06,
    tb: 0.025,
    rr: 0.05,
    holes: 4,
    seed: 5,
  },
  {
    y: 0.42,
    a: 0.46,
    b: 0.32,
    ox: 0.06,
    cx: -0.48,
    cz: -0.14,
    tb: 0.026,
    rr: 0.052,
    holes: 5,
    seed: 6,
  },
]
const GN = 2.6

// All sacs sweep around the same bend. Strong opposing bends fuse
// adjacent rims, so let polarity vary the curvature within that arc.
const bendX = (c: Cis) => 0.34 + c.cx * 0.15
const bendZ = (c: Cis) => c.cz * 0.4

const golgiH = (c: Cis, x: number, z: number) =>
  c.y +
  bendX(c) * (x - c.ox) ** 2 +
  bendZ(c) * z * z +
  0.014 * Math.sin(4.2 * x + c.seed * 1.1) * Math.cos(3.2 * z + c.seed * 0.7) +
  0.009 * Math.sin(2.5 * x - 2.2 * z + c.seed)
const golgiHx = (c: Cis, x: number, z: number) =>
  2 * bendX(c) * (x - c.ox) +
  0.014 * 4.2 * Math.cos(4.2 * x + c.seed * 1.1) * Math.cos(3.2 * z + c.seed * 0.7) +
  0.009 * 2.5 * Math.cos(2.5 * x - 2.2 * z + c.seed)
const golgiHz = (c: Cis, x: number, z: number) =>
  2 * bendZ(c) * z -
  0.014 * 3.2 * Math.sin(4.2 * x + c.seed * 1.1) * Math.sin(3.2 * z + c.seed * 0.7) -
  0.009 * 2.2 * Math.cos(2.5 * x - 2.2 * z + c.seed)
const golgiB = (c: Cis, X: number) =>
  c.b * (1 + 0.11 * Math.sin((3.1 * X) / c.a + c.seed * 1.7)) * (1 - (0.11 * X) / c.a)

/** Approximate signed planform distance (negative inside) of an organically scalloped superellipse. */
function planform(c: Cis, x: number, z: number, tgn: boolean) {
  const X = x - c.ox
  const bx = golgiB(c, X)
  const ex = Math.abs(X) / c.a + 1e-6
  const ez = Math.abs(z) / bx + 1e-6
  let k0 = Math.pow(Math.pow(ex, GN) + Math.pow(ez, GN), 1 / GN)
  const psi = Math.atan2(z / bx, X / c.a)
  const lobeAmp = tgn ? 0.075 : 0.044
  k0 *=
    1 +
    lobeAmp * Math.sin(5 * psi + c.seed * 1.3) +
    lobeAmp * 0.45 * Math.cos(3 * psi - c.seed * 0.9)
  const gx = Math.pow(ex, GN - 1) / c.a
  const gz = Math.pow(ez, GN - 1) / bx
  const g = Math.sqrt(gx * gx + gz * gz) * Math.pow(Math.max(k0, 1e-3), 1 - GN)
  return (k0 - 1) / Math.max(g, 0.5)
}

/** Point on the dilated rim at planform angle ψ, with the outward in-plane direction. */
function rimPoint(c: Cis, psi: number, inset = 0.9) {
  const cs = Math.cos(psi)
  const sn = Math.sin(psi)
  const X = c.a * inset * Math.sign(cs) * Math.pow(Math.abs(cs), 2 / GN)
  const z = golgiB(c, X) * inset * Math.sign(sn) * Math.pow(Math.abs(sn), 2 / GN)
  const x = X + c.ox
  const p = V(x, golgiH(c, x, z), z)
  const out = V(cs / c.a, 0, sn / c.b).normalize()
  out.y = golgiHx(c, x, z) * out.x + golgiHz(c, x, z) * out.z
  return { p, out: out.normalize() }
}

export function cisternaPrim(c: Cis, k: number, tgn: boolean): Prim {
  const r = rng(c.seed * 37 + 5)
  const holes: { x: number; z: number; r: number; distance: number }[] = []
  for (let tries = 0; tries < 400 && holes.length < c.holes; tries++) {
    const ang = r() * TAU
    // Tuck fenestrations toward the lateral/peripheral margins so the cis face reads naturally.
    const e = (k === 0 ? 0.48 : 0.4) + r() * 0.28
    const X = Math.cos(ang) * e * c.a
    const z = Math.sin(ang) * e * golgiB(c, X)
    const rh = tgn ? 0.044 + r() * 0.022 : 0.032 + r() * 0.015
    const x = X + c.ox
    if (planform(c, x, z, tgn) > -(rh + c.rr + 0.035)) continue
    if (holes.some((h) => Math.hypot(h.x - x, h.z - z) < h.r + rh + 0.055)) continue
    holes.push({ x, z, r: rh, distance: 0 })
  }
  const rc = c.rr * 0.86
  // Lattice samples run along y. Cache only the last column per sac so
  // projection samples at arbitrary coordinates cannot reuse stale values.
  let lastX = NaN
  let lastZ = NaN
  let height = 0
  let slope = 0
  let d2 = 0
  let rrLocal = 0
  const zMax = c.b * 1.3 + c.rr * 1.25
  const xMax = c.a + 0.12
  const pad = c.rr * 1.3 + 0.08
  return {
    min: [
      c.ox - c.a - c.rr * 1.3 - 0.03,
      c.y + Math.min(0, bendX(c)) * xMax ** 2 + Math.min(0, bendZ(c)) * zMax ** 2 - pad,
      -zMax,
    ],
    max: [
      c.ox + c.a + c.rr * 1.3 + 0.03,
      c.y + Math.max(0, bendX(c)) * xMax ** 2 + Math.max(0, bendZ(c)) * zMax ** 2 + pad,
      zMax,
    ],
    f: (x, y, z) => {
      if (x !== lastX || z !== lastZ) {
        lastX = x
        lastZ = z
        d2 = planform(c, x, z, tgn)
        const hx = golgiHx(c, x, z)
        const hz = golgiHz(c, x, z)
        height = golgiH(c, x, z)
        slope = Math.sqrt(1 + hx * hx + hz * hz)
        const psi = Math.atan2(z / Math.max(0.1, c.b), (x - c.ox) / Math.max(0.1, c.a))
        rrLocal =
          c.rr *
          0.89 *
          (1 + 0.14 * Math.sin(5 * psi + c.seed * 1.9) + 0.08 * Math.cos(3 * psi - c.seed * 1.3))
        for (const hole of holes) hole.distance = hole.r - Math.hypot(x - hole.x, z - hole.z)
      }
      const dm = (y - height) / slope
      const slab = Math.max(d2 + rc * 0.55, Math.abs(dm) - c.tb)
      const rim = Math.hypot(d2 + rc, dm) - rrLocal
      let d = smin(slab, rim, 0.026)
      for (const h of holes) d = smax(d, h.distance, 0.028)
      return d
    },
  }
}

/** Budding profile: a narrow neck rooted inside the rim and a round vesicle at its tip. */
function budPrims(from: V3, dir: V3, neck: number, len: number, rv: number) {
  const tip = from.clone().addScaledVector(dir, len)
  const c = from.clone().addScaledVector(dir, len + rv * 0.82)
  return [capsulePrim(from, tip, neck * 1.3, neck), spherePrim(c, rv)]
}

export function buildGolgi() {
  const groups: Prim[][] = GOLGI_CIS.map((c, k) => [cisternaPrim(c, k, k === GOLGI_CIS.length - 1)])
  const rv = rng(733)

  // Continue the ribbon around the nucleus. Lateral tubules join like
  // levels across the gap, leaving neighbouring sacs in each stack separate.
  const lateral = GOLGI_CIS.slice(1, 5).map((c, i) => ({
    ...c,
    ox: 1.02 + 0.02 * Math.sin(i),
    a: c.a * 0.46,
    b: c.b * 0.62,
    rr: 0.038,
    holes: 1,
    seed: c.seed + 7,
  }))
  const offset = -0.16
  for (const [i, c] of lateral.entries()) {
    const sac = cisternaPrim(c, i + 1, false)
    sac.min[2] += offset
    sac.max[2] += offset
    groups[i + 1].push({ ...sac, f: (x, y, z) => sac.f(x, y, z - offset) })
    const a = rimPoint(GOLGI_CIS[i + 1], -0.13 - 0.09 * i, 0.88).p
    const b = rimPoint(c, Math.PI - 0.22, 0.83).p
    b.z += offset
    const bend = V(0.69, c.y + 0.07, offset + 0.065 * Math.cos(2 * i))
    groups[i + 1].push(...curvePrims(new THREE.CatmullRomCurve3([a, bend, b]), () => 0.026))
  }

  // Track bud centers in local Golgi space so free secretory vesicles keep clear of attached buds.
  const budCenters: V3[] = []

  // Cis: an incoming carrier fusing smoothly with the convex cis shoulder.
  {
    const c = GOLGI_CIS[0]
    const x = -0.14
    const z = 0.09
    const top = V(x, golgiH(c, x, z), z)
    const ves = top.clone().add(V(-0.02, -c.tb - 0.075, 0.015))
    groups[0].push(capsulePrim(top, ves, 0.025, 0.021), spherePrim(ves, 0.049))
    budCenters.push(ves)
  }

  // Trans cisterna: plump secretory buds pinching directly off the dilated margins.
  {
    const c = GOLGI_CIS[4]
    for (const psi of [2.15, Math.PI, 4.15]) {
      const { p, out } = rimPoint(c, psi, 0.92)
      const dir = out
        .clone()
        .add(V(0, 0.32, 0))
        .normalize()
      groups[4].push(...budPrims(p, dir, 0.022, 0.052, 0.052))
      budCenters.push(p.clone().addScaledVector(dir, 0.052 + 0.052 * 0.82))
    }
  }

  // Trans-Golgi network: compact, plump anastomosing secretory tubules and buds (no spindly antennae).
  const tips: V3[] = []
  {
    const c = GOLGI_CIS[5]
    const psis = [0.32, 1.22, 1.75, 2.08, 2.65, 3.25, 3.9, 4.5, 5.44]
    psis.forEach((psi, i) => {
      const { p, out } = rimPoint(c, psi, 0.9)
      const up = V(0, 1, 0)
      const side = out
        .clone()
        .cross(up)
        .normalize()
        .multiplyScalar(rv() > 0.5 ? 1 : -1)
      const p1 = p.clone().addScaledVector(out, 0.085).addScaledVector(up, 0.056)
      const p2 = p1
        .clone()
        .addScaledVector(out, 0.065)
        .addScaledVector(side, 0.045)
        .addScaledVector(up, 0.064)
      const curve = new THREE.CatmullRomCurve3([p.clone().addScaledVector(out, -0.025), p1, p2])
      groups[5].push(...curvePrims(curve, (t) => 0.03 - 0.004 * t, 0.028))
      tips.push(p2)
      if (i % 2 === 0) {
        const dir = p2.clone().sub(p1).normalize()
        groups[5].push(...budPrims(p2, dir, 0.021, 0.052, 0.058))
        budCenters.push(p2.clone().addScaledVector(dir, 0.052 + 0.058 * 0.82))
      }
    })
    for (let i = 1; i < tips.length - 1; i += 2) {
      const a = tips[i]
      const b = tips[i + 1]
      if (a.distanceTo(b) > 0.42) continue
      const m = a
        .clone()
        .lerp(b, 0.5)
        .add(V(0, 0.082, 0))
      groups[5].push(...curvePrims(new THREE.CatmullRomCurve3([a, m, b]), () => 0.026, 0.028))
    }
  }

  // Subtle cis → trans biochemical maturation gradient (cooler ER-facing plum-mauve → warm secretory rose)
  // combined with organic inter-cisternal cleft depth shading & soft luminance lift on the dilated rims.
  const cCis = new THREE.Color("#804B88")
  const cTrans = new THREE.Color("#DB7194")
  const geo = meshImplicit(groups.flat(), {
    voxel: 0.022,
    k: 0.014,
    color: (p, out) => {
      out.copy(cCis).lerp(cTrans, smoothstep(-0.48, 0.54, p.y))
      // Locate nearest cisterna planform distance to lift dilated outer margins and deepen tucked clefts.
      let bestDy = Infinity
      let bestIndex = 0
      const stack = p.x < 0.69 ? GOLGI_CIS : lateral
      const z = stack === lateral ? p.z - offset : p.z
      for (let i = 0; i < stack.length; i++) {
        const dy = Math.abs(p.y - golgiH(stack[i], p.x, z))
        if (dy < bestDy) {
          bestDy = dy
          bestIndex = i
        }
      }
      const bestD2 = planform(stack[bestIndex], p.x, z, bestIndex === GOLGI_CIS.length - 1)
      const rimGlow = smoothstep(-0.2, -0.02, bestD2)
      const shade = THREE.MathUtils.lerp(0.65, 1.14, rimGlow)
      out.multiplyScalar(shade)
    },
  })
  applyTriplanarUVs(geo, 1.9)
  geo.computeBoundingSphere()

  // Free carriers seated cleanly beyond the cis & trans budding zones (no collision with ER or attached buds).
  const incoming = [V(-0.18, -0.66, 0.22), V(0.22, -0.64, -0.22)]
  const outgoing = [V(-0.34, 0.94, 0.26), V(0.14, 0.92, -0.28), V(-0.92, 0.64, 0.08)]
  // A pinched neck connects the translucent bud to the camera-facing trans shoulder.
  const { p } = rimPoint(GOLGI_CIS[5], 0.84, 0.84)
  const pos = p.clone().add(V(0.035, 0.19, 0.055))
  const neckGeo = sweep(
    new THREE.LineCurve3(p, pos),
    (t) => 0.022 + 0.026 * (2 * t - 1) ** 2,
    12,
    12,
    true,
    (_, out) => out.copy(cTrans)
  )
  applyTriplanarUVs(neckGeo, 1.9)
  const budLysosome = { pos, neckGeo, r: 0.095 }
  budCenters.push(pos)
  return { geo, incoming, outgoing, budCenters, budLysosome }
}

/* =====================================================================================
 * Mitochondrial inner membrane: one continuous surface — the inner boundary with smooth rounded
 * lamellar cristae folding in from alternating opposing walls (eliminating angular cross-fold
 * creases). The cutaway wedge is clipped per pixel with the same meridian planes as the outer cut.
 * ===================================================================================== */

export function mitoInnerMembrane(
  o: ShellOptions,
  kIn: number,
  seed: number,
  colors: { wall: string; crista: string },
  voxel = 0.018
) {
  const [sx, sy, sz] = o.scale
  const amp = o.amp ?? 0.06
  const freq = o.freq ?? 1.4
  const nn = V()
  const fe = (x: number, y: number, z: number) => {
    const qx = x / sx
    const qy = y / sy
    const qz = z / sz
    const e = Math.sqrt(qx * qx + qy * qy + qz * qz) + 1e-9
    nn.set(qx / e, qy / e, qz / e)
    const r =
      (1 + amp * noise3(nn.x * freq, nn.y * freq, nn.z * freq, o.seed ?? 1)) *
      (o.shape ? o.shape(nn) : 1) *
      kIn
    const gl = Math.sqrt((qx / sx) ** 2 + (qy / sy) ** 2 + (qz / sz) ** 2)
    return ((e - r) * e) / Math.max(gl, 1e-6)
  }
  const r = rng(seed * 101 + 7)
  const halfL = sy * kIn
  const rxz = ((sx + sz) / 2) * kIn
  const TC = 0.025
  const backPsi = (o.gapStart ?? 0) + (o.gapLength ?? 0) * 0.5 + Math.PI
  // Alternating smooth lamellar invaginations projecting inward from opposite lateral walls into the
  // matrix (no crossing oblique planes, no sharp V-creases).
  const cristae = [-0.42, -0.25, -0.08, 0.09, 0.26, 0.42].map((y0, i) => {
    const yi = y0 * (halfL / 0.6) + (r() - 0.5) * 0.018
    const psi = backPsi + (i % 2 === 0 ? -0.78 : 0.78) + (r() - 0.5) * 0.16
    const R = rxz * Math.sqrt(Math.max(0.08, 1 - (yi / halfL) ** 2))
    const depth = (i % 2 ? 0.56 : 0.66) + (r() - 0.5) * 0.06
    return {
      yi,
      R,
      ux: Math.cos(psi),
      uz: Math.sin(psi),
      c: R * (1 - 2 * depth),
      tilt: (r() - 0.5) * 0.09,
      bow: (r() - 0.5) * 0.2,
      ph: r() * 6,
    }
  })
  /** 1 at the rounded free crest of the nearest crista → 0 at its junction with the inner boundary wall. */
  let tipK = 0
  const cU = (x: number, y: number, z: number) => {
    let d = 1e3
    for (const c of cristae) {
      const s = x * c.ux + z * c.uz
      const sp = -x * c.uz + z * c.ux
      const ds = s - c.c
      // Smoothly arched organic lamellar folds with gentle undulation.
      const yc = c.yi + c.tilt * s + c.bow * ds * ds + 0.008 * Math.sin(7 * sp + c.ph)
      const dy = Math.abs(y - yc)
      // Plump rounded free rim, gently tapering toward the crista junction.
      const tc = TC * (0.9 + 0.36 * Math.exp(-((ds / 0.048) ** 2)))
      const dc = (ds < 0 ? Math.hypot(ds, dy) : dy) - tc
      if (dc < d) {
        d = dc
        tipK = Math.exp(-Math.max(ds, 0) / Math.max(0.055, (c.R - c.c) * 0.62))
      }
    }
    return d
  }
  const g0 = o.gapStart ?? 0
  const g1 = g0 + (o.gapLength ?? 0)
  const nA = V(-Math.sin(g0), 0, Math.cos(g0))
  const nB = V(Math.sin(g1), 0, -Math.cos(g1))
  const inset = voxel * 0.8
  const bx = sx * kIn * 1.2
  const by = sy * kIn * 1.2
  const bz = sz * kIn * 1.2
  const prim: Prim = {
    min: [-bx, -by, -bz],
    max: [bx, by, bz],
    f: (x, y, z) => {
      // Finish the surface inside the retained half-spaces. Cutting through
      // the lamellae in the fragment shader would leave their ends open.
      const w = Math.min(x * nA.x + z * nA.z, x * nB.x + z * nB.z) + inset
      const d = fe(x, y, z)
      if (d > voxel || w > voxel) return Math.max(d, w)
      // Join the thin wall and six rounded lamellae, then trim to the capsule.
      const m = Math.max(d, smin(-d - 0.029, cU(x, y, z), 0.021))
      return smax(m, w, 0.024)
    },
  }
  const wall = new THREE.Color(colors.wall)
  const cr = new THREE.Color(colors.crista)
  const root = cr.clone().lerp(wall, 0.32)
  const fold = new THREE.Color()
  const geo = meshImplicit([prim], {
    voxel,
    color: (p, out) => {
      const c = cU(p.x, p.y, p.z)
      const t = 1 - smoothstep(0.002, 0.035, c)
      fold.copy(root).lerp(cr, tipK)
      out
        .copy(wall)
        .lerp(fold, t)
        .multiplyScalar(0.69 + 0.43 * smoothstep(-0.02, 0.14, -fe(p.x, p.y, p.z)))
    },
  })
  const planes = [new THREE.Plane(nA.clone().negate(), 0), new THREE.Plane(nB.clone().negate(), 0)]
  // Recess the matrix behind the crest line so the folds cast soft tonal bands.
  const backX = Math.cos(backPsi),
    backZ = Math.sin(backPsi)
  const matrix = meshImplicit(
    [
      {
        ...prim,
        f: (x, y, z) =>
          smax(
            fe(x, y, z) + 0.022,
            0.103 + 0.016 * Math.sin(18 * y) - backX * x - backZ * z,
            0.035
          ),
      },
    ],
    { voxel: 0.026 }
  )
  return { geo, matrix, planes }
}

/* =====================================================================================
 * Smooth ER: one interconnected tubular network (smoothly varying radius, organic junctions).
 * ===================================================================================== */

/**
 * Smooth-ER network: one implicit surface for all anastomosing tubules, soft 3-way junction
 * swellings, bulbous coral-like terminal lobes, and budding vesicles (sphere + narrow neck).
 * Optional `tint`: vertices near the roots take the rough-ER colour and blend into the SER colour,
 * so the sheet → tubule transition reads as one continuous membrane rather than a colour seam.
 */
export function serNetwork(
  paths: { pts: V3[]; r0: number; r1?: number; flare?: boolean; bulbous?: boolean }[],
  voxel = 0.018,
  k = 0.044,
  buds: { p: V3; r: number; neck: V3 }[] = [],
  tint?: { roots: V3[]; from: string; to: string; near: number; far: number },
  junctions: { p: V3; r: number }[] = []
) {
  const prims: Prim[] = []
  paths.forEach((p, i) => {
    if (p.pts.length < 2) return
    const curve = new THREE.CatmullRomCurve3(p.pts, false, "centripetal")
    prims.push(
      ...curvePrims(
        curve,
        (t) =>
          THREE.MathUtils.lerp(p.r0, p.r1 ?? p.r0, t) *
          (1 + 0.12 * Math.sin(t * 8.5 + i * 2.1)) *
          (p.flare ? 1 + 0.26 * (1 - smoothstep(0, 0.24, t)) : 1) *
          (p.bulbous ? 1 + 0.22 * smoothstep(0.66, 1, t) : 1),
        0.036
      )
    )
  })
  for (const j of junctions) prims.push(spherePrim(j.p, j.r))
  for (const b of buds) {
    prims.push(capsulePrim(b.neck, b.p, b.r * 0.34, b.r * 0.42))
    prims.push(spherePrim(b.p, b.r))
  }
  const cFrom = new THREE.Color(tint?.from ?? "#ffffff")
  const cTo = new THREE.Color(tint?.to ?? "#ffffff")
  const cShade = new THREE.Color()
  const geo = meshImplicit(prims, {
    voxel,
    k,
    color: tint
      ? (p, out) => {
          let d = Infinity
          for (const r of tint.roots) d = Math.min(d, p.distanceTo(r))
          out.copy(cFrom).lerp(cTo, smoothstep(tint.near, tint.far, d))
          // Subtle organic curvature/elevation shading so outer coral lobes glow softly above recessed undersides.
          const lift =
            1 +
            0.055 * smoothstep(-0.35, 0.45, p.y) -
            0.26 * (1 - smoothstep(2.26, 2.79, Math.hypot(p.x, p.z)))
          cShade.copy(out).multiplyScalar(lift)
          out.copy(cShade)
        }
      : undefined,
  })
  return applyTriplanarUVs(geo, 0.95)
}
