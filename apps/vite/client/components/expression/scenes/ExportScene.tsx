import { useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { clamp01, ease, lerp, seg, smooth } from "../timeline"
import { blobGeometry, hotspotHandlers, mat, noRaycast, sphereMatrix, tube, useHighlight } from "../three/helpers"

const IDX = 3
const RC = 16 // nuclear envelope curvature radius (nucleus lies below)
const NB = 34
const BSP = 0.2
const CARRIERS = [3, 13, 24]
const CUT_START = 1.85
const CUT_LEN = Math.PI * 2 - 1.6

function membraneGeometry(offset: number) {
  const g = new THREE.RingGeometry(0.95, 6.8, 96, 14, CUT_START, CUT_LEN)
  const pos = g.attributes.position as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const r = Math.sqrt(x * x + y * y)
    const wob = 0.06 * Math.sin(x * 1.1 + y * 0.7) * smooth(clamp01((r - 1.4) / 1.2))
    pos.setXYZ(i, x, (-r * r) / (2 * RC) + offset + wob, y)
  }
  g.computeVertexNormals()
  return g
}

export function ExportScene() {
  const visible = useXState((s) => s.chapter === IDX)

  const g = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-3.4, -3.6, 1.3),
      new THREE.Vector3(-1.9, -2.7, 0.7),
      new THREE.Vector3(-0.6, -1.6, 0.2),
      new THREE.Vector3(0, -0.85, 0),
      new THREE.Vector3(0, 0, 0),
      new THREE.Vector3(0, 0.85, 0),
      new THREE.Vector3(0.55, 1.65, -0.2),
      new THREE.Vector3(1.8, 2.35, -0.5),
      new THREE.Vector3(3.3, 2.75, -0.4),
      new THREE.Vector3(4.8, 3.0, 0.2),
    ])
    const L = curve.getLength()
    // arc length at the pore centre
    let best = 0
    let bestD = Infinity
    for (let i = 0; i <= 400; i++) {
      const d = curve.getPointAt(i / 400).length()
      if (d < bestD) {
        bestD = d
        best = i / 400
      }
    }
    const sPore = best * L
    return {
      curve,
      L,
      sPore,
      outer: membraneGeometry(0.3),
      inner: membraneGeometry(-0.3),
      lip: new THREE.TorusGeometry(0.95, 0.3, 18, 80),
      cytoRing: blobGeometry({ detail: 3, scale: [0.3, 0.2, 0.36], amp: 0.2, freq: 2.4, seed: 31 }),
      nucRing: blobGeometry({ detail: 3, scale: [0.28, 0.18, 0.33], amp: 0.2, freq: 2.4, seed: 32 }),
      spoke: blobGeometry({ detail: 3, scale: [0.16, 0.42, 0.22], amp: 0.18, freq: 2.6, seed: 33 }),
      filament: tube(
        [new THREE.Vector3(1.05, 0.6, 0), new THREE.Vector3(1.25, 1.1, 0.1), new THREE.Vector3(1.15, 1.6, 0.25), new THREE.Vector3(1.35, 2.0, 0.2)],
        0.045,
        24,
        6,
      ),
      basket: tube(
        [new THREE.Vector3(1.0, -0.6, 0), new THREE.Vector3(0.95, -1.1, 0.05), new THREE.Vector3(0.7, -1.55, 0), new THREE.Vector3(0.45, -1.85, 0)],
        0.04,
        24,
        6,
      ),
      basketRing: new THREE.TorusGeometry(0.45, 0.05, 8, 40),
      bead: new THREE.SphereGeometry(1, 14, 10),
      carrier: blobGeometry({ detail: 3, scale: [0.22, 0.17, 0.2], amp: 0.22, freq: 2.8, seed: 41 }),
    }
  }, [])

  const m = useMemo(
    () => ({
      outer: mat("#53707f", { roughness: 0.75, side: THREE.DoubleSide }),
      inner: mat("#425c6b", { roughness: 0.8, side: THREE.DoubleSide }),
      lip: mat("#53707f", { roughness: 0.7 }),
      ring: mat("#9a93bd", { roughness: 0.6 }),
      strand: mat("#7a74a0", { roughness: 0.65 }),
      rna: mat("#F0B65B", { roughness: 0.4, emissiveIntensity: 0.3 }),
      carrier: mat("#7d7896", { roughness: 0.7 }),
    }),
    [],
  )

  useHighlight("ex.envelope", [m.outer, m.inner, m.lip], 0.35)
  useHighlight("ex.pore", [m.ring, m.strand], 0.4)
  useHighlight("ex.mrna", [m.rna], 0.5, 0.3)

  const rnaRef = useRef<THREE.InstancedMesh>(null)
  const carrierRefs = useRef<(THREE.Mesh | null)[]>([])
  const rnaAnchor = useRef<THREE.Object3D>(null)
  const t = useMemo(() => ({ P: new THREE.Vector3(), M: new THREE.Matrix4() }), [])

  useFrame((state) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const rn = rnaRef.current
    if (!rn) return
    const { P, M } = t
    const p = store.getProgress()
    const amb = s.reducedMotion ? 0 : state.clock.elapsedTime
    const headStart = g.sPore - 0.6
    const headEnd = g.sPore + 0.9 + NB * BSP
    const head = lerp(headStart, headEnd, ease(seg(p, 0.05, 0.95)))
    const positions: THREE.Vector3[] = []
    for (let i = 0; i < NB; i++) {
      const sArc = head - i * BSP
      if (sArc < 0 || sArc > g.L) {
        rn.setMatrixAt(i, sphereMatrix(P.set(0, -50, 0), 0, M))
        positions.push(P.clone())
        continue
      }
      g.curve.getPointAt(sArc / g.L, P)
      const away = clamp01((Math.abs(sArc - g.sPore) - 1) / 1.5)
      P.x += Math.sin(i * 0.8 + amb * 1.2) * 0.06 * away
      P.z += Math.cos(i * 0.6 + amb) * 0.06 * away
      rn.setMatrixAt(i, sphereMatrix(P, 0.1, M))
      positions.push(P.clone())
    }
    rn.instanceMatrix.needsUpdate = true
    CARRIERS.forEach((bi, k) => {
      const c = carrierRefs.current[k]
      if (!c) return
      const q = positions[bi]
      c.visible = q.y > -40
      c.position.set(q.x + 0.17, q.y + 0.04, q.z + 0.1)
      c.rotation.set(k * 1.3 + amb * 0.2, k * 0.7, 0)
    })
    const ra = rnaAnchor.current
    if (ra) {
      const q = positions[7]
      ra.visible = q.y > -40
      ra.position.set(q.x, q.y + 0.22, q.z)
    }
  })

  const h = (id: string) => (visible ? hotspotHandlers(id) : {})
  const modules = [0, 1, 2, 3, 4, 5, 6, 7]

  return (
    <group visible={visible}>
      <pointLight color="#ffc070" intensity={3} distance={4} decay={2} position={[0.6, 0.9, 1.2]} />

      {/* Double nuclear envelope, fused at the pore lip; a sector is cut to show both membranes */}
      <group {...h("ex.envelope")}>
        <mesh geometry={g.outer} material={m.outer} />
        <mesh geometry={g.inner} material={m.inner} />
        <mesh geometry={g.lip} material={m.lip} rotation={[Math.PI / 2, 0, 0]} />
      </group>

      {/* Nuclear pore complex: eight repeated asymmetric modules around an open channel */}
      <group {...h("ex.pore")}>
        {modules.map((k) => (
          <group key={k} rotation={[0, -(k * Math.PI) / 4 - 0.2, 0]}>
            <mesh geometry={g.cytoRing} material={m.ring} position={[1.0, 0.48, 0.05]} rotation={[0.2, 0.3, 0]} />
            <mesh geometry={g.nucRing} material={m.ring} position={[1.0, -0.48, -0.04]} rotation={[-0.15, 0.4, 0]} />
            <mesh geometry={g.spoke} material={m.ring} position={[0.74, 0, 0]} />
            <mesh geometry={g.filament} material={m.strand} />
            <mesh geometry={g.basket} material={m.strand} />
          </group>
        ))}
        <mesh geometry={g.basketRing} material={m.strand} position={[0, -1.85, 0]} rotation={[Math.PI / 2, 0, 0]} />
      </group>

      <instancedMesh ref={rnaRef} args={[g.bead, m.rna, NB]} frustumCulled={false} {...h("ex.mrna")} />
      {CARRIERS.map((_, k) => (
        <mesh key={k} ref={(el) => (carrierRefs.current[k] = el)} geometry={g.carrier} material={m.carrier} raycast={noRaycast} />
      ))}

      <object3D ref={anchorRef("ex.envelope")} position={[-3.6, -0.05, -2.0]} />
      <object3D ref={anchorRef("ex.pore")} position={[-0.8, 0.8, -0.75]} />
      <object3D ref={(o: THREE.Object3D | null) => { rnaAnchor.current = o; anchorRef("ex.mrna")(o) }} />
    </group>
  )
}
