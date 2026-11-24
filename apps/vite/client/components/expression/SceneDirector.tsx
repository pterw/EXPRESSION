import { useEffect, useRef, type ElementRef } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import { OrbitControls } from "@react-three/drei"
import * as THREE from "three"
import { actions, store, useXState } from "./store"
import { ease } from "./timeline"

type V3 = [number, number, number]
interface Preset {
  target: V3
  dir: V3
  /** Half extents [width, height] of the hero subject to keep inside the safe frame. */
  half: [number, number]
  polar: [number, number]
}

// Designed framing per chapter; distance is derived from the measured stage aspect.
export const PRESETS: Preset[] = [
  { target: [-0.15, -0.05, 0], dir: [0.95, 0.6, 1.15], half: [4.3, 3.3], polar: [0.2, 2.5] },
  { target: [0, 0.35, 0], dir: [0.2, 0.32, 1], half: [4.4, 2.5], polar: [0.3, 2.4] },
  { target: [0, 0.45, 0], dir: [0.05, 0.28, 1], half: [4.9, 1.9], polar: [0.35, 2.3] },
  { target: [0.3, 0.1, 0], dir: [0.62, 0.58, 1], half: [4.2, 3.2], polar: [0.35, 1.45] },
  { target: [0.15, 0.85, 0], dir: [0.45, 0.3, 1], half: [3.4, 2.4], polar: [0.3, 2.3] },
]

function fitDistance(p: Preset, cam: THREE.PerspectiveCamera, aspect: number) {
  const t = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)
  return Math.max(p.half[1] / (t * 0.68), p.half[0] / (t * Math.max(aspect, 0.25) * 0.8))
}

interface Tween {
  fp: THREE.Vector3
  tp: THREE.Vector3
  ft: THREE.Vector3
  tt: THREE.Vector3
  t0: number
  dur: number
}

const _offA = new THREE.Vector3()
const _offB = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _tgt = new THREE.Vector3()

export function SceneDirector() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const scene = useThree((s) => s.scene)
  const ctl = useRef<ElementRef<typeof OrbitControls>>(null)
  const chapter = useXState((s) => s.chapter)
  const token = useXState((s) => s.cameraToken)
  const tween = useRef<Tween | null>(null)
  const fit = useRef(0)
  const dragging = useRef(false)
  const moved = useRef(false)

  const applyLimits = (d: number, p: Preset) => {
    const c = ctl.current
    if (!c) return
    c.minDistance = d * 0.4
    c.maxDistance = d * 1.9
    c.minPolarAngle = p.polar[0]
    c.maxPolarAngle = p.polar[1]
    const fog = scene.fog as THREE.Fog | null
    if (fog) {
      fog.near = d * 0.9
      fog.far = d * 2.9
    }
  }

  // Chapter change / reset: designed framing with a short dolly (or a cut under reduced motion).
  useEffect(() => {
    const c = ctl.current
    if (!c) return
    const p = PRESETS[chapter]
    const d = fitDistance(p, camera, size.width / Math.max(1, size.height))
    fit.current = d
    applyLimits(d, p)
    const target = new THREE.Vector3(...p.target)
    const dir = new THREE.Vector3(...p.dir).normalize()
    const pos = target.clone().addScaledVector(dir, d)
    const { cameraKind, reducedMotion } = store.get()
    if (cameraKind === "init" || reducedMotion) {
      tween.current = null
      camera.position.copy(pos)
      c.target.copy(target)
      c.update()
      return
    }
    if (cameraKind === "chapter") {
      camera.position.copy(target).addScaledVector(dir, d * 1.3)
      c.target.copy(target)
    }
    tween.current = {
      fp: camera.position.clone(),
      tp: pos,
      ft: c.target.clone(),
      tt: target,
      t0: performance.now(),
      dur: cameraKind === "chapter" ? 820 : 700,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, token])

  // Stage resize: keep the user's orbit, rescale distance to the new aspect.
  useEffect(() => {
    const c = ctl.current
    if (!c) return
    const p = PRESETS[store.get().chapter]
    const d = fitDistance(p, camera, size.width / Math.max(1, size.height))
    const prev = fit.current
    fit.current = d
    applyLimits(d, p)
    if (prev > 0 && !tween.current && !dragging.current && Math.abs(d - prev) > 1e-3) {
      const off = camera.position.clone().sub(c.target).multiplyScalar(d / prev)
      camera.position.copy(c.target).add(off)
      c.update()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height])

  useFrame(() => {
    const tw = tween.current
    const c = ctl.current
    if (!tw || !c) return
    const t = Math.min(1, (performance.now() - tw.t0) / tw.dur)
    const e = ease(t)
    _offA.subVectors(tw.fp, tw.ft)
    _offB.subVectors(tw.tp, tw.tt)
    const len = THREE.MathUtils.lerp(_offA.length(), _offB.length(), e)
    _dir.copy(_offA).normalize().lerp(_offB.clone().normalize(), e)
    if (_dir.lengthSq() < 1e-6) _dir.copy(_offB).normalize()
    _dir.normalize()
    _tgt.lerpVectors(tw.ft, tw.tt, e)
    c.target.copy(_tgt)
    camera.position.copy(_tgt).addScaledVector(_dir, len)
    c.update()
    if (t >= 1) tween.current = null
  })

  return (
    <OrbitControls
      ref={ctl}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      rotateSpeed={0.7}
      zoomSpeed={0.8}
      panSpeed={0.6}
      onStart={() => {
        dragging.current = true
        moved.current = false
        tween.current = null
      }}
      onChange={() => {
        if (dragging.current && !moved.current) {
          moved.current = true
          actions.interrupt()
        }
      }}
      onEnd={() => {
        dragging.current = false
      }}
    />
  )
}
