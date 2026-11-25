import { useEffect, useRef } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import * as THREE from "three"
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js"
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js"
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js"
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js"

/**
 * EXPERIMENTAL contact-depth pass (enabled only with ?xp-ao=1; off by default).
 * RenderPass (linear HDR target, no tone mapping) → GTAOPass (half-resolution AO, multiplied in)
 * → OutputPass (the ONE ACES + sRGB conversion). Rendering into a target means the renderer applies
 * no tone mapping itself, so the colour pipeline is not doubled. While mounted it takes over the frame
 * (useFrame priority 1); unmounting disposes everything and R3F resumes its ordinary render path.
 *
 * Excluded from the AO G-buffer (they would produce invalid occlusion): transparent materials
 * (translucent cell shell, vesicles, Reveal front, fading clamp / intron, hit proxies, halos) and any
 * material with clipping planes (the override normal material ignores per-material clipping, so cut
 * faces of the mitochondria and Golgi would occlude as if uncut).
 */
const AO = { radius: 0.32, distanceExponent: 1.4, thickness: 1.2, scale: 1.0, samples: 12, distanceFallOff: 1, screenSpaceRadius: false }
const AO_BLEND = 0.65
const AO_RES = 0.5

function excluded(o: THREE.Object3D) {
  const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined
  if (!m) return false
  const list = Array.isArray(m) ? m : [m]
  return list.some((x) => x.transparent || !!(x.clippingPlanes && x.clippingPlanes.length))
}

export function AOComposer() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  const size = useThree((s) => s.size)
  const dpr = useThree((s) => s.viewport.dpr)
  const ref = useRef<{ composer: EffectComposer; gtao: GTAOPass; output: OutputPass } | null>(null)

  useEffect(() => {
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 })
    const composer = new EffectComposer(gl, rt)
    composer.addPass(new RenderPass(scene, camera))
    const gtao = new GTAOPass(scene, camera, 1, 1)
    gtao.updateGtaoMaterial(AO)
    gtao.blendIntensity = AO_BLEND
    // Keep the original point / line rule and additionally hide transparent or clipped meshes.
    const cache = (gtao as unknown as { _visibilityCache: Map<THREE.Object3D, boolean> })._visibilityCache
    gtao.overrideVisibility = () => {
      scene.traverse((o) => {
        cache.set(o, o.visible)
        if ((o as THREE.Points).isPoints || (o as THREE.Line).isLine || excluded(o)) o.visible = false
      })
    }
    composer.addPass(gtao)
    const output = new OutputPass()
    composer.addPass(output)
    ref.current = { composer, gtao, output }
    return () => {
      ref.current = null
      gtao.dispose()
      output.dispose()
      composer.dispose()
    }
  }, [gl, scene, camera])

  useEffect(() => {
    const r = ref.current
    if (!r) return
    r.composer.setPixelRatio(dpr)
    r.composer.setSize(size.width, size.height)
    // Bounded cost: AO and its G-buffer at half the drawing-buffer resolution.
    r.gtao.setSize(Math.max(1, Math.round(size.width * dpr * AO_RES)), Math.max(1, Math.round(size.height * dpr * AO_RES)))
  }, [size.width, size.height, dpr])

  useFrame((_, dt) => {
    const r = ref.current
    if (r) r.composer.render(dt)
  }, 1)

  return null
}
