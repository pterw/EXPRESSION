import { useEffect, useRef } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import * as THREE from "three"
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js"
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js"
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js"
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js"
import { store } from "../store"
import { getAOMode, markAOUnsupported, setAOActive } from "./lookPreview"

/**
 * Task 06 — EXPERIMENTAL contact shading (About → Contact shading; default Off).
 *
 * Path: RenderPass (linear HDR MSAA target, no tone mapping because it renders into a target)
 * → GTAOPass (half-resolution G-buffer + AO + Poisson denoise, multiplied into colour)
 * → OutputPass (the ONE ACES + sRGB conversion). Alpha: GTAO's blend writes ao.a × dst.a and the
 * OutputPass keeps alpha with no blending, so the transparent stage over the teal backdrop is kept.
 * No background quad, no duplicate scene colour render, no extra passes.
 *
 * Audited against three r170 GTAOPass.js:
 *  - G-buffer = scene.overrideMaterial (MeshNormalMaterial) render. It ignores per-material clipping,
 *    custom discards / alpha fades and colorWrite=false, so those meshes are hidden for that pass only.
 *  - overrideVisibility / restoreVisibility use the private `_visibilityCache` Map: guarded; if the
 *    field or methods are missing the experiment marks itself unsupported and never mounts again.
 *  - render() has no try/finally: wrapped here so visibility and overrideMaterial are restored even
 *    if the G-buffer render throws.
 *  - The final multiply covers the whole screen, so hidden transparent surfaces WOULD be darkened by
 *    AO from what lies behind them. Therefore AO is only applied while the frame is fully opaque in
 *    an eligible view (translation Overview). Otherwise the blend fades to 0 and the ordinary
 *    renderer draws the frame (gl.render), exactly as R3F does when this component is absent.
 *  - dispose() in r170 omits gtaoMaterial / blendMaterial: disposed here as well.
 */
const TRANSLATION = 4
/**
 * Radius is in scene units, so it is set per chapter (scales differ widely). Starting guesses from
 * each scene's main structure size; uniform-only update on chapter change (no shader recompile).
 * 0 cell (~8.4 cutaway) · 1 transcription (Pol II ~3.8) · 2 processing (spliceosome ~2) ·
 * 3 export (envelope ~13.6 across, pore ~2.4) · 4 translation (ribosome ~3.5).
 */
const AO_RADIUS = [0.45, 0.3, 0.22, 0.3, 0.3]
const AO = { radius: 0.3, distanceExponent: 1.4, thickness: 1.0, scale: 1.0, samples: 10, distanceFallOff: 1, screenSpaceRadius: false }
/** Conservative multiply strength (was 0.65 behind ?xp-ao=1). */
export const AO_BLEND = 0.35
const AO_RES = 0.5

const hasColour = (m: THREE.Material) => m.colorWrite !== false && m.visible !== false

/** Meshes the AO normal/depth pass cannot represent truthfully. */
function excludedFromGBuffer(o: THREE.Object3D) {
  const ud = o.userData as { noAO?: boolean }
  if (ud.noAO) return true
  const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
  if (!m) return false
  const list = Array.isArray(m) ? m : [m]
  return list.some(
    (x) =>
      x.transparent ||
      !hasColour(x) ||
      x.side === THREE.BackSide || // selection halos
      (x as THREE.MeshBasicMaterial).isMeshBasicMaterial || // hit proxies / halos / depth helpers
      !!(x.clippingPlanes && x.clippingPlanes.length),
  )
}

/** True when a visible, colour-writing translucent surface is on stage (AO would darken it). */
function translucentOnStage(scene: THREE.Scene) {
  let found = false
  scene.traverseVisible((o) => {
    if (found || !(o as THREE.Mesh).isMesh) return
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[]
    const list = Array.isArray(m) ? m : [m]
    if (list.some((x) => x.transparent && hasColour(x) && x.opacity > 0.01 && x.side !== THREE.BackSide)) found = true
  })
  return found
}

function eligibleView() {
  const s = store.get()
  return s.chapter === TRANSLATION && s.views[TRANSLATION] !== "b"
}

/** Target blend for this frame under the current mode. */
function targetBlend(scene: THREE.Scene) {
  const mode = getAOMode()
  if (mode === "global") return AO_BLEND // review-only: everywhere, translucent surfaces included
  if (mode === "translation") return eligibleView() && !translucentOnStage(scene) ? AO_BLEND : 0
  return 0
}

type Bundle = { composer: EffectComposer; gtao: GTAOPass; output: OutputPass; rt: THREE.WebGLRenderTarget }

export function AOComposer() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const ref = useRef<Bundle | null>(null)
  const sizeRef = useRef({ w: size.width, h: size.height, dpr })
  sizeRef.current = { w: size.width, h: size.height, dpr }
  const blend = useRef(0)
  const active = useRef(false)
  const radiusFor = useRef(-1)

  const applySize = (b: Bundle) => {
    const { w, h, dpr: d } = sizeRef.current
    b.composer.setPixelRatio(d)
    b.composer.setSize(w, h) // also resizes every pass to the full buffer…
    // …then bound the AO cost: G-buffer + AO at half the drawing-buffer resolution. DPR untouched.
    b.gtao.setSize(Math.max(1, Math.round(w * d * AO_RES)), Math.max(1, Math.round(h * d * AO_RES)))
  }

  useEffect(() => {
    let b: Bundle | null = null
    try {
      // MSAA ×4 keeps edge quality comparable to the canvas' own antialias (cost noted in the report).
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
      const composer = new EffectComposer(gl, rt)
      composer.addPass(new RenderPass(scene, camera))
      const gtao = new GTAOPass(scene, camera, 1, 1)
      const priv = gtao as unknown as {
        _visibilityCache?: unknown
        overrideVisibility?: unknown
        restoreVisibility?: unknown
        render: GTAOPass["render"]
      }
      if (!(priv._visibilityCache instanceof Map) || typeof priv.overrideVisibility !== "function" || typeof priv.restoreVisibility !== "function") {
        gtao.dispose()
        composer.dispose()
        rt.dispose()
        markAOUnsupported("GTAOPass visibility API not found")
        return
      }
      const cache = priv._visibilityCache as Map<THREE.Object3D, boolean>
      gtao.updateGtaoMaterial(AO)
      gtao.blendIntensity = 0
      gtao.overrideVisibility = () => {
        scene.traverse((o) => {
          cache.set(o, o.visible)
          if ((o as THREE.Points).isPoints || (o as THREE.Line).isLine || excludedFromGBuffer(o)) o.visible = false
        })
      }
      const baseRender = gtao.render.bind(gtao)
      gtao.render = ((...args: Parameters<GTAOPass["render"]>) => {
        try {
          baseRender(...args)
        } finally {
          // Only non-empty if the G-buffer render threw before restoreVisibility ran.
          if (cache.size) gtao.restoreVisibility()
          scene.overrideMaterial = null
        }
      }) as GTAOPass["render"]
      composer.addPass(gtao)
      const output = new OutputPass()
      composer.addPass(output)
      b = { composer, gtao, output, rt }
      applySize(b)
      ref.current = b
    } catch (e) {
      console.warn("[EXPRESSION] contact shading unavailable:", e)
      markAOUnsupported("setup failed")
      return
    }
    return () => {
      ref.current = null
      setAOActive(false)
      if (!b) return
      b.gtao.dispose()
      const extra = b.gtao as unknown as { gtaoMaterial?: THREE.Material; blendMaterial?: THREE.Material }
      extra.gtaoMaterial?.dispose()
      extra.blendMaterial?.dispose()
      b.output.dispose()
      b.composer.dispose()
      b.rt.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, scene, camera])

  useEffect(() => {
    if (ref.current) applySize(ref.current)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height, dpr])

  // Priority 1 takes over the frame; EVERY branch renders, so the stage is never left blank.
  useFrame((_, dt) => {
    const b = ref.current
    const want = b ? targetBlend(scene) : 0
    const ch = store.get().chapter
    if (b && ch !== radiusFor.current) {
      radiusFor.current = ch
      b.gtao.updateGtaoMaterial({ radius: AO_RADIUS[ch] ?? AO.radius })
    }
    // Short ease (~0.2 s) so fades of tRNAs / subunits never pop the shading on and off.
    blend.current += (want - blend.current) * Math.min(1, dt * 12)
    if (Math.abs(want - blend.current) < 0.003) blend.current = want
    const on = !!b && blend.current > 0.003
    if (on !== active.current) {
      active.current = on
      setAOActive(on)
    }
    if (!b || !on) {
      gl.render(scene, camera)
      return
    }
    try {
      b.gtao.blendIntensity = blend.current
      b.composer.render(dt)
    } catch (e) {
      console.warn("[EXPRESSION] contact shading failed; restoring ordinary renderer:", e)
      ref.current = null
      gl.setRenderTarget(null)
      gl.render(scene, camera)
      markAOUnsupported("render failed")
    }
  }, 1)

  return null
}
