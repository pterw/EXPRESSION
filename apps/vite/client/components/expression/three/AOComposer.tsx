import { useEffect, useRef } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import * as THREE from "three"
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js"
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js"
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js"
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js"
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js"
import { store } from "../store"
import { effectiveAOMode, isAOEligible, lookSettings } from "./lookSettings"
import { isCaptureStill, registerAOMounted } from "./capture"

/**
 * Render opaque normals and depth at half resolution. Mask translucent surfaces against
 * that depth before combining the denoised AO with the original linear HDR colour.
 * OutputPass owns the only tone mapping and sRGB conversion.
 */
/**
 * Radius is in scene units, so it is set per chapter (scales differ widely). Starting guesses from
 * each scene's main structure size; uniform-only update on chapter change (no shader recompile).
 * 0 cell (~8.4 cutaway) · 1 transcription (Pol II ~3.8) · 2 processing (spliceosome ~2) ·
 * 3 export (envelope ~13.6 across, pore ~2.4) · 4 translation (ribosome ~3.5).
 */
const AO_RADIUS = [0.45, 0.3, 0.22, 0.3, 0.3]
const AO = {
  radius: 0.3,
  distanceExponent: 1.4,
  thickness: 1.0,
  scale: 1.0,
  samples: 10,
  distanceFallOff: 1,
  screenSpaceRadius: false,
}
/** Conservative multiply strength (was 0.65 behind ?xp-ao=1). */
export const AO_BLEND = 0.35
const AO_RES = 0.5

const hasColour = (m: THREE.Material) => m.colorWrite !== false && m.visible !== false

/** Traverse only objects whose entire ancestor chain is visible (skips hidden chapters). */
function visitVisible(o: THREE.Object3D, fn: (o: THREE.Object3D) => void) {
  if (!o.visible) return
  fn(o)
  const ch = o.children
  for (let i = 0; i < ch.length; i++) visitVisible(ch[i], fn)
}

/** Meshes the AO normal/depth pass cannot represent truthfully. */
export function excludedFromGBuffer(o: THREE.Object3D) {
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
      !!(x.clippingPlanes && x.clippingPlanes.length)
  )
}

/**
 * Surfaces that must never receive AO (Global and Translation): every visible colour-writing
 * translucent mesh — cell shell (nearFade), Whole-view shell, vesicles, Reveal front, fading tRNAs /
 * subunits / release factor, clamp and intron fades, halos. Opt in more with userData.aoSkip.
 */
function skipsAO(o: THREE.Object3D) {
  if ((o.userData as { aoSkip?: boolean }).aoSkip) return true
  const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
  if (!m) return false
  const list = Array.isArray(m) ? m : [m]
  return list.some((x) => x.transparent && hasColour(x) && x.opacity > 0.01)
}

/** Protection-mask writer: per-object weight (set in onBeforeRender), max-blended; instancing-aware. */
function maskMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uWeight: { value: 1 } },
    vertexShader: /* glsl */ `
      #include <common>
      #include <batching_pars_vertex>
      void main() {
        #include <batching_vertex>
        #include <begin_vertex>
        #include <project_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform float uWeight;
      void main() { gl_FragColor = vec4(vec3(uWeight), 1.0); }`,
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    transparent: true,
    blending: THREE.CustomBlending,
    blendEquation: THREE.MaxEquation,
    blendEquationAlpha: THREE.MaxEquation,
  })
}

/** Combine the old copy and destination multiply in one pass. Keep the backdrop alpha. */
function maskedBlendMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null },
      tAO: { value: null },
      tMask: { value: null },
      intensity: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse;
      uniform sampler2D tAO;
      uniform sampler2D tMask;
      uniform float intensity;
      varying vec2 vUv;
      void main() {
        vec4 texel = texture2D(tAO, vUv);
        float keep = 1.0 - clamp(texture2D(tMask, vUv).r, 0.0, 1.0);
        vec4 scene = texture2D(tDiffuse, vUv);
        gl_FragColor = scene * vec4(mix(vec3(1.0), texel.rgb, intensity * keep), texel.a);
      }`,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
  })
}

/** True when a visible, colour-writing translucent surface is on stage (AO would darken it). */
function translucentOnStage(scene: THREE.Scene) {
  let found = false
  scene.traverseVisible((o) => {
    if (found || !(o as THREE.Mesh).isMesh) return
    const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[]
    const list = Array.isArray(m) ? m : [m]
    if (
      list.some(
        (x) => x.transparent && hasColour(x) && x.opacity > 0.01 && x.side !== THREE.BackSide
      )
    )
      found = true
  })
  return found
}

function eligibleView() {
  const s = store.get()
  return isAOEligible(s.chapter, s.views[s.chapter])
}

/** Target blend for this frame under the current mode. */
function targetBlend(scene: THREE.Scene) {
  const mode = effectiveAOMode(lookSettings.get())
  if (mode === "global") return AO_BLEND // review-only: everywhere, translucent surfaces included
  if (mode === "translation") return eligibleView() && !translucentOnStage(scene) ? AO_BLEND : 0
  return 0
}

type Bundle = {
  composer: EffectComposer
  gtao: GTAOPass
  output: OutputPass
  maskRT: THREE.WebGLRenderTarget
  maskMat: THREE.ShaderMaterial
  blendPass: ShaderPass
}

function disposeBundle(b: Bundle) {
  b.maskRT.depthTexture = null
  b.gtao.dispose()
  // r187 leaves both of these materials out of GTAOPass.dispose().
  b.gtao.gtaoMaterial.dispose()
  b.gtao.blendMaterial.dispose()
  b.output.dispose()
  b.maskRT.dispose()
  b.maskMat.dispose()
  b.blendPass.dispose()
  b.composer.dispose()
}

/** maskRT shares the G-buffer depth; detach before any resize / dispose so the shared texture survives. */
function sizeMask(b: Bundle, w: number, h: number) {
  const depth = b.gtao.depthTexture
  b.maskRT.depthTexture = null
  b.maskRT.dispose() // the G-buffer depth is reallocated on resize: rebuild this framebuffer lazily
  b.maskRT.setSize(w, h)
  b.maskRT.depthTexture = depth
}

export function AOComposer() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const ref = useRef<Bundle | null>(null)
  const sizeRef = useRef({ w: size.width, h: size.height, dpr })
  sizeRef.current = { w: size.width, h: size.height, dpr }
  // Start at AO_BLEND in global mode so frame 1 renders directly through the composer instead of
  // running a throwaway direct gl.render() that compiles every shader a second time for the screen.
  const blend = useRef(effectiveAOMode(lookSettings.get()) === "global" ? AO_BLEND : 0)
  const active = useRef(false)
  const radiusFor = useRef(-1)

  const applySize = (b: Bundle) => {
    const { w, h, dpr: d } = sizeRef.current
    b.composer.setPixelRatio(d)
    b.composer.setSize(w, h) // also resizes every pass to the full buffer…
    // …then bound the AO cost: G-buffer + AO at half the drawing-buffer resolution. DPR untouched.
    const aw = Math.max(1, Math.round(w * d * AO_RES))
    const ah = Math.max(1, Math.round(h * d * AO_RES))
    b.gtao.setSize(aw, ah)
    sizeMask(b, aw, ah)
  }

  useEffect(() => {
    let b: Bundle | null = null
    try {
      // MSAA ×4 keeps edge quality comparable to the canvas' own antialias (cost noted in the report).
      const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
      const composer = new EffectComposer(gl, rt)
      composer.addPass(new RenderPass(scene, camera))
      const gtao = new GTAOPass(scene, camera, 1, 1)
      gtao.updateGtaoMaterial(AO)
      gtao.output = GTAOPass.OUTPUT.Off
      // The colour buffer stays in place until the masked composite samples it.
      gtao.needsSwap = false
      // Protection mask at AO resolution, depth-tested against the opaque G-buffer depth (shared), so
      // translucent surfaces hidden behind opaque parts do not cancel the AO on those parts.
      const maskRT = new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.UnsignedByteType,
        depthBuffer: true,
      })
      // Protection mask is WEIGHTED: each protected mesh writes userData.aoMaskWeight (default 1) and
      // overlaps keep the max, so a surface that fades in / out (e.g. the cell's Cutaway ↔ Whole
      // crossfade) hands the protection over gradually instead of popping AO on / off. Weight 1 = the
      // previous binary white mask, so resting frames are unchanged.
      const maskMat = maskMaterial()
      const blendMat = maskedBlendMaterial()
      const blendPass = new ShaderPass(blendMat)
      blendMat.uniforms.tAO.value = gtao.gtaoMap
      blendMat.uniforms.tMask.value = maskRT.texture
      const hidden: THREE.Object3D[] = []
      const maskVis = new Map<THREE.Object3D, boolean>()
      const maskHooks = new Map<THREE.Object3D, THREE.Object3D["onBeforeRender"]>()
      const clear = new THREE.Color()
      // One shared callback (zero per-frame closure allocations): reads each mesh's _aoWeight.
      const onMaskBeforeRender: THREE.Object3D["onBeforeRender"] = function (this: THREE.Object3D) {
        const w = (this.userData as { _aoWeight?: number })._aoWeight ?? 1
        if (maskMat.uniforms.uWeight.value !== w) {
          maskMat.uniforms.uWeight.value = w
          maskMat.uniformsNeedUpdate = true
        }
      }
      const renderMask = (renderer: THREE.WebGLRenderer) => {
        const previous = scene.overrideMaterial
        const clearAlpha = renderer.getClearAlpha()
        const autoClear = renderer.autoClear
        renderer.getClearColor(clear)
        // Visit only visible subtrees (skips the 4 hidden chapters); hide drawables that are not protected.
        let hasProtected = false
        visitVisible(scene, (o) => {
          const drawable =
            (o as THREE.Mesh).isMesh ||
            (o as THREE.Points).isPoints ||
            (o as THREE.Line).isLine ||
            (o as THREE.Sprite).isSprite
          if (!drawable) return
          if (!(o as THREE.Mesh).isMesh || !skipsAO(o)) {
            maskVis.set(o, o.visible)
            o.visible = false
            return
          }
          const ud = o.userData as { aoMaskWeight?: number; _aoWeight?: number }
          const w = ud.aoMaskWeight
          const weight =
            typeof w === "number" && Number.isFinite(w) ? Math.min(1, Math.max(0, w)) : 1
          if (weight <= 0.001) {
            maskVis.set(o, o.visible)
            o.visible = false
            return
          }
          hasProtected = true
          ud._aoWeight = weight
          maskHooks.set(o, o.onBeforeRender)
          o.onBeforeRender = onMaskBeforeRender
        })
        try {
          renderer.setRenderTarget(maskRT)
          renderer.autoClear = false
          renderer.setClearColor(0x000000, 0)
          renderer.clear(true, false, false) // colour only: keep the shared opaque depth
          if (hasProtected) {
            scene.overrideMaterial = maskMat
            renderer.render(scene, camera)
          }
        } finally {
          scene.overrideMaterial = previous
          maskVis.forEach((v, o) => {
            o.visible = v
          })
          maskVis.clear()
          maskHooks.forEach((fn, o) => {
            o.onBeforeRender = fn
          })
          maskHooks.clear()
          renderer.autoClear = autoClear
          renderer.setClearColor(clear, clearAlpha)
        }
      }
      const baseRender = gtao.render.bind(gtao)
      gtao.render = (renderer, ...args) => {
        // GTAO overrides materials, so clipping and per-pixel fades would otherwise cast
        // solid shadows. Only hide visible objects and restore them even on context loss.
        const previous = scene.overrideMaterial
        try {
          visitVisible(scene, (o) => {
            if (
              (o as THREE.Points).isPoints ||
              (o as THREE.Line).isLine ||
              excludedFromGBuffer(o)
            ) {
              hidden.push(o)
              o.visible = false
            }
          })
          baseRender(renderer, ...args)
        } finally {
          for (const o of hidden) o.visible = true
          hidden.length = 0
          scene.overrideMaterial = previous
        }
        renderMask(renderer)
        blendMat.uniforms.intensity.value = gtao.blendIntensity
      }
      composer.addPass(gtao)
      composer.addPass(blendPass)
      const output = new OutputPass()
      composer.addPass(output)
      b = { composer, gtao, output, maskRT, maskMat, blendPass }
      applySize(b)
      ref.current = b
      registerAOMounted(true)
    } catch (e) {
      registerAOMounted(false)
      if (b) disposeBundle(b)
      console.warn("[EXPRESSION] contact shading unavailable:", e)
      lookSettings.markAOUnsupported("setup failed")
      return
    }
    return () => {
      registerAOMounted(false)
      ref.current = null
      lookSettings.set({ aoActive: false })
      if (b) disposeBundle(b)
    }
  }, [gl, scene, camera])

  useEffect(() => {
    if (ref.current) applySize(ref.current)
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
    if (isCaptureStill()) blend.current = want
    else {
      blend.current += (want - blend.current) * Math.min(1, dt * 12)
      if (Math.abs(want - blend.current) < 0.003) blend.current = want
    }
    const on = !!b && blend.current > 0.003
    if (on !== active.current) {
      active.current = on
      lookSettings.set({ aoActive: on })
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
      registerAOMounted(false)
      gl.setRenderTarget(null)
      gl.render(scene, camera)
      lookSettings.markAOUnsupported("render failed")
    }
  }, 1)

  return null
}
