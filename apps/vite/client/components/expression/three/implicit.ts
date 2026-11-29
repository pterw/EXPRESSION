// Sparse implicit-surface mesher (surface nets with gradient projection).
// Used where a biological membrane must be ONE continuous surface: branching tubules with organic
// junctions, budding vesicles with narrow necks, fenestrated sheets and folded inner membranes.
// Only lattice points inside each primitive's padded bounding box are evaluated, so thin structures
// stay cheap. Output: indexed geometry with gradient normals, consistent winding, optional colours.
import * as THREE from "three"

export type Field = (x: number, y: number, z: number) => number

export interface Prim {
  min: [number, number, number]
  max: [number, number, number]
  f: Field
}

/** Polynomial smooth minimum (k = blend radius). */
export function smin(a: number, b: number, k: number) {
  if (k <= 0) return a < b ? a : b
  const h = Math.max(k - Math.abs(a - b), 0) / k
  return Math.min(a, b) - h * h * k * 0.25
}
export const smax = (a: number, b: number, k: number) => -smin(-a, -b, k)

/** Round cone between a (radius ra) and b (radius rb); a capsule when ra = rb. */
export function capsulePrim(a: THREE.Vector3, b: THREE.Vector3, ra: number, rb = ra): Prim {
  const ax = a.x
  const ay = a.y
  const az = a.z
  const bx = b.x - ax
  const by = b.y - ay
  const bz = b.z - az
  const l2 = bx * bx + by * by + bz * bz
  const r = Math.max(ra, rb)
  return {
    min: [Math.min(a.x, b.x) - r, Math.min(a.y, b.y) - r, Math.min(a.z, b.z) - r],
    max: [Math.max(a.x, b.x) + r, Math.max(a.y, b.y) + r, Math.max(a.z, b.z) + r],
    f: (x, y, z) => {
      const px = x - ax
      const py = y - ay
      const pz = z - az
      let t = l2 > 1e-12 ? (px * bx + py * by + pz * bz) / l2 : 0
      t = t < 0 ? 0 : t > 1 ? 1 : t
      const dx = px - bx * t
      const dy = py - by * t
      const dz = pz - bz * t
      return Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * t)
    },
  }
}

export function spherePrim(c: THREE.Vector3, r: number): Prim {
  return {
    min: [c.x - r, c.y - r, c.z - r],
    max: [c.x + r, c.y + r, c.z + r],
    f: (x, y, z) => Math.sqrt((x - c.x) ** 2 + (y - c.y) ** 2 + (z - c.z) ** 2) - r,
  }
}

/** Capsules along a smooth curve (one continuous tube) with a radius profile r(t). */
export function curvePrims(
  curve: THREE.Curve<THREE.Vector3>,
  r: (t: number) => number,
  step = 0.04
): Prim[] {
  const L = curve.getLength()
  const n = Math.max(2, Math.ceil(L / step))
  const out: Prim[] = []
  let a = curve.getPointAt(0)
  for (let i = 1; i <= n; i++) {
    const t = i / n
    const b = curve.getPointAt(t)
    out.push(capsulePrim(a, b, r((i - 1) / n), r(t)))
    a = b
  }
  return out
}

export interface ImplicitOptions {
  voxel: number
  /** Smooth-union radius between primitives (organic junctions). */
  k?: number
  /** Applied after the union: subtract openings, intersect with a cut region, etc. */
  post?: (d: number, x: number, y: number, z: number) => number
  /** Optional per-vertex colour (linear RGB). */
  color?: (p: THREE.Vector3, out: THREE.Color) => void
}

const S = 4096
const OFF = 2048
const key = (i: number, j: number, k: number) => ((i + OFF) * S + (j + OFF)) * S + (k + OFF)
const BIG = 1e3
const EDGES = [
  [0, 1],
  [2, 3],
  [4, 5],
  [6, 7],
  [0, 2],
  [1, 3],
  [4, 6],
  [5, 7],
  [0, 4],
  [1, 5],
  [2, 6],
  [3, 7],
]

/** Builds the field function for a primitive set (also usable for diagnostics). */
export function implicitField(prims: Prim[], o: ImplicitOptions): Field {
  const h = o.voxel
  const k = o.k ?? 0
  const pad = k + 2.5 * h
  const B = h * 8
  const lo = prims.map((p) => [p.min[0] - pad, p.min[1] - pad, p.min[2] - pad])
  const hi = prims.map((p) => [p.max[0] + pad, p.max[1] + pad, p.max[2] + pad])
  const buckets = new Map<number, number[]>()
  prims.forEach((_, idx) => {
    for (let i = Math.floor(lo[idx][0] / B); i <= Math.floor(hi[idx][0] / B); i++)
      for (let j = Math.floor(lo[idx][1] / B); j <= Math.floor(hi[idx][1] / B); j++)
        for (let l = Math.floor(lo[idx][2] / B); l <= Math.floor(hi[idx][2] / B); l++) {
          const kk = key(i, j, l)
          const list = buckets.get(kk)
          if (list) list.push(idx)
          else buckets.set(kk, [idx])
        }
  })
  return (x, y, z) => {
    const list = buckets.get(key(Math.floor(x / B), Math.floor(y / B), Math.floor(z / B)))
    let d = BIG
    if (list) {
      for (const i of list) {
        const a = lo[i]
        const b = hi[i]
        if (x < a[0] || y < a[1] || z < a[2] || x > b[0] || y > b[1] || z > b[2]) continue
        d = smin(d, prims[i].f(x, y, z), k)
      }
    }
    return o.post ? o.post(d, x, y, z) : d
  }
}

export function meshImplicit(prims: Prim[], o: ImplicitOptions): THREE.BufferGeometry {
  const h = o.voxel
  const k = o.k ?? 0
  const pad = k + 2.5 * h
  const field = implicitField(prims, o)

  // 1. Sample the lattice only inside padded primitive boxes.
  const vals = new Map<number, number>()
  for (const p of prims) {
    const i0 = Math.floor((p.min[0] - pad) / h)
    const i1 = Math.ceil((p.max[0] + pad) / h)
    const j0 = Math.floor((p.min[1] - pad) / h)
    const j1 = Math.ceil((p.max[1] + pad) / h)
    const l0 = Math.floor((p.min[2] - pad) / h)
    const l1 = Math.ceil((p.max[2] + pad) / h)
    for (let i = i0; i <= i1; i++)
      for (let j = j0; j <= j1; j++)
        for (let l = l0; l <= l1; l++) {
          const kk = key(i, j, l)
          if (!vals.has(kk)) vals.set(kk, field(i * h, j * h, l * h))
        }
  }
  const get = (i: number, j: number, l: number) => vals.get(key(i, j, l)) ?? BIG

  // 2. One vertex per sign-changing cell (average of edge crossings).
  const cellVert = new Map<number, number>()
  const pos: number[] = []
  const c = new Float64Array(8)
  const decode = (kk: number): [number, number, number] => {
    const l = (kk % S) - OFF
    const t = Math.floor(kk / S)
    return [Math.floor(t / S) - OFF, (t % S) - OFF, l]
  }
  for (const kk of vals.keys()) {
    const [i, j, l] = decode(kk)
    let inside = 0
    for (let n = 0; n < 8; n++) {
      c[n] = get(i + (n & 1), j + ((n >> 1) & 1), l + ((n >> 2) & 1))
      if (c[n] < 0) inside++
    }
    if (inside === 0 || inside === 8) continue
    let sx = 0
    let sy = 0
    let sz = 0
    let cnt = 0
    for (const [a, b] of EDGES) {
      if (c[a] < 0 === c[b] < 0) continue
      const t = c[a] / (c[a] - c[b])
      sx += (a & 1) + t * ((b & 1) - (a & 1))
      sy += ((a >> 1) & 1) + t * (((b >> 1) & 1) - ((a >> 1) & 1))
      sz += ((a >> 2) & 1) + t * (((b >> 2) & 1) - ((a >> 2) & 1))
      cnt++
    }
    cellVert.set(kk, pos.length / 3)
    pos.push((i + sx / cnt) * h, (j + sy / cnt) * h, (l + sz / cnt) * h)
  }

  // 3. Quads across every sign-changing lattice edge.
  const quads: number[] = []
  const cv = (i: number, j: number, l: number) => cellVert.get(key(i, j, l))
  const quad = (a?: number, b?: number, cc?: number, d?: number) => {
    if (a === undefined || b === undefined || cc === undefined || d === undefined) return
    quads.push(a, b, cc, d)
  }
  for (const [kk, v0] of vals) {
    const [i, j, l] = decode(kk)
    const in0 = v0 < 0
    if (in0 !== get(i + 1, j, l) < 0)
      quad(cv(i, j - 1, l - 1), cv(i, j, l - 1), cv(i, j, l), cv(i, j - 1, l))
    if (in0 !== get(i, j + 1, l) < 0)
      quad(cv(i - 1, j, l - 1), cv(i, j, l - 1), cv(i, j, l), cv(i - 1, j, l))
    if (in0 !== get(i, j, l + 1) < 0)
      quad(cv(i - 1, j - 1, l), cv(i, j - 1, l), cv(i, j, l), cv(i - 1, j, l))
  }

  // 4. Project vertices onto the zero level set; normals from the field gradient.
  const nv = pos.length / 3
  const nor = new Float32Array(nv * 3)
  const e = h * 0.5
  const g = new THREE.Vector3()
  const grad = (x: number, y: number, z: number) =>
    g
      .set(
        field(x + e, y, z) - field(x - e, y, z),
        field(x, y + e, z) - field(x, y - e, z),
        field(x, y, z + e) - field(x, y, z - e)
      )
      .multiplyScalar(1 / (2 * e))
  for (let v = 0; v < nv; v++) {
    let x = pos[v * 3]
    let y = pos[v * 3 + 1]
    let z = pos[v * 3 + 2]
    for (let it = 0; it < 3; it++) {
      const d = field(x, y, z)
      grad(x, y, z)
      const g2 = g.lengthSq()
      if (g2 < 1e-10) break
      const s = d / g2
      const mv = Math.min(1, h / Math.max(1e-9, Math.abs(s) * Math.sqrt(g2)))
      x -= g.x * s * mv
      y -= g.y * s * mv
      z -= g.z * s * mv
    }
    pos[v * 3] = x
    pos[v * 3 + 1] = y
    pos[v * 3 + 2] = z
    grad(x, y, z)
    if (g.lengthSq() > 1e-12) g.normalize()
    else g.set(0, 1, 0)
    nor[v * 3] = g.x
    nor[v * 3 + 1] = g.y
    nor[v * 3 + 2] = g.z
  }

  // 5. Triangles, wound to agree with the gradient (outward), degenerate ones dropped.
  const idx: number[] = []
  const A = new THREE.Vector3()
  const Bv = new THREE.Vector3()
  const Cv = new THREE.Vector3()
  const tri = (a: number, b: number, cc: number) => {
    if (a === b || b === cc || a === cc) return
    A.fromArray(pos, a * 3)
    Bv.fromArray(pos, b * 3).sub(A)
    Cv.fromArray(pos, cc * 3).sub(A)
    Bv.cross(Cv)
    if (Bv.lengthSq() < 1e-16) return
    const ref =
      Bv.x * (nor[a * 3] + nor[b * 3] + nor[cc * 3]) +
      Bv.y * (nor[a * 3 + 1] + nor[b * 3 + 1] + nor[cc * 3 + 1]) +
      Bv.z * (nor[a * 3 + 2] + nor[b * 3 + 2] + nor[cc * 3 + 2])
    if (ref >= 0) idx.push(a, b, cc)
    else idx.push(a, cc, b)
  }
  for (let q = 0; q < quads.length; q += 4) {
    tri(quads[q], quads[q + 1], quads[q + 2])
    tri(quads[q], quads[q + 2], quads[q + 3])
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3))
  if (o.color) {
    const col = new Float32Array(nv * 3)
    const p = new THREE.Vector3()
    const cc = new THREE.Color()
    for (let v = 0; v < nv; v++) {
      o.color(p.fromArray(pos, v * 3), cc)
      col[v * 3] = cc.r
      col[v * 3 + 1] = cc.g
      col[v * 3 + 2] = cc.b
    }
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3))
  }
  geo.setIndex(idx)
  geo.computeBoundingSphere()
  return geo
}
