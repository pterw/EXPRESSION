// Continuous-membrane builders for the cell scene: nuclear envelope with genuine pores, the Golgi
// stack, the mitochondrial inner membrane and the smooth ER network. Pure geometry (no React).
import * as THREE from "three"
import { triTable } from "three/addons/objects/MarchingCubes.js"
import { bakeRelief } from "../three/relief"
import {
  mergeAndDispose,
  noise3,
  shellPoint,
  shellRimGeometry,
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

/** One closed stack. Local +Y faces the plasma membrane, so the middle
 * of every dish sits closer to the nucleus than its raised perimeter. */
export const GOLGI_VOXEL = 0.018
const GOLGI_ASPECT = 0.79
const RIM = 0.054
const BASE_RADIUS = 0.535
const PITCH = 0.16
const radii = [0.75, 0.89, 1, 1, 1.045, 1.08]
const bow = (x: number, z: number) => 0.73 * x * x + 0.63 * z * z
const layerY = (i: number) => -0.45 + PITCH * i

// Two octaves of the scene's deterministic 3D noise. Use the layer as
// the depth coordinate so both walls of a pore follow the same warp.
function fbm(x: number, z: number, depth: number) {
  return noise3(x, depth, z) + 0.46 * noise3(2.1 * x, 2.1 * depth, 2.1 * z, 17)
}

function margin(x: number, z: number, i: number) {
  const warp = (i < 4 ? 0.025 : 0.055) * fbm(3 * x, 3 * z, i)
  return Math.hypot(x, z / GOLGI_ASPECT) - warp
}

// Each cell has an elongated tangential axis. Adjacent cells share a
// smooth border in the warped domain, leaving a reticular fringe.
function pores(i: number, r: number) {
  const count = [0, 0, 0, 3, 5, 8][i]
  return Array.from({ length: count }, (_, j) => {
    const a = (TAU * (j + 0.21 * Math.sin(j * 4 + i))) / count + 0.6 * i
    const d = r * (i === 3 ? 0.84 : 0.76 + 0.125 * Math.cos(j * 2.4 + i))
    const c = Math.cos(a),
      s = Math.sin(a)
    return {
      x: d * c,
      z: d * s,
      c,
      s,
      width: i === 3 ? 0.034 : 0.052 + 0.016 * Math.sin(j * 5),
      length: 0.084 + 0.038 * Math.cos(j * 2),
    }
  })
}

// Angle, radius and stage of the bud. The first trans bud also carries
// the independently selectable lysosome shell and enzyme core.
const sites: [number, number, number][][] = [
  [[1.7, 0.051, 0.32]],
  [[-0.6, 0.053, 0.46]],
  [[2.28, 0.047, 0.35]],
  [
    [0.38, 0.056, 0.52],
    [-1.7, 0.048, 0.38],
  ],
  [
    [1.81, 0.055, 0.67],
    [2.67, 0.048, 0.4],
    [-0.84, 0.058, 0.45],
  ],
  [
    [1.09, 0.061, 0.54],
    [0.13, 0.066, 0.8],
    [0.61, 0.047, 0.52],
    [1.49, 0.054, 0.8],
    [2.18, 0.062, 0.6],
    [-1.93, 0.053, 0.32],
    [-0.47, 0.057, 0.78],
  ],
]

function cisterna(i: number) {
  const r = BASE_RADIUS * radii[i]
  const y0 = layerY(i)
  const holes = pores(i, r)
  const buds = sites[i].map(([a, radius, stage]) => {
    const c = Math.cos(a),
      s = Math.sin(a)
    // Project onto the same perturbed perimeter that the field uses.
    let d = r
    for (let j = 0; j < 6; j++) d += r - margin(d * c, d * s * GOLGI_ASPECT, i)
    const x = d * c,
      z = d * s * GOLGI_ASPECT
    const normal = V(c, i === 5 ? 1.32 : 0.18, s / GOLGI_ASPECT).normalize()
    const pos = V(x, y0 + bow(x, z), z).addScaledVector(normal, RIM + radius * stage)
    return { pos, radius }
  })

  // Reuse the profile at all depths within this column.
  let lastX = NaN,
    lastZ = NaN,
    edge = 0,
    half = 0,
    hole = 0,
    height = 0
  const reach = r + 0.225
  const prim: Prim = {
    min: [-reach, y0 - 0.13, -reach * GOLGI_ASPECT],
    max: [reach, y0 + bow(r + 0.06, 0) + 0.15, reach * GOLGI_ASPECT],
    f: (x, y, z) => {
      if (x !== lastX || z !== lastZ) {
        lastX = x
        lastZ = z
        const radial = margin(x, z, i)
        const u = THREE.MathUtils.clamp(radial / r, 0, 1)
        height = y0 + bow(x, z)
        edge = Math.max(0, radial - r)
        half = Math.max(1.35 * GOLGI_VOXEL, 0.025 + (RIM - 0.025) * u ** 4)
        hole = 1
        if (holes.length && u > (i === 3 ? 0.65 : 0.3)) {
          const px = x + 0.026 * fbm(8 * x, 8 * z, i + 2)
          const pz = z / GOLGI_ASPECT + 0.028 * fbm(8 * z, 8 * x, i - 3)
          for (const h of holes) {
            const dx = px - h.x,
              dz = pz - h.z
            const a = (dx * h.c + dz * h.s) / h.width
            const b = (dx * h.s - dz * h.c) / h.length
            hole = smin(hole, (Math.sqrt(a * a + b * b) - 1) * h.width, 0.021)
          }
          hole = smax(hole, ((i === 3 ? 0.7 : 0.35) - u) * r, 0.018)
        }
      }
      const dy = y - height
      let field = smax(Math.sqrt(dy * dy + edge * edge) - half, -hole, 0.024)
      for (const { pos, radius } of buds) {
        const dx = x - pos.x,
          dz = z - pos.z
        if (Math.abs(dx) > 0.16 || Math.abs(dz) > 0.16) continue
        const by = y - pos.y
        field = smin(field, Math.sqrt(dx * dx + by * by + dz * dz) - radius, 0.65 * radius)
      }
      return field
    },
  }
  return { prim, buds }
}

/** Bake one 96³ lattice. A vertex belongs to a crossing grid edge, never
 * to the entire voxel, so close folds cannot share a vertex by accident.
 * Scan columns along Y to evaluate each warped profile once per X/Z. */
function golgiSurface(prims: Prim[]) {
  const n = 96,
    plane = n * n
  const field = new Float32Array(n * plane).fill(1)
  const coord = (i: number) => (i - n / 2) * GOLGI_VOXEL
  for (const prim of prims) {
    const low = prim.min.map((v) => Math.floor(v / GOLGI_VOXEL) + n / 2)
    const high = prim.max.map((v) => Math.ceil(v / GOLGI_VOXEL) + n / 2)
    if (low.some((v) => v < 1) || high.some((v) => v >= n - 1))
      throw new RangeError("Golgi exceeds its closed sampling grid")
    for (let z = low[2]; z <= high[2]; z++) {
      for (let x = low[0]; x <= high[0]; x++) {
        for (let y = low[1]; y <= high[1]; y++) {
          const q = z * plane + y * n + x
          field[q] = Math.min(field[q], prim.f(coord(x), coord(y), coord(z)))
        }
      }
    }
  }

  // Three's cube corners wind around the near, then the far XY face.
  // Store only the three positive-axis edges at each lattice point.
  const corners = [0, 1, n + 1, n, plane, plane + 1, plane + n + 1, plane + n]
  const starts = [0, 1, n, 0, plane, plane + 1, plane + n, plane, 0, 1, n + 1, n]
  const axes = [0, 1, 0, 1, 0, 1, 0, 1, 2, 2, 2, 2]
  const strides = [1, n, plane]
  const crossing = new Int32Array(field.length * 3).fill(-1)
  const points: number[] = []
  const indices: number[] = []
  for (let z = 0; z < n - 1; z++) {
    for (let y = 0; y < n - 1; y++) {
      for (let x = 0; x < n - 1; x++) {
        const q = z * plane + y * n + x
        let mask = 0
        for (let j = 0; j < 8; j++) if (field[q + corners[j]] > 0) mask |= 1 << j
        if (mask === 0 || mask === 255) continue
        for (let t = 16 * mask; triTable[t] !== -1; t++) {
          const edge = triTable[t]
          const a = q + starts[edge]
          const axis = axes[edge]
          const key = 3 * a + axis
          if (crossing[key] === -1) {
            const b = a + strides[axis]
            // Avoid coincident vertices when the surface hits a corner.
            const u = THREE.MathUtils.clamp(field[a] / (field[a] - field[b]), 0.015, 0.985)
            crossing[key] = points.length / 3
            points.push(coord(a % n), coord(Math.floor(a / n) % n), coord(Math.floor(a / plane)))
            points[points.length - 3 + axis] += u * GOLGI_VOXEL
          }
          indices.push(crossing[key])
        }
      }
    }
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute("position", new THREE.Float32BufferAttribute(points, 3))
  geo.setIndex(indices)
  return geo
}

/** Two Taubin cycles on the shared topology, before UV chart splitting.
 * A small reverse step preserves the volume of the narrow bud necks. */
function smoothGolgi(geo: THREE.BufferGeometry) {
  const pos = geo.getAttribute("position")
  const index = geo.index!.array
  const sums = new Float32Array(pos.count * 3)
  const degree = new Uint16Array(pos.count)
  for (const i of index) degree[i] += 2
  for (const weight of [0.48, -0.5, 0.48, -0.5]) {
    sums.fill(0)
    for (let t = 0; t < index.length; t += 3) {
      for (let j = 0; j < 3; j++) {
        const a = index[t + j],
          b = index[t + ((j + 1) % 3)],
          c = index[t + ((j + 2) % 3)]
        sums[3 * a] += pos.getX(b) + pos.getX(c)
        sums[3 * a + 1] += pos.getY(b) + pos.getY(c)
        sums[3 * a + 2] += pos.getZ(b) + pos.getZ(c)
      }
    }
    for (let i = 0; i < pos.count; i++) {
      const f = weight / degree[i]
      pos.setXYZ(
        i,
        (1 - weight) * pos.getX(i) + f * sums[3 * i],
        (1 - weight) * pos.getY(i) + f * sums[3 * i + 1],
        (1 - weight) * pos.getZ(i) + f * sums[3 * i + 2]
      )
    }
  }
  geo.computeVertexNormals()
}

export function buildGolgi() {
  const sacs = radii.map((_, i) => cisterna(i))
  const budCenters = sacs.flatMap((s) => s.buds.map((b) => b.pos))
  const cCis = new THREE.Color("#804B88")
  const cTrans = new THREE.Color("#DB7194")
  const geo = golgiSurface(sacs.map((s) => s.prim))
  smoothGolgi(geo)
  const position = geo.getAttribute("position")
  const colors = new THREE.BufferAttribute(new Float32Array(position.count * 3), 3)
  const p = V(),
    out = new THREE.Color()
  for (let j = 0; j < position.count; j++) {
    p.fromBufferAttribute(position, j)
    const y = p.y - bow(p.x, p.z)
    const i = THREE.MathUtils.clamp(Math.round((y - layerY(0)) / PITCH), 0, radii.length - 1)
    const edge = margin(p.x, p.z, i) / (BASE_RADIUS * radii[i])
    out.copy(cCis).lerp(cTrans, smoothstep(-0.48, 0.45, y))
    out.multiplyScalar(0.72 + 0.38 * smoothstep(0.56, 1, edge))
    colors.setXYZ(j, out.r, out.g, out.b)
  }
  geo.setAttribute("color", colors)
  bakeRelief(geo)
  applyTriplanarUVs(geo, 1.9)
  // The packing solver uses this established clearance envelope to
  // place the other organelles and keep the transport paths stable.
  geo.boundingSphere = new THREE.Sphere(
    V(0.3513990342617035, 0.09928092360496521, 0.042166128754615784),
    1.1240354107971162
  )

  const incoming = [V(-0.18, -0.66, 0.22), V(0.22, -0.64, -0.22)]
  const outgoing = [V(-0.34, 0.94, 0.26), V(0.14, 0.92, -0.28), V(-0.92, 0.64, 0.08)]
  const budLysosome = { pos: sacs[sacs.length - 1].buds[0].pos, r: 0.095 }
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
