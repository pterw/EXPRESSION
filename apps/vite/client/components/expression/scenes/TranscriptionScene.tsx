import { useLayoutEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { clamp01, ease, easeOut, lerp, seg } from "../timeline"
import { blobGeometry, cylinderMatrix, fadeMaterial, hotspotHandlers, mat, noRaycast, rng, smoothstep, sphereMatrix, useHighlight } from "../three/helpers"
import { MOLECULAR_COLORS as C } from "../three/visuals"

const IDX = 1
const BP = 84
const SP = 0.17
const R = 0.55
const TW = (2 * Math.PI) / 10.5
const PHASE = 2.5
const X0 = (-(BP - 1) * SP) / 2
const EX0 = -2.6
const EX1 = 2.6
const MAXR = 36
const NUC_OFFSETS = [
  new THREE.Vector3(0.9, -1.3, 1.1),
  new THREE.Vector3(1.4, -0.6, 1.3),
  new THREE.Vector3(0.5, -1.6, 0.6),
  new THREE.Vector3(1.2, -1.1, -0.4),
]
const D1 = new THREE.Vector3(-0.3, 1, 0.25).normalize()
const D2 = new THREE.Vector3(-0.82, 0.38, 0.41).normalize()

/** Assembly window: Pol II domains come together on the gene, then the DNA opens and copying begins. */
const ASSEMBLE_END = 0.12
const TX_START = 0.14
/** Domain rest positions (enzyme space) and the direction each one arrives from. */
const DOMAINS: { pos: [number, number, number]; from: [number, number, number] }[] = [
  { pos: [0.1, 0.15, -0.95], from: [0, 0.4, -3.2] }, // core
  { pos: [-0.1, -1.3, 0.12], from: [0, -2.8, 0.6] }, // jaw
  { pos: [1.2, 1.3, -0.9], from: [2.4, 2.4, -0.6] }, // stalk
  { pos: [-1.1, 1.15, -0.55], from: [-2.6, 2.2, -0.2] }, // upper lobe
  { pos: [0.15, 0.4, 1.2], from: [0.2, 1.4, 3.2] }, // clamp (closes last)
]
const domainIn = (k: number, p: number) => easeOut(seg(p, k * 0.018, 0.05 + k * 0.018))

// Deterministic base sequence for the coding strand (A strand); B strand is complementary.
const SEQ = (() => {
  const r = rng(77)
  return Array.from({ length: BP }, () => "ATGC"[Math.floor(r() * 4)])
})()
const PAIR: Record<string, string> = { A: "T", T: "A", G: "C", C: "G" }
const PURINE = (b: string) => b === "A" || b === "G"
/**
 * Deep, saturated base tints: clearly darker than the pale-blue backbones so every rung stands out,
 * and distinct from each other (A teal, T steel blue, G indigo, C deep cyan).
 */
const BASE_TINT: Record<string, string> = { A: "#1E6E73", T: "#2D5F93", G: "#3C3F86", C: "#145A6E" }

function bubble(dx: number) {
  const s = clamp01(1 - Math.abs(dx) / 1.15)
  return s * s * (3 - 2 * s)
}

/** RNA path measured from the 3′ end at the active site: hybrid → exit channel → trailing strand. */
function rnaPath(s: number, S: THREE.Vector3, out: THREE.Vector3) {
  if (s <= 0.9) return out.set(S.x - s, S.y, S.z)
  if (s <= 2.2) {
    const u = s - 0.9
    return out.set(S.x - 0.9 + D1.x * u, S.y + D1.y * u, S.z + D1.z * u)
  }
  const u = s - 2.2
  return out.set(
    S.x - 0.9 + D1.x * 1.3 + D2.x * u,
    S.y + D1.y * 1.3 + D2.y * u + 0.12 * Math.sin(u * 2.1),
    S.z + D1.z * 1.3 + D2.z * u + 0.22 * Math.sin(u * 1.6 + 0.6),
  )
}

/** Fine creases + broad lobes; no scattered bumps. */
const crease = (n: THREE.Vector3, f = 1) => 1 - 0.03 * f * Math.pow(Math.abs(Math.sin(n.x * 3.1 + n.y * 1.9 + n.z * 2.4)), 8)

export function TranscriptionScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(
    () => ({
      bead: new THREE.SphereGeometry(1, 22, 16),
      rung: new THREE.CylinderGeometry(1, 1, 1, 14, 1),
      // Pol II: one cohesive asymmetric core with an open DNA cleft on its front face.
      core: blobGeometry({
        detail: 14,
        scale: [1.6, 1.35, 1.05],
        amp: 0.11,
        freq: 1.7,
        seed: 11,
        cavity: 1.9,
        shape: (n) => {
          const groove = smoothstep(0.05, 0.75, n.z) * (1 - smoothstep(0.25, 0.75, Math.abs(n.y + 0.1)))
          return (1 - 0.5 * groove) * crease(n)
        },
      }),
      jaw: blobGeometry({ detail: 10, scale: [1.35, 0.5, 0.8], amp: 0.12, freq: 2, seed: 12, cavity: 1.6, shape: (n) => crease(n, 0.8) }),
      clamp: blobGeometry({
        detail: 12,
        scale: [1.3, 1.0, 0.48],
        amp: 0.13,
        freq: 2.1,
        seed: 13,
        cavity: 1.7,
        shape: (n) => (1 - 0.12 * smoothstep(0.3, 0.9, -n.z)) * crease(n),
      }),
      stalk: blobGeometry({ detail: 8, scale: [0.55, 0.7, 0.5], amp: 0.14, freq: 2.4, seed: 14, cavity: 1.6 }),
      knob: blobGeometry({ detail: 8, scale: [0.55, 0.5, 0.55], amp: 0.16, freq: 2.5, seed: 15, cavity: 1.6 }),
      histone: new THREE.CylinderGeometry(0.5, 0.5, 0.55, 48),
      wrap: new THREE.TorusGeometry(0.6, 0.09, 16, 72),
    }),
    [],
  )

  const m = useMemo(
    () => ({
      strandA: mat(C.dnaAlt, { roughness: 0.48 }),
      strandB: mat(C.dna, { roughness: 0.48 }),
      rungA: mat("#ffffff", { roughness: 0.45, clearcoat: 0.5, emissive: "#5FB3C4" }),
      rungB: mat("#ffffff", { roughness: 0.45, clearcoat: 0.5, emissive: "#5FB3C4" }),
      // Polymerase domains: baked cavity shading (vertex colours) carves clefts and lobes.
      core: mat(C.machinery, { roughness: 0.52, vertexColors: true }),
      jaw: mat("#767C9E", { roughness: 0.56, vertexColors: true }),
      clamp: mat(C.machineryAlt, { roughness: 0.5, transparent: true, opacity: 1, vertexColors: true }),
      stalk: mat("#9A98BC", { roughness: 0.52, vertexColors: true }),
      knob: mat("#8C90B0", { roughness: 0.54, vertexColors: true }),
      rna: mat(C.rna, { roughness: 0.42, emissiveIntensity: 0.06 }),
      nuc: mat("#F3D29E", { roughness: 0.5, emissiveIntensity: 0.05, transparent: true, opacity: 0.9 }),
      histone: mat("#6E7090", { roughness: 0.8 }),
      wrap: mat(C.dna, { roughness: 0.6 }),
    }),
    [],
  )

  useHighlight("tx.pol", [m.core, m.jaw, m.clamp, m.stalk, m.knob], 0.32)
  useHighlight("tx.dna", [m.strandA, m.strandB, m.rungA, m.rungB], 0.38)
  useHighlight("tx.rna", [m.rna], 0.45, 0.06)

  const beadsA = useRef<THREE.InstancedMesh>(null)
  const beadsB = useRef<THREE.InstancedMesh>(null)
  const segA = useRef<THREE.InstancedMesh>(null)
  const segB = useRef<THREE.InstancedMesh>(null)
  const rungsA = useRef<THREE.InstancedMesh>(null)
  const rungsB = useRef<THREE.InstancedMesh>(null)
  const rnaRef = useRef<THREE.InstancedMesh>(null)
  const nucRef = useRef<THREE.InstancedMesh>(null)
  const enzRef = useRef<THREE.Group>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const dnaAnchor = useRef<THREE.Object3D>(null)
  const rnaAnchor = useRef<THREE.Object3D>(null)
  const domainRefs = useRef<(THREE.Mesh | null)[]>([])
  const setDomain = (k: number) => (el: THREE.Mesh | null) => {
    domainRefs.current[k] = el
  }

  // Per-base colours (set once): each half-rung takes its base's tint.
  useLayoutEffect(() => {
    const ra = rungsA.current
    const rb = rungsB.current
    if (!ra || !rb) return
    const c = new THREE.Color()
    for (let i = 0; i < BP; i++) {
      ra.setColorAt(i, c.set(BASE_TINT[SEQ[i]]))
      rb.setColorAt(i, c.set(BASE_TINT[PAIR[SEQ[i]]]))
    }
    if (ra.instanceColor) ra.instanceColor.needsUpdate = true
    if (rb.instanceColor) rb.instanceColor.needsUpdate = true
  }, [])

  const tmp = useMemo(
    () => ({
      A: new THREE.Vector3(),
      B: new THREE.Vector3(),
      pA: new THREE.Vector3(),
      pB: new THREE.Vector3(),
      T: new THREE.Vector3(),
      E1: new THREE.Vector3(),
      E2: new THREE.Vector3(),
      D: new THREE.Vector3(),
      S: new THREE.Vector3(),
      P: new THREE.Vector3(),
      M: new THREE.Matrix4(),
    }),
    [],
  )

  useFrame((_, dt) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const ba = beadsA.current, bb = beadsB.current, sa = segA.current, sb = segB.current
    const ra = rungsA.current, rb = rungsB.current, rn = rnaRef.current, nu = nucRef.current
    if (!ba || !bb || !sa || !sb || !ra || !rb || !rn || !nu) return
    const { A, B, pA, pB, T, E1, E2, D, S, P, M } = tmp
    const p = store.getProgress()
    const ex = lerp(EX0, EX1, seg(p, TX_START, 0.94))

    // Pol II assembles from its domains, then the bubble opens once it is complete.
    DOMAINS.forEach((d, k) => {
      const el = domainRefs.current[k]
      if (!el) return
      const a = domainIn(k, p)
      el.position.set(d.pos[0] + d.from[0] * (1 - a), d.pos[1] + d.from[1] * (1 - a), d.pos[2] + d.from[2] * (1 - a))
      el.scale.setScalar(0.55 + 0.45 * a)
      el.visible = a > 0.001
    })
    const openK = ease(seg(p, ASSEMBLE_END - 0.01, TX_START + 0.02))

    // DNA: local bubble opens at the enzyme, strands re-pair behind it. Backbones are continuous.
    for (let i = 0; i < BP; i++) {
      const x = X0 + i * SP
      const phi = i * TW
      A.set(x, R * Math.cos(phi), R * Math.sin(phi))
      B.set(x, R * Math.cos(phi + PHASE), R * Math.sin(phi + PHASE))
      const o = bubble(x - (ex + 0.05)) * openK
      A.lerp(T.set(x, 0.85, 0.32), o)
      B.lerp(T.set(x, -0.52, -0.02), o)
      ba.setMatrixAt(i, sphereMatrix(A, 0.1, M))
      bb.setMatrixAt(i, sphereMatrix(B, 0.1, M))
      if (i > 0) {
        sa.setMatrixAt(i - 1, cylinderMatrix(pA, A, 0.075, M))
        sb.setMatrixAt(i - 1, cylinderMatrix(pB, B, 0.075, M))
      }
      pA.copy(A)
      pB.copy(B)
      D.subVectors(B, A)
      const len = D.length()
      // Purines (A, G) are longer than pyrimidines; a small gap marks the hydrogen-bonded pair.
      const fA = PURINE(SEQ[i]) ? 0.57 : 0.43
      const gap = 0.035
      const reachA = lerp(len * fA - gap, 0.24, o)
      const reachB = lerp(len * (1 - fA) - gap, 0.24, o)
      D.multiplyScalar(1 / Math.max(len, 1e-5))
      E1.copy(A).addScaledVector(D, reachA)
      E2.copy(B).addScaledVector(D, -reachB)
      ra.setMatrixAt(i, cylinderMatrix(A, E1, 0.066, M))
      rb.setMatrixAt(i, cylinderMatrix(B, E2, 0.066, M))
    }
    ba.instanceMatrix.needsUpdate = true
    bb.instanceMatrix.needsUpdate = true
    sa.instanceMatrix.needsUpdate = true
    sb.instanceMatrix.needsUpdate = true
    ra.instanceMatrix.needsUpdate = true
    rb.instanceMatrix.needsUpdate = true

    if (enzRef.current) enzRef.current.position.x = ex
    // Reveal fades only the front clamp domain; the core and jaw stay solid.
    fadeMaterial(m.clamp, s.views[IDX] === "b" ? 0.08 : 1, dt, s.reducedMotion)

    // RNA: grows at its 3′ end in the active site; the earlier product exits.
    S.set(ex + 0.25, -0.28, 0.05)
    const nF = Math.max(0, (ex - EX0) / SP)
    const n = Math.min(MAXR - 1, Math.floor(nF))
    const frac = nF - Math.floor(nF)
    for (let j = 0; j < MAXR; j++) {
      if (j < n) {
        rnaPath((n - 1 - j + frac) * SP, S, P)
        rn.setMatrixAt(j, sphereMatrix(P, 0.1, M))
      } else if (j === n && p > TX_START && p < 0.94) {
        rn.setMatrixAt(j, sphereMatrix(S, 0.1 * frac, M))
      } else {
        rn.setMatrixAt(j, sphereMatrix(S, 0, M))
      }
    }
    rn.instanceMatrix.needsUpdate = true

    // Stylized incoming nucleotides approach the active site (derived from p only).
    const active = p > TX_START && p < 0.94
    NUC_OFFSETS.forEach((off, k) => {
      const ph = (p * 40 + k / NUC_OFFSETS.length) % 1
      T.copy(S).add(off)
      P.copy(T).lerp(E1.set(S.x + 0.12, S.y, S.z), easeOut(ph))
      const sc = active ? 0.075 * (ph < 0.85 ? 1 : (1 - ph) / 0.15) : 0
      nu.setMatrixAt(k, sphereMatrix(P, sc, M))
    })
    nu.instanceMatrix.needsUpdate = true

    if (lightRef.current) {
      lightRef.current.position.set(S.x, S.y + 0.3, S.z + 0.7)
      lightRef.current.intensity = active ? 1.2 : 0.4
    }
    // DNA label: a stable segment away from the enzyme (one deliberate switch at mid-gene).
    dnaAnchor.current?.position.set(ex < 0 ? 3.5 : -3.5, 0.75, 0.1)
    const ra2 = rnaAnchor.current
    if (ra2) {
      ra2.visible = n * SP > 3.4
      if (ra2.visible) {
        rnaPath(3.1, S, ra2.position)
        ra2.position.y += 0.15
      }
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})

  return (
    <group visible={visible}>
      <pointLight ref={lightRef} color="#ffc27a" intensity={1.2} distance={3} decay={2} />

      <group {...h("tx.dna")}>
        <instancedMesh ref={beadsA} args={[g.bead, m.strandA, BP]} frustumCulled={false} />
        <instancedMesh ref={beadsB} args={[g.bead, m.strandB, BP]} frustumCulled={false} />
        <instancedMesh ref={segA} args={[g.rung, m.strandA, BP - 1]} frustumCulled={false} />
        <instancedMesh ref={segB} args={[g.rung, m.strandB, BP - 1]} frustumCulled={false} />
        <instancedMesh ref={rungsA} args={[g.rung, m.rungA, BP]} frustumCulled={false} />
        <instancedMesh ref={rungsB} args={[g.rung, m.rungB, BP]} frustumCulled={false} />
      </group>

      {/* DNA beyond the accessible region stays wound on nucleosomes (connected at the ends) */}
      {[-1, 1].map((sgn) => (
        <group key={sgn}>
          <mesh geometry={g.histone} material={m.histone} position={[sgn * 7.65, 0, 0]} rotation={[0, 0, Math.PI / 2]} raycast={noRaycast} />
          <mesh geometry={g.wrap} material={m.wrap} position={[sgn * 7.65, 0, 0]} rotation={[0, Math.PI / 2, 0]} raycast={noRaycast} />
          <mesh geometry={g.histone} material={m.histone} position={[sgn * 8.9, 0.55, -0.7]} rotation={[0.4, 0, Math.PI / 2]} raycast={noRaycast} />
          <mesh geometry={g.wrap} material={m.wrap} position={[sgn * 8.9, 0.55, -0.7]} rotation={[0.4, Math.PI / 2, 0]} raycast={noRaycast} />
        </group>
      ))}

      {/* RNA polymerase II: core with DNA cleft, lower jaw, front clamp, stalk and upper lobe */}
      <group ref={enzRef} position={[EX0, 0.1, 0]} {...h("tx.pol")}>
        <mesh ref={setDomain(0)} geometry={g.core} material={m.core} position={DOMAINS[0].pos} />
        <mesh ref={setDomain(1)} geometry={g.jaw} material={m.jaw} position={DOMAINS[1].pos} />
        <mesh ref={setDomain(2)} geometry={g.stalk} material={m.stalk} position={DOMAINS[2].pos} />
        <mesh ref={setDomain(3)} geometry={g.knob} material={m.knob} position={DOMAINS[3].pos} />
        <mesh ref={setDomain(4)} geometry={g.clamp} material={m.clamp} position={DOMAINS[4].pos} renderOrder={3} />
        <object3D ref={anchorRef("tx.pol")} position={[0.3, 1.95, -0.6]} />
      </group>

      <instancedMesh ref={rnaRef} args={[g.bead, m.rna, MAXR]} frustumCulled={false} {...h("tx.rna")} />
      <instancedMesh ref={nucRef} args={[g.bead, m.nuc, NUC_OFFSETS.length]} frustumCulled={false} raycast={noRaycast} />

      <object3D ref={(o: THREE.Object3D | null) => { dnaAnchor.current = o; anchorRef("tx.dna")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { rnaAnchor.current = o; anchorRef("tx.rna")(o) }} />
    </group>
  )
}
