import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { useFrame, type ThreeEvent } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef, occluderRef, registerResolver, worldVisible, type Target } from "../labels"
import { actions, store, useXState } from "../store"
import { ease, seg } from "../timeline"
import { hotspotHandlers, instancedTarget, mat, noRaycast, objectTarget, rng, type PickEvent } from "../three/helpers"
import { MOLECULAR_COLORS as C } from "../three/visuals"
import { buildCell, CENT, F, G, G_ROT, MITO, N, nucleusMaterial, PORE_A, TRAD, TSEG } from "./cellBuild"

const IDX = 0
const bell = (p: number, a: number, b: number) => Math.sin(Math.PI * seg(p, a, b))
const GOLGI_LIGHT: [number, number, number] = [G.x + 0.9, G.y + 1.1, G.z + 1.0]

export function CellScene() {
  const visible = useXState((s) => s.chapter === IDX)
  const whole = useXState((s) => s.views[IDX] === "b")
  const showCyto = useXState((s) => s.cytoskeleton)

  const g = useMemo(() => buildCell(), [])

  const m = useMemo(
    () => ({
      memOuter: mat(C.membrane, { roughness: 0.3, clearcoat: 0.85, clearcoatRoughness: 0.12, vertexColors: true }),
      memRim: mat("#B7D7C9", { roughness: 0.5, side: THREE.DoubleSide }),
      memInner: mat("#CFE2DA", { roughness: 0.7, vertexColors: true }),
      memWhole: mat(C.membrane, { roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08, transparent: true, opacity: 0.34, depthWrite: false }),
      cytoskeleton: mat("#A9BCC7", { roughness: 0.45 }),
      // Lysosomes: quiet, muted mauve — present but never competing with the nucleus, Golgi or mitochondria.
      lyso: g.lysosomes.map(() => mat("#8E8296", { roughness: 0.62, clearcoat: 0.15, vertexColors: true })),
      centriole: mat("#A88F6A", { roughness: 0.45 }),
      // Whole nucleus (envelope, lip and pores) in one material; pore shape is computed per pixel.
      nucleus: nucleusMaterial(g.poreDirs),
      nucleolus: mat("#5B6788", { roughness: 0.7 }),
      chromatin: mat(C.dnaAlt, { roughness: 0.55 }),
      er: mat(C.er, { roughness: 0.5, clearcoat: 0.4 }),
      ser: mat(C.er, { roughness: 0.5 }),
      ribo: mat(C.machinery, { roughness: 0.55, vertexColors: true }),
      golgi: mat(C.golgi, { roughness: 0.42, clearcoat: 0.55, clearcoatRoughness: 0.2 }),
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
    [g],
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
            const out1 = local.clone().multiplyScalar(1.1)
            return {
              focusRadius: 0.12,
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
          return cached(`lyso:${i}`, () => objectTarget(() => lysoRefs.current[i], 0.22, 0.18))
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

    // Ambient: slow, independent drift per mitochondrion (within the audited clearance), off under reduced motion.
    const time = s.reducedMotion ? 0 : state.clock.elapsedTime
    mitoRefs.current.forEach((grp, i) => {
      if (!grp) return
      const base = g.mitoP[i]
      grp.position.set(base.x + Math.sin(time * 0.31 + i * 2.3) * 0.025, base.y + Math.sin(time * 0.45 + i * 1.7) * 0.03, base.z)
      grp.rotation.set(MITO[i].r[0], MITO[i].r[1] + Math.sin(time * 0.22 + i * 0.9) * 0.03, MITO[i].r[2] + Math.sin(time * 0.3 + i) * 0.03)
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
          sel.scale.setScalar(0.11)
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
    let bd = Math.cos(PORE_A * 1.6)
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
  const cytoOn = visible && showCyto

  return (
    <group visible={visible}>
      {/* Soft local key on the Golgi so its curved stack and buds read clearly */}
      <pointLight color="#FFE7D6" intensity={1.1} distance={2.8} decay={2} position={GOLGI_LIGHT} />

      {/* Cell membrane: cutaway (two leaflets + rounded lip, open wedge) or whole translucent overview.
          In Whole mode the translucent shell is not pickable, so interior organelles stay selectable. */}
      <group visible={!whole}>
        <mesh ref={occMembrane} userData={{ noCast: true }} geometry={g.memOuter} material={m.memOuter} {...(cut ? h("cell.membrane") : {})} raycast={cut ? undefined : noRaycast} />
        <mesh userData={{ noCast: true }} geometry={g.memRim} material={m.memRim} {...(cut ? h("cell.membrane") : {})} raycast={cut ? undefined : noRaycast} />
        <mesh userData={{ noCast: true }} geometry={g.memInner} material={m.memInner} {...(cut ? h("cell.cytoplasm") : {})} raycast={cut ? undefined : noRaycast} />
      </group>
      <mesh visible={whole} geometry={g.memWhole} material={m.memWhole} renderOrder={2} raycast={noRaycast} />

      {/* Cytoskeleton (toggle, off by default): thin microtubules from the centrosome, actin under the membrane */}
      <group visible={showCyto} {...(cytoOn ? h("cell.cytoskeleton") : {})}>
        <mesh geometry={g.cytoskeleton} material={m.cytoskeleton} raycast={cytoOn ? undefined : noRaycast} />
        <object3D ref={cytoAnchorRef} position={[CENT.x + 0.9, CENT.y + 0.35, CENT.z + 0.4]} />
      </group>

      {/* Centrosome: two centrioles at right angles */}
      <group ref={centRef} position={CENT} rotation={[0.3, 0.5, 0]} {...h("cell.centrosome")}>
        <mesh geometry={g.centriole} material={m.centriole} />
        <mesh geometry={g.centriole} material={m.centriole} position={[0.12, 0.12, 0]} rotation={[0, 0, Math.PI / 2]} />
        <mesh geometry={g.sphere} material={m.hit} scale={0.26} />
      </group>

      {/* Lysosomes: small digestive vesicles */}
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

      {/* Nucleus: one continuous piece — double envelope, cut lip and pores shaped into both membranes */}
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

      {/* Rough ER: one cluster of parallel, interconnected cisternae beside the nucleus, continuous with its outer membrane */}
      <group position={N} {...h("cell.er")}>
        {g.er.map((geo, i) => (
          <mesh key={i} geometry={geo} material={m.er} />
        ))}
        <mesh geometry={g.erLinks} material={m.er} />
        <object3D ref={erAnchor} position={[-2.0, 0.55, 0.9]} />
      </group>

      {/* Smooth ER: ribosome-free network of continuous tubules leaving the rough ER */}
      <group position={N} {...h("cell.ser")}>
        <mesh geometry={g.ser} material={m.ser} />
        <object3D ref={serAnchorRef} position={g.serAnchor} />
      </group>

      {/* Golgi apparatus: curved stack of cisternae with cargo buds on the trans face */}
      <group ref={golgiRef} position={G} rotation={G_ROT} {...h("cell.golgi")}>
        {g.golgi.map((geo, i) => (
          <mesh key={i} geometry={geo} material={m.golgi} />
        ))}
        <mesh geometry={g.golgiBuds} material={m.golgi} />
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

      {/* Mitochondria: double membrane with a local cut; cristae fold in from the inner membrane */}
      {MITO.map((mi, i) => (
        <group
          key={i}
          ref={(el) => {
            mitoRefs.current[i] = el
          }}
          position={g.mitoP[i]}
          rotation={mi.r}
          {...h("cell.mitochondria", String(i))}
        >
          <mesh geometry={g.mito[i].outer} material={m.mitoOuter[i]} />
          <mesh geometry={g.mito[i].inner} material={m.mitoInner} />
          <mesh geometry={g.mito[i].rim} material={m.mitoRim} />
          <mesh geometry={g.mito[i].cristae} material={m.crista[i]} />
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
