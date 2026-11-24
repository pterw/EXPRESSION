import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { useFrame, type ThreeEvent } from "@react-three/fiber"
import * as THREE from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"
import { anchorRef, occluderRef, registerResolver, worldVisible, type Target } from "../labels"
import { actions, store, useXState } from "../store"
import { ease, seg } from "../timeline"
import {
  blobGeometry,
  hotspotHandlers,
  instancedTarget,
  mat,
  noRaycast,
  objectTarget,
  pillowGeometry,
  rng,
  shellGeometry,
  shellPoint,
  shellRimGeometry,
  smoothstep,
  tube,
  type PickEvent,
  type ShellOptions,
} from "../three/helpers"
import { MOLECULAR_COLORS as C } from "../three/visuals"
import { PRESETS } from "../SceneDirector"

const IDX = 0
const N = new THREE.Vector3(-0.75, 0.1, -0.55) // nucleus (off-centre)
const F = new THREE.Vector3(1.85, -0.65, 1.15) // featured free ribosome (enlarged for visibility)
const G = new THREE.Vector3(1.55, -0.35, -1.35) // Golgi
const CENT = new THREE.Vector3(0.45, 1.3, -0.95) // centrosome (near the nucleus, as in cells)
const MEM: [number, number, number] = [4.1, 3.0, 3.7]
const TSEG = 120
const TRAD = 6
const MEM_IN = 0.965
const NUC_IN = 0.92

// Cut wedge faces the default camera (+x, +z quadrant).
const MEM_SHELL: ShellOptions = {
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
const NUC_SHELL: ShellOptions = {
  scale: [1.45, 1.38, 1.45],
  amp: 0.04,
  freq: 2,
  seed: 5,
  gapStart: 0.08,
  gapLength: Math.PI / 2 - 0.16,
  segU: 384,
  segV: 256,
}

/* ---------- nuclear pores: shaped into the envelope itself ---------- */
/** Angular radius of a pore opening on the nucleus (≈ 0.12 units at the surface). */
const PORE_A = 0.085
const NUC_MID = (1 + NUC_IN) / 2

/**
 * Reshapes one envelope leaflet around every pore: the outer membrane dips inward and the inner
 * membrane rises outward until they almost meet at the mid-plane, forming a funnel-shaped opening
 * with a slightly thickened rim (the pore complex). Vertex colours mark the rim and the dark
 * central channel. No separate pore objects: the nucleus surface itself carries the pores.
 */
function shapePores(geo: THREE.BufferGeometry, dirs: THREE.Vector3[], outer: boolean, baseHex: string) {
  const pos = geo.attributes.position as THREE.BufferAttribute
  const n = pos.count
  const col = new Float32Array(n * 3)
  const base = new THREE.Color(baseHex)
  const ring = new THREE.Color("#B5CCDA")
  const chan = new THREE.Color("#1F3445")
  const c = new THREE.Color()
  const v = new THREE.Vector3()
  const d = new THREE.Vector3()
  const kLeaf = outer ? 1 : NUC_IN
  const cosMax = Math.cos(PORE_A * 1.7)
  for (let i = 0; i < n; i++) {
    v.fromBufferAttribute(pos, i)
    d.copy(v).normalize()
    let best = -1
    for (const dir of dirs) {
      const x = dir.dot(d)
      if (x > best) best = x
    }
    c.copy(base)
    if (best > cosMax) {
      const a = Math.acos(Math.min(1, best))
      const funnel = 1 - smoothstep(PORE_A * 0.45, PORE_A * 1.15, a)
      const bump = Math.exp(-(((a - PORE_A * 1.2) / (PORE_A * 0.28)) ** 2))
      const k = outer
        ? 1 - (1 - NUC_MID) * 0.92 * funnel + 0.008 * bump
        : NUC_IN + (NUC_MID - NUC_IN) * 0.92 * funnel - 0.006 * bump
      v.multiplyScalar(k / kLeaf)
      pos.setXYZ(i, v.x, v.y, v.z)
      const core = 1 - smoothstep(PORE_A * 0.3, PORE_A * 0.62, a)
      c.lerp(ring, Math.min(1, bump * 0.85 + funnel * 0.7)).lerp(chan, core)
    }
    col[i * 3] = c.r
    col[i * 3 + 1] = c.g
    col[i * 3 + 2] = c.b
  }
  geo.setAttribute("color", new THREE.BufferAttribute(col, 3))
  geo.computeVertexNormals()
  return geo
}

/** Uniform vertex colour (sRGB hex → linear) so differently coloured parts can share one mesh. */
function paint(geo: THREE.BufferGeometry, hex: string) {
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
const triCount = (geo: THREE.BufferGeometry) => (geo.index ? geo.index.count : geo.attributes.position.count) / 3

// Rough ER cisternae: curved, folded sheets concentric with the nucleus, flanking the cut.
const ER = [
  { a0: 1.75, arc: 1.5, R: 1.72, y: 0.05, H: 0.8, attach: true },
  { a0: 1.88, arc: 1.3, R: 1.98, y: 0.0, H: 0.72, attach: false },
  { a0: -1.65, arc: 0.9, R: 1.75, y: 0.1, H: 0.7, attach: true },
  { a0: -1.58, arc: 0.78, R: 2.0, y: 0.05, H: 0.62, attach: false },
]
const ER_T = 0.045

function erMid(k: number, u: number, v: number, out: THREE.Vector3) {
  const e = ER[k]
  const a = e.a0 + e.arc * u
  // Attached sheets start at the outer nuclear membrane (continuity) and curve outward.
  const R = e.attach ? THREE.MathUtils.lerp(1.47, e.R, smoothstep(0, 0.28, u)) : e.R
  const rad = R + 0.06 * Math.sin(a * 5 + v * 2.5 + k)
  const y = e.y + (v - 0.5) * e.H + 0.1 * Math.sin(a * 2.2 + k)
  return out.set(rad * Math.cos(a), y, rad * Math.sin(a))
}
const erProfile = (u: number, v: number) =>
  Math.sqrt(Math.max(0, 1 - (2 * v - 1) ** 2)) * Math.sqrt(Math.max(0, 1 - (2 * u - 1) ** 8))

const MITO: { p: [number, number, number]; r: [number, number, number] }[] = [
  { p: [2.3, 0.75, -0.25], r: [0.4, 0.3, 1.2] },
  { p: [-2.6, -1.0, 1.5], r: [1.1, 0.6, 0.2] },
  { p: [0.5, -1.5, 1.7], r: [0.2, 1.3, 1.4] },
  { p: [-1.2, 1.55, 1.3], r: [1.4, 0.2, 0.7] },
]
const CRISTAE_Y = [-0.42, -0.21, 0, 0.21, 0.42]

function inEllipsoid(p: THREE.Vector3, k: number) {
  return (p.x / (MEM[0] * k)) ** 2 + (p.y / (MEM[1] * k)) ** 2 + (p.z / (MEM[2] * k)) ** 2 < 1
}

const bell = (p: number, a: number, b: number) => Math.sin(Math.PI * seg(p, a, b))

export function CellScene() {
  const visible = useXState((s) => s.chapter === IDX)
  const whole = useXState((s) => s.views[IDX] === "b")

  const g = useMemo(() => {
    // Baked cavity shading on the membrane traces its gentle undulations (form without shadows).
    const memOuter = shellGeometry(MEM_SHELL, 1, false, 3.2)
    const memInner = shellGeometry(MEM_SHELL, MEM_IN, true, 3.2)
    const memRim = shellRimGeometry(MEM_SHELL, MEM_IN)
    const memWhole = shellGeometry({ ...MEM_SHELL, gapStart: 0, gapLength: 0, segU: 96, segV: 64 }, 1)

    const nucOuter = shellGeometry(NUC_SHELL, 1)
    const nucInner = shellGeometry(NUC_SHELL, NUC_IN, true)
    const nucRim = shellRimGeometry(NUC_SHELL, NUC_IN)
    const nucleolus = blobGeometry({ detail: 8, scale: [0.46, 0.4, 0.43], amp: 0.14, freq: 2.6, seed: 8 })

    const r = rng(42)
    const chromatin: THREE.BufferGeometry[] = []
    for (let k = 0; k < 7; k++) {
      const pts: THREE.Vector3[] = []
      let p = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.1)
      const d = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize()
      for (let i = 0; i < 46; i++) {
        pts.push(p.clone())
        d.add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.9)).normalize()
        p = p.clone().addScaledVector(d, 0.13)
        if (p.length() > 1.08) {
          d.addScaledVector(p.clone().normalize(), -1.2).normalize()
          p.setLength(1.08)
        }
      }
      chromatin.push(tube(pts, 0.028, 160, 6))
    }

    const er = ER.map((_, k) => pillowGeometry((u, v, out) => erMid(k, u, v, out), erProfile, ER_T, 56, 12))

    // Golgi: separated, curved, flattened sacs with slightly swollen rims.
    const golgi = [0, 1, 2, 3, 4].map((k) => {
      const a = 0.66 - k * 0.05
      const b = 0.3 - k * 0.015
      return pillowGeometry(
        (u, v, out) => {
          const ang = Math.PI * 2 * v
          out.set(u * a * Math.cos(ang), 0.28 * u * u * (1 + 0.15 * Math.cos(ang * 2)) + k * 0.13, u * b * Math.sin(ang))
        },
        (u) => Math.sqrt(Math.max(0, 1 - u * u)) * (0.6 + 0.6 * u ** 6),
        0.034,
        20,
        36,
      )
    })

    // Rough ER cisternae are interconnected: short bridges between neighbouring sheets.
    const A = new THREE.Vector3()
    const B = new THREE.Vector3()
    const bridges: THREE.BufferGeometry[] = []
    for (const [a, b] of [
      [0, 1],
      [2, 3],
    ]) {
      for (const u of [0.4, 0.62, 0.84]) {
        const ang = ER[a].a0 + ER[a].arc * u
        const ub = (ang - ER[b].a0) / ER[b].arc
        if (ub < 0.05 || ub > 0.95) continue
        erMid(a, u, 0.5, A)
        erMid(b, ub, 0.5, B)
        bridges.push(tube([A.clone(), A.clone().lerp(B, 0.5).add(new THREE.Vector3(0, 0.04, 0)), B.clone()], 0.03, 8, 8))
      }
    }
    const erLinks = mergeGeometries(bridges)!

    // Smooth ER: a ribosome-free network of branching tubules that continues from the rough ER
    // sheets further into the cytoplasm (lipid synthesis, calcium storage). Built in nucleus space.
    const rs = rng(91)
    const serPieces: THREE.BufferGeometry[] = []
    const nodes: THREE.Vector3[] = []
    const W = new THREE.Vector3()
    const W2 = new THREE.Vector3()
    const okNode = (p: THREE.Vector3) => {
      W.copy(p).add(N)
      if (!inEllipsoid(W, 0.84) || p.length() < 1.85) return false
      if (W.distanceTo(G) < 0.8 || W.distanceTo(F) < 0.45) return false
      return !MITO.some((mi) => W.distanceTo(W2.set(mi.p[0], mi.p[1], mi.p[2])) < 0.62)
    }
    const grow = (from: THREE.Vector3, dir: THREE.Vector3, depth: number) => {
      for (let c = 0; c < (depth === 0 ? 1 : 2); c++) {
        const d = dir.clone().add(new THREE.Vector3(rs() - 0.5, (rs() - 0.5) * 0.6, rs() - 0.5).multiplyScalar(1.1)).normalize()
        const to = from.clone().addScaledVector(d, 0.34 + rs() * 0.12)
        if (!okNode(to)) continue
        const mid = from.clone().lerp(to, 0.5).add(new THREE.Vector3(rs() - 0.5, rs() - 0.5, rs() - 0.5).multiplyScalar(0.08))
        serPieces.push(tube([from.clone(), mid, to.clone()], 0.03, 10, 8))
        nodes.push(to)
        if (depth < 3) grow(to, d, depth + 1)
      }
    }
    for (const [k, u] of [
      [1, 0.98],
      [3, 0.98],
      [1, 0.02],
    ]) {
      erMid(k, u, 0.5, A)
      grow(A.clone(), A.clone().setY(0).normalize(), 0)
    }
    // Close some loops between nearby tips: smooth ER is a connected meshwork, not a tree.
    let loops = 0
    for (let i = 0; i < nodes.length && loops < 10; i++) {
      for (let j = i + 2; j < nodes.length && loops < 10; j++) {
        const d = nodes[i].distanceTo(nodes[j])
        if (d > 0.22 && d < 0.42) {
          serPieces.push(tube([nodes[i].clone(), nodes[i].clone().lerp(nodes[j], 0.5), nodes[j].clone()], 0.028, 8, 8))
          loops++
        }
      }
    }
    for (const n of nodes) serPieces.push(new THREE.SphereGeometry(0.042, 12, 10).translate(n.x, n.y, n.z))
    const ser = mergeGeometries(serPieces)!
    const serAnchor = (nodes[Math.min(4, nodes.length - 1)] ?? new THREE.Vector3(2.2, 0, 0)).clone()

    // Nuclear pores set into the envelope: a short ring spanning both membranes plus a dark channel.
    const pores: THREE.Vector3[] = []
    const poreDirs: THREE.Vector3[] = []
    const camDir = new THREE.Vector3(...PRESETS[0].dir).normalize()
    let porePick = 0
    let poreBest = -Infinity
    const t0 = NUC_SHELL.gapStart! + NUC_SHELL.gapLength! + 0.12
    const span = Math.PI * 2 - NUC_SHELL.gapLength! - 0.24
    const tmp = new THREE.Vector3()
    let attempts = 0
    while (pores.length < 60 && attempts++ < 3000) {
      const th = t0 + r() * span
      const phi = Math.acos(THREE.MathUtils.clamp(1 - 2 * r(), -0.92, 0.92))
      // Measure both leaflets at this point: the insert spans exactly from inner to outer surface.
      const Po = shellPoint(NUC_SHELL, th, phi, 1, new THREE.Vector3())
      const Pi = shellPoint(NUC_SHELL, th, phi, NUC_IN, new THREE.Vector3())
      const nrm = Po.clone().sub(Pi).normalize()
      if (poreDirs.some((d) => d.dot(nrm) > Math.cos(0.27))) continue // keep pores apart
      poreDirs.push(nrm)
      pores.push(Po.clone().lerp(Pi, 0.5))
      const score = nrm.dot(camDir)
      if (score > poreBest) {
        poreBest = score
        porePick = pores.length - 1
      }
    }
    // One nucleus piece: the envelope leaflets are reshaped into each pore (no separate pore
    // objects), plus the cut lip. Triangle ranges separate the lip from the pore-bearing shells.
    const nucParts = { shellTris: triCount(nucOuter) + triCount(nucInner) }
    const nucleus = mergeGeometries([
      shapePores(nucOuter, poreDirs, true, C.nucleus),
      shapePores(nucInner, poreDirs, false, "#3F5F78"),
      paint(nucRim, "#A7C3D4"),
    ])!
    nucleus.computeBoundingSphere()

    // Ribosomes: bound to the cytosolic faces of rough ER, plus free in the cytoplasm.
    const ribos: THREE.Vector3[] = []
    const P = new THREE.Vector3()
    const Pu = new THREE.Vector3()
    const Pv = new THREE.Vector3()
    const Nn = new THREE.Vector3()
    ER.forEach((_, k) => {
      for (let i = 0; i < 14; i++) {
        const u = 0.08 + r() * 0.84
        const v = 0.12 + r() * 0.76
        erMid(k, u, v, P)
        erMid(k, u + 0.002, v, Pu).sub(P)
        erMid(k, u, v + 0.002, Pv).sub(P)
        Nn.crossVectors(Pu, Pv).normalize()
        const side = r() > 0.5 ? 1 : -1
        ribos.push(P.clone().addScaledVector(Nn, side * (ER_T * erProfile(u, v) + 0.05)).add(N))
      }
    })
    const nBound = ribos.length
    let guard = 0
    while (ribos.length < 170 && guard++ < 5000) {
      const p = new THREE.Vector3((r() * 2 - 1) * MEM[0], (r() * 2 - 1) * MEM[1], (r() * 2 - 1) * MEM[2])
      if (!inEllipsoid(p, 0.88) || p.distanceTo(N) < 2.25 || p.distanceTo(G) < 1.0 || p.distanceTo(F) < 0.5) continue
      if (MITO.some((mi) => p.distanceTo(tmp.set(mi.p[0], mi.p[1], mi.p[2])) < 0.85)) continue
      ribos.push(p)
    }

    // Vesicles: membrane bubbles larger than ribosomes, concentrated along the secretory route —
    // budding from the Golgi, travelling from the ER to the Golgi, and waiting at the cell surface.
    const vesicles: { p: THREE.Vector3; s: number }[] = []
    for (let i = 0; i < 5; i++) {
      vesicles.push({ p: G.clone().add(new THREE.Vector3((r() - 0.5) * 1.3, 0.45 + r() * 0.45, (r() - 0.5) * 0.9 + 0.35)), s: 0.1 + r() * 0.035 })
    }
    const erExit = N.clone().add(new THREE.Vector3(1.9, 0, -0.7))
    for (let i = 0; i < 3; i++) {
      const q = G.clone().lerp(erExit, 0.3 + i * 0.2)
      q.y += (r() - 0.5) * 0.4
      vesicles.push({ p: q, s: 0.085 + r() * 0.02 })
    }
    for (const d of [
      [-0.55, 0.6, -0.58],
      [0.25, -0.72, -0.64],
    ]) {
      const v = new THREE.Vector3(d[0], d[1], d[2]).normalize()
      vesicles.push({ p: new THREE.Vector3(v.x * MEM[0] * 0.84, v.y * MEM[1] * 0.84, v.z * MEM[2] * 0.84), s: 0.12 })
    }

    // Illustrative message path: from the nuclear envelope to the featured ribosome.
    const dir = F.clone().sub(N).normalize()
    const start = N.clone().addScaledVector(dir, 1.38)
    const curve = new THREE.CatmullRomCurve3([
      start,
      start.clone().lerp(F, 0.3).add(new THREE.Vector3(0, 0.5, 0.3)),
      start.clone().lerp(F, 0.66).add(new THREE.Vector3(0, 0.22, 0.42)),
      F.clone().add(new THREE.Vector3(-0.16, 0.12, 0.05)),
    ])
    const thread = new THREE.TubeGeometry(curve, TSEG, 0.036, TRAD, false)

    // Mitochondria: irregular double envelope with a local cut, folded cristae from the inner membrane.
    const mito = MITO.map((_, i) => {
      const o: ShellOptions = {
        scale: [0.3, 0.72, 0.29],
        amp: 0.07,
        freq: 2.2,
        seed: 20 + i,
        gapStart: 0.35 + i * 0.4,
        gapLength: 1.7,
        segU: 44,
        segV: 36,
        shape: (n) => 1 + 0.06 * Math.sin(n.y * 4 + i),
      }
      return { outer: shellGeometry(o, 1), inner: shellGeometry(o, 0.86, true), rim: shellRimGeometry(o, 0.86, 4) }
    })
    const cristae = CRISTAE_Y.map((y, k) => {
      const f = Math.sqrt(Math.max(0.05, 1 - (y / 0.72) ** 2))
      return pillowGeometry(
        (u, v, out) => {
          const ang = Math.PI * 2 * v
          out.set(u * 0.24 * f * Math.cos(ang), 0.035 * Math.sin(ang * 2 + k) * u, u * 0.22 * f * Math.sin(ang))
        },
        (u) => Math.sqrt(Math.max(0, 1 - u * u)),
        0.02,
        8,
        28,
      )
    })

    // ---- Hybrid detail (after the illustrated reference): cytoskeleton, lysosomes, centrosome, membrane proteins.
    const rx = rng(131)
    const W3 = new THREE.Vector3()
    const clear = (p: THREE.Vector3, rad: number) => {
      if (!inEllipsoid(p, 0.82) || p.distanceTo(N) < 1.45 + rad + 0.35) return false
      if (p.distanceTo(G) < 0.95 + rad || p.distanceTo(F) < 0.45 + rad || p.distanceTo(CENT) < 0.45 + rad) return false
      return !MITO.some((mi) => p.distanceTo(W3.set(mi.p[0], mi.p[1], mi.p[2])) < 0.78 + rad)
    }
    const lysosomes: { p: THREE.Vector3; s: number }[] = []
    let lg = 0
    while (lysosomes.length < 5 && lg++ < 4000) {
      const s = 0.13 + rx() * 0.06
      const p = new THREE.Vector3((rx() * 2 - 1) * MEM[0], (rx() * 2 - 1) * MEM[1], (rx() * 2 - 1) * MEM[2])
      if (!clear(p, s) || lysosomes.some((l) => l.p.distanceTo(p) < 0.7)) continue
      lysosomes.push({ p, s })
    }

    // Microtubules radiate from the centrosome; actin microfilaments line the inside of the membrane.
    const cyto: THREE.BufferGeometry[] = []
    const toN = N.clone().sub(CENT).normalize()
    for (let i = 0; i < 14; i++) {
      const d = new THREE.Vector3(rx() - 0.5, rx() - 0.5, rx() - 0.5).normalize()
      if (d.dot(toN) > 0.15) continue
      const pts = [CENT.clone()]
      let p = CENT.clone()
      for (let k = 0; k < 9; k++) {
        d.add(new THREE.Vector3(rx() - 0.5, rx() - 0.5, rx() - 0.5).multiplyScalar(0.25)).normalize()
        const q = p.clone().addScaledVector(d, 0.5)
        if (!inEllipsoid(q, 0.9) || q.distanceTo(N) < 1.6) break
        pts.push(q)
        p = q
      }
      if (pts.length >= 3) cyto.push(tube(pts, 0.016, pts.length * 10, 6))
    }
    const inWedge = (v: THREE.Vector3) => v.x > -0.15 && v.z > -0.15
    for (let i = 0; i < 18; i++) {
      const a = new THREE.Vector3(rx() - 0.5, rx() - 0.5, rx() - 0.5).normalize()
      const b = a.clone().add(new THREE.Vector3(rx() - 0.5, rx() - 0.5, rx() - 0.5).multiplyScalar(1.2)).normalize()
      const pts: THREE.Vector3[] = []
      for (let k = 0; k <= 8; k++) {
        const dd = a.clone().lerp(b, k / 8).normalize()
        if (inWedge(dd)) break
        pts.push(new THREE.Vector3(dd.x * MEM[0] * 0.9, dd.y * MEM[1] * 0.9, dd.z * MEM[2] * 0.9))
      }
      if (pts.length >= 4) cyto.push(tube(pts, 0.01, pts.length * 8, 5))
    }
    const cytoskeleton = mergeGeometries(cyto)!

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

    // Membrane proteins: channels and pumps spanning the bilayer (outside the cut wedge).
    const protCols = ["#5E8FB0", "#8E7BB0", "#6FA39A", "#B07E8E"]
    const prots: THREE.BufferGeometry[] = []
    const tS = MEM_SHELL.gapStart! + MEM_SHELL.gapLength! + 0.15
    const tL = Math.PI * 2 - MEM_SHELL.gapLength! - 0.3
    const UP = new THREE.Vector3(0, 1, 0)
    for (let i = 0; i < 22; i++) {
      const th = tS + rx() * tL
      const ph = 0.35 + rx() * (Math.PI - 0.7)
      const c = shellPoint(MEM_SHELL, th, ph, (1 + MEM_IN) / 2, new THREE.Vector3())
      const q = new THREE.Quaternion().setFromUnitVectors(UP, c.clone().normalize())
      const big = rx() > 0.6
      const geo = big ? new THREE.CapsuleGeometry(0.075, 0.12, 4, 12) : new THREE.CapsuleGeometry(0.05, 0.14, 4, 10)
      geo.applyQuaternion(q).translate(c.x, c.y, c.z)
      prots.push(paint(geo, protCols[i % protCols.length]))
    }
    const membraneProteins = mergeGeometries(prots)!

    return {
      lysosomes,
      cytoskeleton,
      centriole,
      membraneProteins,
      lysoGeo: blobGeometry({ detail: 5, amp: 0.07, freq: 2.2, seed: 81, cavity: 1.6 }),
      memOuter, memInner, memRim, memWhole, nucleus, nucParts, nucleolus, chromatin, er, erLinks, ser, serAnchor, golgi,
      pores, poreDirs, porePick, ribos, nBound, vesicles, curve, thread, mito, cristae,
      sphere: new THREE.SphereGeometry(1, 28, 20),
      // Ribosome: two subunits (large over small) with cavity shading — compact, dense, violet-grey,
      // clearly unlike the larger, glassy vesicles.
      riboGeo: mergeGeometries([
        blobGeometry({ detail: 2, scale: [1, 0.7, 0.9], amp: 0.16, freq: 2.4, seed: 71, cavity: 1.6 }).translate(0, 0.24, 0),
        blobGeometry({ detail: 2, scale: [0.8, 0.44, 0.66], amp: 0.16, freq: 2.6, seed: 72, cavity: 1.6 }).translate(0.05, -0.5, 0.04),
      ])!,
      featuredLarge: blobGeometry({ detail: 6, scale: [0.2, 0.15, 0.18], amp: 0.12, freq: 2.4, seed: 61, cavity: 1.7 }),
      featuredSmall: blobGeometry({ detail: 6, scale: [0.16, 0.09, 0.13], amp: 0.12, freq: 2.6, seed: 62, cavity: 1.7 }),
    }
  }, [])

  const m = useMemo(
    () => ({
      memOuter: mat(C.membrane, { roughness: 0.3, clearcoat: 0.85, clearcoatRoughness: 0.12, vertexColors: true }),
      memRim: mat("#B7D7C9", { roughness: 0.5, side: THREE.DoubleSide }),
      memInner: mat("#CFE2DA", { roughness: 0.7, vertexColors: true }),
      memWhole: mat(C.membrane, { roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true, opacity: 0.34, depthWrite: false }),
      memProt: mat("#ffffff", { roughness: 0.45, vertexColors: true, emissive: C.membrane }),
      cytoskeleton: mat("#9FB3BF", { roughness: 0.45 }),
      lyso: [0, 1, 2, 3, 4].map(() => mat("#6E4F7A", { roughness: 0.35, clearcoat: 0.6, vertexColors: true })),
      centriole: mat("#A88F6A", { roughness: 0.45 }),
      // Whole nucleus (envelope, lip and pores) in one material; part colours come from vertex colours.
      nucleus: mat("#ffffff", { roughness: 0.5, side: THREE.DoubleSide, vertexColors: true, emissive: C.nucleus }),
      nucleolus: mat("#5B6788", { roughness: 0.7 }),
      chromatin: mat(C.dnaAlt, { roughness: 0.55 }),
      er: mat(C.er, { roughness: 0.55 }),
      ser: mat(C.er, { roughness: 0.5 }),
      ribo: mat(C.machinery, { roughness: 0.55, vertexColors: true }),
      golgi: mat(C.golgi, { roughness: 0.55 }),
      // Vesicles: thin, glassy membrane bubbles with visible cargo inside.
      vesicle: mat("#B89DB6", { roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true, opacity: 0.5, depthWrite: false }),
      cargo: mat("#D7C2D4", { roughness: 0.6 }),
      mitoOuter: MITO.map(() => mat(C.mitochondria, { roughness: 0.52 })),
      mitoInner: mat("#8E5E4A", { roughness: 0.8 }),
      mitoRim: mat("#D9AE92", { roughness: 0.55, side: THREE.DoubleSide }),
      crista: MITO.map(() => mat("#E0B79B", { roughness: 0.6 })),
      featured: mat(C.machineryAlt, { roughness: 0.5, vertexColors: true }),
      featuredSmall: mat(C.machinery, { roughness: 0.52, vertexColors: true }),
      hit: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
      rna: mat(C.rna, { roughness: 0.42, emissiveIntensity: 0.08 }),
      // Selection halo for small instanced structures (design-system primary teal).
      sel: new THREE.MeshBasicMaterial({ color: "#78D9D0", transparent: true, opacity: 0.55, side: THREE.BackSide, depthWrite: false }),
    }),
    [],
  )

  const riboRef = useRef<THREE.InstancedMesh>(null)
  const threadRef = useRef<THREE.Mesh>(null)
  const headRef = useRef<THREE.Mesh>(null)
  const selRef = useRef<THREE.Mesh>(null)
  const nucRef = useRef<THREE.Group>(null)
  const nucleolusRef = useRef<THREE.Mesh>(null)
  const golgiRef = useRef<THREE.Group>(null)
  const featuredRef = useRef<THREE.Group>(null)
  const mitoRefs = useRef<(THREE.Group | null)[]>([])
  const vesicleRefs = useRef<(THREE.Object3D | null)[]>([])
  const serAnchorRef = useRef<THREE.Object3D>(null)
  const lysoRefs = useRef<(THREE.Mesh | null)[]>([])
  const centRef = useRef<THREE.Group>(null)
  const cytoAnchorRef = useRef<THREE.Object3D>(null)
  const chromatinAnchor = useRef<THREE.Object3D>(null)
  const envelopeAnchor = useRef<THREE.Object3D>(null)
  const erAnchor = useRef<THREE.Object3D>(null)
  const cytoAnchor = useRef<THREE.Object3D>(null)
  const membraneAnchor = useRef<THREE.Object3D>(null)
  const occMembrane = useMemo(() => occluderRef("cell.membrane|cell.cytoplasm"), [])
  const occNucleus = useMemo(() => occluderRef("cell.nucleus|cell.envelope|cell.pore|cell.chromatin|cell.nucleolus"), [])

  useLayoutEffect(() => {
    const rm = riboRef.current
    if (rm) {
      const mx = new THREE.Matrix4()
      const q = new THREE.Quaternion()
      const e = new THREE.Euler()
      const r = rng(7)
      g.ribos.forEach((p, i) => {
        const s = 0.036 + r() * 0.01
        q.setFromEuler(e.set(r() * 6.28, r() * 6.28, r() * 6.28))
        rm.setMatrixAt(i, mx.compose(p, q, new THREE.Vector3(s, s, s)))
      })
      rm.instanceMatrix.needsUpdate = true
      rm.computeBoundingSphere()
    }
  }, [g])

  // Selectable targets: live transforms for labels, focus and the single selection overlay.
  useEffect(() => {
    const cache = new Map<string, Target>()
    const cached = (key: string, make: () => Target) => {
      let t = cache.get(key)
      if (!t) {
        t = make()
        cache.set(key, t)
      }
      return t
    }
    const riboIndex = (k: string) => {
      if (k.startsWith("er-")) return Number(k.slice(3))
      if (k.startsWith("free-")) return g.nBound + Number(k.slice(5))
      return -1
    }
    const offs = [
      registerResolver("cell.nucleus", () => cached("nuc", () => objectTarget(() => nucRef.current, 1.5, 1.5))),
      registerResolver("cell.envelope", () => cached("env", () => objectTarget(() => envelopeAnchor.current, 0.6, 0.05))),
      registerResolver("cell.nucleolus", () => cached("nl", () => objectTarget(() => nucleolusRef.current, 0.5, 0.45))),
      registerResolver("cell.chromatin", () => cached("chr", () => objectTarget(() => chromatinAnchor.current, 0.8, 0.05))),
      registerResolver(
        "cell.pore",
        (k) => {
          const i = Number(k ?? g.porePick)
          if (!(i >= 0 && i < g.pores.length)) return undefined
          return cached(`pore:${i}`, () => {
            // Pores are part of the nucleus surface: resolve from the pore centre in nucleus space.
            const local = g.pores[i].clone()
            const out1 = local.clone().multiplyScalar(1.12)
            return {
              focusRadius: 0.14,
              getWorldPosition: (out) => (nucRef.current ? nucRef.current.localToWorld(out.copy(local)) : out.copy(local).add(N)),
              getLabelPosition: (out) => (nucRef.current ? nucRef.current.localToWorld(out.copy(out1)) : out.copy(out1).add(N)),
              isVisible: () => !!nucRef.current && worldVisible(nucRef.current),
            }
          })
        },
        String(g.porePick),
      ),
      registerResolver(
        "cell.mitochondria",
        (k) => {
          const i = Number(k ?? 2)
          if (!(i >= 0 && i < MITO.length)) return undefined
          return cached(`mito:${i}`, () => objectTarget(() => mitoRefs.current[i], 0.75, 0.7))
        },
        "2",
      ),
      registerResolver("cell.er", () => cached("er", () => objectTarget(() => erAnchor.current, 1.0, 0.25))),
      registerResolver("cell.ser", () => cached("ser", () => objectTarget(() => serAnchorRef.current, 0.7, 0.15))),
      registerResolver(
        "cell.lysosome",
        (k) => {
          const i = Number(k ?? 0)
          if (!(i >= 0 && i < g.lysosomes.length)) return undefined
          return cached(`lyso:${i}`, () => objectTarget(() => lysoRefs.current[i], 0.25, 0.24))
        },
        "0",
      ),
      registerResolver("cell.centrosome", () => cached("cent", () => objectTarget(() => centRef.current, 0.3, 0.25))),
      registerResolver("cell.cytoskeleton", () => cached("cytosk", () => objectTarget(() => cytoAnchorRef.current, 1.2, 0.05))),
      registerResolver("cell.golgi", () => cached("golgi", () => objectTarget(() => golgiRef.current, 0.75, 0.75))),
      registerResolver(
        "cell.vesicle",
        (k) => {
          const i = Number(k ?? 0)
          if (!(i >= 0 && i < g.vesicles.length)) return undefined
          return cached(`ves:${i}`, () => objectTarget(() => vesicleRefs.current[i], 0.16, 0.2))
        },
        "0",
      ),
      registerResolver(
        "cell.ribosome",
        (k) => {
          if (!k || k === "featured") return cached("featured", () => objectTarget(() => featuredRef.current, 0.3, 0.26))
          const i = riboIndex(k)
          if (!(i >= 0 && i < g.ribos.length)) return undefined
          return cached(`ribo:${i}`, () => instancedTarget(() => riboRef.current, i, 0.06))
        },
        "featured",
      ),
      registerResolver("cell.cytoplasm", () => cached("cyto", () => objectTarget(() => cytoAnchor.current, 2.4, 0))),
      registerResolver("cell.membrane", () => cached("mem", () => objectTarget(() => membraneAnchor.current, 3, 0))),
    ]
    return () => offs.forEach((off) => off())
  }, [g])

  useFrame((state, dt) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const p = store.getProgress()
    const f = ease(seg(p, 0.1, 0.85))
    threadRef.current?.geometry.setDrawRange(0, Math.floor(f * TSEG) * TRAD * 6)
    if (headRef.current) {
      headRef.current.visible = f > 0.002
      g.curve.getPointAt(f, headRef.current.position)
    }

    // Ambient: slow, independent drift per mitochondrion (deterministic phases), off under reduced motion.
    const time = s.reducedMotion ? 0 : state.clock.elapsedTime
    mitoRefs.current.forEach((grp, i) => {
      if (!grp) return
      grp.position.set(MITO[i].p[0] + Math.sin(time * 0.31 + i * 2.3) * 0.03, MITO[i].p[1] + Math.sin(time * 0.45 + i * 1.7) * 0.04, MITO[i].p[2])
      grp.rotation.set(MITO[i].r[0], MITO[i].r[1] + Math.sin(time * 0.22 + i * 0.9) * 0.04, MITO[i].r[2] + Math.sin(time * 0.3 + i) * 0.05)
    })

    // Highlight: hover/selection by exact instance + gentle narrative emphasis (nucleus, then ribosome).
    const k = Math.min(1, dt * 10)
    const on = (id: string, inst?: string | null) => {
      const hit = (sid: string | null, si: string | null) => sid === id && (inst === undefined || si === inst)
      return hit(s.selected, s.selectedInstance) || hit(s.hovered, s.hoveredInstance) ? 1 : 0
    }
    const lift = (mats: THREE.MeshStandardMaterial[], target: number) => {
      for (const mm of mats) mm.emissiveIntensity += (target - mm.emissiveIntensity) * k
    }
    const pulseNuc = 0.25 * bell(p, 0.0, 0.16)
    const pulseRibo = 0.35 * bell(p, 0.78, 1.0) + (p >= 0.9 ? 0.12 : 0)
    lift([m.memOuter, m.memRim, m.memWhole], 0.22 * on("cell.membrane"))
    lift([m.memInner], 0.18 * on("cell.cytoplasm"))
    lift([m.nucleus], 0.32 * on("cell.nucleus") + 0.24 * on("cell.envelope") + pulseNuc)
    lift([m.nucleolus], 0.5 * on("cell.nucleolus"))
    lift([m.chromatin], 0.45 * on("cell.chromatin"))
    lift([m.er], 0.4 * on("cell.er"))
    lift([m.ser], 0.4 * on("cell.ser"))
    lift([m.centriole], 0.5 * on("cell.centrosome"))
    lift([m.cytoskeleton], 0.5 * on("cell.cytoskeleton"))
    lift([m.memProt], 0.22 * on("cell.membrane"))
    m.lyso.forEach((mm, i) => lift([mm], 0.45 * on("cell.lysosome", String(i))))
    lift([m.golgi], 0.4 * on("cell.golgi"))
    lift([m.featured, m.featuredSmall], 0.55 * on("cell.ribosome", "featured") + pulseRibo)
    MITO.forEach((_, i) => lift([m.mitoOuter[i], m.crista[i]], 0.4 * on("cell.mitochondria", String(i))))

    // One selection halo for instanced / small repeated structures (no shared-material bleed).
    const sel = selRef.current
    if (sel) {
      const id = s.selected
      const inst = s.selectedInstance
      let show = false
      if (inst && (id === "cell.pore" || id === "cell.vesicle" || (id === "cell.ribosome" && inst !== "featured"))) {
        const i = Number(inst.replace(/^(er-|free-)/, ""))
        if (id === "cell.pore" && i < g.pores.length) {
          sel.position.copy(g.pores[i]).add(N)
          sel.scale.setScalar(0.17)
          show = true
        } else if (id === "cell.vesicle" && i < g.vesicles.length) {
          sel.position.copy(g.vesicles[i].p)
          sel.scale.setScalar(g.vesicles[i].s * 1.3)
          show = true
        } else if (id === "cell.ribosome") {
          const idx = inst.startsWith("er-") ? i : g.nBound + i
          if (idx < g.ribos.length) {
            sel.position.copy(g.ribos[idx])
            sel.scale.setScalar(0.1)
            show = true
          }
        }
      }
      sel.visible = show
    }
  })

  const h = (id: string, inst?: string | null | ((e: PickEvent) => string | null)) => (visible ? hotspotHandlers(id, inst) : {})
  const riboKey = (e: PickEvent) => {
    const i = e.instanceId
    if (i === undefined) return null
    return i < g.nBound ? `er-${i}` : `free-${i - g.nBound}`
  }
  // The nucleus is one mesh: the cut lip is a triangle range; pores are found from the hit point.
  const nucPart = (e: PickEvent): [string, string | null] => {
    if ((e.faceIndex ?? 0) >= g.nucParts.shellTris) return ["cell.envelope", null]
    const lp = nucRef.current ? nucRef.current.worldToLocal(e.point.clone()) : e.point.clone().sub(N)
    lp.normalize()
    let bi = -1
    let bd = Math.cos(PORE_A * 1.3)
    g.poreDirs.forEach((d, i) => {
      const x = d.dot(lp)
      if (x > bd) {
        bd = x
        bi = i
      }
    })
    return bi >= 0 ? ["cell.pore", String(bi)] : ["cell.nucleus", null]
  }
  const nucHandlers = visible
    ? {
        onPointerMove: (e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation()
          const [id, inst] = nucPart(e)
          actions.hover(id, inst)
          document.body.style.cursor = "pointer"
        },
        onPointerOut: () => {
          actions.hover(null)
          document.body.style.cursor = ""
        },
        onClick: (e: ThreeEvent<MouseEvent>) => {
          e.stopPropagation()
          if (e.delta > 5) return
          const [id, inst] = nucPart(e)
          actions.toggleSelect(id, inst)
        },
      }
    : {}
  const cut = visible && !whole

  return (
    <group visible={visible}>
      {/* Cell membrane: cutaway (two leaflets + rounded lip, open wedge) or whole translucent overview.
          In Whole mode the translucent shell is not pickable, so interior organelles stay selectable. */}
      <group visible={!whole}>
        <mesh ref={occMembrane} userData={{ noCast: true }} geometry={g.memOuter} material={m.memOuter} {...(cut ? h("cell.membrane") : {})} raycast={cut ? undefined : noRaycast} />
        <mesh userData={{ noCast: true }} geometry={g.memRim} material={m.memRim} {...(cut ? h("cell.membrane") : {})} raycast={cut ? undefined : noRaycast} />
        <mesh userData={{ noCast: true }} geometry={g.memInner} material={m.memInner} {...(cut ? h("cell.cytoplasm") : {})} raycast={cut ? undefined : noRaycast} />
      </group>
      <mesh visible={whole} geometry={g.memWhole} material={m.memWhole} renderOrder={2} raycast={noRaycast} />
      {/* Membrane proteins spanning the bilayer (part of the membrane) */}
      <mesh geometry={g.membraneProteins} material={m.memProt} {...(cut ? h("cell.membrane") : {})} raycast={cut ? undefined : noRaycast} />

      {/* Cytoskeleton: microtubules radiating from the centrosome, actin filaments under the membrane */}
      <group {...h("cell.cytoskeleton")}>
        <mesh geometry={g.cytoskeleton} material={m.cytoskeleton} />
        <object3D ref={cytoAnchorRef} position={[CENT.x + 0.9, CENT.y + 0.35, CENT.z + 0.4]} />
      </group>

      {/* Centrosome: two centrioles at right angles */}
      <group ref={centRef} position={CENT} rotation={[0.3, 0.5, 0]} {...h("cell.centrosome")}>
        <mesh geometry={g.centriole} material={m.centriole} />
        <mesh geometry={g.centriole} material={m.centriole} position={[0.12, 0.12, 0]} rotation={[0, 0, Math.PI / 2]} />
        <mesh geometry={g.sphere} material={m.hit} scale={0.26} />
      </group>

      {/* Lysosomes: dense digestive vesicles */}
      {g.lysosomes.map((l, i) => (
        <mesh
          key={i}
          ref={(el) => {
            lysoRefs.current[i] = el
          }}
          geometry={g.lysoGeo}
          material={m.lyso[i]}
          position={l.p}
          scale={l.s}
          {...h("cell.lysosome", String(i))}
        />
      ))}

      {/* Nucleus: one continuous piece — double envelope, cut lip and pores set through both membranes */}
      <group ref={nucRef} position={N}>
        <mesh ref={occNucleus} geometry={g.nucleus} material={m.nucleus} {...nucHandlers} />
        <mesh ref={nucleolusRef} geometry={g.nucleolus} material={m.nucleolus} position={[-0.15, 0.12, -0.15]} {...h("cell.nucleolus")} />
        <group {...h("cell.chromatin")}>
          {g.chromatin.map((geo, i) => (
            <mesh key={i} geometry={geo} material={m.chromatin} />
          ))}
        </group>
        <object3D ref={chromatinAnchor} position={[0.55, 0.35, 0.55]} />
        <object3D ref={envelopeAnchor} position={[1.32, 0.55, 0.12]} />
      </group>

      {/* Rough ER: flattened, interconnected cisternae continuous with the outer nuclear membrane, studded with ribosomes */}
      <group position={N} {...h("cell.er")}>
        {g.er.map((geo, i) => (
          <mesh key={i} geometry={geo} material={m.er} />
        ))}
        <mesh geometry={g.erLinks} material={m.er} />
        <object3D ref={erAnchor} position={[-1.5, 0.45, 1.25]} />
      </group>

      {/* Smooth ER: ribosome-free tubular network continuous with the rough ER */}
      <group position={N} {...h("cell.ser")}>
        <mesh geometry={g.ser} material={m.ser} />
        <object3D ref={serAnchorRef} position={g.serAnchor} />
      </group>

      {/* Golgi apparatus: separated stacked sacs + nearby vesicles */}
      <group ref={golgiRef} position={G} rotation={[0.5, 0.75, 0.35]} {...h("cell.golgi")}>
        {g.golgi.map((geo, i) => (
          <mesh key={i} geometry={geo} material={m.golgi} position={[0, -0.26, 0]} />
        ))}
      </group>
      {g.vesicles.map((v, i) => (
        <group
          key={i}
          ref={(el) => {
            vesicleRefs.current[i] = el
          }}
          position={v.p}
          {...h("cell.vesicle", String(i))}
        >
          <mesh geometry={g.sphere} material={m.vesicle} scale={v.s} renderOrder={2} />
          <mesh geometry={g.sphere} material={m.cargo} scale={v.s * 0.45} position={[v.s * 0.15, -v.s * 0.1, 0]} />
        </group>
      ))}

      {/* Mitochondria: double membrane with a local cut and folded cristae */}
      {MITO.map((mi, i) => (
        <group
          key={i}
          ref={(el) => {
            mitoRefs.current[i] = el
          }}
          position={mi.p}
          rotation={mi.r}
          {...h("cell.mitochondria", String(i))}
        >
          <mesh geometry={g.mito[i].outer} material={m.mitoOuter[i]} />
          <mesh geometry={g.mito[i].inner} material={m.mitoInner} />
          <mesh geometry={g.mito[i].rim} material={m.mitoRim} />
          {CRISTAE_Y.map((y, k) => (
            <mesh key={k} geometry={g.cristae[k]} material={m.crista[i]} position={[k % 2 ? 0.05 : -0.05, y, 0]} />
          ))}
        </group>
      ))}

      <instancedMesh ref={riboRef} args={[g.riboGeo, m.ribo, g.ribos.length]} {...h("cell.ribosome", riboKey)} />

      {/* Featured free ribosome (enlarged for visibility) */}
      <group ref={featuredRef} position={F} {...h("cell.ribosome", "featured")}>
        <mesh geometry={g.featuredLarge} material={m.featured} position={[0, 0.07, 0]} />
        <mesh geometry={g.featuredSmall} material={m.featuredSmall} position={[0.02, -0.11, 0.02]} />
        <mesh geometry={g.sphere} material={m.hit} scale={0.3} />
      </group>

      <mesh ref={selRef} geometry={g.sphere} material={m.sel} visible={false} raycast={noRaycast} renderOrder={4} />

      {/* Illustrative RNA message */}
      <mesh ref={threadRef} geometry={g.thread} material={m.rna} raycast={noRaycast} />
      <mesh ref={headRef} geometry={g.sphere} material={m.rna} scale={0.065} visible={false} raycast={noRaycast} />

      {/* Label anchors */}
      <object3D ref={anchorRef("cell.nucleus")} position={[N.x, N.y + 1.5, N.z]} />
      <object3D ref={cytoAnchor} position={[0.9, -1.4, 0.6]} />
      <object3D ref={membraneAnchor} position={[-2.0, 2.2, 1.6]} />
    </group>
  )
}
