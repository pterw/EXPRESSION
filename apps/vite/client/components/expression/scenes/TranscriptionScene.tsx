import { useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { clamp01, easeOut, lerp, seg } from "../timeline"
import { blobGeometry, cylinderMatrix, fadeMaterial, hotspotHandlers, mat, noRaycast, sphereMatrix, useHighlight } from "../three/helpers"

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

export function TranscriptionScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(
    () => ({
      bead: new THREE.SphereGeometry(1, 14, 10),
      rung: new THREE.CylinderGeometry(1, 1, 1, 8, 1),
      body: blobGeometry({ detail: 4, scale: [1.45, 1.15, 0.95], amp: 0.16, freq: 1.8, seed: 11 }),
      jaw: blobGeometry({ detail: 4, scale: [1.25, 0.7, 0.95], amp: 0.14, freq: 2, seed: 12 }),
      clamp: blobGeometry({ detail: 4, scale: [1.2, 1.0, 0.7], amp: 0.15, freq: 2.2, seed: 13 }),
      knob: blobGeometry({ detail: 3, scale: [0.5, 0.45, 0.5], amp: 0.2, freq: 2.5, seed: 14 }),
      histone: new THREE.CylinderGeometry(0.5, 0.5, 0.55, 32),
      wrap: new THREE.TorusGeometry(0.6, 0.09, 10, 48),
    }),
    [],
  )

  const m = useMemo(
    () => ({
      strandA: mat("#88C7D5", { roughness: 0.5 }),
      strandB: mat("#5E9FBC", { roughness: 0.5 }),
      rungA: mat("#6fb0c2", { roughness: 0.6 }),
      rungB: mat("#4a86a3", { roughness: 0.6 }),
      body: mat("#A29AC4", { roughness: 0.62 }),
      jaw: mat("#8c84b0", { roughness: 0.66 }),
      clamp: mat("#b3abd2", { roughness: 0.6, transparent: true, opacity: 1 }),
      knob: mat("#9790bd", { roughness: 0.6 }),
      rna: mat("#F0B65B", { roughness: 0.4, emissiveIntensity: 0.3 }),
      nuc: mat("#f6d39a", { roughness: 0.5, emissiveIntensity: 0.2 }),
      histone: mat("#5b5873", { roughness: 0.85 }),
      wrap: mat("#4a86a3", { roughness: 0.6 }),
    }),
    [],
  )

  useHighlight("tx.pol", [m.body, m.jaw, m.clamp, m.knob], 0.35)
  useHighlight("tx.dna", [m.strandA, m.strandB, m.rungA, m.rungB], 0.4)
  useHighlight("tx.rna", [m.rna], 0.5, 0.3)

  const beadsA = useRef<THREE.InstancedMesh>(null)
  const beadsB = useRef<THREE.InstancedMesh>(null)
  const rungsA = useRef<THREE.InstancedMesh>(null)
  const rungsB = useRef<THREE.InstancedMesh>(null)
  const rnaRef = useRef<THREE.InstancedMesh>(null)
  const nucRef = useRef<THREE.InstancedMesh>(null)
  const enzRef = useRef<THREE.Group>(null)
  const lightRef = useRef<THREE.PointLight>(null)
  const dnaAnchor = useRef<THREE.Object3D>(null)
  const polAnchor = useRef<THREE.Object3D>(null)
  const rnaAnchor = useRef<THREE.Object3D>(null)

  const tmp = useMemo(
    () => ({
      A: new THREE.Vector3(),
      B: new THREE.Vector3(),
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
    const ba = beadsA.current, bb = beadsB.current, ra = rungsA.current, rb = rungsB.current
    const rn = rnaRef.current, nu = nucRef.current
    if (!ba || !bb || !ra || !rb || !rn || !nu) return
    const { A, B, T, E1, E2, D, S, P, M } = tmp
    const p = store.getProgress()
    const ex = lerp(EX0, EX1, seg(p, 0.06, 0.94))

    // DNA: local bubble opens at the enzyme, strands re-pair behind it.
    for (let i = 0; i < BP; i++) {
      const x = X0 + i * SP
      const phi = i * TW
      A.set(x, R * Math.cos(phi), R * Math.sin(phi))
      B.set(x, R * Math.cos(phi + PHASE), R * Math.sin(phi + PHASE))
      const o = bubble(x - (ex + 0.05))
      A.lerp(T.set(x, 0.85, 0.32), o)
      B.lerp(T.set(x, -0.52, -0.02), o)
      ba.setMatrixAt(i, sphereMatrix(A, 0.12, M))
      bb.setMatrixAt(i, sphereMatrix(B, 0.12, M))
      D.subVectors(B, A)
      const len = D.length()
      const reach = lerp(len * 0.5, 0.2, o)
      D.multiplyScalar(1 / Math.max(len, 1e-5))
      E1.copy(A).addScaledVector(D, reach)
      E2.copy(B).addScaledVector(D, -reach)
      ra.setMatrixAt(i, cylinderMatrix(A, E1, 0.045, M))
      rb.setMatrixAt(i, cylinderMatrix(B, E2, 0.045, M))
    }
    ba.instanceMatrix.needsUpdate = true
    bb.instanceMatrix.needsUpdate = true
    ra.instanceMatrix.needsUpdate = true
    rb.instanceMatrix.needsUpdate = true

    if (enzRef.current) enzRef.current.position.x = ex
    fadeMaterial(m.clamp, s.views[IDX] === "b" ? 0.1 : 1, dt, s.reducedMotion)

    // RNA: grows at its 3′ end in the active site; hybrid beads stay paired with the template.
    S.set(ex + 0.25, -0.28, 0.05)
    const nF = Math.max(0, (ex - EX0) / SP)
    const n = Math.min(MAXR - 1, Math.floor(nF))
    const frac = nF - Math.floor(nF)
    for (let j = 0; j < MAXR; j++) {
      if (j < n) {
        rnaPath((n - 1 - j + frac) * SP, S, P)
        rn.setMatrixAt(j, sphereMatrix(P, 0.1, M))
      } else if (j === n && p > 0.06 && p < 0.94) {
        rn.setMatrixAt(j, sphereMatrix(S, 0.1 * frac, M))
      } else {
        rn.setMatrixAt(j, sphereMatrix(S, 0, M))
      }
    }
    rn.instanceMatrix.needsUpdate = true

    // Matching nucleotides approach the active site.
    const active = p > 0.06 && p < 0.94
    NUC_OFFSETS.forEach((off, k) => {
      const ph = (p * 40 + k / NUC_OFFSETS.length) % 1
      T.copy(S).add(off)
      P.copy(T).lerp(E1.set(S.x + 0.12, S.y, S.z), easeOut(ph))
      const sc = active ? 0.085 * (ph < 0.85 ? 1 : (1 - ph) / 0.15) : 0
      nu.setMatrixAt(k, sphereMatrix(P, sc, M))
    })
    nu.instanceMatrix.needsUpdate = true

    lightRef.current?.position.set(S.x, S.y + 0.3, S.z + 0.7)
    dnaAnchor.current?.position.set(ex < 0.6 ? ex + 2.4 : ex - 2.7, ex < 0.6 ? 0.75 : -0.7, 0.1)
    polAnchor.current?.position.set(ex + 0.3, 1.95, -0.55)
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
      <pointLight ref={lightRef} color="#ffb85c" intensity={4} distance={3.5} decay={2} />

      <group {...h("tx.dna")}>
        <instancedMesh ref={beadsA} args={[g.bead, m.strandA, BP]} frustumCulled={false} />
        <instancedMesh ref={beadsB} args={[g.bead, m.strandB, BP]} frustumCulled={false} />
        <instancedMesh ref={rungsA} args={[g.rung, m.rungA, BP]} frustumCulled={false} />
        <instancedMesh ref={rungsB} args={[g.rung, m.rungB, BP]} frustumCulled={false} />
      </group>

      {/* Chromatin hint: DNA beyond the accessible region stays wound on nucleosomes */}
      {[-1, 1].map((sgn) => (
        <group key={sgn}>
          <mesh geometry={g.histone} material={m.histone} position={[sgn * 7.65, 0, 0]} rotation={[0, 0, Math.PI / 2]} raycast={noRaycast} />
          <mesh geometry={g.wrap} material={m.wrap} position={[sgn * 7.65, 0, 0]} rotation={[0, Math.PI / 2, 0]} raycast={noRaycast} />
          <mesh geometry={g.histone} material={m.histone} position={[sgn * 8.9, 0.55, -0.7]} rotation={[0.4, 0, Math.PI / 2]} raycast={noRaycast} />
          <mesh geometry={g.wrap} material={m.wrap} position={[sgn * 8.9, 0.55, -0.7]} rotation={[0.4, Math.PI / 2, 0]} raycast={noRaycast} />
        </group>
      ))}

      {/* RNA polymerase II: irregular lobes around a central cleft */}
      <group ref={enzRef} position={[EX0, 0.1, 0]} {...h("tx.pol")}>
        <mesh geometry={g.body} material={m.body} position={[0.1, 0.78, -0.78]} />
        <mesh geometry={g.jaw} material={m.jaw} position={[-0.2, -0.9, -0.55]} />
        <mesh geometry={g.knob} material={m.knob} position={[1.15, 0.95, 0.05]} />
        <mesh geometry={g.clamp} material={m.clamp} position={[0.15, 0.2, 0.88]} renderOrder={3} />
      </group>

      <instancedMesh ref={rnaRef} args={[g.bead, m.rna, MAXR]} frustumCulled={false} {...h("tx.rna")} />
      <instancedMesh ref={nucRef} args={[g.bead, m.nuc, NUC_OFFSETS.length]} frustumCulled={false} raycast={noRaycast} />

      <object3D ref={(o: THREE.Object3D | null) => { dnaAnchor.current = o; anchorRef("tx.dna")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { polAnchor.current = o; anchorRef("tx.pol")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { rnaAnchor.current = o; anchorRef("tx.rna")(o) }} />
    </group>
  )
}
