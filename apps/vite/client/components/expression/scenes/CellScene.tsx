import { useEffect, useLayoutEffect, useMemo, useRef } from "react"
import { useFrame, useThree, type ThreeEvent } from "@react-three/fiber"
import * as THREE from "three"
import { anchorRef, occluderRef, registerResolver, worldVisible, type Target } from "../labels"
import { actions, store, useXState } from "../store"
import { seg } from "../timeline"
import {
  disposeResources,
  hotspotHandlers,
  instancedTarget,
  noRaycast,
  objectTarget,
  rng,
  smoothstep,
  type PickEvent,
} from "../three/helpers"
import { finishFor } from "../three/surfaceFinish"
import { isCaptureStill } from "../three/capture"
import { cellTravel, setCellFollow } from "../message"
import {
  buildCell,
  CENT,
  F,
  G,
  G_ROT,
  GOLGI_LIGHT,
  GOLGI_SCALE,
  MEM_SHELL,
  MITO,
  MITO_K,
  MITO_SWAY,
  N,
  PORE_PICK,
  TRAD,
  TSEG,
} from "./cellBuild"
import { NUC_SHELL } from "./cellEr"
import { applyCellViewFade, cellShadowProps, createCellMaterials } from "./cellMaterials"

const IDX = 0
const bell = (p: number, a: number, b: number) => Math.sin(Math.PI * seg(p, a, b))
const quintic = (x: number) => {
  const t = Math.min(1, Math.max(0, x))
  return t * t * t * (t * (t * 6 - 15) + 10)
}
const UP = new THREE.Vector3(0, 1, 0)
/** Cutaway ↔ Translucent transition length in seconds. */
const VIEW_FADE_S = 0.9
/** Cytoskeleton emergence (polymerization from centrosome) and retraction durations (seconds). */
const CYTO_GROW_S = 1.35
const CYTO_SHRINK_S = 0.75

export function CellScene() {
  const gl = useThree((s) => s.gl)
  const visible = useXState((s) => s.chapter === IDX)
  const whole = useXState((s) => s.views[IDX] === "b")
  const cytoOn = useXState((s) => s.cytoskeleton)

  const g = useMemo(() => buildCell(), [])
  // Build cytoskeleton geometry lazily on first toggle so default startup pays 0 ms.
  const cytoCache = useRef<ReturnType<typeof g.buildCytoskeleton> | null>(null)
  const cytoGeo = useMemo(() => {
    if (!cytoOn && !cytoCache.current) return null
    if (!cytoCache.current) cytoCache.current = g.buildCytoskeleton()
    return cytoCache.current
  }, [g, cytoOn])
  useEffect(
    () => () => {
      if (cytoCache.current) {
        disposeResources(cytoCache.current)
        cytoCache.current = null
      }
    },
    [g]
  )
  const cutRef = useRef<THREE.Group>(null)
  const wholeRef = useRef<THREE.Mesh>(null)
  const viewMix = useRef(store.get().views[IDX] === "b" ? 1 : 0)
  const uViewMix = useMemo(() => ({ value: store.get().views[IDX] === "b" ? 1 : 0 }), [])
  const cytoMix = useRef(store.get().cytoskeleton ? 1 : 0)
  const uCytoGrow = useMemo(() => ({ value: store.get().cytoskeleton ? 1 : 0 }), [])
  /**
   * Surface finish measured from each geometry: the same number of features across every element,
   * same colour / roughness amplitude and bump slope (uniform relative change). ER + smooth ER share
   * one field (the ER sheet's size), so their junction stays seamless. Each mitochondrion gets the
   * same profile (one shared size), inner membrane at half bump (no false folds).
   */
  const FINISH_M = useMemo(() => {
    const mitoGeos = g.mito.map((mi) => mi.outer)
    const mito = finishFor("mitochondrion outer", mitoGeos)
    const mitoInner = finishFor("mitochondrion inner (½ bump)", mitoGeos, 0.5)
    // Nuclear envelope, rough ER and smooth ER share ONE finish field (same frequency, same local space
    // at N), so the finish runs continuously across the ER → envelope junction as well as ER → SER.
    const envelopeFinish = finishFor("nuclear envelope + rough/smooth ER (shared)", g.nucleus)
    return {
      cellShell: finishFor("cell shell", g.memOuter),
      nucleus: envelopeFinish,
      nucleolus: finishFor("nucleolus", g.nucleolus),
      er: envelopeFinish,
      golgi: finishFor("Golgi", g.golgi),
      mito: g.mito.map(() => mito),
      mitoInner: g.mito.map(() => mitoInner),
      featured: finishFor("featured ribosome", [g.featuredLarge, g.featuredSmall]),
    }
  }, [g])
  // World-space copies of each mitochondrion's cut planes (updated every frame as they sway).
  const mitoClip = useMemo(() => g.mito.map((mi) => mi.planes.map((p) => p.clone())), [g])

  const m = useMemo(
    () =>
      createCellMaterials({
        maxAnisotropy: gl.capabilities.getMaxAnisotropy(),
        wedge: MEM_SHELL,
        finish: FINISH_M,
        mitoCount: MITO.length,
        mitoClip,
        golgiClip: g.golgiClip,
        lysosomeCount: g.lysosomes.length,
        peroxisomeCount: g.peroxisomes.length,
        uViewMix,
        uCytoGrow,
      }),
    [g, gl, mitoClip, uViewMix, uCytoGrow, FINISH_M]
  )
  useEffect(() => () => disposeResources(g), [g])
  useEffect(() => () => disposeResources(m), [m])

  const riboRef = useRef<THREE.InstancedMesh>(null)
  const erRef = useRef<THREE.Mesh>(null)
  const poreRef = useRef<THREE.InstancedMesh>(null)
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
  const budRef = useRef<THREE.Group>(null)
  const lysoRefs = useRef<(THREE.Group | null)[]>([])
  const peroxiRefs = useRef<(THREE.Group | null)[]>([])
  const centRef = useRef<THREE.Group>(null)
  const cytoGroupRef = useRef<THREE.Group>(null)
  const cytoWedgeRef = useRef<THREE.Mesh>(null)
  const pcmRef = useRef<THREE.Mesh>(null)
  const chromatinAnchor = useRef<THREE.Object3D>(null)
  const envelopeAnchor = useRef<THREE.Object3D>(null)
  const erAnchor = useRef<THREE.Object3D>(null)
  const cytoAnchor = useRef<THREE.Object3D>(null)
  const membraneAnchor = useRef<THREE.Object3D>(null)
  const occMembrane = useMemo(() => occluderRef("cell.membrane|cell.cytoplasm"), [])
  const occNucleus = useMemo(
    () => occluderRef("cell.nucleus|cell.envelope|cell.pore|cell.chromatin|cell.nucleolus"),
    []
  )

  useLayoutEffect(() => {
    const rm = riboRef.current
    if (rm) {
      const mx = new THREE.Matrix4()
      const q = new THREE.Quaternion()
      const tw = new THREE.Quaternion()
      const e = new THREE.Euler()
      const sc = new THREE.Vector3()
      const down = new THREE.Vector3()
      const r = rng(7)
      g.ribos.forEach((p, i) => {
        const s = g.riboS[i]
        const n = g.riboN[i]
        if (n) {
          // ER-bound: the large subunit (+y) faces the membrane; free spin about the attachment normal only.
          q.setFromUnitVectors(UP, down.copy(n).negate())
          tw.setFromAxisAngle(n, r() * Math.PI * 2)
          q.premultiply(tw)
        } else {
          q.setFromEuler(e.set(r() * 6.28, r() * 6.28, r() * 6.28))
        }
        rm.setMatrixAt(i, mx.compose(p, q, sc.set(s, s, s)))
      })
      rm.instanceMatrix.needsUpdate = true
      rm.computeBoundingSphere()
    }
    const pm = poreRef.current
    if (pm) {
      g.poreMatrices.forEach((mx, i) => pm.setMatrixAt(i, mx))
      pm.instanceMatrix.needsUpdate = true
      pm.computeBoundingSphere()
    }
  }, [g])

  // Guided journey camera follows the message's leading end along the same curve the scene draws.
  useEffect(() => {
    const q = new THREE.Vector3()
    setCellFollow((f, out) => {
      g.curve.getPointAt(f, q)
      out[0] = q.x
      out[1] = q.y
      out[2] = q.z
    })
    return () => setCellFollow(null)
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
      registerResolver("cell.nucleus", () =>
        cached("nuc", () => objectTarget(() => nucRef.current, 1.5, 1.5))
      ),
      registerResolver("cell.envelope", () =>
        cached("env", () => objectTarget(() => envelopeAnchor.current, 0.6, 0.05))
      ),
      registerResolver("cell.nucleolus", () =>
        cached("nl", () => objectTarget(() => nucleolusRef.current, 0.5, 0.45))
      ),
      registerResolver("cell.chromatin", () =>
        cached("chr", () => objectTarget(() => chromatinAnchor.current, 0.8, 0.05))
      ),
      registerResolver(
        "cell.pore",
        (k) => {
          const i = Number(k ?? g.porePick)
          if (!(i >= 0 && i < g.pores.length)) return undefined
          return cached(`pore:${i}`, () => {
            // Pores are part of the nucleus surface: resolve from the pore centre in nucleus space.
            const local = g.pores[i].clone()
            const out1 = local.clone().multiplyScalar(1.06)
            return {
              focusRadius: 0.1,
              getWorldPosition: (out) =>
                nucRef.current
                  ? nucRef.current.localToWorld(out.copy(local))
                  : out.copy(local).add(N),
              getLabelPosition: (out) =>
                nucRef.current
                  ? nucRef.current.localToWorld(out.copy(out1))
                  : out.copy(out1).add(N),
              isVisible: () => !!nucRef.current && worldVisible(nucRef.current),
            }
          })
        },
        String(g.porePick)
      ),
      registerResolver(
        "cell.mitochondria",
        (k) => {
          const i = Number(k ?? 2)
          if (!(i >= 0 && i < MITO.length)) return undefined
          return cached(`mito:${i}`, () => objectTarget(() => mitoRefs.current[i], 0.75, 0.7))
        },
        "2"
      ),
      registerResolver("cell.er", () =>
        cached("er", () => objectTarget(() => erAnchor.current, 1.0, 0.25))
      ),
      registerResolver("cell.ser", () =>
        cached("ser", () => objectTarget(() => serAnchorRef.current, 0.7, 0.15))
      ),
      registerResolver(
        "cell.lysosome",
        (k) => {
          const i = Number(k ?? 0)
          if (k === "bud")
            return cached("lyso:bud", () => objectTarget(() => budRef.current, 0.22, 0.18))
          if (!(i >= 0 && i < g.lysosomes.length)) return undefined
          return cached(`lyso:${i}`, () => objectTarget(() => lysoRefs.current[i], 0.22, 0.18))
        },
        "0"
      ),
      registerResolver(
        "cell.peroxisome",
        (k) => {
          const i = Number(k ?? 0)
          if (!(i >= 0 && i < g.peroxisomes.length)) return undefined
          return cached(`peroxi:${i}`, () => objectTarget(() => peroxiRefs.current[i], 0.2, 0.16))
        },
        "0"
      ),
      registerResolver("cell.centrosome", () =>
        cached("cent", () => objectTarget(() => centRef.current, 0.3, 0.25))
      ),
      registerResolver("cell.golgi", () =>
        cached("golgi", () => objectTarget(() => golgiRef.current, 0.75, 0.75))
      ),
      registerResolver(
        "cell.vesicle",
        (k) => {
          const i = Number(k ?? 0)
          if (!(i >= 0 && i < g.vesicles.length)) return undefined
          return cached(`ves:${i}`, () => objectTarget(() => vesicleRefs.current[i], 0.16, 0.2))
        },
        "0"
      ),
      registerResolver(
        "cell.ribosome",
        (k) => {
          if (!k || k === "featured")
            return cached("featured", () => objectTarget(() => featuredRef.current, 0.3, 0.26))
          const i = riboIndex(k)
          if (!(i >= 0 && i < g.ribos.length)) return undefined
          return cached(`ribo:${i}`, () => instancedTarget(() => riboRef.current, i, 0.06))
        },
        "featured"
      ),
      registerResolver("cell.cytoplasm", () =>
        cached("cyto", () => objectTarget(() => cytoAnchor.current, 2.4, 0))
      ),
      registerResolver("cell.membrane", () =>
        cached("mem", () => objectTarget(() => membraneAnchor.current, 3, 0))
      ),
    ]
    return () => offs.forEach((off) => off())
  }, [g])

  useFrame((state, dt) => {
    const s = store.get()
    // Cutaway ↔ Whole choreographed transition: quintic-eased mix drives the front cutaway wedge's
    // smooth inward membrane closure on `memWhole` while dissolving inner wall, rim, and outer cutaway
    // shell in complementary order (no double-wall ghosting, no sudden pop). Snaps off-chapter and
    // under reduced motion.
    let viewT = 0
    {
      const target = s.views[IDX] === "b" ? 1 : 0
      const cur = viewMix.current
      const still = s.reducedMotion || isCaptureStill()
      viewMix.current =
        s.chapter !== IDX || still
          ? target
          : cur +
            Math.sign(target - cur) *
              Math.min(Math.abs(target - cur), Math.min(dt, 0.1) / VIEW_FADE_S)
      const t = quintic(viewMix.current)
      viewT = t
      uViewMix.value = t
      if (cutRef.current) cutRef.current.visible = t < 0.999
      if (wholeRef.current) wholeRef.current.visible = t > 0.001
      applyCellViewFade(m, t)
      cutRef.current?.children.forEach((o) => {
        o.userData.aoMaskWeight = 1 - t * t
      })
      if (wholeRef.current) wholeRef.current.userData.aoMaskWeight = 1 - (1 - t) * (1 - t)
    }
    // Cytoskeleton progressive emergence from centrosome (PCM bloom → microtubule polymerization →
    // cortical actin weaving), reversing smoothly back into the centrosome on toggle-off.
    {
      const target = s.cytoskeleton ? 1 : 0
      const cur = cytoMix.current
      const still = s.reducedMotion || isCaptureStill()
      const dur = target > cur ? CYTO_GROW_S : CYTO_SHRINK_S
      cytoMix.current =
        s.chapter !== IDX || still
          ? target
          : cur +
            Math.sign(target - cur) * Math.min(Math.abs(target - cur), Math.min(dt, 0.1) / dur)
      const c = cytoMix.current
      uCytoGrow.value = c
      if (cytoGroupRef.current) cytoGroupRef.current.visible = c > 0.002
      const pcmIn = smoothstep(0.0, 0.28, c)
      if (pcmRef.current) {
        pcmRef.current.visible = pcmIn > 0.005
        pcmRef.current.scale.setScalar(0.35 + 0.65 * pcmIn)
      }
      m.pcm.opacity = 0.34 * pcmIn
      m.pcm.emissiveIntensity = 0.48 * bell(c, 0.02, 0.58)
      m.microfilamentWedge.opacity = viewT
      if (cytoWedgeRef.current) cytoWedgeRef.current.visible = c > 0.44 && viewT > 0.01
    }
    if (s.chapter !== IDX) return
    const p = store.getProgress()
    // Overview preview of the journey: arrives at the ribosome by p = 0.72, then holds before the fade.
    const f = cellTravel(p)
    threadRef.current?.geometry.setDrawRange(0, Math.floor(f * TSEG) * TRAD * 6)
    if (headRef.current) {
      headRef.current.visible = f > 0.002
      g.curve.getPointAt(f, headRef.current.position)
      // Small while it threads the pore channel, full size once out in the cytoplasm.
      headRef.current.scale.setScalar(0.065 * (0.3 + 0.7 * smoothstep(0, 0.08, f)))
    }

    // Ambient: slow, independent sway per mitochondrion (within the audited envelope), off under reduced motion.
    const still = s.reducedMotion || isCaptureStill()
    const time = still ? 0 : state.clock.elapsedTime
    mitoRefs.current.forEach((grp, i) => {
      if (!grp) return
      const base = g.mitoP[i]
      grp.position.set(
        base.x + Math.sin(time * 0.31 + i * 2.3) * MITO_SWAY.tx,
        base.y + Math.sin(time * 0.45 + i * 1.7) * MITO_SWAY.ty,
        base.z
      )
      grp.rotation.set(
        MITO[i].r[0],
        MITO[i].r[1] + Math.sin(time * 0.22 + i * 0.9) * MITO_SWAY.ry,
        MITO[i].r[2] + Math.sin(time * 0.3 + i) * MITO_SWAY.rz
      )
      grp.updateMatrixWorld()
      g.mito[i].planes.forEach((pl, k) => mitoClip[i][k].copy(pl).applyMatrix4(grp.matrixWorld))
    })
    // Lysosomes and free vesicles drift the same way, with smaller excursions (placement keeps a
    // clearance margin larger than these amplitudes, so the drift never brings them into contact).
    g.lysosomes.forEach((l, i) => {
      const o = lysoRefs.current[i]
      if (!o) return
      o.position.set(
        l.p.x + Math.sin(time * 0.37 + i * 1.9) * 0.028,
        l.p.y + Math.sin(time * 0.29 + i * 2.7) * 0.032,
        l.p.z + Math.sin(time * 0.33 + i * 0.8) * 0.022
      )
      o.rotation.set(Math.sin(time * 0.21 + i) * 0.25, Math.sin(time * 0.17 + i * 1.3) * 0.3, 0)
    })
    g.peroxisomes.forEach((px, i) => {
      const o = peroxiRefs.current[i]
      if (!o) return
      o.position.set(
        px.p.x + Math.sin(time * 0.34 + i * 2.2) * 0.024,
        px.p.y + Math.sin(time * 0.27 + i * 1.5) * 0.028,
        px.p.z + Math.sin(time * 0.31 + i * 1.1) * 0.02
      )
      o.rotation.set(
        px.rot[0] + Math.sin(time * 0.18 + i) * 0.2,
        px.rot[1] + Math.sin(time * 0.15 + i * 1.4) * 0.24,
        px.rot[2]
      )
    })
    g.vesicles.forEach((v, i) => {
      const o = vesicleRefs.current[i]
      if (!o) return
      const a = Math.min(0.02, v.s * 0.25)
      o.position.set(
        v.p.x + Math.sin(time * 0.41 + i * 2.1) * a,
        v.p.y + Math.sin(time * 0.33 + i * 1.4) * a * 1.2,
        v.p.z + Math.sin(time * 0.38 + i * 0.6) * a
      )
    })

    // Highlight: hover/selection by exact instance + gentle narrative emphasis (nucleus, then ribosome).
    const k = still ? 1 : Math.min(1, dt * 10)
    const on = (id: string, inst?: string | null) => {
      const hit = (sid: string | null, si: string | null) =>
        sid === id && (inst === undefined || si === inst)
      return hit(s.selected, s.selectedInstance) || hit(s.hovered, s.hoveredInstance) ? 1 : 0
    }
    const lift = (mats: THREE.MeshStandardMaterial[], target: number) => {
      for (const mm of mats) mm.emissiveIntensity += (target - mm.emissiveIntensity) * k
    }
    const pulseNuc = 0.25 * bell(p, 0.0, 0.16)
    const pulseRibo = 0.35 * bell(p, 0.66, 0.86) + (p >= 0.76 ? 0.12 : 0)
    lift([m.memOuter, m.memRim, m.memWhole], 0.22 * on("cell.membrane"))
    lift([m.memInner], 0.18 * on("cell.cytoplasm"))
    lift([m.nucleus], 0.32 * on("cell.nucleus") + 0.24 * on("cell.envelope") + pulseNuc)
    lift([m.pore], 0.3 * on("cell.nucleus") + 0.45 * on("cell.pore"))
    lift([m.nucleolus], 0.5 * on("cell.nucleolus"))
    lift([m.chromatin], 0.45 * on("cell.chromatin"))
    lift([m.er], 0.4 * on("cell.er"))
    lift([m.ser], 0.4 * on("cell.ser"))
    lift([m.centriole], 0.5 * on("cell.centrosome"))
    lift([m.lysoBud], 0.45 * on("cell.lysosome", "bud"))
    m.lyso.forEach((mm, i) => lift([mm], 0.45 * on("cell.lysosome", String(i))))
    m.peroxi.forEach((mm, i) => lift([mm], 0.45 * on("cell.peroxisome", String(i))))
    lift([m.golgi], 0.4 * on("cell.golgi"))
    lift([m.featured, m.featuredSmall], 0.55 * on("cell.ribosome", "featured") + pulseRibo)
    MITO.forEach((_, i) => {
      const hi = on("cell.mitochondria", String(i))
      lift([m.mitoOuter[i]], 0.4 * hi)
      lift([m.mitoInner[i]], 0.4 * hi)
    })

    // One selection halo for instanced / small repeated structures (no shared-material bleed).
    const sel = selRef.current
    if (sel) {
      const id = s.selected
      const inst = s.selectedInstance
      let show = false
      if (
        inst &&
        (id === "cell.pore" ||
          id === "cell.vesicle" ||
          (id === "cell.ribosome" && inst !== "featured"))
      ) {
        const i = Number(inst.replace(/^(er-|free-)/, ""))
        if (id === "cell.pore" && i < g.pores.length) {
          sel.position.copy(g.pores[i]).add(N)
          sel.scale.setScalar(0.085)
          show = true
        } else if (id === "cell.vesicle" && i < g.vesicles.length) {
          sel.position.copy(vesicleRefs.current[i]?.position ?? g.vesicles[i].p)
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

  const h = (id: string, inst?: string | null | ((e: PickEvent) => string | null)) =>
    visible ? hotspotHandlers(id, inst) : {}
  const bud = g.golgiBudLysosome
  const lysosome = (shell: THREE.Material) => (
    <>
      <mesh
        geometry={g.lysoGeo}
        material={m.lysoCore}
        scale={0.53}
        {...cellShadowProps("lysoCore")}
      />
      <mesh geometry={g.lysoGeo} material={shell} renderOrder={4} {...cellShadowProps("lyso")} />
    </>
  )
  const riboKey = (e: PickEvent) => {
    const i = e.instanceId
    if (i === undefined) return null
    return i < g.nBound ? `er-${i}` : `free-${i - g.nBound}`
  }
  const poreKey = (e: PickEvent) => (e.instanceId === undefined ? null : String(e.instanceId))
  // The envelope is one mesh: the cut lip is a triangle range; pores are found from the hit point
  // with an enlarged (invisible) angular pick zone, so the small visible pores stay easy to select.
  const nucPart = (e: PickEvent): [string, string | null] => {
    if ((e.faceIndex ?? 0) >= g.nucParts.shellTris) return ["cell.envelope", null]
    const lp = nucRef.current
      ? nucRef.current.worldToLocal(e.point.clone())
      : e.point.clone().sub(N)
    const sc = NUC_SHELL.scale
    lp.set(lp.x / sc[0], lp.y / sc[1], lp.z / sc[2]).normalize()
    let bi = -1
    let bd = Math.cos(PORE_PICK)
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
      {/* Soft local key on the Golgi so its curved stack and buds read clearly */}
      <pointLight color="#FFE7D6" intensity={0.8} distance={1.3} decay={2} position={GOLGI_LIGHT} />

      {/* Cell membrane: cutaway (two leaflets + rounded lip, open wedge) or whole translucent overview.
          Strict back-to-front renderOrder: memInner (1) → memOuter/Rim (2) → cytoWedge (3) → interior
          translucent vesicles/peroxisomes/PCM (4) → memWhole (5, scaled 1.003 to prevent z-fighting). */}
      <group ref={cutRef}>
        <mesh
          ref={occMembrane}
          userData={{ noCast: true }}
          geometry={g.memOuter}
          material={m.memOuter}
          renderOrder={2}
          {...cellShadowProps("memOuter")}
          {...(cut ? h("cell.membrane") : {})}
          raycast={cut ? undefined : noRaycast}
        />
        <mesh
          userData={{ noCast: true }}
          geometry={g.memRim}
          material={m.memRim}
          renderOrder={2}
          {...cellShadowProps("memRim")}
          {...(cut ? h("cell.membrane") : {})}
          raycast={cut ? undefined : noRaycast}
        />
        <mesh
          userData={{ noCast: true }}
          geometry={g.memInner}
          material={m.memInner}
          renderOrder={1}
          {...cellShadowProps("memInner")}
          {...(cut ? h("cell.cytoplasm") : {})}
          raycast={cut ? undefined : noRaycast}
        />
      </group>
      <mesh
        ref={wholeRef}
        geometry={g.memWhole}
        material={m.memWhole}
        scale={1.003}
        renderOrder={5}
        {...cellShadowProps("memWhole")}
        raycast={noRaycast}
      />

      {/* Centrosome: orthogonal mother and daughter centrioles with a clean pericentriolar gap (no triplet impalement) */}
      <group ref={centRef} position={CENT} rotation={[0.3, 0.5, 0]} {...h("cell.centrosome")}>
        <mesh geometry={g.centriole} material={m.centriole} {...cellShadowProps("centrosome")} />
        <mesh
          geometry={g.centriole}
          material={m.centriole}
          position={[0.27, 0.06, 0.04]}
          rotation={[0, 0, Math.PI / 2]}
          {...cellShadowProps("centrosome")}
        />
        <mesh
          geometry={g.sphere}
          material={m.hit}
          scale={0.3}
          position={[0.12, 0.03, 0.02]}
          {...cellShadowProps("hit")}
        />
      </group>

      {/* Cytoskeleton (toggle, built lazily on first activation; emerges smoothly from the centrosome) */}
      {cytoGeo && (
        <group ref={cytoGroupRef} visible={false}>
          <mesh
            userData={{ noAO: true }}
            geometry={cytoGeo.microtubules}
            material={m.microtubule}
            {...cellShadowProps("microtubule")}
            raycast={noRaycast}
          />
          <mesh
            userData={{ noAO: true }}
            geometry={cytoGeo.microfilaments}
            material={m.microfilament}
            {...cellShadowProps("microfilament")}
            raycast={noRaycast}
          />
          <mesh
            ref={cytoWedgeRef}
            userData={{ noAO: true }}
            geometry={cytoGeo.microfilamentsWedge}
            material={m.microfilamentWedge}
            visible={false}
            renderOrder={3}
            {...cellShadowProps("microfilamentWedge")}
            raycast={noRaycast}
          />
          <mesh
            ref={pcmRef}
            userData={{ noAO: true }}
            geometry={cytoGeo.pcm}
            material={m.pcm}
            position={CENT}
            renderOrder={4}
            {...cellShadowProps("pcm")}
            raycast={noRaycast}
          />
        </group>
      )}

      {/* Lysosomes: small digestive vesicles */}
      {g.lysosomes.map((l, i) => (
        <group
          key={i}
          ref={(el) => {
            lysoRefs.current[i] = el
          }}
          position={l.p}
          scale={l.s}
          {...h("cell.lysosome", String(i))}
        >
          {lysosome(m.lyso[i])}
        </group>
      ))}

      {/* Peroxisomes: oxidative sacs with a translucent olive membrane revealing a crystalline core */}
      {g.peroxisomes.map((px, i) => (
        <group
          key={i}
          ref={(el) => {
            peroxiRefs.current[i] = el
          }}
          position={px.p}
          rotation={px.rot}
          scale={px.s}
          {...h("cell.peroxisome", String(i))}
        >
          <mesh
            geometry={g.peroxiCoreGeo}
            material={m.peroxiCore}
            {...cellShadowProps("peroxiCore")}
          />
          <mesh
            geometry={g.sphere}
            material={m.peroxi[i]}
            renderOrder={4}
            {...cellShadowProps("peroxi")}
          />
        </group>
      ))}

      {/* Nucleus: one continuous double envelope opened at every pore (fusion rims), plus pore scaffolds */}
      <group ref={nucRef} position={N}>
        <mesh
          ref={occNucleus}
          geometry={g.nucleus}
          material={m.nucleus}
          {...cellShadowProps("nucleus")}
          {...nucHandlers}
        />
        <instancedMesh
          ref={poreRef}
          args={[g.poreScaffold, m.pore, g.poreMatrices.length]}
          {...cellShadowProps("pore")}
          {...h("cell.pore", poreKey)}
        />
        <mesh
          ref={nucleolusRef}
          geometry={g.nucleolus}
          material={m.nucleolus}
          position={[-0.15, 0.12, -0.15]}
          {...cellShadowProps("nucleolus")}
          {...h("cell.nucleolus")}
        />
        <group {...h("cell.chromatin")}>
          {g.chromatin.map((geo, i) => (
            <mesh key={i} geometry={geo} material={m.chromatin} {...cellShadowProps("chromatin")} />
          ))}
        </group>
        <object3D ref={chromatinAnchor} position={[0.55, 0.35, 0.55]} />
        <object3D ref={envelopeAnchor} position={[1.32, 0.55, 0.12]} />
      </group>

      {/* Rough ER: one continuous folded sheet beside the nucleus, continuous with its outer membrane; top slice shows the lumen */}
      <group position={N} {...h("cell.er")}>
        <mesh ref={erRef} geometry={g.er} material={m.er} {...cellShadowProps("er")} />
        <object3D ref={erAnchor} position={[-1.78, 0.0, 0.82]} />
      </group>

      {/* Smooth ER: ribosome-free network of continuous tubules leaving the rough ER */}
      <group position={N} {...h("cell.ser")}>
        <mesh geometry={g.ser} material={m.ser} {...cellShadowProps("ser")} />
        <object3D ref={serAnchorRef} position={g.serAnchor} />
      </group>

      {/* Golgi apparatus: curved cis → trans stack, fenestrated trans network and budding vesicles; shown complete (no end slice) */}
      <group ref={golgiRef} position={G} rotation={G_ROT} scale={GOLGI_SCALE} {...h("cell.golgi")}>
        <mesh geometry={g.golgi} material={m.golgi} {...cellShadowProps("golgi")} />
        <mesh geometry={bud.neckGeo} material={m.golgi} {...cellShadowProps("golgi")} />
        <group ref={budRef} position={bud.pos} scale={bud.r} {...h("cell.lysosome", "bud")}>
          {lysosome(m.lysoBud)}
        </group>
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
          <mesh
            geometry={g.sphere}
            material={m.vesicle}
            scale={v.s}
            renderOrder={4}
            {...cellShadowProps("vesicle")}
          />
          <mesh
            geometry={g.sphere}
            material={m.cargo}
            scale={v.s * 0.45}
            position={[v.s * 0.15, -v.s * 0.1, 0]}
            {...cellShadowProps("cargo")}
          />
        </group>
      ))}

      {/* Mitochondria: separate outer membrane (cut, rounded lip) and one continuous folded inner membrane */}
      {MITO.map((mi, i) => (
        <group
          key={i}
          ref={(el) => {
            mitoRefs.current[i] = el
          }}
          position={g.mitoP[i]}
          rotation={mi.r}
          scale={MITO_K}
          {...h("cell.mitochondria", String(i))}
        >
          <mesh
            geometry={g.mito[i].outer}
            material={m.mitoOuter[i]}
            {...cellShadowProps("mitoOuter")}
          />
          <mesh
            geometry={g.mito[i].outerIn}
            material={m.mitoOuterIn}
            {...cellShadowProps("mitoOuterIn")}
          />
          <mesh
            geometry={g.mito[i].matrix}
            material={m.mitoMatrix[i]}
            {...cellShadowProps("mitoMatrix")}
          />
          <mesh geometry={g.mito[i].rim} material={m.mitoRim} {...cellShadowProps("mitoRim")} />
          <mesh
            geometry={g.mito[i].inner}
            material={m.mitoInner[i]}
            {...cellShadowProps("mitoInner")}
          />
        </group>
      ))}

      <instancedMesh
        ref={riboRef}
        args={[g.riboGeo, m.ribo, g.ribos.length]}
        {...cellShadowProps("ribo")}
        {...h("cell.ribosome", riboKey)}
      />

      {/* Featured free ribosome (enlarged for visibility) */}
      <group ref={featuredRef} position={F} {...h("cell.ribosome", "featured")}>
        <mesh
          geometry={g.featuredLarge}
          material={m.featured}
          position={[0, 0.07, 0]}
          {...cellShadowProps("featured")}
        />
        <mesh
          geometry={g.featuredSmall}
          material={m.featuredSmall}
          position={[0.02, -0.11, 0.02]}
          {...cellShadowProps("featured")}
        />
        <mesh geometry={g.sphere} material={m.hit} scale={0.3} {...cellShadowProps("hit")} />
      </group>

      <mesh
        ref={selRef}
        geometry={g.sphere}
        material={m.sel}
        visible={false}
        raycast={noRaycast}
        renderOrder={6}
        {...cellShadowProps("sel")}
      />

      {/* Illustrative RNA message */}
      <mesh
        ref={threadRef}
        geometry={g.thread}
        material={m.rna}
        {...cellShadowProps("rna")}
        raycast={noRaycast}
      />
      <mesh
        ref={headRef}
        geometry={g.sphere}
        material={m.rna}
        scale={0.065}
        visible={false}
        {...cellShadowProps("rna")}
        raycast={noRaycast}
      />

      {/* Label anchors */}
      <object3D ref={anchorRef("cell.nucleus")} position={[N.x, N.y + 1.5, N.z]} />
      <object3D ref={cytoAnchor} position={[0.9, -1.4, 0.6]} />
      <object3D ref={membraneAnchor} position={[-2.0, 2.2, 1.6]} />
    </group>
  )
}
