import { useMemo, useRef } from "react"
import { useFrame } from "@react-three/fiber"
import * as THREE from "three"
import { store, useXState } from "./store"
import { noRaycast, rng, tube } from "./three/helpers"

// Distant, low-detail context for the active chapter only. Never pickable, never part of framing.
// Fog (matched to the stage background) softens everything here.

function chromatinField(seed: number, count: number, z0: number) {
  const r = rng(seed)
  return Array.from({ length: count }, (_, k) => {
    const pts: THREE.Vector3[] = []
    const y0 = (r() - 0.5) * 7
    const z = z0 - r() * 5
    const ph = r() * 6
    for (let i = 0; i < 9; i++) {
      pts.push(
        new THREE.Vector3(
          -14 + i * 3.5,
          y0 + Math.sin(i * 0.8 + ph + k) * 1.4,
          z + Math.cos(i * 0.6 + ph) * 1.6
        )
      )
    }
    const curve = new THREE.CatmullRomCurve3(pts)
    return { geo: tube(pts, 0.07, 90, 6), nodes: [0.25, 0.55, 0.8].map((t) => curve.getPointAt(t)) }
  })
}

export function SceneAtmosphere() {
  const chapter = useXState((s) => s.chapter)
  const group = useRef<THREE.Group>(null)
  const narrow = typeof window !== "undefined" && window.innerWidth < 768

  const g = useMemo(() => {
    const r = rng(902)
    const cytoBlobs = Array.from({ length: 9 }, () => ({
      p: new THREE.Vector3((r() - 0.5) * 22, (r() - 0.5) * 9, -8 - r() * 7),
      s: 0.35 + r() * 0.5,
    }))
    const filaments = Array.from({ length: 3 }, (_, k) => {
      const pts: THREE.Vector3[] = []
      const y0 = (r() - 0.5) * 6
      for (let i = 0; i < 7; i++)
        pts.push(
          new THREE.Vector3(
            -15 + i * 5,
            y0 + Math.sin(i + k) * 1.2,
            -11 - k * 1.5 + Math.cos(i * 0.7) * 1.2
          )
        )
      return tube(pts, 0.05, 60, 5)
    })
    return {
      nuclear: chromatinField(311, 6, -7),
      cytoBlobs,
      filaments,
      blob: new THREE.IcosahedronGeometry(1, 3),
      disc: new THREE.CylinderGeometry(0.42, 0.42, 0.34, 20),
    }
  }, [])

  const m = useMemo(
    () => ({
      chromatin: new THREE.MeshStandardMaterial({ color: "#6F98A6", roughness: 0.8, metalness: 0 }),
      nucleosome: new THREE.MeshStandardMaterial({
        color: "#7E8AA6",
        roughness: 0.85,
        metalness: 0,
      }),
      cyto: new THREE.MeshStandardMaterial({ color: "#8E98B0", roughness: 0.8, metalness: 0 }),
      filament: new THREE.MeshStandardMaterial({ color: "#7FA3A2", roughness: 0.85, metalness: 0 }),
    }),
    []
  )

  // Slow sway of the whole backdrop; stops under reduced motion and on chapters without atmosphere.
  useFrame((state) => {
    const grp = group.current
    if (!grp) return
    const s = store.get()
    if (s.reducedMotion || s.chapter === 0 || s.chapter === 3) {
      grp.rotation.set(0, 0, 0)
      return
    }
    const t = state.clock.elapsedTime
    grp.rotation.y = Math.sin(t * 0.05) * 0.04
    grp.rotation.x = Math.sin(t * 0.04 + 1) * 0.02
  })

  const nuclear = chapter === 1 || chapter === 2
  const cyto = chapter === 4

  return (
    <group ref={group}>
      <group visible={nuclear}>
        {g.nuclear.slice(0, narrow ? 3 : g.nuclear.length).map((f, i) => (
          <group key={i}>
            <mesh geometry={f.geo} material={m.chromatin} raycast={noRaycast} />
            {f.nodes.map((p, k) => (
              <mesh
                key={k}
                geometry={g.disc}
                material={m.nucleosome}
                position={p}
                rotation={[k * 0.9 + i, i * 0.7, k]}
                raycast={noRaycast}
              />
            ))}
          </group>
        ))}
      </group>
      <group visible={cyto}>
        {g.cytoBlobs.slice(0, narrow ? 4 : g.cytoBlobs.length).map((b, i) => (
          <mesh
            key={i}
            geometry={g.blob}
            material={m.cyto}
            position={b.p}
            scale={[b.s, b.s * 0.8, b.s]}
            raycast={noRaycast}
          />
        ))}
        {g.filaments.map((geo, i) => (
          <mesh key={i} geometry={geo} material={m.filament} raycast={noRaycast} />
        ))}
      </group>
    </group>
  )
}
