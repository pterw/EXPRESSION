import { useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { ease, easeOut, seg } from "../timeline"
import { hotspotHandlers, mat, sphereMatrix, useHighlight } from "../three/helpers"
import { MOLECULAR_COLORS as C } from "../three/visuals"

const IDX = 2
const E1 = 14
const NI = 16
const E2 = 12
const NT = 8
const N = E1 + NI + E2
const SPC = 0.21
const LOOP_FRAC = 0.8 // share of the intron that forms the lariat loop; the rest is its tail
const base = (i: number) => (i - (N - 1) / 2) * SPC

export function ProcessingScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(
    () => ({
      bead: new THREE.SphereGeometry(1, 18, 14),
      capRing: new THREE.TorusGeometry(0.14, 0.04, 10, 28),
    }),
    [],
  )

  const m = useMemo(
    () => ({
      exon: mat(C.rna, { roughness: 0.42, emissiveIntensity: 0.06 }),
      intron: mat(C.intron, { roughness: 0.5, transparent: true, opacity: 1 }),
      intronAlt: mat("#8F74AE", { roughness: 0.55, transparent: true, opacity: 1 }),
      tail: mat("#F1C88A", { roughness: 0.45, emissiveIntensity: 0.05 }),
      cap: mat("#E8F0EC", { roughness: 0.4 }),
    }),
    [],
  )

  useHighlight("pr.exon", [m.exon], 0.42, 0.06)
  useHighlight("pr.intron", [m.intron, m.intronAlt], 0.5)
  useHighlight("pr.mature", [m.cap, m.tail], 0.5)

  const exonRef = useRef<THREE.InstancedMesh>(null)
  const intronRef = useRef<THREE.InstancedMesh>(null)
  const intronAltRef = useRef<THREE.InstancedMesh>(null)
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
      K: new THREE.Vector3(),
      first: new THREE.Vector3(),
      last: new THREE.Vector3(),
      M: new THREE.Matrix4(),
    }),
    [],
  )

  useFrame((state) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const ex = exonRef.current, it = intronRef.current, it2 = intronAltRef.current, tl = tailRef.current
    if (!ex || !it || !it2 || !tl) return
    const { P, A, B, S, L, C: Cc, K, first, last, M } = t
    const p = store.getProgress()
    // One coherent low-amplitude waveform shared by every strand component (ambient only).
    const amb = s.reducedMotion ? 0 : state.clock.elapsedTime * 0.6
    const wave = (x: number) => 0.1 * Math.sin(x * 1.4 + amb)

    const loop = ease(seg(p, 0.12, 0.42))
    const join = ease(seg(p, 0.18, 0.52))
    const detach = ease(seg(p, 0.52, 0.66))
    const shift = (join * ((NI + 1) * SPC - SPC)) / 2

    // Exons slide together as the intron loops out; they meet with no gap.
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

    // Intron: continuous strand (two-tone pattern) → lariat loop with a short tail → released.
    const Rl = (LOOP_FRAC * (NI + 1) * SPC) / (2 * Math.PI)
    Cc.addVectors(A, B).multiplyScalar(0.5).add(L.set(0, Rl + 0.08, 0.2))
    K.copy(Cc).add(L.set(0, -Rl, 0)) // branch point at the bottom of the loop
    for (let j = 0; j < NI; j++) {
      const f = (j + 1) / (NI + 1)
      S.lerpVectors(A, B, f)
      if (f <= LOOP_FRAC) {
        const th = -Math.PI / 2 - 2 * Math.PI * (f / LOOP_FRAC)
        L.set(Cc.x + Rl * Math.cos(th), Cc.y + Rl * Math.sin(th), Cc.z)
      } else {
        L.lerpVectors(K, B, (f - LOOP_FRAC) / (1 - LOOP_FRAC))
      }
      P.copy(S).lerp(L, loop)
      P.y += detach * 1.8
      P.z -= detach * 1.4
      const sc = (j % 2 === 0 ? 0.088 : 0.07) * (1 - detach)
      ;(j % 2 === 0 ? it : it2).setMatrixAt(j >> 1, sphereMatrix(P, sc, M))
    }
    it.instanceMatrix.needsUpdate = true
    it2.instanceMatrix.needsUpdate = true
    m.intron.opacity = m.intronAlt.opacity = 1 - detach * 0.6

    // 5′ cap present from the start (added early in cells); poly(A) tail grows at the 3′ end.
    if (capRef.current) {
      const cx = first.x - 0.27
      capRef.current.position.set(cx, wave(cx), first.z)
    }
    for (let j = 0; j < NT; j++) {
      const grow = easeOut(seg(p, 0.7 + j * 0.02, 0.74 + j * 0.02))
      const x = last.x + (j + 1) * 0.17
      P.set(x, wave(x) - 0.015 * Math.pow(j + 1, 1.5), 0)
      tl.setMatrixAt(j, sphereMatrix(P, 0.075 * grow, M))
    }
    tl.instanceMatrix.needsUpdate = true

    exonAnchor.current?.position.set(base(5) + shift, wave(base(5) + shift) + 0.3, 0)
    const ia = intronAnchor.current
    if (ia) {
      ia.visible = detach < 0.4
      ia.position.set(Cc.x, Cc.y + Rl * loop + 0.25 + detach * 1.8, Cc.z - detach * 1.4)
    }
    const ma = matureAnchor.current
    if (ma) {
      ma.visible = p > 0.86
      ma.position.set(last.x + 0.6, last.y + 0.3, 0)
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})

  return (
    <group visible={visible}>
      <pointLight color="#ffc777" intensity={1.1} distance={4} decay={2} position={[0, 1.2, 1.2]} />
      <instancedMesh ref={exonRef} args={[g.bead, m.exon, E1 + E2]} frustumCulled={false} {...h("pr.exon")} />
      <group {...h("pr.intron")}>
        <instancedMesh ref={intronRef} args={[g.bead, m.intron, NI / 2]} frustumCulled={false} />
        <instancedMesh ref={intronAltRef} args={[g.bead, m.intronAlt, NI / 2]} frustumCulled={false} />
      </group>
      <instancedMesh ref={tailRef} args={[g.bead, m.tail, NT]} frustumCulled={false} {...h("pr.mature")} />
      <group ref={capRef} {...h("pr.mature")}>
        <mesh geometry={g.bead} material={m.cap} scale={0.12} />
        <mesh geometry={g.capRing} material={m.cap} rotation={[0, Math.PI / 2, 0]} />
      </group>

      <object3D ref={(o: THREE.Object3D | null) => { exonAnchor.current = o; anchorRef("pr.exon")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { intronAnchor.current = o; anchorRef("pr.intron")(o) }} />
      <object3D ref={(o: THREE.Object3D | null) => { matureAnchor.current = o; anchorRef("pr.mature")(o) }} />
    </group>
  )
}
