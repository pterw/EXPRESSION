// Cell scene geometry: built once, with an explicit collision / containment audit.
// Continuous membranes (nuclear envelope with real pores, Golgi, smooth ER, mitochondrial inner
// membrane) come from cellParts.ts; this file places everything and validates clearances.
import * as THREE from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import {
  blobGeometry,
  noise3,
  pillowGeometry,
  rng,
  shellGeometry,
  shellRimGeometry,
  smoothstep,
  sweep,
  tube,
  type ShellOptions,
} from "../three/helpers"
import { MOLECULAR_COLORS as C } from "../three/visuals"
import { PRESETS } from "../SceneDirector"
import { buildEnvelope, buildGolgi, GOLGI_CUT_X, mitoInnerMembrane, poreScaffoldGeometry, serNetwork } from "./cellParts"
import { firstHit, geoStats, isDev, logAudit } from "../three/geometryAudit"

type V3 = THREE.Vector3
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)

export const N = V(-0.75, 0.1, -0.55) // nucleus (off-centre)
export const F = V(1.85, -0.65, 1.15) // featured free ribosome (enlarged for visibility)
/** Rough-ER exit: the middle of the sheet's free margin, where it gives way to the smooth ER (world). */
export const ER_EXIT = V(-1.56, 0.05, 1.47)
// Golgi: juxtanuclear, sitting just over the ER exit with its cis face turned down towards it.
export const G = V(-1.55, 1.12, 1.5)
export const CENT = V(-0.95, 1.85, 0.7) // centrosome (between nucleus and Golgi, as in cells)
export const MEM: [number, number, number] = [4.1, 3.0, 3.7]
export const TSEG = 120
export const TRAD = 6
export const MEM_IN = 0.965
/** Inner nuclear leaflet: a narrow perinuclear space, so pores stay small relative to the nucleus. */
export const NUC_IN = 0.96

/** Golgi stack scale: ≈ 1/3–2/5 of the nuclear diameter across, as in typical animal cells. */
export const GOLGI_SCALE = 0.82
/**
 * Golgi frame: cis face (local −y) towards the nucleus / ER, trans face (+y) towards the cell surface.
 * The cisternae's long axis (local x) lies across the default view and is turned ~26° towards the
 * camera, so the stack reads as curved stacked sacs from front and oblique views (previously the
 * long axis was vertical, which read as a ribbed slab) and the cut end faces the viewer.
 */
export const G_QUAT = (() => {
  const y = G.clone().sub(ER_EXIT).normalize()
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
  segU: 132,
  segV: 80,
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
  segU: 112,
  segV: 72,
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
  { R: 1.56, H: 0.92, a0: 1.75, a1: 4.45 },
  { R: 1.76, H: 0.86, a0: 4.45, a1: 1.85 },
  { R: 1.96, H: 0.8, a0: 1.85, a1: 4.35 },
  { R: 2.16, H: 0.72, a0: 4.35, a1: 1.95 },
]
export const ER_T = 0.028
const ER_ATTACH = 0.45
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
    for (let j = i === 0 ? 0 : 1; j <= n; j++) push(THREE.MathUtils.lerp(L.a0, L.a1, j / n), L.R, L.H, i)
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
      push(L.a1 + (dir * rho * Math.sin(t)) / Rc, Rc - rho * Math.cos(t), THREE.MathUtils.lerp(L.H, nx.H, t / Math.PI), -1)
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

export function erMid(u: number, v: number, out: V3) {
  const e = erPath(u)
  const a = e.a
  // Height varies gently with angle (same for every layer, so the stack stays parallel).
  const y = (v - 0.5) * e.H * (1 + 0.08 * Math.sin(a * 1.6 + 0.7)) + 0.06 * Math.sin(a * 2.2)
  let R = e.R
  let wav = 1
  if (e.s < ER_ATTACH) {
    // Starts on the outer nuclear membrane (continuity), then peels away to the first cisterna.
    const rn = 1.45 * Math.sqrt(Math.max(0.05, 1 - (y / 1.38) ** 2)) - 0.03
    const s = smoothstep(0, ER_ATTACH, e.s)
    R = THREE.MathUtils.lerp(rn, R, s)
    wav = s
  }
  const rad = R + 0.03 * Math.sin(a * 4 + v * 2) * wav
  return out.set(rad * Math.cos(a), y, rad * Math.sin(a))
}
/** Length over which the free margin (rough → smooth ER transition) gently thins out. */
export const ER_TAPER = 0.16
/**
 * Flat body, rounded (slightly dilated) margins — the cross-section of an ER cisterna. The free margin
 * has no dilated lip: it thins over ER_TAPER into a fine edge, and the SER tubules leave from inside
 * that taper, so the sheet runs into the tubules without a visible cut.
 */
export function erProfile(u: number, v: number) {
  const e = erPath(u)
  const w = ER_T * 1.4
  const du = e.s / w
  const dv = (Math.min(v, 1 - v) * e.H) / w
  const q = Math.min(1, Math.hypot(Math.max(0, 1 - du), Math.max(0, 1 - dv)))
  const edge = Math.sqrt(Math.max(0, 1 - q * q))
  const fe = Math.min(1, Math.max(0, (ER_LEN - e.s) / ER_TAPER))
  const taper = Math.sqrt(fe * (2 - fe))
  return edge * taper * (1 + 0.3 * (1 - smoothstep(1, 3.5, Math.min(du, dv))) * smoothstep(0.3, 1, fe))
}
/** Clusters samples near the sheet margins so the rounded rims stay smooth. */
const remap = (t: number) => t - (0.85 * Math.sin(2 * Math.PI * t)) / (2 * Math.PI)

/* ---------- mitochondria ---------- */
export const MITO: { p: [number, number, number]; r: [number, number, number] }[] = [
  { p: [2.3, 0.75, -0.25], r: [0.4, 0.3, 1.2] },
  { p: [-2.6, -1.0, 1.5], r: [1.1, 0.6, 0.2] },
  { p: [0.5, -1.5, 1.7], r: [0.2, 1.3, 1.4] },
  { p: [1.3, 0.6, -2.0], r: [1.4, 0.2, 0.7] },
]
/** Ambient sway amplitudes used by CellScene (translation x / y, rotation y / z). */
export const MITO_SWAY = { tx: 0.025, ty: 0.03, ry: 0.03, rz: 0.03 }
const MITO_HL = 0.47 // half length of the capsule core
const MITO_R = 0.35 // capsule radius (covers noise + shape)
/** Movement envelope: translation amplitude + rotation sweep of the capsule tip. */
const DRIFT = Math.hypot(MITO_SWAY.tx, MITO_SWAY.ty) + (MITO_HL + MITO_R) * Math.hypot(MITO_SWAY.ry, MITO_SWAY.rz) + 0.01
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
const memShapeR = (n: V3) => (1 + 0.05 * noise3(n.x * 1.2, n.y * 1.2, n.z * 1.2, 3)) * MEM_SHELL.shape!(n)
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

export function buildCell() {
  const t0 = typeof performance !== "undefined" ? performance.now() : 0
  const obstacles: Obstacle[] = []
  const add = (kind: string, a: V3, b: V3, r: number) => obstacles.push({ kind, a: a.clone(), b: b.clone(), r })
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
    900,
    22,
  )
  const A = V()
  const B = V()

  // ---- fixed obstacles: nucleus, ER (+ its ribosomes), Golgi, centrosome, featured ribosome, message path
  add("nucleus", N, N, 1.53)
  for (let i = 0; i <= 400; i++) {
    const u = i / 400
    erMid(u, 0.04, A).add(N)
    erMid(u, 0.96, B).add(N)
    add("er", A, B, ER_T * 1.45 + 0.09)
  }
  const golgi = buildGolgi()
  const golgiCenter = golgi.geo.boundingSphere!.center.clone().multiplyScalar(GOLGI_SCALE).applyQuaternion(G_QUAT).add(G)
  add("golgi", golgiCenter, golgiCenter, golgi.geo.boundingSphere!.radius * GOLGI_SCALE)
  add("centrosome", CENT, CENT, 0.28)
  add("featured", F, F, 0.3)

  // ---- nucleus: pore sites (the message's source pore first), then one continuous envelope opened at every pore
  const r = rng(42)
  const poreDirs: V3[] = []
  // Deterministic source pore for the message: on the side facing the featured ribosome, just outside
  // the nuclear cutaway (≥ 0.3 rad from its lip) and facing the default camera.
  poreDirs.push(V(Math.cos(MSG_PORE.th) * Math.sin(MSG_PORE.phi), Math.cos(MSG_PORE.phi), Math.sin(MSG_PORE.th) * Math.sin(MSG_PORE.phi)))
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
  const env = buildEnvelope(NUC_SHELL, NUC_IN, poreDirs, { outer: C.nucleus, inner: "#3F5F78", rim: "#A9C2D3", lip: "#A7C3D4" })
  const nucleus = env.geo
  const nucParts = { shellTris: env.shellTris }
  const pores = env.frames.map((f) => f.o.clone())
  const H0 = env.frames.reduce((s, f) => s + f.H, 0) / Math.max(1, env.frames.length)
  const Ravg = env.frames.reduce((s, f) => s + f.o.length(), 0) / Math.max(1, env.frames.length)
  const channelR = env.dims.aCh * Ravg
  const poreScaffold = poreScaffoldGeometry(H0, channelR)
  const poreMatrices = env.frames.map((f) =>
    new THREE.Matrix4().makeBasis(f.t, f.b, f.n).setPosition(f.o).multiply(new THREE.Matrix4().makeScale(1, 1, f.H / H0)),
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
      pO.clone().addScaledVector(src.n, 0.42).addScaledVector(side, 0.32).add(V(0, 0.12, 0)),
      pO.clone().lerp(F, 0.62).addScaledVector(src.n, 0.3).add(V(0, 0.22, 0.1)),
      F.clone().add(V(-0.16, 0.12, 0.05)),
    ],
    false,
    "centripetal",
  )
  for (let i = 0; i < 16; i++) add("thread", curve.getPointAt(i / 16), curve.getPointAt((i + 1) / 16), 0.05)
  // Thin where it threads the pore channel, full width once out in the cytoplasm. Uncapped: same
  // ring/index layout as a TubeGeometry, so the growth draw range is unchanged.
  const thread = sweep(curve, (t) => MSG_R * (0.42 + 0.58 * smoothstep(0, 0.07, t)), TSEG, TRAD, false)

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
    for (let s = 0; s <= 8; s++) mem = Math.min(mem, memRoom(S.lerpVectors(Ai, Bi, s / 8)) - MITO_R - DRIFT)
    return { mito: i, minClearance: +worst.toFixed(3), nearest: against, membraneClearance: +mem.toFixed(3) }
  })
  mitoP.forEach((p, i) => {
    add("mito", p.clone().addScaledVector(mitoAx[i], -MITO_HL), p.clone().addScaledVector(mitoAx[i], MITO_HL), MITO_R + DRIFT * 0.6)
  })
  const mito = MITO.map((_, i) => {
    const o = mitoOptions(i)
    // Toned down from the earlier bright crista colour, which read as an over-lit interior slab.
    // Coral cristae against a dark wall and the tan outer membrane: the folds read as their own element.
    const inner = mitoInnerMembrane(o, MITO_INNER_K, i + 1, { wall: "#7C5141", crista: "#DE7656" })
    return {
      outer: shellGeometry(o, 1),
      outerIn: shellGeometry(o, MITO_OUTER_IN, true),
      rim: shellRimGeometry(o, MITO_OUTER_IN, 4),
      inner: inner.geo,
      planes: inner.planes,
    }
  })

  const nucleolus = blobGeometry({ detail: 6, scale: [0.46, 0.4, 0.43], amp: 0.14, freq: 2.6, seed: 8 })

  const chromatin: THREE.BufferGeometry[] = []
  for (let k = 0; k < 7; k++) {
    const pts: V3[] = []
    let p = V(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.1)
    const d = V(r() - 0.5, r() - 0.5, r() - 0.5).normalize()
    for (let i = 0; i < 46; i++) {
      pts.push(p.clone())
      d.add(V(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.9)).normalize()
      p = p.clone().addScaledVector(d, 0.13)
      if (p.length() > 1.08) {
        d.addScaledVector(p.clone().normalize(), -1.2).normalize()
        p.setLength(1.08)
      }
    }
    chromatin.push(tube(pts, 0.028, 150, 6))
  }

  // ---- smooth ER: a dense, branching, anastomosing network of tubules growing out of the rough-ER
  // sheet's tapered free margin (sheet → tubules). Trunks fork over four generations and thin towards
  // fine tips; nearby tips fuse into loops; a few tips bud vesicles. Never thicker than the ER sheet.
  const rs = rng(91)
  const serPaths: { pts: V3[]; r0: number; r1?: number; flare?: boolean }[] = []
  const toW = (p: V3) => p.clone().add(N)
  /** Tubule radius cap: diameter ≤ the rough-ER sheet thickness (2 × ER_T). */
  const SER_MAX_R = ER_T * 0.95
  const SER_MIN_R = 0.017
  const SER_TIP_R = 0.014
  let serMaxR = 0
  const addPath = (pts: V3[], r0: number, r1 = r0, flare = false) => {
    r0 = Math.min(r0, SER_MAX_R)
    r1 = Math.min(r1, SER_MAX_R)
    serMaxR = Math.max(serMaxR, r0, r1)
    serPaths.push({ pts, r0, r1, flare })
    for (let i = 0; i < pts.length - 1; i++) add("ser", toW(pts[i]), toW(pts[i + 1]), Math.max(r0, r1) * 1.15)
  }
  /** Keeps tubules out of the space in front of the nuclear cutaway (nucleus-local test). */
  const serAllowed = (q: V3, r: number) => {
    const aq = Math.atan2(q.z, q.x)
    if (aq > -0.2 && aq < 1.6 && Math.hypot(q.x, q.z) < 3.0) return false
    return contained(toW(q), r + 0.02)
  }
  const tips: { p: V3; d: V3; r: number }[] = []
  let serBranches = 0
  const SER_MAX_BRANCHES = 110
  const grow = (from: V3, dir: V3, r: number, depth: number, skipFirst: string[], skipSteps = 1) => {
    if (serBranches >= SER_MAX_BRANCHES) return
    const pts = [from.clone()]
    let p = from.clone()
    const d = dir.clone().normalize()
    const steps = depth === 0 ? 3 : depth < 3 ? 2 : 1 + Math.floor(rs() * 2)
    const forks: { p: V3; d: V3 }[] = []
    for (let i = 0; i < steps; i++) {
      let ok = false
      for (let tries = 0; tries < 10 && !ok; tries++) {
        const nd = d.clone().add(V(rs() - 0.5, (rs() - 0.5) * 0.7, rs() - 0.5).multiplyScalar(0.55)).normalize()
        const q = p.clone().addScaledVector(nd, depth === 0 ? 0.13 : 0.09 + rs() * 0.06)
        if (!serAllowed(q, r)) continue
        if (segClear(toW(p), toW(q), r + 0.012, i < skipSteps ? skipFirst : [], i === 0 ? 0.5 : 0.3)) {
          d.copy(nd)
          p = q
          ok = true
        }
      }
      if (!ok) break
      pts.push(p.clone())
      if (depth < 3 && i < steps - 1 && rs() < 0.45) forks.push({ p: p.clone(), d: d.clone() })
    }
    if (pts.length < 2) return
    const last = depth >= 4
    const rEnd = last ? SER_TIP_R : Math.max(SER_MIN_R, r * 0.86)
    addPath(pts, r, rEnd, depth === 0)
    serBranches++
    const end = pts[pts.length - 1]
    const ax = d.clone()
    const side = ax.clone().cross(V(0, 1, 0))
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0)
    side.normalize().applyAxisAngle(ax, rs() * Math.PI)
    if (!last) {
      // Y-fork at the end of every branch until the network is four generations deep.
      for (const sg of [1, -1]) grow(end, ax.clone().addScaledVector(side, 0.8 * sg).normalize(), rEnd, depth + 1, ["ser"])
    } else tips.push({ p: end.clone(), d: ax, r: rEnd })
    for (const f of forks) grow(f.p, f.d.clone().addScaledVector(side, rs() > 0.5 ? 1 : -1).normalize(), Math.max(SER_MIN_R, r * 0.78), Math.min(4, depth + 2), ["ser"])
  }
  const T = V()
  const uAt = (layer: number, a: number) => {
    let best = 0
    let bd = Infinity
    for (let i = 0; i <= 3000; i++) {
      const e = erPath(i / 3000)
      if (e.layer !== layer) continue
      const dd = Math.abs(e.a - a)
      if (dd < bd) {
        bd = dd
        best = i / 3000
      }
    }
    return best
  }
  // Trunks: five leave from INSIDE the tapered free margin (the sheet thins around them, so there is no
  // cut edge), two more from the outer face just behind it. All start at the sheet's own thickness.
  const roots: V3[] = []
  const uIn = 1 - 0.09 / ER_Q
  for (const v of [0.14, 0.32, 0.5, 0.68, 0.86]) {
    erMid(uIn, v, A)
    erMid(1, v, T)
    const along = T.clone().sub(A).normalize()
    const out = A.clone().setY(0).normalize()
    roots.push(A.clone())
    grow(A.clone(), along.multiplyScalar(0.9).addScaledVector(out, 0.8).add(V(0, (v - 0.5) * 1.2 - 0.12, 0)), SER_MAX_R, 0, ["er", "ser"], 2)
  }
  const faceRoots: [number, number][] = [
    [2.35, 0.5],
    [2.65, 0.3],
  ]
  for (const [a, v] of faceRoots) {
    erMid(uAt(3, a), v, A)
    const out = A.clone().setY(0).normalize()
    A.addScaledVector(out, ER_T * 0.5)
    roots.push(A.clone())
    grow(A.clone(), out.add(V(0, -0.1, 0)), SER_MAX_R * 0.9, 1, ["er", "ser"], 2)
  }
  // Anastomoses: nearby tips fuse, closing the polygonal loops of the network.
  let serLoops = 0
  const fused = new Set<number>()
  for (let i = 0; i < tips.length && serLoops < 12; i++) {
    for (let j = i + 1; j < tips.length && serLoops < 12; j++) {
      if (fused.has(i) || fused.has(j)) continue
      const a = tips[i].p
      const b = tips[j].p
      const dd = a.distanceTo(b)
      if (dd < 0.1 || dd > 0.3) continue
      const mid = a.clone().lerp(b, 0.5).addScaledVector(tips[i].d.clone().add(tips[j].d).normalize(), 0.04)
      if (!serAllowed(mid, SER_MIN_R)) continue
      if (!segClear(toW(a), toW(mid), SER_MIN_R, ["ser"], 0.3) || !segClear(toW(mid), toW(b), SER_MIN_R, ["ser"], 0)) continue
      addPath([a.clone(), mid, b.clone()], SER_MIN_R)
      fused.add(i)
      fused.add(j)
      serLoops++
    }
  }
  // Budding vesicles: a few free tips pinch off a small round bud through a narrow neck.
  const buds: { p: V3; r: number; neck: V3 }[] = []
  const BUD_R = ER_T * 0.92
  tips.forEach((t, i) => {
    if (buds.length >= 7 || fused.has(i) || i % 3 !== 1) return
    const neck = t.p.clone().addScaledVector(t.d, 0.012)
    const c = t.p.clone().addScaledVector(t.d, 0.022 + BUD_R)
    if (!serAllowed(c, BUD_R) || clearance(toW(c), ["ser"]) < BUD_R + 0.03) return
    if (buds.some((b) => b.p.distanceTo(c) < 0.15)) return
    buds.push({ p: c, r: BUD_R, neck })
    add("ser", toW(c), toW(c), BUD_R)
  })
  const ser = serNetwork(serPaths, 0.0095, 0.024, buds, { roots, from: C.er, to: "#78B6D2", near: 0.05, far: 0.32 })
  const serAnchor = (serPaths[0]?.pts[2] ?? serPaths[0]?.pts[1] ?? V(-1.2, 0, 2.2)).clone()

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
  for (const l of [...golgi.incoming, ...golgi.outgoing]) {
    tryVesicle(() => gW(l.clone().add(V((r() - 0.5) * 0.06, (r() - 0.5) * 0.04, (r() - 0.5) * 0.06))), 0.085 + r() * 0.02, ["golgi"])
  }
  // Carriers gathered in the gap between the nucleus / ER and the cis face (a straight line from the far
  // ER margin used to pass through the nucleus, so those carriers were silently rejected).
  const cisW = gW(V(0, -0.7, 0))
  const toNuc = ER_EXIT.clone().sub(cisW).normalize()
  for (let i = 0; i < 3; i++) {
    tryVesicle(() => cisW.clone().addScaledVector(toNuc, 0.04 + i * 0.07).add(V((r() - 0.5) * 0.5, (r() - 0.5) * 0.4, (r() - 0.5) * 0.5)), 0.08)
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

  // ---- ribosomes: bound ones sit on the cytosolic faces of the rough ER (with their attachment
  // normal), free ones in open cytoplasm. Scale is fixed here so placement accounts for extent.
  const ribos: V3[] = []
  const riboS: number[] = []
  const riboN: (V3 | null)[] = []
  const Pu = V()
  const Pv = V()
  const Nn = V()
  const riboFree = (p: V3) => ribos.every((q) => q.distanceTo(p) > 0.11)
  for (let tries = 0; tries < 3000 && ribos.length < 40; tries++) {
    const u = r()
    const e = erPath(u)
    if (e.layer < 0 || e.s < ER_ATTACH + 0.15 || e.s - e.s0 < 0.15 || e.s1 - e.s < 0.15 || ER_LEN - e.s < ER_TAPER + 0.12) continue
    const layer = e.layer
    const v = 0.12 + r() * 0.76
    erMid(u, v, P)
    erMid(Math.min(1, u + 0.0015), v, Pu).sub(P)
    erMid(u, v + 0.004, Pv).sub(P)
    Nn.crossVectors(Pu, Pv).normalize()
    const side = r() > 0.5 ? 1 : -1
    const s = 0.036 + r() * 0.008
    const n = Nn.clone().multiplyScalar(side)
    const q = P.clone().addScaledVector(n, ER_T * erProfile(u, v) + s * 1.0).add(N)
    const rq = Math.hypot(q.x - N.x, q.z - N.z)
    if (ER_LAYERS.some((L, j) => j !== layer && Math.abs(rq - L.R) < ER_T * 1.35 + s + 0.03)) continue
    if (q.distanceTo(N) < 1.5 + s) continue
    if (!riboFree(q) || clearance(q, ["er"]) < s + 0.02) continue
    ribos.push(q)
    riboS.push(s)
    riboN.push(n)
  }
  const nBound = ribos.length
  for (let guard = 0; ribos.length < nBound + 48 && guard < 8000; guard++) {
    const p = V((r() * 2 - 1) * MEM[0], (r() * 2 - 1) * MEM[1], (r() * 2 - 1) * MEM[2])
    const s = 0.036 + r() * 0.008
    if (!contained(p, s * 1.2) || clearance(p) < 0.08 || !riboFree(p)) continue
    ribos.push(p)
    riboS.push(s)
    riboN.push(null)
  }

  // ---- cytoskeleton (hidden by default): thin microtubules from the centrosome, actin under the membrane
  const rx = rng(131)
  const cyto: THREE.BufferGeometry[] = []
  const toN = N.clone().sub(CENT).normalize()
  for (let i = 0; i < 14; i++) {
    const d = V(rx() - 0.5, rx() - 0.5, rx() - 0.5).normalize()
    if (d.dot(toN) > 0.15) continue
    const pts = [CENT.clone()]
    let p = CENT.clone()
    for (let k = 0; k < 12; k++) {
      let ok = false
      for (let tries = 0; tries < 6 && !ok; tries++) {
        const nd = d.clone().add(V(rx() - 0.5, rx() - 0.5, rx() - 0.5).multiplyScalar(0.3)).normalize()
        const q = p.clone().addScaledVector(nd, 0.36)
        if (segClear(p, q, 0.008, k === 0 ? ["centrosome"] : [], k === 0 ? 0.6 : 0.2)) {
          ok = true
          d.copy(nd)
          p = q
        }
      }
      if (!ok) break
      pts.push(p.clone())
    }
    if (pts.length >= 3) cyto.push(tube(pts, 0.007, pts.length * 8, 5))
  }
  for (let i = 0; i < 18; i++) {
    const a = V(rx() - 0.5, rx() - 0.5, rx() - 0.5).normalize()
    const b = a.clone().add(V(rx() - 0.5, rx() - 0.5, rx() - 0.5).multiplyScalar(1.2)).normalize()
    const pts: V3[] = []
    for (let k = 0; k <= 8; k++) {
      const dd = a.clone().lerp(b, k / 8).normalize()
      const q = V(dd.x * MEM[0] * 0.88, dd.y * MEM[1] * 0.88, dd.z * MEM[2] * 0.88)
      if (inCutWedge(q)) break
      if (memRoom(q) < 0.03 || clearance(q) < 0.04 || (pts.length && !segClear(pts[pts.length - 1], q, 0.005, [], 0.2))) break
      pts.push(q)
    }
    if (pts.length >= 4) cyto.push(tube(pts, 0.0045, pts.length * 8, 4))
  }
  const cytoskeleton = cyto.length ? mergeGeometries(cyto)! : new THREE.BufferGeometry()

  // Centrioles: a pair of short cylinders of nine microtubule triplets, at right angles.
  const triplets: THREE.BufferGeometry[] = []
  for (let i = 0; i < 9; i++) {
    const th = (i / 9) * Math.PI * 2
    for (let j = 0; j < 3; j++) {
      const rr = 0.062 + j * 0.016
      const a = th + j * 0.22
      triplets.push(new THREE.CylinderGeometry(0.011, 0.011, 0.3, 8).translate(rr * Math.cos(a), 0, rr * Math.sin(a)))
    }
  }
  const centriole = mergeGeometries(triplets)!

  // Ribosome: two subunits (large over small) with cavity shading. +y (large subunit) faces the ER.
  const riboGeo = mergeGeometries([
    blobGeometry({ detail: 2, scale: [1, 0.7, 0.9], amp: 0.16, freq: 2.6, seed: 71, cavity: 1.6 }).translate(0, 0.24, 0),
    blobGeometry({ detail: 2, scale: [0.8, 0.44, 0.66], amp: 0.16, freq: 2.6, seed: 72, cavity: 1.6 }).translate(0.05, -0.5, 0.04),
  ])!

  // Per-pixel Golgi end slice (world space) exposes the lumen; the ER reveal is a scooped window (erCutMaterial).
  const gx = V(1, 0, 0).applyQuaternion(G_QUAT)
  const golgiClip = [
    new THREE.Plane().setFromNormalAndCoplanarPoint(gx.clone().negate(), G.clone().addScaledVector(gx, GOLGI_CUT_X * GOLGI_SCALE)),
  ]

  // ---- diagnostics (dev only)
  if (isDev()) {
    const rows = [
      geoStats("membrane (cutaway, 3 parts)", mergeGeometries([memOuter.clone().deleteAttribute("color"), memInner.clone().deleteAttribute("color"), memRim])!),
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
    const outside = [...ribos.map((p, i) => memRoom(p) - riboS[i]), ...vesicles.map((v) => memRoom(v.p) - v.s), ...lysosomes.map((l) => memRoom(l.p) - l.s)].filter((d) => d < 0).length
    logAudit("cell", rows.map((x) => ({ ...x })), [
      `Pore through-channel: nearest envelope hit along each pore axis starting 0.30 outside = ${minChannel.toFixed(3)} (> 0.4 means the channel is open; the next hit is the far side of the nucleus).`,
      `Pore scaffold axis ray: ${Number.isFinite(scaffoldHit) ? `blocked at ${scaffoldHit.toFixed(3)}` : "open"}.`,
      `Pores: ${pores.length}, channel radius ${channelR.toFixed(3)}, leaflet half-gap ${H0.toFixed(3)}, nuclear diameter ≈ ${(2 * Ravg).toFixed(2)}.`,
      `Smooth ER: ${serBranches} tubule branches, ${tips.length} terminal tips, ${serLoops} anastomoses, ${buds.length} buds; max tubule radius ${serMaxR.toFixed(3)} ≤ sheet half-thickness ${ER_T.toFixed(3)}.`,
      `Golgi cis face → ER exit: ${gW(V(0, -0.4, 0)).distanceTo(ER_EXIT).toFixed(2)} (scale ${GOLGI_SCALE}, width ≈ ${(1.2 * GOLGI_SCALE).toFixed(2)}).`,
      `Message source: pore ${msgPore}; curve starts ${curve.getPointAt(0).distanceTo(pO).toFixed(3)} inside its channel (thread radius there ${(MSG_R * 0.42).toFixed(3)} < channel ${channelR.toFixed(3)}).`,
      `Golgi: scale ${GOLGI_SCALE}, clearance radius ${(golgi.geo.boundingSphere!.radius * GOLGI_SCALE).toFixed(2)}, distance to nucleus centre ${golgiCenter.distanceTo(N).toFixed(2)}.`,
      `Ribosomes: ${nBound} ER-bound (normal-aligned), ${ribos.length - nBound} free; objects breaching the membrane by extent: ${outside}.`,
      `Vesicles ${vesicles.length}, lysosomes ${lysosomes.length}. Mitochondria envelope DRIFT = ${DRIFT.toFixed(3)}.`,
      `Build time ${(performance.now() - t0).toFixed(0)} ms.`,
    ])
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
    curve,
    thread,
    mito,
    mitoP,
    cytoskeleton,
    centriole,
    lysoGeo: blobGeometry({ detail: 4, amp: 0.06, freq: 2.2, seed: 81, cavity: 1.2 }),
    sphere: new THREE.SphereGeometry(1, 28, 20),
    riboGeo,
    featuredLarge: blobGeometry({ detail: 5, scale: [0.2, 0.15, 0.18], amp: 0.12, freq: 2.4, seed: 61, cavity: 1.7 }),
    featuredSmall: blobGeometry({ detail: 5, scale: [0.16, 0.09, 0.13], amp: 0.12, freq: 2.6, seed: 62, cavity: 1.7 }),
  }
}

export type CellGeometry = ReturnType<typeof buildCell>
