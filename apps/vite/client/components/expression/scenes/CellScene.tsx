import { useLayoutEffect, useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef } from "../labels"
import { store, useXState } from "../store"
import { ease, seg } from "../timeline"
import { blobGeometry, hotspotHandlers, mat, noRaycast, rng, tube, useHighlight } from "../three/helpers"

const IDX = 0
const N = new THREE.Vector3(-0.75, 0.1, -0.55) // nucleus (off-centre)
const F = new THREE.Vector3(1.85, -0.65, 1.15) // featured free ribosome
const G = new THREE.Vector3(1.55, -0.35, -1.35) // Golgi
const MEM: [number, number, number] = [4.1, 3.0, 3.7]
const inCutQuadrant = (c: THREE.Vector3) => c.x > 0.05 && c.z > 0.05
const TSEG = 120
const TRAD = 6

const ER = [
  { R: 1.72, tilt: 0.15, start: 1.9, arc: 2.7 },
  { R: 1.92, tilt: -0.12, start: 2.2, arc: 2.4 },
  { R: 2.12, tilt: 0.22, start: 2.0, arc: 2.1 },
  { R: 2.3, tilt: -0.2, start: 2.6, arc: 1.7 },
]
const MITO: { p: [number, number, number]; r: [number, number, number] }[] = [
  { p: [2.3, 0.75, -0.25], r: [0.4, 0.3, 1.2] },
  { p: [-2.6, -1.0, 1.5], r: [1.1, 0.6, 0.2] },
  { p: [0.5, -1.5, 1.7], r: [0.2, 1.3, 1.4] },
  { p: [-1.2, 1.55, 1.3], r: [1.4, 0.2, 0.7] },
]

function inEllipsoid(p: THREE.Vector3, k: number) {
  return (p.x / (MEM[0] * k)) ** 2 + (p.y / (MEM[1] * k)) ** 2 + (p.z / (MEM[2] * k)) ** 2 < 1
}

export function CellScene() {
  const visible = useXState((s) => s.chapter === IDX)
  const whole = useXState((s) => s.views[IDX] === "b")

  const g = useMemo(() => {
    const memOpts = { detail: 5, amp: 0.07, freq: 1.4, seed: 3 }
    const memCut = blobGeometry({ ...memOpts, scale: MEM, keep: (c) => !inCutQuadrant(c) })
    const memInnerCut = blobGeometry({
      ...memOpts,
      scale: [MEM[0] * 0.965, MEM[1] * 0.955, MEM[2] * 0.965],
      keep: (c) => !inCutQuadrant(c),
    })
    const memWhole = blobGeometry({ ...memOpts, scale: MEM })
    const nucKeep = (c: THREE.Vector3) => !(c.x > 0.1 && c.z > 0.1 && c.y > -0.7)
    const nucOuter = blobGeometry({ detail: 4, scale: [1.45, 1.38, 1.45], amp: 0.05, freq: 2, seed: 5, keep: nucKeep })
    const nucInner = blobGeometry({ detail: 4, scale: [1.35, 1.28, 1.35], amp: 0.05, freq: 2, seed: 5, keep: nucKeep })
    const nucleolus = blobGeometry({ detail: 3, scale: [0.5, 0.42, 0.46], amp: 0.18, freq: 3, seed: 8 })

    const r = rng(42)
    const chromatin: THREE.BufferGeometry[] = []
    for (let k = 0; k < 6; k++) {
      const pts: THREE.Vector3[] = []
      let p = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.2)
      const d = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize()
      for (let i = 0; i < 46; i++) {
        pts.push(p.clone())
        d.add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(0.9)).normalize()
        p = p.clone().addScaledVector(d, 0.13)
        if (p.length() > 1.1) {
          d.addScaledVector(p.clone().normalize(), -1.2).normalize()
          p.setLength(1.1)
        }
      }
      chromatin.push(tube(pts, 0.026, 140, 5))
    }

    const er = ER.map((e) => new THREE.TorusGeometry(e.R, 0.06, 8, 72, e.arc))
    const golgi = [0, 1, 2, 3, 4].map((k) => new THREE.TorusGeometry(0.48 + k * 0.15, 0.05, 8, 40, 1.9 - k * 0.12))

    // Pores on the nuclear envelope
    const pores: THREE.Matrix4[] = []
    for (let i = 0; i < 70; i++) {
      const d = new THREE.Vector3(r() * 2 - 1, r() * 2 - 1, r() * 2 - 1).normalize()
      if (d.x > 0.05 && d.z > 0.05 && d.y > -0.5) continue
      const p = d.clone().multiply(new THREE.Vector3(1.45, 1.38, 1.45)).add(N)
      const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d)
      pores.push(new THREE.Matrix4().compose(p, q, new THREE.Vector3(1, 1, 1)))
    }

    // Ribosomes: rough-ER bound + free in cytoplasm
    const ribos: THREE.Vector3[] = []
    ER.forEach((e) => {
      const m = new THREE.Matrix4().compose(
        N,
        new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2 + e.tilt, 0, e.start)),
        new THREE.Vector3(1, 1, 1),
      )
      for (let i = 0; i < 26; i++) {
        const a = r() * e.arc
        const rr = e.R + (r() > 0.5 ? 0.075 : -0.075)
        ribos.push(new THREE.Vector3(rr * Math.cos(a), rr * Math.sin(a), (r() - 0.5) * 0.34).applyMatrix4(m))
      }
    })
    let guard = 0
    while (ribos.length < 320 && guard++ < 4000) {
      const p = new THREE.Vector3((r() * 2 - 1) * MEM[0], (r() * 2 - 1) * MEM[1], (r() * 2 - 1) * MEM[2])
      if (!inEllipsoid(p, 0.88) || p.distanceTo(N) < 1.8 || p.distanceTo(G) < 0.9 || p.distanceTo(F) < 0.5) continue
      ribos.push(p)
    }

    const vesicles = Array.from({ length: 7 }, () =>
      G.clone().add(new THREE.Vector3((r() - 0.5) * 1.6, (r() - 0.5) * 1.2, (r() - 0.5) * 1.2 + 0.4)),
    )

    // The message: from a nuclear pore to the featured ribosome
    const dir = F.clone().sub(N).normalize()
    const start = N.clone().addScaledVector(dir, 1.42)
    const curve = new THREE.CatmullRomCurve3([
      start,
      start.clone().lerp(F, 0.3).add(new THREE.Vector3(0, 0.55, 0.3)),
      start.clone().lerp(F, 0.66).add(new THREE.Vector3(0, 0.25, 0.45)),
      F.clone().add(new THREE.Vector3(-0.16, 0.12, 0.05)),
    ])
    const thread = new THREE.TubeGeometry(curve, TSEG, 0.035, TRAD, false)

    return {
      memCut, memInnerCut, memWhole, nucOuter, nucInner, nucleolus, chromatin, er, golgi, pores, ribos, vesicles, curve, thread,
      sphere: new THREE.SphereGeometry(1, 16, 12),
      poreTorus: new THREE.TorusGeometry(0.07, 0.025, 6, 14),
      capsule: new THREE.CapsuleGeometry(0.3, 0.75, 8, 18),
      crista: new THREE.BoxGeometry(0.42, 0.028, 0.4),
    }
  }, [])

  const m = useMemo(
    () => ({
      memOuter: mat("#6f8f99", { roughness: 0.45, side: THREE.DoubleSide }),
      memInner: new THREE.MeshStandardMaterial({ color: "#1d3743", roughness: 0.9, side: THREE.DoubleSide, emissive: "#173845", emissiveIntensity: 0.55 }),
      memWhole: mat("#6f8f99", { roughness: 0.4, transparent: true, opacity: 0.5, depthWrite: false }),
      nucOuter: mat("#5f86a6", { roughness: 0.5, side: THREE.DoubleSide }),
      nucInner: mat("#2b4a66", { roughness: 0.8, side: THREE.DoubleSide }),
      nucleolus: mat("#6b5f8e", { roughness: 0.85 }),
      chromatin: mat("#4f93b3", { roughness: 0.7 }),
      pore: mat("#9ab6c8", { roughness: 0.5 }),
      er: mat("#566b80", { roughness: 0.7 }),
      ribo: mat("#8f88b6", { roughness: 0.6 }),
      golgi: mat("#8b6d79", { roughness: 0.65 }),
      vesicle: mat("#9a7c87", { roughness: 0.5 }),
      mito: mat("#946f60", { roughness: 0.4, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }),
      crista: mat("#c7a07f", { roughness: 0.6 }),
      featured: mat("#b0a8d6", { roughness: 0.5 }),
      featuredSmall: mat("#8a82b3", { roughness: 0.55 }),
      hit: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
      rna: mat("#F0B65B", { roughness: 0.4, emissiveIntensity: 0.35 }),
    }),
    [],
  )

  useHighlight("cell.nucleus", [m.nucOuter, m.nucInner], 0.45)
  useHighlight("cell.ribosome", [m.featured, m.featuredSmall], 0.6)
  useHighlight("cell.membrane", [m.memOuter, m.memWhole], 0.3)

  const poreRef = useRef<THREE.InstancedMesh>(null)
  const riboRef = useRef<THREE.InstancedMesh>(null)
  const threadRef = useRef<THREE.Mesh>(null)
  const headRef = useRef<THREE.Mesh>(null)
  const mitoRefs = useRef<(THREE.Group | null)[]>([])

  useLayoutEffect(() => {
    const pm = poreRef.current
    if (pm) {
      g.pores.forEach((mx, i) => pm.setMatrixAt(i, mx))
      pm.instanceMatrix.needsUpdate = true
    }
    const rm = riboRef.current
    if (rm) {
      const mx = new THREE.Matrix4()
      const r = rng(7)
      g.ribos.forEach((p, i) => {
        const s = 0.045 + r() * 0.02
        rm.setMatrixAt(i, mx.compose(p, new THREE.Quaternion(), new THREE.Vector3(s, s * 0.85, s)))
      })
      rm.instanceMatrix.needsUpdate = true
    }
  }, [g])

  useFrame((state) => {
    const s = store.get()
    if (s.chapter !== IDX) return
    const f = ease(seg(store.getProgress(), 0.1, 0.85))
    threadRef.current?.geometry.setDrawRange(0, Math.floor(f * TSEG) * TRAD * 6)
    if (headRef.current) {
      headRef.current.visible = f > 0.002
      g.curve.getPointAt(f, headRef.current.position)
    }
    if (!s.reducedMotion) {
      const t = state.clock.elapsedTime
      mitoRefs.current.forEach((grp, i) => {
        if (!grp) return
        grp.position.y = MITO[i].p[1] + Math.sin(t * 0.45 + i * 1.7) * 0.04
        grp.rotation.z = MITO[i].r[2] + Math.sin(t * 0.3 + i) * 0.05
      })
    }
  })

  const h = (id: string, nav?: number) => (visible ? hotspotHandlers(id, nav) : {})

  return (
    <group visible={visible}>
      {/* Cell membrane: cutaway (two leaflets, open sector) or whole */}
      <group visible={!whole}>
        <mesh geometry={g.memCut} material={m.memOuter} {...(!whole ? h("cell.membrane") : {})} />
        <mesh geometry={g.memInnerCut} material={m.memInner} raycast={noRaycast} />
      </group>
      <mesh visible={whole} geometry={g.memWhole} material={m.memWhole} renderOrder={2} {...(whole ? h("cell.membrane") : {})} />

      {/* Nucleus */}
      <group position={N} {...h("cell.nucleus", 1)}>
        <mesh geometry={g.nucOuter} material={m.nucOuter} />
        <mesh geometry={g.nucInner} material={m.nucInner} />
        <mesh geometry={g.nucleolus} material={m.nucleolus} position={[-0.2, 0.15, -0.25]} raycast={noRaycast} />
        {g.chromatin.map((geo, i) => (
          <mesh key={i} geometry={geo} material={m.chromatin} raycast={noRaycast} />
        ))}
      </group>
      <instancedMesh ref={poreRef} args={[g.poreTorus, m.pore, g.pores.length]} raycast={noRaycast} />

      {/* Endoplasmic reticulum */}
      {ER.map((e, i) => (
        <mesh key={i} geometry={g.er[i]} material={m.er} position={N} rotation={[Math.PI / 2 + e.tilt, 0, e.start]} scale={[1, 1, 3]} raycast={noRaycast} />
      ))}

      {/* Golgi */}
      <group position={G} rotation={[0.5, 0.75, 0.35]}>
        {g.golgi.map((geo, i) => (
          <mesh key={i} geometry={geo} material={m.golgi} rotation={[0, 0, 2.6 + i * 0.06]} scale={[1, 1, 4.2]} raycast={noRaycast} />
        ))}
      </group>
      {g.vesicles.map((p, i) => (
        <mesh key={i} geometry={g.sphere} material={m.vesicle} position={p} scale={0.06 + (i % 3) * 0.015} raycast={noRaycast} />
      ))}

      {/* Mitochondria with visible cristae */}
      {MITO.map((mi, i) => (
        <group key={i} ref={(el) => (mitoRefs.current[i] = el)} position={mi.p} rotation={mi.r}>
          {[-0.33, -0.17, 0, 0.17, 0.33].map((y, k) => (
            <mesh key={k} geometry={g.crista} material={m.crista} position={[k % 2 ? 0.05 : -0.05, y, 0]} raycast={noRaycast} />
          ))}
          <mesh geometry={g.capsule} material={m.mito} renderOrder={1} raycast={noRaycast} />
        </group>
      ))}

      <instancedMesh ref={riboRef} args={[g.sphere, m.ribo, g.ribos.length]} raycast={noRaycast} />

      {/* Featured free ribosome (hotspot) */}
      <group position={F} {...h("cell.ribosome", 4)}>
        <mesh geometry={g.sphere} material={m.featured} position={[0, 0.07, 0]} scale={[0.19, 0.15, 0.17]} />
        <mesh geometry={g.sphere} material={m.featuredSmall} position={[0.02, -0.12, 0.02]} scale={[0.15, 0.09, 0.13]} />
        <mesh geometry={g.sphere} material={m.hit} scale={0.45} />
      </group>

      {/* RNA message preview */}
      <mesh ref={threadRef} geometry={g.thread} material={m.rna} raycast={noRaycast} />
      <mesh ref={headRef} geometry={g.sphere} material={m.rna} scale={0.06} visible={false} raycast={noRaycast} />

      {/* Label anchors */}
      <object3D ref={anchorRef("cell.nucleus")} position={[N.x, N.y + 1.5, N.z]} />
      <object3D ref={anchorRef("cell.ribosome")} position={[F.x, F.y + 0.22, F.z]} />
      <object3D ref={anchorRef("cell.membrane")} position={[-2.0, 2.2, 1.6]} />
    </group>
  )
}
