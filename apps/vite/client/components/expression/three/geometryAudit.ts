// Development-only geometry diagnostics: triangle counts, bounds, non-finite data, degenerate
// triangles and simple ray / clearance checks. Results are logged once to the browser console
// (dev builds only) so the rebuilt biological meshes can be verified without visual inspection.
import * as THREE from "three"

export interface GeoStats {
  name: string
  tris: number
  verts: number
  nonFinite: number
  degenerate: number
  size: string
}

export function geoStats(name: string, geo: THREE.BufferGeometry): GeoStats {
  const pos = geo.attributes.position as THREE.BufferAttribute
  const nor = geo.attributes.normal as THREE.BufferAttribute | undefined
  let nonFinite = 0
  for (let i = 0; i < pos.array.length; i++) if (!Number.isFinite(pos.array[i])) nonFinite++
  if (nor)
    for (let i = 0; i < nor.array.length; i++) if (!Number.isFinite(nor.array[i])) nonFinite++
  const idx = geo.index
  const n = idx ? idx.count : pos.count
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  let degenerate = 0
  for (let i = 0; i < n; i += 3) {
    const ia = idx ? idx.getX(i) : i
    const ib = idx ? idx.getX(i + 1) : i + 1
    const ic = idx ? idx.getX(i + 2) : i + 2
    a.fromBufferAttribute(pos, ia)
    b.fromBufferAttribute(pos, ib).sub(a)
    c.fromBufferAttribute(pos, ic).sub(a)
    if (b.cross(c).lengthSq() < 1e-18) degenerate++
  }
  geo.computeBoundingBox()
  const s = new THREE.Vector3()
  geo.boundingBox?.getSize(s)
  return {
    name,
    tris: n / 3,
    verts: pos.count,
    nonFinite,
    degenerate,
    size: `${s.x.toFixed(2)}×${s.y.toFixed(2)}×${s.z.toFixed(2)}`,
  }
}

/** Distance to the first intersection of a ray with a geometry (Infinity if none). */
export function firstHit(
  geo: THREE.BufferGeometry,
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  far = 100
) {
  const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
  const ray = new THREE.Raycaster(origin, dir.clone().normalize(), 0, far)
  const hits = ray.intersectObject(mesh, false)
  ;(mesh.material as THREE.Material).dispose()
  return hits.length ? hits[0].distance : Infinity
}

export const isDev = () => {
  try {
    return !!import.meta.env?.DEV
  } catch {
    return false
  }
}

export function logAudit(title: string, rows: Record<string, unknown>[], notes: string[] = []) {
  if (!isDev() || typeof console === "undefined") return
  console.groupCollapsed(`[EXPRESSION geometry audit] ${title}`)
  if (rows.length) console.table(rows)
  for (const n of notes) console.info(n)
  console.groupEnd()
}
