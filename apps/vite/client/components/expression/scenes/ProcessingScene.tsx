import { useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { ease, easeOut, seg } from "../timeline"
import { hotspotHandlers, mat, noRaycast, rng, sphereMatrix, tube, useHighlight } from "../three/helpers"

const IDX = 2
const E1 = 14
const NI = 16
const E2 = 12
const NT = 8
const N = E1 + NI + E2
const SPC = 0.21
const base = (i: number) => (i - (N - 1) / 2) * SPC

export function ProcessingScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(() => {
    const r = rng(77)
    const backdrop = Array.from({ length: 7 }, (_, k) => {
      const pts: THREE.Vector3[] = []
      const y0 = (r() - 0.5) * 4
      const z0 = -3.5 - r() * 3
      for (let i = 0; i < 12; i++) {
        pts.push(new THREE.Vector3(-8 + i * 1.45, y0 + Math.sin(i * 0.9 + k) * 0.8, z0 + Math.cos(i * 0.7 + k) * 0.8))
      }
      return tube(pts, 0.05, 120, 6)
    })
    return {
      bead: new THREE.SphereGeometry(1, 16, 12),
      capRing: new THREE.TorusGeometry(0.14, 0.035, 8, 24),
      backdrop,
    }
  }, [])

  const m = useMemo(
    () => ({
      exon: mat("#F0B65B", { roughness: 0.42, emissiveIntensity: 0.25 }),
      intron: mat("#A78CC6", { roughness: 0.5, transparent: true, opacity: 1 }),
      tail: mat("#f5cf8a", { roughness: 0.45, emissiveIntensity: 0.2 }),
      cap: mat("#e3ecea", { roughness: 0.35 }),
      backdrop: mat("#2f5a70", { roughness: 0.8 }),
    }),
    [],
  )

  useHighlight("pr.exon", [m.exon], 0.45, 0.25)
  useHighlight("pr.intron", [m.intron], 0.5)
  useHighlight("pr.mature", [m.cap, m.tail], 0.5)

  const exonRef = useRef<THREE.InstancedMesh>(null)
  const intronRef = useRef<THREE.InstancedMesh>(null)
  const tailRef = useRef<THREE.InstancedMesh>(null)
  const capRef = useRef<THREE.Group>(null)
  const exonAnchor = useRef<THREE.Object3D>(null)
  const intronAnchor = useRef<THREE.Object3D>(null)
  const matureAnchor = useRef<THREE.Object3D>(null)

  const t = useMemo(
    () => ({
      P: new THREE.Vector3(),
      A: new THREE.Vector3(),
      B: new THREE.Vector3(),
      S: new THREE.Vector3(),
      L: new THREE.Vector3(),
      C: new THREE.Vector3(),
      first: new THREE.Vector3(),
      last: new THREE.Vector3(),
      M: new THREE.Matrix4(),
    }),
    [],
  )

  useFrame((state) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const ex = exonRef.current, it = intronRef.current, tl = tailRef.current
    if (!ex || !it || !tl) return
    const { P, A, B, S, L, C, first, last, M } = t
    const p = store.getProgress()
    const amb = s.reducedMotion ? 0 : state.clock.elapsedTime * 0.6
    const wave = (x: number) => 0.12 * Math.sin(x * 1.4 + amb)

    const loop = ease(seg(p, 0.12, 0.42))
    const join = ease(seg(p, 0.18, 0.52))
    const detach = ease(seg(p, 0.52, 0.66))
    const capIn = easeOut(seg(p, 0.66, 0.76))
    const shift = (join * ((NI + 1) * SPC - SPC)) / 2

    // Exons slide together as the intron loops out.
    let k = 0
    for (let i = 0; i < E1; i++) {
      const x = base(i) + shift
      P.set(x, wave(x), 0)
      if (i === 0) first.copy(P)
      if (i === E1 - 1) A.copy(P)
      ex.setMatrixAt(k++, sphereMatrix(P, 0.1, M))
    }
    for (let i = E1 + NI; i < N; i++) {
      const x = base(i) - shift
      P.set(x, wave(x), 0)
      if (i === E1 + NI) B.copy(P)
      if (i === N - 1) last.copy(P)
      ex.setMatrixAt(k++, sphereMatrix(P, 0.1, M))
    }
    ex.instanceMatrix.needsUpdate = true

    // Intron: straight → lariat loop → released (dashed: every third bead omitted).
    const R = ((NI + 1) * SPC) / (2 * Math.PI)
    C.addVectors(A, B).multiplyScalar(0.5).add(L.set(0, R + 0.08, 0.2))
    for (let j = 0; j < NI; j++) {
      const f = (j + 1) / (NI + 1)
      S.lerpVectors(A, B, f)
      const th = -Math.PI / 2 - 2 * Math.PI * f
      L.set(C.x + R * Math.cos(th), C.y + R * Math.sin(th), C.z)
      P.copy(S).lerp(L, loop)
      P.y += detach * 1.8
      P.z -= detach * 1.4
      const sc = j % 3 === 2 ? 0 : 0.085 * (1 - detach)
      it.setMatrixAt(j, sphereMatrix(P, sc, M))
    }
    it.instanceMatrix.needsUpdate = true
    m.intron.opacity = 1 - detach * 0.6

    // 5′ cap and poly(A) tail.
    if (capRef.current) {
      capRef.current.position.set(first.x - 0.27, first.y, first.z)
      capRef.current.scale.setScalar(Math.max(0.0001, capIn))
    }
    for (let j = 0; j < NT; j++) {
      const grow = easeOut(seg(p, 0.76 + j * 0.022, 0.8 + j * 0.022))
      P.set(last.x + (j + 1) * 0.17, last.y - 0.015 * Math.pow(j + 1, 1.5), 0)
      tl.setMatrixAt(j, sphereMatrix(P, 0.075 * grow, M))
    }
    tl.instanceMatrix.needsUpdate = true

    exonAnchor.current?.position.set(base(5) + shift, wave(base(5) + shift) + 0.3, 0)
    const ia = intronAnchor.current
    if (ia) {
      ia.visible = detach < 0.4
      ia.position.set(C.x, C.y + R * loop + 0.25 + detach * 1.8, C.z - detach * 1.4)
    }
    const ma = matureAnchor.current
    if (ma) {
      ma.visible = p > 0.68
      ma.position.set(last.x + 0.6, last.y + 0.3, 0)
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})

  return (
    <group visible={visible}>
      <pointLight color="#ffc777" intensity={2.5} distance={4} decay={2} position={[0, 1.2, 1.2]} />
      {g.backdrop.map((geo, i) => (
        <mesh key={i} geometry={geo} material={m.backdrop} raycast={noRaycast} />
      ))}
      <instancedMesh ref={exonRef} args={[g.bead, m.exon, E1 + E2]} frustumCulled={false} {...h("pr.exon")} />
      <instancedMesh ref={intronRef} args={[g.bead, m.intron, NI]} frustumCulled={false} {...h("pr.intron")} />
      <instancedMesh ref={tailRef} args={[g.bead, m.tail, NT]} frustumCulled={false} {...h("pr.mature")} />
      <group ref={capRef} scale={0.0001} {...h("pr.mature")}>
        <mesh geometry={g.bead} material={m.cap} scale={0.12} />
        <mesh geometry={g.capRing} material={m.cap} rotation={[0, Math.PI / 2, 0]} />
      </group>

      <object3D ref={(o: THREE.Object3D | null) => { exonAnchor.current = o; anchorRef("pr.exon")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { intronAnchor.current = o; anchorRef("pr.intron")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { matureAnchor.current = o; anchorRef("pr.mature")(o) }} />
    </group>
  )
}
