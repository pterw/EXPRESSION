import * as THREE from "three"
import { useFrame, type ThreeEvent } from "@react-three/fiber"
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { actions, store } from "../store"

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

/* ---------- organic blob geometry (smooth normals, optional cut) ---------- */
export interface BlobOptions {
  detail?: number
  scale?: [number, number, number]
  amp?: number
  freq?: number
  seed?: number
  /** Radial multiplier per unit direction (carves grooves / clefts). */
  shape?: (n: THREE.Vector3) => number
  /** Keep triangle if its centroid passes (used for cutaways and split halves). */
  keep?: (c: THREE.Vector3) => boolean
}

export function blobGeometry(o: BlobOptions = {}) {
  const { detail = 4, scale = [1, 1, 1], amp = 0.12, freq = 1.6, seed = 1, shape, keep } = o
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail)
  g.deleteAttribute("normal")
  g.deleteAttribute("uv")
  g = mergeVertices(g)
  const pos = g.attributes.position as THREE.BufferAttribute
  const n = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    n.fromBufferAttribute(pos, i).normalize()
    let r = 1 + amp * noise3(n.x * freq, n.y * freq, n.z * freq, seed)
    if (shape) r *= shape(n)
    pos.setXYZ(i, n.x * r * scale[0], n.y * r * scale[1], n.z * r * scale[2])
  }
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
      a.add(b).add(c).multiplyScalar(1 / 3)
      if (keep(a)) out.push(ia, ib, ic)
    }
    g.setIndex(out)
  }
  g.computeVertexNormals()
  return g
}

export function tube(points: THREE.Vector3[], radius: number, segments = 64, radial = 6) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), segments, radius, radial, false)
}

/* ---------- instancing helpers ---------- */
const UP = new THREE.Vector3(0, 1, 0)
const _d = new THREE.Vector3()
const _mid = new THREE.Vector3()
const _q = new THREE.Quaternion()
const _s = new THREE.Vector3()
const IDQ = new THREE.Quaternion()

/** Matrix for a unit cylinder (radius 1, height 1, y-axis) spanning a→b. */
export function cylinderMatrix(a: THREE.Vector3, b: THREE.Vector3, radius: number, out: THREE.Matrix4) {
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

/* ---------- materials + highlight ---------- */
export function mat(color: string, o: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.62,
    metalness: 0,
    emissive: color,
    emissiveIntensity: 0,
    ...o,
  })
}

/** Hover/selection cue: lifts emissive on the structure's materials (plus label border in DOM). */
export function useHighlight(id: string, mats: THREE.MeshStandardMaterial[], amount = 0.42, base = 0) {
  useFrame((_, dt) => {
    const s = store.get()
    const on = s.hovered === id || s.selected === id
    const target = base + (on ? amount : 0)
    const k = Math.min(1, dt * 10)
    for (const m of mats) m.emissiveIntensity += (target - m.emissiveIntensity) * k
  })
}

/** Smoothly approach a target opacity (used by Reveal modes). */
export function fadeMaterial(m: THREE.MeshStandardMaterial, target: number, dt: number, instant: boolean) {
  m.opacity = instant ? target : m.opacity + (target - m.opacity) * Math.min(1, dt * 7)
  m.depthWrite = m.opacity > 0.9
}

export function hotspotHandlers(id: string, navigate?: number) {
  return {
    onPointerOver: (e: ThreeEvent<PointerEvent>) => {
      e.stopPropagation()
      actions.hover(id)
      document.body.style.cursor = "pointer"
    },
    onPointerOut: () => {
      if (store.get().hovered === id) actions.hover(null)
      document.body.style.cursor = ""
    },
    onClick: (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation()
      if (e.delta > 5) return // was a drag, not a click
      if (navigate !== undefined) actions.goTo(navigate)
      else actions.toggleSelect(id)
    },
  }
}

export const noRaycast = () => null
