// Cell scene geometry: built once, with an explicit collision audit so no two structures intersect.
import * as THREE from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import {
  blobGeometry,
  mat,
  noise3,
  pillowGeometry,
  rng,
  shellGeometry,
  shellPoint,
  shellRimGeometry,
  smoothstep,
  sweep,
  tube,
  type ShellOptions,
} from "../three/helpers"
import { MOLECULAR_COLORS as C } from "../three/visuals"
import { PRESETS } from "../SceneDirector"

type V3 = THREE.Vector3
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z)

export const N = V(-0.75, 0.1, -0.55) // nucleus (off-centre)
export const F = V(1.85, -0.65, 1.15) // featured free ribosome (enlarged for visibility)
export const G = V(1.55, -0.35, -1.35) // Golgi
export const G_ROT = new THREE.Euler(0.5, 0.75, 0.35)
export const CENT = V(0.45, 1.3, -0.95) // centrosome (near the nucleus, as in cells)
export const MEM: [number, number, number] = [4.1, 3.0, 3.7]
export const TSEG = 120
export const TRAD = 6
export const MEM_IN = 0.965
export const NUC_IN = 0.92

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
// Modest grid: the pore funnels get a gentle geometric dent, while their exact shape (rim, funnel
// wall, dark channel) is computed per pixel in the nucleus shader. Crisp at any zoom, ~5x fewer triangles.
export const NUC_SHELL: ShellOptions = {
  scale: [1.45, 1.38, 1.45],
  amp: 0.04,
  freq: 2,
  seed: 5,
  gapStart: 0.08,
  gapLength: Math.PI / 2 - 0.16,
  segU: 168,
  segV: 112,
}

/* ---------- nuclear pores: shaped into the envelope itself ---------- */
/** Angular radius of a pore opening (≈ 0.07 units at the surface). */
export const PORE_A = 0.05
export const PORE_COUNT = 26
const NUC_MID = (1 + NUC_IN) / 2
const DO = (1 - NUC_MID) * 0.9
const DI = (NUC_MID - NUC_IN) * 0.9
const LIP_O = 0.004
const LIP_I = 0.003
const F0 = 0.35
const F1 = 1.9
const LIPC = 1.25
const LIPW = 0.45
const PORE_REACH = 2.4 // in pore radii: beyond this the envelope is untouched

const ss5 = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * t * (t * (t * 6 - 15) + 10)
}
const funnel = (x: number) => 1 - ss5(F0, F1, x)
const lip = (x: number) => Math.exp(-(((x - LIPC) / LIPW) ** 2))

/** Geometric dent of each pore: the outer leaflet dips, the inner rises; both meet near the mid-plane. */
function shapePores(geo: THREE.BufferGeometry, dirs: V3[], outer: boolean) {
  const pos = geo.attributes.position as THREE.BufferAttribute
  const v = V()
  const d = V()
  const kLeaf = outer ? 1 : NUC_IN
  const cosMax = Math.cos(PORE_A * PORE_REACH)
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i)
    d.copy(v).normalize()
    let best = -1
    for (const dir of dirs) best = Math.max(best, dir.dot(d))
    if (best <= cosMax) continue
    const x = Math.acos(Math.min(1, best)) / PORE_A
    const k = outer ? 1 - DO * funnel(x) + LIP_O * lip(x) : NUC_IN + DI * funnel(x) - LIP_I * lip(x)
    v.multiplyScalar(k / kLeaf)
    pos.setXYZ(i, v.x, v.y, v.z)
  }
  geo.computeVertexNormals()
  return geo
}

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
function leafAttr(geo: THREE.BufferGeometry, value: number) {
  geo.setAttribute("leaf", new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count).fill(value), 1))
  return geo
}
const triCount = (geo: THREE.BufferGeometry) => (geo.index ? geo.index.count : geo.attributes.position.count) / 3

const fx = (x: number) => x.toFixed(5)
/**
 * Nucleus material: the pore rim, the smooth funnel wall and the dark channel are evaluated per pixel
 * (colour + an analytic funnel normal), so openings are perfectly round and blend smoothly into the
 * envelope regardless of mesh resolution. Same colours as before.
 */
export function nucleusMaterial(dirs: V3[]) {
  const m = mat("#ffffff", { roughness: 0.5, side: THREE.DoubleSide, vertexColors: true, emissive: C.nucleus })
  const list = dirs.length ? dirs : [V(0, 1, 0)]
  const n = list.length
  const uniforms = {
    uPoreDir: { value: list },
    uPoreA: { value: PORE_A },
    uRing: { value: new THREE.Color("#B5CCDA") },
    uChan: { value: new THREE.Color("#1F3445") },
  }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms)
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float leaf;\nvarying vec3 vNucPos;\nvarying float vLeaf;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvNucPos = position;\nvLeaf = leaf;")
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform vec3 uPoreDir[${n}];
uniform float uPoreA;
uniform vec3 uRing;
uniform vec3 uChan;
varying vec3 vNucPos;
varying float vLeaf;
float pss5(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return t * t * t * (t * (t * 6.0 - 15.0) + 10.0); }
float pdss5(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0.0, 1.0); return 30.0 * t * t * (t - 1.0) * (t - 1.0) / (b - a); }
float pX = 99.0;
float pOn = 0.0;
float pFun = 0.0;
float pLip = 0.0;
vec3 pNd = vec3(0.0, 1.0, 0.0);
vec3 pBd = vec3(0.0, 1.0, 0.0);
`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
pNd = normalize(vNucPos);
float pBest = -1.0;
for (int i = 0; i < ${n}; i++) { float x = dot(uPoreDir[i], pNd); if (x > pBest) { pBest = x; pBd = uPoreDir[i]; } }
pX = acos(clamp(pBest, -1.0, 1.0)) / uPoreA;
pOn = step(0.5, abs(vLeaf)) * (1.0 - step(${fx(PORE_REACH)}, pX));
pFun = 1.0 - pss5(${fx(F0)}, ${fx(F1)}, pX);
pLip = exp(-pow((pX - ${fx(LIPC)}) / ${fx(LIPW)}, 2.0));
float pCore = 1.0 - smoothstep(0.38, 0.7, pX);
vec3 pCol = mix(diffuseColor.rgb, uRing, clamp(pLip * 0.55 + pFun * 0.7, 0.0, 1.0));
pCol = mix(pCol, uChan, pCore);
diffuseColor.rgb = mix(diffuseColor.rgb, pCol, pOn);
`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
if (pOn > 0.5) {
  float outerLeaf = step(0.0, vLeaf);
  float dFun = -pdss5(${fx(F0)}, ${fx(F1)}, pX);
  float dLip = -2.0 * (pX - ${fx(LIPC)}) / (${fx(LIPW * LIPW)}) * pLip;
  float kO = 1.0 - ${fx(DO)} * pFun + ${fx(LIP_O)} * pLip;
  float kI = ${fx(NUC_IN)} + ${fx(DI)} * pFun - ${fx(LIP_I)} * pLip;
  float dkO = -${fx(DO)} * dFun + ${fx(LIP_O)} * dLip;
  float dkI = ${fx(DI)} * dFun - ${fx(LIP_I)} * dLip;
  float slope = mix(dkI / kI, dkO / kO, outerLeaf) / uPoreA;
  vec3 pT = pBd - pNd * dot(pBd, pNd);
  float pTl = length(pT);
  pT = pTl > 1e-5 ? pT / pTl : vec3(0.0);
  vec3 rV = normalize((viewMatrix * vec4(pNd, 0.0)).xyz);
  vec3 dV = (viewMatrix * vec4(pT * slope, 0.0)).xyz;
  float sgn = dot(normal, rV) >= 0.0 ? 1.0 : -1.0;
  vec3 pN = normalize(sgn * (rV + dV));
  normal = normalize(mix(normal, pN, 1.0 - smoothstep(1.7, ${fx(PORE_REACH)}, pX)));
}
`,
      )
  }
  m.customProgramCacheKey = () => `nucleus-pores-${n}`
  return m
}

/* ---------- rough ER: one cluster of parallel cisternae on one side of the nucleus ---------- */
// Stacked flattened sacs, concentric with the nucleus; the innermost is continuous with the outer
// nuclear membrane. They wrap part of the nucleus (≈ 115°), never the whole sphere.
export const ER = [
  { a0: 1.85, arc: 2.0, R: 1.66, y: 0.02, H: 1.0, attach: true },
  { a0: 1.92, arc: 1.86, R: 1.88, y: 0.0, H: 0.92, attach: false },
  { a0: 2.0, arc: 1.7, R: 2.1, y: -0.02, H: 0.84, attach: false },
  { a0: 2.1, arc: 1.5, R: 2.32, y: 0.0, H: 0.74, attach: false },
]
export const ER_T = 0.04
/** Clusters samples near the sheet edges so the rounded rims stay smooth. */
const remap = (t: number) => t - (0.85 * Math.sin(2 * Math.PI * t)) / (2 * Math.PI)

export function erMid(k: number, u: number, v: number, out: V3) {
  const e = ER[k]
  const a = e.a0 + e.arc * u
  // Same undulation phase for every sheet: the stack stays parallel and never self-intersects.
  const y = e.y + (v - 0.5) * e.H + 0.06 * Math.sin(a * 2.2)
  let R = e.R
  let wav = 1
  if (e.attach) {
    // Starts exactly on the outer nuclear membrane (continuity), then curves out to its stack radius.
    const rn = 1.45 * Math.sqrt(Math.max(0.05, 1 - (y / 1.38) ** 2)) - 0.03
    const s = smoothstep(0, 0.2, u)
    R = THREE.MathUtils.lerp(rn, e.R, s)
    wav = s
  }
  const rad = R + 0.035 * Math.sin(a * 4 + v * 2) * wav
  return out.set(rad * Math.cos(a), y, rad * Math.sin(a))
}
/** Flat body, rounded (slightly dilated) rims — the real cross-section of an ER cisterna. */
export function erProfile(k: number, u: number, v: number) {
  const e = ER[k]
  const w = ER_T * 1.4
  const du = (Math.min(u, 1 - u) * e.arc * e.R) / w
  const dv = (Math.min(v, 1 - v) * e.H) / w
  const q = Math.min(1, Math.hypot(Math.max(0, 1 - du), Math.max(0, 1 - dv)))
  const edge = Math.sqrt(Math.max(0, 1 - q * q))
  return edge * (1 + 0.3 * (1 - smoothstep(1, 3.5, Math.min(du, dv))))
}

export const MITO: { p: [number, number, number]; r: [number, number, number] }[] = [
  { p: [2.3, 0.75, -0.25], r: [0.4, 0.3, 1.2] },
  { p: [-2.6, -1.0, 1.5], r: [1.1, 0.6, 0.2] },
  { p: [0.5, -1.5, 1.7], r: [0.2, 1.3, 1.4] },
  { p: [-1.2, 1.55, 1.3], r: [1.4, 0.2, 0.7] },
]
const CRISTAE_Y = [-0.4, -0.2, 0, 0.2, 0.4]
const MITO_HL = 0.47 // half length of the capsule core
const MITO_R = 0.35 // capsule radius (covers noise + shape)
const DRIFT = 0.07 // ambient drift + rotation allowance

function mitoOptions(i: number): ShellOptions {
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

/**
 * Cristae as lamellar folds of the inner membrane: each shelf grows from the far wall (embedded
 * between the two membranes) and ends in a rounded free edge, so it can never poke outside.
 */
function cristaeFor(o: ShellOptions) {
  const back = o.gapStart! + o.gapLength! / 2 + Math.PI
  const span = Math.PI - o.gapLength! / 2 - 0.28
  const W = V()
  return mergeGeometries(
    CRISTAE_Y.map((y, k) => {
      const phi = Math.acos(THREE.MathUtils.clamp(y / (0.72 * 0.86), -0.95, 0.95))
      const depth = k % 2 ? 0.56 : 0.74
      return pillowGeometry(
        (u, v, out) => {
          const ang = back + (2 * v - 1) * span
          shellPoint(o, ang, phi, 0.86 * 1.04, W)
          const s = 1 - u * depth
          out.set(W.x * s, THREE.MathUtils.lerp(W.y, y, Math.min(1, u * 2.5)) + 0.015 * Math.sin(ang * 3 + k) * u, W.z * s)
        },
        (u, v) => Math.sqrt(Math.max(0, 1 - u ** 4)) * Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 6)),
        0.02,
        10,
        24,
      )
    }),
  )!
}

function inEllipsoid(p: V3, k: number) {
  return (p.x / (MEM[0] * k)) ** 2 + (p.y / (MEM[1] * k)) ** 2 + (p.z / (MEM[2] * k)) ** 2 < 1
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
/** Approximate free distance (units) from p to the inner face of the cell membrane. */
function memRoom(p: V3) {
  _q.set(p.x / MEM[0], p.y / MEM[1], p.z / MEM[2])
  const len = _q.length()
  if (len < 1e-6) return 3
  _n.copy(_q).multiplyScalar(1 / len)
  const r = (1 + 0.05 * noise3(_n.x * 1.2, _n.y * 1.2, _n.z * 1.2, 3)) * MEM_SHELL.shape!(_n) * MEM_IN
  return (r - len) * 3.0
}

export function buildCell() {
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

  // ---- rough ER (nucleus space) + bridges
  const er = ER.map((_, k) =>
    pillowGeometry(
      (u, v, out) => erMid(k, remap(u), remap(v), out),
      (u, v) => erProfile(k, remap(u), remap(v)),
      ER_T,
      72,
      24,
    ),
  )
  const A = V()
  const B = V()
  const bridges: THREE.BufferGeometry[] = []
  const bridgeSegs: [V3, V3][] = []
  for (let a = 0; a < ER.length - 1; a++) {
    const b = a + 1
    for (const u of [0.3, 0.55, 0.8]) {
      const ang = ER[a].a0 + ER[a].arc * u
      const ub = (ang - ER[b].a0) / ER[b].arc
      if (ub < 0.08 || ub > 0.92) continue
      const v = 0.3 + 0.4 * ((u * 7 + a) % 1)
      erMid(a, u, v, A)
      erMid(b, ub, v, B)
      bridges.push(tube([A.clone(), A.clone().lerp(B, 0.5).add(V(0, 0.03, 0)), B.clone()], 0.034, 10, 8))
      bridgeSegs.push([A.clone().add(N), B.clone().add(N)])
    }
  }
  const erLinks = mergeGeometries(bridges)!

  // ---- fixed obstacles: nucleus, ER, Golgi, centrosome, featured ribosome, message path
  add("nucleus", N, N, 1.53)
  ER.forEach((_, k) => {
    for (let i = 0; i <= 25; i++) {
      const u = i / 25
      erMid(k, u, 0.04, A).add(N)
      erMid(k, u, 0.96, B).add(N)
      add("er", A, B, ER_T * 1.35 + 0.03)
    }
  })
  for (const [a, b] of bridgeSegs) add("er", a, b, 0.034)
  const golgiC = G.clone().add(V(0, 0.14, 0).applyEuler(G_ROT))
  add("golgi", golgiC, golgiC, 0.84)
  add("centrosome", CENT, CENT, 0.28)
  add("featured", F, F, 0.3)

  const dir = F.clone().sub(N).normalize()
  const start = N.clone().addScaledVector(dir, 1.38)
  const curve = new THREE.CatmullRomCurve3([
    start,
    start.clone().lerp(F, 0.3).add(V(0, 0.5, 0.3)),
    start.clone().lerp(F, 0.66).add(V(0, 0.22, 0.42)),
    F.clone().add(V(-0.16, 0.12, 0.05)),
  ])
  for (let i = 0; i < 16; i++) add("thread", curve.getPointAt(i / 16), curve.getPointAt((i + 1) / 16), 0.05)
  const thread = new THREE.TubeGeometry(curve, TSEG, 0.036, TRAD, false)

  // ---- mitochondria: resolve positions so none touches the nucleus, ER, Golgi, message, membrane or each other
  const mitoP = MITO.map((mi) => V(...mi.p))
  const mitoAx = MITO.map((mi) => V(0, 1, 0).applyEuler(new THREE.Euler(...mi.r)))
  const cp = V()
  const push = V()
  const S = V()
  const Ai = V()
  const Bi = V()
  const Aj = V()
  const Bj = V()
  for (let it = 0; it < 60; it++) {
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
  mitoP.forEach((p, i) => {
    add("mito", p.clone().addScaledVector(mitoAx[i], -MITO_HL), p.clone().addScaledVector(mitoAx[i], MITO_HL), MITO_R + DRIFT * 0.6)
  })
  const mito = MITO.map((_, i) => {
    const o = mitoOptions(i)
    return { outer: shellGeometry(o, 1), inner: shellGeometry(o, 0.86, true), rim: shellRimGeometry(o, 0.86, 4), cristae: cristaeFor(o) }
  })

  // ---- nucleus with pores built into both leaflets
  const nucOuter = shellGeometry(NUC_SHELL, 1)
  const nucInner = shellGeometry(NUC_SHELL, NUC_IN, true)
  const nucRim = shellRimGeometry(NUC_SHELL, NUC_IN)
  const nucleolus = blobGeometry({ detail: 6, scale: [0.46, 0.4, 0.43], amp: 0.14, freq: 2.6, seed: 8 })

  const r = rng(42)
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

  const pores: V3[] = []
  const poreDirs: V3[] = []
  const camDir = V(...PRESETS[0].dir).normalize()
  let porePick = 0
  let poreBest = -Infinity
  const t0 = NUC_SHELL.gapStart! + NUC_SHELL.gapLength! + 0.12
  const span = Math.PI * 2 - NUC_SHELL.gapLength! - 0.24
  let attempts = 0
  while (pores.length < PORE_COUNT && attempts++ < 4000) {
    const th = t0 + r() * span
    const phi = Math.acos(THREE.MathUtils.clamp(1 - 2 * r(), -0.92, 0.92))
    const Po = shellPoint(NUC_SHELL, th, phi, 1, V())
    const Pi = shellPoint(NUC_SHELL, th, phi, NUC_IN, V())
    // No pore where the rough ER joins the outer membrane.
    const thw = ((th % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)
    if (thw > 1.72 && thw < 2.35 && Math.abs(Po.y) < 0.66) continue
    const nrm = Po.clone().sub(Pi).normalize()
    if (poreDirs.some((d) => d.dot(nrm) > Math.cos(0.42))) continue
    poreDirs.push(nrm)
    pores.push(Po.clone().lerp(Pi, 0.5))
    const score = nrm.dot(camDir)
    if (score > poreBest) {
      poreBest = score
      porePick = pores.length - 1
    }
  }
  const nucParts = { shellTris: triCount(nucOuter) + triCount(nucInner) }
  const nucleus = mergeGeometries([
    leafAttr(paint(shapePores(nucOuter, poreDirs, true), C.nucleus), 1),
    leafAttr(paint(shapePores(nucInner, poreDirs, false), "#3F5F78"), -1),
    leafAttr(paint(nucRim, "#A7C3D4"), 0),
  ])!
  nucleus.computeBoundingSphere()

  // ---- Golgi: curved stacked cisternae with dilated rims; cargo buds on the trans face (golgi space)
  const golgi = [0, 1, 2, 3, 4].map((k) => {
    const a = 0.58 + k * 0.03
    const b = 0.27 + k * 0.012
    return pillowGeometry(
      (u, v, out) => {
        const ang = Math.PI * 2 * v
        out.set(u * a * Math.cos(ang), 0.34 * u * u * (1 + 0.15 * Math.cos(ang * 2)) + k * 0.13 - 0.26, u * b * Math.sin(ang))
      },
      (u) => Math.sqrt(Math.max(0, 1 - u * u)) * (0.6 + 0.65 * u ** 6),
      0.034,
      20,
      40,
    )
  })
  const budR = (t: number) => {
    // Flared base merging into the rim, a narrow neck, then the round vesicle closing at the tip.
    const neck = THREE.MathUtils.lerp(0.03, 0.017, smoothstep(0, 0.42, t)) * (1 - smoothstep(0.55, 0.75, t))
    const bulb = 0.05 * Math.sqrt(Math.max(0, 1 - ((t - 0.68) / 0.32) ** 2))
    return Math.max(bulb, Math.log(Math.exp(neck * 160) + Math.exp(bulb * 160)) / 160 - Math.LN2 / 160)
  }
  const buds: THREE.BufferGeometry[] = []
  const kT = 4
  const aT = 0.58 + kT * 0.03
  const bT = 0.27 + kT * 0.012
  for (const ang of [0.35, 1.3, 2.45, 3.5, 4.55, 5.5]) {
    const rim = V(aT * Math.cos(ang), 0.34 * (1 + 0.15 * Math.cos(ang * 2)) + kT * 0.13 - 0.26, bT * Math.sin(ang))
    const out = V(Math.cos(ang), 0.55, Math.sin(ang) * 1.4).normalize()
    const base = rim.clone().addScaledVector(out, -0.02)
    const tip = base.clone().addScaledVector(out, 0.17)
    const bud = sweep(new THREE.LineCurve3(base, tip), (t) => (t >= 0.999 ? 0 : budR(t)), 26, 12, false)
    buds.push(bud)
  }
  const golgiBuds = mergeGeometries(buds)!

  // ---- smooth ER: continuous curved tubules branching off the rough ER — no node spheres (nucleus space)
  const rs = rng(91)
  const serPaths: V3[][] = []
  const serSkipStart = ["er", "ser"]
  const toW = (p: V3) => p.clone().add(N)
  const walk = (from: V3, d0: V3, steps: number, skip: string[]) => {
    const pts = [from.clone()]
    let p = from.clone()
    const d = d0.clone().normalize()
    for (let i = 0; i < steps; i++) {
      let ok = false
      for (let tries = 0; tries < 10 && !ok; tries++) {
        const nd = d.clone().add(V(rs() - 0.5, (rs() - 0.5) * 0.5, rs() - 0.5).multiplyScalar(0.95)).normalize()
        const q = p.clone().addScaledVector(nd, 0.27 + rs() * 0.1)
        if (segClear(toW(p), toW(q), 0.026, i === 0 ? skip : [], i === 0 ? 0.4 : 0.3)) {
          ok = true
          d.copy(nd)
          p = q
        }
      }
      if (!ok) break
      pts.push(p.clone())
    }
    return pts
  }
  const addPath = (pts: V3[]) => {
    if (pts.length < 2) return
    serPaths.push(pts)
    for (let i = 0; i < pts.length - 1; i++) add("ser", toW(pts[i]), toW(pts[i + 1]), 0.026)
  }
  const T = V()
  for (const [k, u] of [
    [3, 0.985],
    [2, 0.985],
    [3, 0.015],
  ]) {
    erMid(k, u, 0.5, A)
    erMid(k, u + (u > 0.5 ? 0.01 : -0.01), 0.5, T).sub(A).normalize()
    const out = A.clone().setY(0).normalize()
    const trunk = walk(A, T.clone().addScaledVector(out, 0.6), 5, serSkipStart)
    addPath(trunk)
    for (let i = 1; i < trunk.length - 1; i++) {
      if (rs() > 0.7) continue
      const along = trunk[i + 1].clone().sub(trunk[i - 1]).normalize()
      const side = along.clone().cross(V(0, 1, 0)).multiplyScalar(rs() > 0.5 ? 1 : -1).add(V(0, (rs() - 0.5) * 0.8, 0))
      addPath(walk(trunk[i], side, 2 + Math.floor(rs() * 2), ["ser"]))
    }
  }
  // Close a few loops between tips: smooth ER is a connected meshwork, not a tree.
  const tips = serPaths.map((p) => p[p.length - 1])
  let loops = 0
  for (let i = 0; i < tips.length && loops < 4; i++) {
    for (let j = i + 1; j < tips.length && loops < 4; j++) {
      const d = tips[i].distanceTo(tips[j])
      if (d < 0.2 || d > 0.55) continue
      const mid = tips[i].clone().lerp(tips[j], 0.5).add(V(0, 0.05, 0))
      if (!segClear(toW(tips[i]), toW(mid), 0.024, ["ser"], 0.4) || !segClear(toW(mid), toW(tips[j]), 0.024, ["ser"], 0)) continue
      addPath([tips[i].clone(), mid, tips[j].clone()])
      loops++
    }
  }
  const ser = mergeGeometries(serPaths.map((pts) => tube(pts, 0.024, Math.max(8, pts.length * 9), 7)))!
  const serAnchor = (serPaths[0]?.[Math.min(3, serPaths[0].length - 1)] ?? V(2.2, 0, 0)).clone()

  // ---- vesicles: Golgi buds, ER → Golgi carriers, and two at the cell surface (all clash-checked)
  const vesicles: { p: V3; s: number }[] = []
  const tryVesicle = (gen: () => V3, s: number, tries = 40) => {
    for (let t = 0; t < tries; t++) {
      const p = gen()
      if (memRoom(p) > s + 0.05 && clearance(p) > s + 0.04) {
        vesicles.push({ p, s })
        add("vesicle", p, p, s)
        return
      }
    }
  }
  for (let i = 0; i < 4; i++) tryVesicle(() => G.clone().add(V((r() - 0.5) * 1.6, 0.5 + r() * 0.6, (r() - 0.5) * 1.2 + 0.35)), 0.095 + r() * 0.03)
  const thE = ER[3].a0 + ER[3].arc
  const thG = Math.atan2(G.z - N.z, G.x - N.x) + Math.PI * 2
  for (let i = 0; i < 3; i++) {
    const f = 0.3 + i * 0.2
    tryVesicle(() => {
      const th = THREE.MathUtils.lerp(thE, thG, f + (r() - 0.5) * 0.08)
      const R = 2.25 + (r() - 0.5) * 0.3
      return N.clone().add(V(R * Math.cos(th), (r() - 0.5) * 0.5, R * Math.sin(th)))
    }, 0.085)
  }
  for (const d of [
    [-0.55, 0.6, -0.58],
    [0.25, -0.72, -0.64],
  ]) {
    const v = V(d[0], d[1], d[2]).normalize()
    tryVesicle(() => {
      const k = 0.78 + r() * 0.06
      return V(v.x * MEM[0] * k, v.y * MEM[1] * k, v.z * MEM[2] * k)
    }, 0.11)
  }

  // ---- lysosomes: few, small and quiet
  const lysosomes: { p: V3; s: number }[] = []
  for (let lg = 0; lysosomes.length < 3 && lg < 4000; lg++) {
    const s = 0.085 + r() * 0.03
    const p = V((r() * 2 - 1) * MEM[0], (r() * 2 - 1) * MEM[1], (r() * 2 - 1) * MEM[2])
    if (!inEllipsoid(p, 0.85) || memRoom(p) < s + 0.1 || clearance(p) < s + 0.12) continue
    lysosomes.push({ p, s })
    add("lysosome", p, p, s)
  }

  // ---- ribosomes: fewer; bound ones sit on the cytosolic faces of the ER, free ones in open cytoplasm
  const ribos: V3[] = []
  const Pu = V()
  const Pv = V()
  const Nn = V()
  const riboFree = (p: V3) => ribos.every((q) => q.distanceTo(p) > 0.1)
  ER.forEach((_, k) => {
    let placed = 0
    for (let tries = 0; tries < 200 && placed < 10; tries++) {
      const u = 0.07 + r() * 0.86
      const v = 0.12 + r() * 0.76
      erMid(k, u, v, P)
      erMid(k, u + 0.002, v, Pu).sub(P)
      erMid(k, u, v + 0.002, Pv).sub(P)
      Nn.crossVectors(Pu, Pv).normalize()
      const side = k === ER.length - 1 || r() > 0.5 ? (Nn.dot(P) > 0 ? 1 : -1) : Nn.dot(P) > 0 ? -1 : 1
      const q = P.clone().addScaledVector(Nn, side * (ER_T * erProfile(k, u, v) + 0.03)).add(N)
      if (!riboFree(q) || clearance(q, ["er"]) < 0.06 || bridgeSegs.some(([a, b]) => segDist(q, a, b) < 0.09)) continue
      ribos.push(q)
      placed++
    }
  })
  const nBound = ribos.length
  for (let guard = 0; ribos.length < nBound + 48 && guard < 6000; guard++) {
    const p = V((r() * 2 - 1) * MEM[0], (r() * 2 - 1) * MEM[1], (r() * 2 - 1) * MEM[2])
    if (!inEllipsoid(p, 0.9) || memRoom(p) < 0.1 || clearance(p) < 0.08 || !riboFree(p)) continue
    ribos.push(p)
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
  const inWedge = (v: V3) => v.x > -0.15 && v.z > -0.15
  for (let i = 0; i < 18; i++) {
    const a = V(rx() - 0.5, rx() - 0.5, rx() - 0.5).normalize()
    const b = a.clone().add(V(rx() - 0.5, rx() - 0.5, rx() - 0.5).multiplyScalar(1.2)).normalize()
    const pts: V3[] = []
    for (let k = 0; k <= 8; k++) {
      const dd = a.clone().lerp(b, k / 8).normalize()
      if (inWedge(dd)) break
      const q = V(dd.x * MEM[0] * 0.9, dd.y * MEM[1] * 0.9, dd.z * MEM[2] * 0.9)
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
    erLinks,
    ser,
    serAnchor,
    golgi,
    golgiBuds,
    pores,
    poreDirs,
    porePick,
    ribos,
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
    // Ribosome: two subunits (large over small) with cavity shading — compact, dense, violet-grey.
    riboGeo: mergeGeometries([
      blobGeometry({ detail: 2, scale: [1, 0.7, 0.9], amp: 0.16, freq: 2.4, seed: 71, cavity: 1.6 }).translate(0, 0.24, 0),
      blobGeometry({ detail: 2, scale: [0.8, 0.44, 0.66], amp: 0.16, freq: 2.6, seed: 72, cavity: 1.6 }).translate(0.05, -0.5, 0.04),
    ])!,
    featuredLarge: blobGeometry({ detail: 5, scale: [0.2, 0.15, 0.18], amp: 0.12, freq: 2.4, seed: 61, cavity: 1.7 }),
    featuredSmall: blobGeometry({ detail: 5, scale: [0.16, 0.09, 0.13], amp: 0.12, freq: 2.6, seed: 62, cavity: 1.7 }),
  }
}

export type CellGeometry = ReturnType<typeof buildCell>
