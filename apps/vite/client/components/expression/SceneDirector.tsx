import { useEffect, useLayoutEffect, useRef, type ElementRef } from "react"
import { useFrame, useThree } from "@react-three/fiber"
import { OrbitControls } from "@react-three/drei"
import * as THREE from "three"
import { resolveTarget } from "./labels"
import { actions, store, useXState } from "./store"
import { ease } from "./timeline"
import { guidedShot } from "./message"
import { isCaptureStill, registerCaptureCamera, type CaptureCameraPose } from "./three/capture"

type V3 = [number, number, number]
export interface Preset {
  target: V3
  dir: V3
  /** Half extents [width, height] of the foreground hero to keep inside the safe frame. */
  half: [number, number]
  polar: [number, number]
  /** Closest allowed orbit distance as a fraction of the fitted distance. */
  minK: number
}

// Authored framing per chapter (hero bounds only, never distant atmosphere).
// Opening target / dir / half remain preserved; polar and minK allow close molecular inspection and underside views.
export const PRESETS: Preset[] = [
  {
    target: [-0.1, -0.05, 0],
    dir: [0.95, 0.6, 1.15],
    half: [4.2, 3.0],
    polar: [0.14, 2.82],
    minK: 0.22,
  },
  { target: [0, 0.3, 0], dir: [0.2, 0.3, 1], half: [3.9, 2.3], polar: [0.14, 2.82], minK: 0.18 },
  { target: [0, 0.45, 0], dir: [0.05, 0.28, 1], half: [4.0, 1.9], polar: [0.14, 2.82], minK: 0.18 },
  // Nuclear export: framed 15% tighter (hero half extents × 0.85).
  {
    target: [0.3, 0.1, 0],
    dir: [0.62, 0.58, 1],
    half: [3.4, 2.64],
    polar: [0.14, 2.82],
    minK: 0.18,
  },
  {
    target: [0.15, 1.1, 0],
    dir: [0.45, 0.3, 1],
    half: [3.5, 2.3],
    polar: [0.14, 2.82],
    minK: 0.18,
  },
]

/** Distance so half extents fit 68% of height and 80% of width; monotone in aspect (narrower ⇒ farther). */
export function fitDistance(
  p: Pick<Preset, "half">,
  fovDeg: number,
  aspect: number,
  heightFrac = 0.68
) {
  const t = Math.tan(THREE.MathUtils.degToRad(fovDeg) / 2)
  return Math.max(
    p.half[1] / (t * Math.min(0.68, heightFrac)),
    p.half[0] / (t * Math.max(aspect, 0.25) * 0.8)
  )
}

/**
 * Phones: the stage's top / bottom chrome covers a large share of a short canvas. Measure it, shift the
 * projection centre into the free band between them and fit the hero to that band (desktop unchanged).
 */
function measureChrome(gl: THREE.WebGLRenderer) {
  const stage = gl.domElement.closest(".xp-stage") as HTMLElement | null
  if (!stage || stage.clientWidth >= 768) return { shift: 0, frac: 0.68 }
  const H = Math.max(1, stage.clientHeight)
  const sb = stage.getBoundingClientRect()
  let top = 0
  let bottom = 0
  stage.querySelectorAll<HTMLElement>("[data-reserve=top]").forEach((n) => {
    top = Math.max(top, n.getBoundingClientRect().bottom - sb.top)
  })
  stage.querySelectorAll<HTMLElement>("[data-reserve=bottom]").forEach((n) => {
    bottom = Math.max(bottom, sb.bottom - n.getBoundingClientRect().top)
  })
  const free = Math.max(0.35 * H, H - top - bottom)
  return { shift: (top - bottom) / 2, frac: (0.92 * free) / H }
}

interface Tween {
  fp: THREE.Vector3
  tp: THREE.Vector3
  ft: THREE.Vector3
  tt: THREE.Vector3
  t0: number
  dur: number
  /** Chapter-entry dolly during guided playback: its end pose tracks the live guided shot. */
  guided?: boolean
}

const _offA = new THREE.Vector3()
const _offB = new THREE.Vector3()
const _dirB = new THREE.Vector3()
const _dir = new THREE.Vector3()
const _tgt = new THREE.Vector3()
const _home = new THREE.Vector3()
const _qD = new THREE.Quaternion()
const _qT = new THREE.Quaternion()
/** Guided-follow velocities (critically damped spring: no velocity jumps when a shot starts or ends). */
const _vL = { v: 0 }
const FOLLOW_TIME = 1.1
function damp(cur: number, target: number, vel: { v: number }, dt: number) {
  const omega = 2 / FOLLOW_TIME
  const x = omega * dt
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const change = cur - target
  const temp = (vel.v + omega * change) * dt
  vel.v = (vel.v - omega * temp) * exp
  return target + (change + temp) * exp
}
const _vx = { v: 0 }
const _vy = { v: 0 }
const _vz = { v: 0 }

export function SceneDirector() {
  const camera = useThree((s) => s.camera) as THREE.PerspectiveCamera
  const size = useThree((s) => s.size)
  const scene = useThree((s) => s.scene)
  const gl = useThree((s) => s.gl)
  /** Fit distance for a preset; on phones also centres the projection in the band left by the chrome. */
  const fitNow = (p: Preset) => {
    const ch = measureChrome(gl)
    if (Math.abs(ch.shift) > 0.5)
      camera.setViewOffset(size.width, size.height, 0, -ch.shift, size.width, size.height)
    else if (camera.view) {
      camera.clearViewOffset()
    }
    return fitDistance(p, camera.fov, size.width / Math.max(1, size.height), ch.frac)
  }
  const ctl = useRef<ElementRef<typeof OrbitControls>>(null)
  const chapter = useXState((s) => s.chapter)
  const token = useXState((s) => s.cameraToken)
  const tween = useRef<Tween | null>(null)
  const fit = useRef(0)
  const dragging = useRef(false)
  const moved = useRef(false)
  /**
   * Guided shots apply only during guided playback, and never after the user has orbited / zoomed or
   * focused a structure in this chapter; that override (store.cameraFree, also the Follow toggle) lasts
   * until Reset, Start, the toggle or the next chapter.
   */
  /** Frames rendered since the last chapter change (lifts the journey's post-cut cover). */
  const enterFrames = useRef(0)
  /** Chapter shown before the latest camera event (same chapter ⇒ no cover, so never snap). */
  const prevChapter = useRef(chapter)
  const capturePose = useRef<CaptureCameraPose | null>(null)

  const applyLimits = (d: number, p: Preset) => {
    const c = ctl.current
    if (!c) return
    if (capturePose.current) {
      c.minDistance = 0.1
      c.maxDistance = 180
      c.minPolarAngle = 0.01
      c.maxPolarAngle = Math.PI - 0.01
    } else {
      c.minDistance = d * p.minK
      c.maxDistance = d * 1.9
      c.minPolarAngle = p.polar[0]
      c.maxPolarAngle = p.polar[1]
    }
    const fog = scene.fog as THREE.Fog | null
    if (fog) {
      // Fog only softens what lies well behind the subject at any valid zoom or close structure focus.
      fog.near = Math.max(d * 1.15, 6)
      fog.far = Math.max(d * 3.4, 22)
    }
  }

  useEffect(() => {
    registerCaptureCamera({
      setPose(pose) {
        capturePose.current = pose
        const c = ctl.current
        if (!c) return
        const p = PRESETS[store.get().chapter]
        const d = fit.current || fitNow(p)
        applyLimits(d, p)
        if (!pose) return
        tween.current = null
        actions.setCameraFree(true)
        const prevDamp = c.enableDamping
        c.enableDamping = false
        if (pose.target) c.target.set(...pose.target)
        if (pose.position) camera.position.set(...pose.position)
        c.update()
        camera.updateMatrixWorld()
        c.enableDamping = prevDamp
      },
      getPose() {
        const c = ctl.current
        if (!c) return null
        return {
          position: camera.position.toArray() as [number, number, number],
          target: c.target.toArray() as [number, number, number],
          fov: camera.fov,
          viewOffset: camera.view ? { ...camera.view } : null,
        }
      },
    })
    return () => registerCaptureCamera(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, gl, scene])

  // Chapter change / reset / focus. The latest token always wins and replaces any tween.
  // Layout effect: the new chapter's camera is set before its first frame renders (no one-frame flash
  // of the new scene through the previous chapter's camera).
  useLayoutEffect(() => {
    const c = ctl.current
    if (!c) return
    const p = PRESETS[chapter]
    const d = fitNow(p)
    fit.current = d
    applyLimits(d, p)
    const { cameraKind, reducedMotion, selected, selectedInstance, guided, playing } = store.get()
    const instant = reducedMotion || isCaptureStill()
    if (cameraKind === "chapter" || cameraKind === "reset") capturePose.current = null
    const sameChapter = prevChapter.current === chapter
    prevChapter.current = chapter
    if (cameraKind === "chapter") enterFrames.current = 0

    if (cameraKind === "focus") {
      const t = selected ? resolveTarget(selected, selectedInstance) : undefined
      if (!t || !(t.canFocus ? t.canFocus() : t.isVisible())) return
      const centre = t.getWorldPosition(new THREE.Vector3())
      const dir = camera.position.clone().sub(c.target).normalize()
      const tanH = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)
      const dist = THREE.MathUtils.clamp(
        t.focusRadius / (tanH * 0.45),
        c.minDistance * 1.05,
        c.maxDistance
      )
      const pos = centre.clone().addScaledVector(dir, dist)
      if (instant) {
        tween.current = null
        camera.position.copy(pos)
        c.target.copy(centre)
        c.update()
        return
      }
      tween.current = {
        fp: camera.position.clone(),
        tp: pos,
        ft: c.target.clone(),
        tt: centre,
        t0: performance.now(),
        dur: 700,
      }
      return
    }

    const target = new THREE.Vector3(...p.target)
    const dir = new THREE.Vector3(...p.dir).normalize()
    const pos = target.clone().addScaledVector(dir, d)
    if (cameraKind === "init" || instant) {
      tween.current = null
      const ov = cameraKind === "init" ? capturePose.current : null
      if (ov?.target) target.set(...ov.target)
      if (ov?.position) pos.set(...ov.position)
      applyLimits(d, p)
      const prevDamp = c.enableDamping
      c.enableDamping = false
      camera.position.copy(pos)
      c.target.copy(target)
      c.update()
      c.enableDamping = prevDamp
      return
    }
    const guidedEntry = cameraKind === "chapter" && guided && playing
    if (cameraKind === "chapter") {
      // Starts slightly wide while the stage is still covered; the dolly-in outlasts the fade-in a little.
      // During the journey it starts from the new chapter's opening guided shot (not the preset), so the
      // camera never jumps back to the default frame and then swings over to the shot.
      const shot = guidedEntry ? guidedShot(chapter, store.getProgress(), p.target) : null
      if (shot) target.set(...shot.target)
      // Re-entering the chapter already on screen (e.g. Start journey from the cell while panned away):
      // nothing covers the stage, so glide from the user's current view instead of snapping.
      if (!sameChapter) {
        camera.position
          .copy(target)
          .addScaledVector(dir, d * (shot ? shot.k : 1) * (shot ? 1.05 : 1.15))
        c.target.copy(target)
      }
      if (shot) pos.copy(target).addScaledVector(dir, d * shot.k)
    }
    tween.current = {
      fp: camera.position.clone(),
      tp: pos,
      ft: c.target.clone(),
      tt: target,
      t0: performance.now(),
      // Autoplay gets a slower, calmer dolly between scenes.
      // Reset glides at a calm, unhurried pace from wherever the user left the camera.
      dur:
        cameraKind === "chapter"
          ? guided && playing
            ? 2600
            : 1150
          : cameraKind === "reset"
            ? 1400
            : 700,
      guided: guidedEntry,
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chapter, token])

  // Stage resize & mobile chrome-band changes: keep the user's orbit direction, rescale distance; rebase an in-flight tween too.
  const refit = () => {
    const c = ctl.current
    if (!c) return
    const p = PRESETS[store.get().chapter]
    const d = fitNow(p)
    const prev = fit.current
    fit.current = d
    applyLimits(d, p)
    if (!(prev > 0) || Math.abs(d - prev) < 1e-3 || dragging.current) return
    const k = d / prev
    const tw = tween.current
    if (tw) {
      tw.tp.sub(tw.tt).multiplyScalar(k).add(tw.tt)
      return
    }
    const off = camera.position.clone().sub(c.target).multiplyScalar(k)
    camera.position.copy(c.target).add(off)
    c.update()
  }

  useEffect(() => {
    refit()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size.width, size.height])

  // Observe top/bottom chrome bands so view switches or wrapping captions on phones update the camera view offset.
  useEffect(() => {
    const stage = gl.domElement.closest(".xp-stage") as HTMLElement | null
    if (!stage || typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(() => {
      if (stage.clientWidth < 768) refit()
    })
    stage
      .querySelectorAll<HTMLElement>("[data-reserve=top], [data-reserve=bottom]")
      .forEach((el) => ro.observe(el))
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gl, size.width, size.height])

  useFrame((state, dt) => {
    const c = ctl.current
    if (!c) return
    // The new chapter has drawn a few real frames (shaders compiled): let the cover lift.
    if (store.get().entering && ++enterFrames.current >= 3) actions.endEntering()
    const tw = tween.current
    if (tw) {
      // Guided entry dolly lands exactly on the current guided shot, so the hand-over from the tween
      // to the shot follow has no stop-and-restart (the old dolly settled on the preset, then the shot
      // lerp started pulling it elsewhere).
      const st0 = store.get()
      if (
        tw.guided &&
        st0.guided &&
        st0.playing &&
        !st0.reducedMotion &&
        !st0.cameraFree &&
        fit.current > 0
      ) {
        const pr = PRESETS[st0.chapter]
        const shot = guidedShot(st0.chapter, store.getProgress(), pr.target)
        if (shot) {
          tw.tt.set(...shot.target)
          _home.set(...pr.dir).normalize()
          tw.tp.copy(tw.tt).addScaledVector(_home, fit.current * shot.k)
        }
      }
      const t = Math.min(1, (performance.now() - tw.t0) / tw.dur)
      const e = ease(t)
      _offA.subVectors(tw.fp, tw.ft)
      _offB.subVectors(tw.tp, tw.tt)
      const len = THREE.MathUtils.lerp(_offA.length(), _offB.length(), e)
      _dirB.copy(_offB).normalize()
      // Orbit direction is slerped (not lerped), so a reset from a far-side / behind view swings smoothly
      // around the subject instead of collapsing through the target and jumping.
      _dir.copy(_offA).normalize()
      _qD.setFromUnitVectors(_dir, _dirB)
      _qT.identity().slerp(_qD, e)
      _dir.applyQuaternion(_qT)
      if (_dir.lengthSq() < 1e-6) _dir.copy(_dirB)
      _dir.normalize()
      _tgt.lerpVectors(tw.ft, tw.tt, e)
      c.target.copy(_tgt)
      camera.position.copy(_tgt).addScaledVector(_dir, len)
      c.update()
      if (t >= 1) {
        tween.current = null
        // Refresh pointer hover once when a camera glide settles beneath a stationary cursor.
        state.events.update?.()
      }
      _vL.v = _vx.v = _vy.v = _vz.v = 0
      return
    }
    // Guided shots: a few slow, authored moves sampled from the playhead (scrubbing pauses playback, so
    // a direct scrub never drifts the camera). Orbit direction is kept; only target and distance ease.
    const st = store.get()
    const p = PRESETS[st.chapter]
    if (
      st.guided &&
      st.playing &&
      !st.reducedMotion &&
      !st.cameraFree &&
      !dragging.current &&
      fit.current > 0
    ) {
      const shot = guidedShot(st.chapter, store.getProgress(), p.target)
      if (shot) {
        const h = Math.min(0.1, dt)
        _dir.subVectors(camera.position, c.target)
        const len = damp(_dir.length(), fit.current * shot.k, _vL, h)
        _dir.normalize()
        c.target.set(
          damp(c.target.x, shot.target[0], _vx, h),
          damp(c.target.y, shot.target[1], _vy, h),
          damp(c.target.z, shot.target[2], _vz, h)
        )
        camera.position.copy(c.target).addScaledVector(_dir, len)
        c.update()
      }
    } else {
      // Not following: the next follow starts from rest.
      _vL.v = _vx.v = _vy.v = _vz.v = 0
    }
    // Keep panning bounded so Reset is always an easy way home (wide enough for cytoplasmic mRNA in Export).
    if (!capturePose.current) {
      _home.set(...p.target)
      const limit = Math.max(fit.current * 0.78, 6.0)
      _offA.subVectors(c.target, _home)
      const over = _offA.length() - limit
      if (over > 0) {
        _offA.setLength(over)
        c.target.sub(_offA)
        camera.position.sub(_offA)
      }
    }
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
        if (capturePose.current) {
          capturePose.current = null
          const p = PRESETS[store.get().chapter]
          applyLimits(fit.current || fitNow(p), p)
        }
        actions.setCameraFree(true)
        tween.current = null
      }}
      onChange={() => {
        // Orbiting is free exploration; it never pauses the journey.
        if (dragging.current && !moved.current) moved.current = true
      }}
      onEnd={() => {
        dragging.current = false
      }}
    />
  )
}
