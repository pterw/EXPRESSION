import * as THREE from "three"
import { bakeRelief } from "./relief"
import { useFrame, type ThreeEvent } from "@react-three/fiber"
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { actions, store } from "../store"
import { worldVisible, type Target } from "../labels"
import { lookSettings } from "./lookSettings"
import { isCaptureStill } from "./capture"
import { extendMaterialShader } from "./shaderExtension"

/* ---------- seeded randomness + cheap smooth noise ---------- */
export function rng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function noise3(x: number, y: number, z: number, seed = 0) {
  return (
    Math.sin(x * 1.7 + seed * 1.3 + Math.sin(y * 1.3 + seed)) * 0.5 +
    Math.sin(y * 2.1 + z * 1.1 + seed * 0.7) * 0.3 +
    Math.sin(z * 2.7 + x * 0.9 + seed * 2.1) * 0.2
  )
}

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Uniform angular sampling keeps the outline round without crowding triangles
 * at the poles. Beads use solid colours, so weld across the unused UV seam.
 */
export function beadGeometry(): THREE.BufferGeometry {
  const sphere = new THREE.IcosahedronGeometry(1, 2)
  sphere.deleteAttribute("uv")
  return mergeVertices(sphere)
}

/* ---------- organic blob geometry (smooth normals, optional cut) ---------- */
export interface BlobOptions {
  detail?: number
  scale?: [number, number, number]
  amp?: number
  freq?: number
  seed?: number
  /** Radial multiplier per unit direction (carves grooves / clefts). */
  shape?: (n: THREE.Vector3) => number
  /** Keep triangle if its centroid passes (used for split halves). */
  keep?: (c: THREE.Vector3) => boolean
  /**
   * Baked cavity shading: grooves and clefts (below the mean surface) are darkened through a
   * vertex colour, ridges slightly lifted. Gives form without shadows. Requires vertexColors.
   */
  cavity?: number
}

/** Vertex-colour multiplier for a radial deviation from the mean surface. */
export const cavityShade = (dev: number, k: number) => Math.min(1.08, Math.max(0.42, 1 + dev * k))

export function blobGeometry(o: BlobOptions = {}) {
  const {
    detail = 4,
    scale = [1, 1, 1],
    amp = 0.12,
    freq = 1.6,
    seed = 1,
    shape,
    keep,
    cavity = 0,
  } = o
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail)
  g.deleteAttribute("normal")
  g.deleteAttribute("uv")
  g = mergeVertices(g)
  const pos = g.attributes.position as THREE.BufferAttribute
  const n = new THREE.Vector3()
  const col = cavity ? new Float32Array(pos.count * 3) : null
  for (let i = 0; i < pos.count; i++) {
    n.fromBufferAttribute(pos, i).normalize()
    let r = 1 + amp * noise3(n.x * freq, n.y * freq, n.z * freq, seed)
    if (shape) r *= shape(n)
    pos.setXYZ(i, n.x * r * scale[0], n.y * r * scale[1], n.z * r * scale[2])
    if (col) col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = cavityShade(r - 1, cavity)
  }
  if (col) g.setAttribute("color", new THREE.BufferAttribute(col, 3))
  if (keep && g.index) {
    const idx = g.index
    const out: number[] = []
    const a = new THREE.Vector3()
    const b = new THREE.Vector3()
    const c = new THREE.Vector3()
    for (let i = 0; i < idx.count; i += 3) {
      const ia = idx.getX(i)
      const ib = idx.getX(i + 1)
      const ic = idx.getX(i + 2)
      a.fromBufferAttribute(pos, ia)
      b.fromBufferAttribute(pos, ib)
      c.fromBufferAttribute(pos, ic)
      a.add(b)
        .add(c)
        .multiplyScalar(1 / 3)
      if (keep(a)) out.push(ia, ib, ic)
    }
    g.setIndex(out)
  }
  g.computeVertexNormals()
  if (col) bakeRelief(g)
  g.computeBoundingSphere()
  return g
}

/** 5′ cap dome shared across message scenes (flattened on -X where it meets the RNA). */
export function capDomeGeometry(): THREE.BufferGeometry {
  return blobGeometry({
    detail: 5,
    scale: [0.13, 0.14, 0.14],
    amp: 0.04,
    freq: 2,
    seed: 44,
    shape: (n) => (n.x < 0 ? 1 - 0.45 * -n.x : 1),
  })
}

/* ---------- parametric cutaway shells with clean, continuous cut edges ---------- */
export interface ShellOptions {
  scale: [number, number, number]
  amp?: number
  freq?: number
  seed?: number
  /** Angular wedge removed around the y axis (x = cos θ, z = sin θ). */
  gapStart?: number
  gapLength?: number
  segU?: number
  segV?: number
  shape?: (n: THREE.Vector3) => number
}

const _sn = new THREE.Vector3()
/** Point on the shell surface at (θ, φ), radially scaled by k (k < 1 = inner leaflet). */
export function shellPoint(
  o: ShellOptions,
  theta: number,
  phi: number,
  k: number,
  out: THREE.Vector3
) {
  const { scale, amp = 0.06, freq = 1.4, seed = 1, shape } = o
  const sp = Math.sin(phi)
  _sn.set(Math.cos(theta) * sp, Math.cos(phi), Math.sin(theta) * sp)
  let r = 1 + amp * noise3(_sn.x * freq, _sn.y * freq, _sn.z * freq, seed)
  if (shape) r *= shape(_sn)
  r *= k
  return out.set(_sn.x * r * scale[0], _sn.y * r * scale[1], _sn.z * r * scale[2])
}

function gridIndex(segU: number, segV: number, flip: boolean, poleCap = false) {
  const idx: number[] = []
  for (let u = 0; u < segU; u++) {
    for (let v = 0; v < segV; v++) {
      const a = u * (segV + 1) + v
      const b = a + segV + 1
      // On spherical shells, vertices along v = 0 and v = segV collapse to single poles; skip the zero-area cap triangles.
      if (flip) {
        if (!poleCap || v > 0) idx.push(a, a + 1, b)
        if (!poleCap || v < segV - 1) idx.push(b, a + 1, b + 1)
      } else {
        if (!poleCap || v > 0) idx.push(a, b, a + 1)
        if (!poleCap || v < segV - 1) idx.push(b, b + 1, a + 1)
      }
    }
  }
  return idx
}

/** One leaflet of a cut shell (outer if flip=false; inner faces inward if flip=true). */
export function shellGeometry(o: ShellOptions, k = 1, flip = false, cavity = 0) {
  const { gapStart = 0, gapLength = 0, segU = 96, segV = 64, scale } = o
  const t0 = gapStart + gapLength
  const tl = Math.PI * 2 - gapLength
  const pos = new Float32Array((segU + 1) * (segV + 1) * 3)
  const col = cavity ? new Float32Array((segU + 1) * (segV + 1) * 3) : null
  const p = new THREE.Vector3()
  let i = 0
  for (let u = 0; u <= segU; u++) {
    const th = t0 + (tl * u) / segU
    for (let v = 0; v <= segV; v++) {
      shellPoint(o, th, (Math.PI * v) / segV, k, p)
      if (col) {
        const base = k * Math.hypot(_sn.x * scale[0], _sn.y * scale[1], _sn.z * scale[2])
        col[i] = col[i + 1] = col[i + 2] = cavityShade(p.length() / base - 1, cavity)
      }
      pos[i++] = p.x
      pos[i++] = p.y
      pos[i++] = p.z
    }
  }
  let g: THREE.BufferGeometry = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3))
  if (col) g.setAttribute("color", new THREE.BufferAttribute(col, 3))
  g.setIndex(gridIndex(segU, segV, flip, true))
  if (gapLength === 0) g = mergeVertices(g, 1e-5) // close the seam on whole shells
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}

/** Rounded lip joining outer (k=1) and inner (kIn) leaflets along both cut meridians. */
export function shellRimGeometry(o: ShellOptions, kIn: number, rows = 6) {
  const { gapStart = 0, gapLength = 0, segV = 64 } = o
  const edges = [
    { th: gapStart, dir: 1 },
    { th: gapStart + gapLength, dir: -1 },
  ]
  const positions: number[] = []
  const index: number[] = []
  const A = new THREE.Vector3()
  const B = new THREE.Vector3()
  const T = new THREE.Vector3()
  const P = new THREE.Vector3()
  let base = 0
  for (const e of edges) {
    for (let v = 0; v <= segV; v++) {
      const phi = (Math.PI * v) / segV
      shellPoint(o, e.th, phi, 1, A)
      shellPoint(o, e.th, phi, kIn, B)
      shellPoint(o, e.th + e.dir * 0.03, phi, (1 + kIn) / 2, T)
      T.sub(P.addVectors(A, B).multiplyScalar(0.5))
      if (T.lengthSq() > 1e-10) T.normalize()
      const w = A.distanceTo(B) * 0.5 * Math.sin(phi)
      for (let r = 0; r <= rows; r++) {
        const t = r / rows
        P.lerpVectors(A, B, t).addScaledVector(T, Math.sin(Math.PI * t) * w)
        positions.push(P.x, P.y, P.z)
      }
    }
    for (let v = 0; v < segV; v++) {
      for (let r = 0; r < rows; r++) {
        const a = base + v * (rows + 1) + r
        const b = a + rows + 1
        if (e.dir > 0) index.push(a, a + 1, b, b, a + 1, b + 1)
        else index.push(a, b, a + 1, b, b + 1, a + 1)
      }
    }
    base += (segV + 1) * (rows + 1)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  // Match both leaflets at the joins. The bevel alone would give the
  // boundary vertices the slope of the first and last strips.
  const [rx, ry, rz] = o.scale
  const normal = g.getAttribute("normal")
  for (let i = 0; i < normal.count; i++) {
    const r = i % (rows + 1)
    const v = Math.floor(i / (rows + 1)) % (segV + 1)
    const pole = v === 0 || v === segV
    const boundary = r === 0 || r === rows
    if (!boundary && !pole) continue
    const sign = r === rows ? -1 : 1
    if (boundary) {
      P.fromArray(positions, 3 * i)
      P.set(P.x / (rx * rx), P.y / (ry * ry), P.z / (rz * rz)).multiplyScalar(sign)
    } else {
      P.fromBufferAttribute(normal, i)
    }
    if ((boundary && pole) || P.lengthSq() <= 1e-10) P.set(0, v === 0 ? sign : -sign, 0)
    P.normalize()
    normal.setXYZ(i, P.x, P.y, P.z)
  }
  g.computeBoundingSphere()
  return g
}

export interface CutawayBevelRimOptions {
  outerRadiusX?: number
  outerRadiusY?: number
  innerRadiusX?: number
  innerRadiusY?: number
  depth?: number
  bevel?: number
  radialSegments?: number
  bevelSegments?: number
}

/**
 * Closed, outward-wound beveled elliptical/circular cutaway rim around the XY plane
 * for nuclear-pore collars and cutaway rings. Every shared vertex closes both loops seamlessly.
 */
export function cutawayBevelRimGeometry(
  options: CutawayBevelRimOptions = {}
): THREE.BufferGeometry {
  const outerX = Math.max(0.05, options.outerRadiusX ?? 1)
  const outerY = Math.max(0.05, options.outerRadiusY ?? outerX)
  const innerX = Math.min(outerX - 0.02, Math.max(0.01, options.innerRadiusX ?? outerX * 0.78))
  const innerY = Math.min(outerY - 0.02, Math.max(0.01, options.innerRadiusY ?? outerY * 0.78))
  const hz = Math.max(0.01, (options.depth ?? 0.18) * 0.5)
  const minSpan = Math.min(outerX - innerX, outerY - innerY)
  const bevel = Math.min(hz * 0.85, minSpan * 0.42, Math.max(0.002, options.bevel ?? 0.035))
  const segU = Math.max(12, Math.round(options.radialSegments ?? 64))
  const cornerSegs = Math.max(2, Math.round(options.bevelSegments ?? 4))

  // Build normalized cross-section (t in [0, 1] from inner->outer, z in [-hz, hz]) traversed CCW.
  const corners: { ct: number; cz: number; a0: number; dt: number; dz: number }[] = [
    // bottom-inner -> bottom-outer -> top-outer -> top-inner (CCW in (t, z) plane)
    { ct: bevel, cz: -hz + bevel, a0: Math.PI, dt: bevel, dz: bevel },
    { ct: 1 - bevel, cz: -hz + bevel, a0: 1.5 * Math.PI, dt: bevel, dz: bevel },
    { ct: 1 - bevel, cz: hz - bevel, a0: 0, dt: bevel, dz: bevel },
    { ct: bevel, cz: hz - bevel, a0: 0.5 * Math.PI, dt: bevel, dz: bevel },
  ]
  // Normalize bevel along t by minimum radial thickness so curvature stays uniform around ellipses.
  const bT = Math.min(0.42, bevel / minSpan)
  corners[0].ct = bT
  corners[0].dt = bT
  corners[1].ct = 1 - bT
  corners[1].dt = bT
  corners[2].ct = 1 - bT
  corners[2].dt = bT
  corners[3].ct = bT
  corners[3].dt = bT

  const profile: [number, number][] = []
  for (const c of corners) {
    for (let s = 0; s <= cornerSegs; s++) {
      const ang = c.a0 + (Math.PI * 0.5 * s) / cornerSegs
      profile.push([c.ct + Math.cos(ang) * c.dt, c.cz + Math.sin(ang) * c.dz])
    }
  }
  const segV = profile.length
  const positions = new Float32Array(segU * segV * 3)
  let ptr = 0
  for (let u = 0; u < segU; u++) {
    const th = (Math.PI * 2 * u) / segU
    const cos = Math.cos(th)
    const sin = Math.sin(th)
    for (let v = 0; v < segV; v++) {
      const [t, z] = profile[v]
      const rx = innerX + (outerX - innerX) * t
      const ry = innerY + (outerY - innerY) * t
      positions[ptr++] = cos * rx
      positions[ptr++] = sin * ry
      positions[ptr++] = z
    }
  }

  const index: number[] = []
  for (let u = 0; u < segU; u++) {
    const uNext = (u + 1) % segU
    for (let v = 0; v < segV; v++) {
      const vNext = (v + 1) % segV
      const a = u * segV + v
      const b = uNext * segV + v
      const c = u * segV + vNext
      const d = uNext * segV + vNext
      index.push(a, b, d, a, d, c)
    }
  }

  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(positions, 3))
  g.setIndex(index)
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}

/**
 * Closed "pillow" sheet with rounded edges: a mid-surface offset ±thickness·profile along its normal.
 * profile should reach 0 on the parameter boundary so both faces meet in a soft rim.
 */
export function pillowGeometry(
  mid: (u: number, v: number, out: THREE.Vector3) => void,
  profile: (u: number, v: number) => number,
  thickness: number,
  segU = 48,
  segV = 16
) {
  const P = new THREE.Vector3()
  const Pu = new THREE.Vector3()
  const Pv = new THREE.Vector3()
  const N = new THREE.Vector3()
  const pos: number[] = []
  const e = 1e-3
  for (const side of [1, -1]) {
    for (let iu = 0; iu <= segU; iu++) {
      for (let iv = 0; iv <= segV; iv++) {
        const u = iu / segU
        const v = iv / segV
        mid(Math.min(1, u + e), v, Pu)
        mid(Math.max(0, u - e), v, N)
        Pu.sub(N)
        mid(u, Math.min(1, v + e), Pv)
        mid(u, Math.max(0, v - e), N)
        Pv.sub(N)
        N.crossVectors(Pu, Pv)
        if (N.lengthSq() > 1e-14) N.normalize()
        mid(u, v, P)
        P.addScaledVector(N, side * thickness * profile(u, v))
        pos.push(P.x, P.y, P.z)
      }
    }
  }
  const n = (segU + 1) * (segV + 1)
  const idx: number[] = [...gridIndex(segU, segV, false)]
  for (const k of gridIndex(segU, segV, true)) idx.push(k + n)
  let g: THREE.BufferGeometry = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g = mergeVertices(g, 1e-4)
  g.computeVertexNormals()
  g.computeBoundingSphere()
  return g
}

/**
 * Swept tube with a variable radius and (optionally) rounded, closed ends: no open rims anywhere.
 * Rings are parallel-transported (no twisting) and normals are analytic, so thin filaments stay smooth.
 * color(t, out) writes an optional per-ring vertex colour (t = 0 → 1 along the curve).
 */
export function sweep(
  curve: THREE.Curve<THREE.Vector3>,
  radius: (t: number) => number,
  segments = 64,
  radial = 8,
  capped = true,
  color?: (t: number, out: THREE.Color) => void,
  growthDelay?: number
) {
  const L = Math.max(1e-4, curve.getLength())
  const r0 = radius(0)
  const r1 = radius(1)
  const c0 = capped ? Math.min(0.45, r0 / L) : 0
  const c1 = capped ? Math.min(0.45, r1 / L) : 0
  const CAP = 6
  const ts: number[] = []
  if (capped) for (let i = 0; i < CAP; i++) ts.push(c0 * (1 - Math.cos(((i / CAP) * Math.PI) / 2)))
  for (let i = 0; i <= segments; i++) ts.push(c0 + (1 - c0 - c1) * (i / segments))
  if (capped)
    for (let i = CAP - 1; i >= 0; i--) ts.push(1 - c1 * (1 - Math.cos(((i / CAP) * Math.PI) / 2)))
  const rad = (t: number) => {
    if (capped && t < c0) return r0 * Math.sqrt(Math.max(0, 1 - (1 - t / c0) ** 2))
    if (capped && t > 1 - c1) return r1 * Math.sqrt(Math.max(0, 1 - (1 - (1 - t) / c1) ** 2))
    return radius(t)
  }
  const radii = ts.map(rad)
  const rings = ts.length
  const pos = new Float32Array(rings * radial * 3)
  const nor = new Float32Array(rings * radial * 3)
  const col = color ? new Float32Array(rings * radial * 3) : null
  const gr = growthDelay !== undefined ? new Float32Array(rings * radial * 2) : null
  const P = new THREE.Vector3()
  const T = new THREE.Vector3()
  const Nn = new THREE.Vector3()
  const B = new THREE.Vector3()
  const D = new THREE.Vector3()
  const Q = new THREE.Vector3()
  const cc = new THREE.Color()
  curve.getTangentAt(0, T)
  Nn.set(0, 1, 0)
  if (Math.abs(T.y) > 0.9) Nn.set(1, 0, 0)
  Nn.addScaledVector(T, -Nn.dot(T)).normalize()
  let k = 0
  for (let i = 0; i < rings; i++) {
    const t = ts[i]
    curve.getPointAt(t, P)
    curve.getTangentAt(t, T)
    Nn.addScaledVector(T, -Nn.dot(T))
    if (Nn.lengthSq() < 1e-10) Nn.set(T.y, -T.x, 0)
    Nn.normalize()
    B.crossVectors(T, Nn)
    const ia = Math.max(0, i - 1)
    const ib = Math.min(rings - 1, i + 1)
    const dr = radii[ib] - radii[ia]
    const ds = (ts[ib] - ts[ia]) * L
    if (col && color) color(t, cc)
    for (let j = 0; j < radial; j++) {
      const ang = (j / radial) * Math.PI * 2
      D.copy(Nn).multiplyScalar(Math.cos(ang)).addScaledVector(B, Math.sin(ang))
      Q.copy(P).addScaledVector(D, radii[i])
      pos[k] = Q.x
      pos[k + 1] = Q.y
      pos[k + 2] = Q.z
      Q.copy(D).multiplyScalar(ds).addScaledVector(T, -dr).normalize()
      nor[k] = Q.x
      nor[k + 1] = Q.y
      nor[k + 2] = Q.z
      if (col) {
        col[k] = cc.r
        col[k + 1] = cc.g
        col[k + 2] = cc.b
      }
      if (gr) {
        const gi = (k / 3) * 2
        gr[gi] = t
        gr[gi + 1] = growthDelay!
      }
      k += 3
    }
  }
  const idx: number[] = []
  for (let i = 0; i < rings - 1; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * radial + j
      const b = i * radial + ((j + 1) % radial)
      const c = a + radial
      const d = b + radial
      idx.push(a, b, c, b, d, c)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3))
  g.setAttribute("normal", new THREE.BufferAttribute(nor, 3))
  if (col) g.setAttribute("color", new THREE.BufferAttribute(col, 3))
  if (gr) g.setAttribute("aGrowth", new THREE.BufferAttribute(gr, 2))
  g.setIndex(idx)
  g.computeBoundingSphere()
  return g
}

/** Smooth tube through points with rounded, closed ends (never an open, hollow rim). */
export function tube(
  points: THREE.Vector3[],
  radius: number,
  segments = 64,
  radial = 6,
  growthDelay?: number
) {
  return sweep(
    new THREE.CatmullRomCurve3(points),
    () => radius,
    segments,
    radial,
    true,
    undefined,
    growthDelay
  )
}

/* ---------- instancing helpers ---------- */
const UP = new THREE.Vector3(0, 1, 0)
const _d = new THREE.Vector3()
const _mid = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3()
const IDQ = new THREE.Quaternion()

/** Matrix for a unit cylinder (radius 1, height 1, y-axis) spanning a→b. */
export function cylinderMatrix(
  a: THREE.Vector3,
  b: THREE.Vector3,
  radius: number,
  out: THREE.Matrix4
) {
  _d.subVectors(b, a)
  const len = _d.length()
  _mid.addVectors(a, b).multiplyScalar(0.5)
  if (len < 1e-5) {
    _s.set(0, 0, 0)
    _q.identity()
  } else {
    _q.setFromUnitVectors(UP, _d.multiplyScalar(1 / len))
    _s.set(radius, len, radius)
  }
  return out.compose(_mid, _q, _s)
}

export function sphereMatrix(p: THREE.Vector3, s: number, out: THREE.Matrix4) {
  return out.compose(p, IDQ, _s.set(s, s, s))
}

/** Three bakes OPAQUE into the shader. Reuse it between transitions, never across them. */
export function setTransparency(material: THREE.Material, transparent: boolean) {
  if (material.transparent === transparent) return
  material.transparent = transparent
  material.needsUpdate = true
}

export function setFadeOpacity(material: THREE.Material, opacity: number) {
  material.opacity = opacity
  setTransparency(material, opacity < 0.999)
  material.depthWrite = opacity > 0.9
}

/* ---------- materials + highlight ---------- */
/**
 * Satin biological surface: zero metalness, a tight clearcoat highlight that traces curvature and
 * a light sheen tinted with the base colour (white sheen washed out silhouettes).
 * Emissive is reserved for highlight cues. This is the BASELINE response; role presets below refine it.
 */
export function mat(
  color: string,
  o: THREE.MeshPhysicalMaterialParameters = {}
): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color,
    roughness: 0.5,
    metalness: 0,
    clearcoat: 0.28,
    clearcoatRoughness: 0.28,
    sheen: 0.2,
    sheenRoughness: 0.5,
    sheenColor: new THREE.Color(color),
    emissive: color,
    emissiveIntensity: 0,
    ...o,
  })
}

/**
 * Optical roles (opt-in at each callsite; call-site overrides still win). Biological surfaces are not
 * all satin plastic: protein machinery is matte with a faint broad sheen, membranes keep a soft wet
 * coat, nucleic acids sit between the two, fibres and lipid tails are fully matte.
 * Vertex-coloured materials on a white base get no sheen (a white sheen would wash silhouettes).
 */
export type MaterialRole = "protein" | "membrane" | "nucleic" | "fibre" | "lipid"
export const ROLE: Record<MaterialRole, THREE.MeshPhysicalMaterialParameters> = {
  protein: {
    roughness: 0.64,
    clearcoat: 0.06,
    clearcoatRoughness: 0.5,
    sheen: 0.1,
    sheenRoughness: 0.75,
  },
  membrane: {
    roughness: 0.5,
    clearcoat: 0.16,
    clearcoatRoughness: 0.34,
    sheen: 0.12,
    sheenRoughness: 0.6,
  },
  nucleic: {
    roughness: 0.52,
    clearcoat: 0.08,
    clearcoatRoughness: 0.42,
    sheen: 0.06,
    sheenRoughness: 0.6,
  },
  fibre: { roughness: 0.72, clearcoat: 0, sheen: 0 },
  lipid: { roughness: 0.58, clearcoat: 0.04, clearcoatRoughness: 0.5, sheen: 0 },
}

export function roleParams(
  role: MaterialRole,
  color: string,
  o: THREE.MeshPhysicalMaterialParameters = {}
) {
  if (!lookSettings.get().roleMaterials) return o
  const white = color.toLowerCase() === "#ffffff" && !!o.vertexColors && o.sheenColor === undefined
  return { ...ROLE[role], ...(white ? { sheen: 0 } : {}), ...o }
}

/** Role-differentiated material; with ?xp-mat=baseline it returns the baseline mat() for A/B. */
export function roleMat(
  role: MaterialRole,
  color: string,
  o: THREE.MeshPhysicalMaterialParameters = {}
) {
  return mat(color, roleParams(role, color, o))
}

/**
 * Membrane-enclosed compartment material: front faces show the membrane, back faces (seen only
 * where a per-pixel cut opens the compartment) show the lumen in a deeper tone. Double-sided.
 */
export function lumenMaterial(
  color: string,
  lumen: string,
  o: THREE.MeshPhysicalMaterialParameters = {}
) {
  const m = mat(color, { side: THREE.DoubleSide, ...o })
  const lc = new THREE.Color(lumen)
  return extendMaterialShader(m, {
    id: "lumen",
    key: "lumen-v1",
    uniforms: { uLumen: { value: lc } },
    slots: {
      fragmentCommon: "uniform vec3 uLumen;",
      fragmentColorBase: "if (!gl_FrontFacing) diffuseColor.rgb = uLumen;",
    },
  })
}

/**
 * Hover/selection cue: lifts emissive on the structure's materials.
 * instanceKey undefined → any instance of the type; otherwise only that specific instance.
 */
export function useHighlight(
  id: string,
  mats: THREE.MeshStandardMaterial[],
  amount = 0.42,
  base = 0,
  instanceKey?: string | null
) {
  useFrame((_, dt) => {
    const s = store.get()
    const match = (sid: string | null, inst: string | null) =>
      sid === id && (instanceKey === undefined || inst === instanceKey)
    const on = match(s.hovered, s.hoveredInstance) || match(s.selected, s.selectedInstance)
    const target = base + (on ? amount : 0)
    let dirty = false
    for (const m of mats) {
      if (Math.abs(target - m.emissiveIntensity) > 1e-4) {
        dirty = true
        break
      }
    }
    if (!dirty) return
    const k = isCaptureStill() ? 1 : Math.min(1, dt * 10)
    for (const m of mats) {
      const next = m.emissiveIntensity + (target - m.emissiveIntensity) * k
      m.emissiveIntensity = Math.abs(target - next) <= 1e-4 ? target : next
    }
  })
}

/** Smoothly approach a target opacity (used by Reveal modes). */
export function fadeMaterial(
  m: THREE.MeshStandardMaterial,
  target: number,
  dt: number,
  instant: boolean
) {
  m.opacity = instant ? target : m.opacity + (target - m.opacity) * Math.min(1, dt * 7)
  m.depthWrite = m.opacity > 0.9
}

export type PickEvent = ThreeEvent<PointerEvent> | ThreeEvent<MouseEvent>
type InstanceOf = (e: PickEvent) => string | null

/** Pointer handlers: hover shows a tag, click selects (never navigates). Drags (>5px) are ignored. */
export function hotspotHandlers(id: string, instanceOf?: InstanceOf | string | null) {
  const inst = (e: PickEvent) =>
    typeof instanceOf === "function" ? instanceOf(e) : (instanceOf ?? null)
  return {
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation()
      actions.hover(id, inst(e))
      document.body.style.cursor = "pointer"
    },
    onPointerOut: (e: ThreeEvent<PointerEvent>) => {
      const s = store.get()
      if (s.hovered === id && s.hoveredInstance === inst(e)) actions.hover(null)
      document.body.style.cursor = ""
    },
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation()
      if (e.delta > 5) return // was a drag, not a click
      actions.toggleSelect(id, inst(e))
    },
  }
}

export const noRaycast = () => null

/** Merge geometries and immediately dispose every source BufferGeometry. */
export function mergeAndDispose(geos: THREE.BufferGeometry[]) {
  const merged = mergeGeometries(geos)!
  for (const g of geos) g.dispose()
  return merged
}

/** Dispose every BufferGeometry, Material (and any owned Texture) nested in plain objects / arrays. */
export function disposeResources(...roots: unknown[]) {
  const seen = new Set<unknown>()
  const walk = (x: unknown) => {
    if (!x || typeof x !== "object" || seen.has(x)) return
    seen.add(x)
    if ((x as THREE.BufferGeometry).isBufferGeometry) {
      ;(x as THREE.BufferGeometry).dispose()
      return
    }
    if ((x as THREE.Material).isMaterial) {
      const m = x as THREE.Material
      for (const v of Object.values(m)) {
        if (v && typeof v === "object" && (v as THREE.Texture).isTexture)
          (v as THREE.Texture).dispose()
      }
      m.dispose()
      return
    }
    if (Array.isArray(x)) {
      for (const item of x) walk(item)
      return
    }
    if (Object.getPrototypeOf(x) === Object.prototype) {
      for (const v of Object.values(x)) walk(v)
    }
  }
  for (const r of roots) walk(r)
}

/* ---------- live-transform targets for labels and focus ---------- */
const _m4 = new THREE.Matrix4()
const _lift = new THREE.Vector3()

export function objectTarget(
  get: () => THREE.Object3D | null | undefined,
  radius: number,
  lift = radius
): Target {
  return {
    focusRadius: radius,
    getWorldPosition: (out) => {
      const o = get()
      return o ? o.getWorldPosition(out) : out.set(0, -999, 0)
    },
    getLabelPosition: (out) => {
      const o = get()
      if (!o) return out.set(0, -999, 0)
      return o.getWorldPosition(out).add(_lift.set(0, lift, 0))
    },
    isVisible: () => {
      const o = get()
      return !!o && worldVisible(o)
    },
  }
}

export function instancedTarget(
  get: () => THREE.InstancedMesh | null | undefined,
  index: number,
  radius: number
): Target {
  const world = (out: THREE.Vector3) => {
    const m = get()
    if (!m || index >= m.count) return out.set(0, -999, 0)
    m.updateWorldMatrix(true, false)
    m.getMatrixAt(index, _m4)
    _m4.premultiply(m.matrixWorld)
    return out.setFromMatrixPosition(_m4)
  }
  return {
    focusRadius: radius,
    getWorldPosition: world,
    getLabelPosition: (out) => world(out).add(_lift.set(0, radius * 1.4, 0)),
    isVisible: () => {
      const m = get()
      return !!m && index < m.count && worldVisible(m)
    },
  }
}
