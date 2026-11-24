// Continuous-membrane builders for the cell scene: nuclear envelope with genuine pores, the Golgi
// stack, the mitochondrial inner membrane and the smooth ER network. Pure geometry (no React).
import * as THREE from "three"
import { noise3, shellPoint, shellRimGeometry, smoothstep, type ShellOptions } from "../three/helpers"
import { capsulePrim, curvePrims, meshImplicit, smax, smin, spherePrim, type Prim } from "../three/implicit"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { rng } from "../three/helpers"

type V3 = THREE.Vector3
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)
const TAU = Math.PI * 2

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
export const poreDims = (kIn: number): PoreDims => ({ aCh: 0.019, w: (1 - kIn) / 2, aOut: 0.064, aRm: 0.08, M: 24 })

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
  return shellPoint(o, Math.atan2(dir.z, dir.x), Math.acos(THREE.MathUtils.clamp(dir.y, -1, 1)), k, out)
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
  colors: { outer: string; inner: string; rim: string; lip: string },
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
      pushTri(a, b, a + 1)
      pushTri(b, b + 1, a + 1)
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
        if (r.t <= Math.PI / 2) cc.copy(cO).lerp(cR, Math.max(s, r.t === 0 ? 0.25 * smoothstep(D.aOut, aC, r.a) : 0))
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
      tris,
    )

    // Pore frame: mid-plane centre, surface normal from the actual outer surface.
    const oc = surf(o, d, kMid, V())
    const po = surf(o, d, 1, V())
    const eps = 0.004
    const p1 = surf(o, dirAt(d, e1, e2, eps, 0, V()), 1, V()).sub(surf(o, dirAt(d, e1, e2, eps, Math.PI, V()), 1, V()))
    const p2 = surf(o, dirAt(d, e1, e2, eps, Math.PI / 2, V()), 1, V()).sub(surf(o, dirAt(d, e1, e2, eps, -Math.PI / 2, V()), 1, V()))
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
    const r = B.x * (ref[a * 3] + ref[b * 3] + ref[c * 3]) + B.y * (ref[a * 3 + 1] + ref[b * 3 + 1] + ref[c * 3 + 1]) + B.z * (ref[a * 3 + 2] + ref[b * 3 + 2] + ref[c * 3 + 2])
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

  const geo = new THREE.BufferGeometry()
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3))
  geo.setIndex(tris)
  geo.computeVertexNormals()
  geo.computeBoundingSphere()
  return { geo, shellTris, frames, dims: D }
}

/** Lobed torus (ring axis = local z): an eightfold scaffold ring with an elliptical tube section. */
function lobedRing(R0: number, rT: number, rA: number, z: number, lobes: number, amp: number, segs: number, tube: number) {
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
  return mergeGeometries([
    lobedRing(channelR + 0.026, 0.0115, 0.0095, H0 + 0.006, 8, 0.32, 32, 5),
    lobedRing(channelR + 0.024, 0.0105, 0.009, -H0 - 0.006, 8, 0.32, 32, 5),
    lobedRing(channelR + 0.004, 0.0072, 0.0135, 0, 8, 0.28, 32, 5),
  ])!
}

/* =====================================================================================
 * Golgi apparatus: six individually shaped cisternae on curved ribbon mid-surfaces (cis → trans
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
  { y: -0.38, a: 0.44, b: 0.24, ox: 0.04, cx: 0.85, cz: 0.32, tb: 0.026, rr: 0.038, holes: 3, seed: 1 },
  { y: -0.23, a: 0.53, b: 0.28, ox: 0.0, cx: 0.88, cz: 0.3, tb: 0.027, rr: 0.04, holes: 2, seed: 2 },
  { y: -0.08, a: 0.6, b: 0.31, ox: -0.02, cx: 0.92, cz: 0.28, tb: 0.027, rr: 0.042, holes: 1, seed: 3 },
  { y: 0.07, a: 0.6, b: 0.3, ox: 0.0, cx: 0.97, cz: 0.28, tb: 0.028, rr: 0.044, holes: 2, seed: 4 },
  { y: 0.22, a: 0.53, b: 0.27, ox: 0.04, cx: 1.03, cz: 0.3, tb: 0.029, rr: 0.047, holes: 4, seed: 5 },
  { y: 0.37, a: 0.45, b: 0.24, ox: 0.08, cx: 1.1, cz: 0.32, tb: 0.03, rr: 0.048, holes: 6, seed: 6 },
]
/** Local x beyond which the stack is cut open to show the lumen (per-pixel clip plane). */
export const GOLGI_CUT_X = 0.3
const GN = 2.6

const golgiH = (c: Cis, x: number, z: number) =>
  c.y + c.cx * (x - c.ox) ** 2 + c.cz * z * z + 0.014 * Math.sin(4.3 * x + c.seed) * Math.cos(3.7 * z + c.seed * 0.7)
const golgiHx = (c: Cis, x: number, z: number) => 2 * c.cx * (x - c.ox) + 0.014 * 4.3 * Math.cos(4.3 * x + c.seed) * Math.cos(3.7 * z + c.seed * 0.7)
const golgiHz = (c: Cis, x: number, z: number) => 2 * c.cz * z - 0.014 * 3.7 * Math.sin(4.3 * x + c.seed) * Math.sin(3.7 * z + c.seed * 0.7)
const golgiB = (c: Cis, X: number) => c.b * (1 + 0.1 * Math.sin((3.1 * X) / c.a + c.seed * 1.7)) * (1 - (0.12 * X) / c.a)

/** Approximate signed planform distance (negative inside) of an irregular superellipse. */
function planform(c: Cis, x: number, z: number, lobed: boolean) {
  const X = x - c.ox
  const bx = golgiB(c, X)
  const ex = Math.abs(X) / c.a + 1e-6
  const ez = Math.abs(z) / bx + 1e-6
  let k0 = Math.pow(Math.pow(ex, GN) + Math.pow(ez, GN), 1 / GN)
  if (lobed) k0 *= 1 + 0.06 * Math.sin(5 * Math.atan2(z / bx, X / c.a) + c.seed)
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

function cisternaPrim(c: Cis, k: number, tgn: boolean): Prim {
  const r = rng(c.seed * 37 + 5)
  const holes: { x: number; z: number; r: number }[] = []
  for (let tries = 0; tries < 400 && holes.length < c.holes; tries++) {
    const ang = r() * TAU
    const e = 0.38 + r() * 0.34
    const X = Math.cos(ang) * e * c.a
    const z = Math.sin(ang) * e * golgiB(c, X)
    const rh = tgn ? 0.045 + r() * 0.025 : 0.034 + r() * 0.016
    const x = X + c.ox
    if (planform(c, x, z, tgn) > -(rh + c.rr + 0.03)) continue
    if (holes.some((h) => Math.hypot(h.x - x, h.z - z) < h.r + rh + 0.05)) continue
    holes.push({ x, z, r: rh })
  }
  const rc = c.rr * 0.9
  const zMax = c.b * 1.25 + c.rr
  return {
    min: [c.ox - c.a - c.rr - 0.02, c.y - c.rr - 0.06, -zMax],
    max: [c.ox + c.a + c.rr + 0.02, c.y + c.cx * (c.a + 0.1) ** 2 + c.cz * zMax * zMax + c.rr + 0.06, zMax],
    f: (x, y, z) => {
      const d2 = planform(c, x, z, tgn)
      const hx = golgiHx(c, x, z)
      const hz = golgiHz(c, x, z)
      const dm = (y - golgiH(c, x, z)) / Math.sqrt(1 + hx * hx + hz * hz)
      const slab = Math.max(d2 + rc * 0.6, Math.abs(dm) - c.tb)
      const rim = Math.hypot(d2 + rc, dm) - c.rr
      let d = smin(slab, rim, 0.02)
      for (const h of holes) d = smax(d, -(Math.hypot(x - h.x, z - h.z) - h.r), 0.02)
      void k
      return d
    },
  }
}

/** Budding profile: a narrow neck rooted inside the rim and a round vesicle at its tip. */
function budPrims(from: V3, dir: V3, neck: number, len: number, rv: number) {
  const tip = from.clone().addScaledVector(dir, len)
  const c = from.clone().addScaledVector(dir, len + rv * 0.85)
  return [capsulePrim(from, tip, neck * 1.25, neck), spherePrim(c, rv)]
}

export function buildGolgi() {
  const groups: Prim[][] = GOLGI_CIS.map((c, k) => [cisternaPrim(c, k, k === GOLGI_CIS.length - 1)])
  const rv = rng(733)

  // Cis: an incoming carrier fusing with the first cisterna through a short neck.
  {
    const c = GOLGI_CIS[0]
    const x = -0.12
    const z = 0.07
    const top = V(x, golgiH(c, x, z), z)
    const ves = top.clone().add(V(0, -c.tb - 0.085, 0))
    groups[0].push(capsulePrim(top, ves, 0.022, 0.024), spherePrim(ves, 0.052))
  }

  // Trans cisterna: buds pinching off its rim.
  {
    const c = GOLGI_CIS[4]
    for (const psi of [2.2, Math.PI, 4.1]) {
      const { p, out } = rimPoint(c, psi, 0.93)
      const dir = out.clone().add(V(0, 0.35, 0)).normalize()
      groups[4].push(...budPrims(p, dir, 0.024, 0.06, 0.055))
    }
  }

  // Trans-Golgi network: tubules from the last cisterna, joined into loops, ending in buds.
  const tips: V3[] = []
  {
    const c = GOLGI_CIS[5]
    const psis = [1.35, 1.95, 2.6, 3.25, 3.9, 4.55]
    psis.forEach((psi, i) => {
      const { p, out } = rimPoint(c, psi, 0.9)
      const up = V(0, 1, 0)
      const side = out.clone().cross(up).normalize().multiplyScalar(rv() > 0.5 ? 1 : -1)
      const p1 = p.clone().addScaledVector(out, 0.12).addScaledVector(up, 0.03)
      const p2 = p1.clone().addScaledVector(out, 0.09).addScaledVector(side, 0.05).addScaledVector(up, 0.035)
      const curve = new THREE.CatmullRomCurve3([p.clone().addScaledVector(out, -0.02), p1, p2])
      groups[5].push(...curvePrims(curve, (t) => 0.031 - 0.004 * t, 0.03))
      tips.push(p2)
      if (i % 2 === 0) {
        const dir = p2.clone().sub(p1).normalize()
        groups[5].push(...budPrims(p2, dir, 0.023, 0.05, 0.056))
      }
    })
    for (let i = 1; i < tips.length - 1; i += 2) {
      const a = tips[i]
      const b = tips[i + 1]
      if (a.distanceTo(b) > 0.36) continue
      const m = a.clone().lerp(b, 0.5).add(V(0, 0.04, 0))
      groups[5].push(...curvePrims(new THREE.CatmullRomCurve3([a, m, b]), () => 0.027, 0.03))
    }
  }

  const geos = groups.map((prims) => meshImplicit(prims, { voxel: 0.02, k: 0.026 }))
  const geo = mergeGeometries(geos)!
  geo.computeBoundingSphere()

  // Free carriers near each face (cis: arriving from the ER; trans: leaving for the surface).
  const incoming = [V(-0.24, -0.66, 0.16), V(0.14, -0.64, -0.16)]
  const outgoing = [V(-0.3, 0.72, 0.2), V(0.02, 0.7, -0.22), V(-0.72, 0.5, 0.05)]
  return { geo, incoming, outgoing }
}

/* =====================================================================================
 * Mitochondrial inner membrane: one continuous surface — the inner boundary with cristae folding
 * in from it through rounded junctions (the boundary of the matrix space). The cutaway wedge is
 * clipped per pixel with the same meridian planes as the outer-membrane cut.
 * ===================================================================================== */

export function mitoInnerMembrane(o: ShellOptions, kIn: number, seed: number, colors: { wall: string; crista: string }, voxel = 0.017) {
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
    const r = (1 + amp * noise3(nn.x * freq, nn.y * freq, nn.z * freq, o.seed ?? 1)) * (o.shape ? o.shape(nn) : 1) * kIn
    const gl = Math.sqrt((qx / sx) ** 2 + (qy / sy) ** 2 + (qz / sz) ** 2)
    return ((e - r) * e) / Math.max(gl, 1e-6)
  }
  const r = rng(seed * 101 + 7)
  const halfL = sy * kIn
  const rxz = ((sx + sz) / 2) * kIn
  const TC = 0.024
  const cristae = [-0.4, -0.24, -0.08, 0.08, 0.24, 0.4].map((y0, i) => {
    const yi = y0 * (halfL / 0.6) + (r() - 0.5) * 0.03
    const psi = seed * 1.3 + i * 2.4 + (r() - 0.5) * 0.5
    const R = rxz * Math.sqrt(Math.max(0.05, 1 - (yi / halfL) ** 2))
    const depth = (i % 2 ? 0.6 : 0.76) + (r() - 0.5) * 0.08
    return { yi, ux: Math.cos(psi), uz: Math.sin(psi), c: R * (1 - 2 * depth), tilt: (r() - 0.5) * 0.25, ph: r() * 6 }
  })
  const cU = (x: number, y: number, z: number) => {
    let d = 1e3
    for (const c of cristae) {
      const s = x * c.ux + z * c.uz
      const sp = -x * c.uz + z * c.ux
      const yc = c.yi + c.tilt * s + 0.016 * Math.sin(9 * sp + c.ph)
      const dy = Math.abs(y - yc)
      const dx = c.c - s
      d = Math.min(d, (dx > 0 ? Math.hypot(dx, dy) : dy) - TC)
    }
    return d
  }
  const g0 = o.gapStart ?? 0
  const g1 = g0 + (o.gapLength ?? 0)
  const nA = V(-Math.sin(g0), 0, Math.cos(g0))
  const nB = V(Math.sin(g1), 0, -Math.cos(g1))
  const inset = voxel * 2.5
  const bx = sx * kIn * 1.2
  const by = sy * kIn * 1.2
  const bz = sz * kIn * 1.2
  const prim: Prim = {
    min: [-bx, -by, -bz],
    max: [bx, by, bz],
    f: (x, y, z) => {
      const m = smax(fe(x, y, z), -cU(x, y, z), 0.022)
      // Skip the part that is clipped away anyway (cap stays inside the clipped wedge).
      const w = Math.min(x * nA.x + z * nA.z, x * nB.x + z * nB.z)
      return Math.max(m, w - inset)
    },
  }
  const wall = new THREE.Color(colors.wall)
  const cr = new THREE.Color(colors.crista)
  const geo = meshImplicit([prim], {
    voxel,
    color: (p, out) => {
      const t = smoothstep(-0.012, 0.012, -cU(p.x, p.y, p.z) - fe(p.x, p.y, p.z))
      out.copy(wall).lerp(cr, t)
    },
  })
  const planes = [new THREE.Plane(nA.clone().negate(), 0), new THREE.Plane(nB.clone().negate(), 0)]
  return { geo, planes }
}

/* =====================================================================================
 * Smooth ER: one interconnected tubular network (smoothly varying radius, organic junctions).
 * ===================================================================================== */

export function serNetwork(paths: { pts: V3[]; r0: number; flare?: boolean }[], voxel = 0.016) {
  const prims: Prim[] = []
  paths.forEach((p, i) => {
    if (p.pts.length < 2) return
    const curve = new THREE.CatmullRomCurve3(p.pts, false, "centripetal")
    prims.push(
      ...curvePrims(
        curve,
        (t) => p.r0 * (1 + 0.16 * Math.sin(t * 9 + i * 1.7)) * (p.flare ? 1 + 0.45 * (1 - smoothstep(0, 0.18, t)) : 1),
        0.035,
      ),
    )
  })
  return meshImplicit(prims, { voxel, k: 0.045 })
}
