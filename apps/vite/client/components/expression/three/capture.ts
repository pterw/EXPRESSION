// Opt-in deterministic capture harness (dev builds or ?xp-still=1 / ?xp-capture=1).
//
// Lets automated audits and local reviewers reproduce an exact (chapter, progress, view, labels,
// camera, rendering-mode) frame without waiting for CSS fades, camera tweens, AO easing or ambient
// motion. Zero effect during ordinary interactive browsing.
import type * as THREE from "three"
import {
  lookSettings,
  type AOMode,
  type LightingMode,
  type LookSettingsPatch,
  type PaletteMode,
  type SurfaceFinishLevel,
} from "./lookSettings"

export type V3Tuple = [number, number, number]

export interface CaptureInit {
  enabled: boolean
  still: boolean
  shadowProbe?: boolean
  chapter?: number
  progress?: number
  view?: "a" | "b"
  labels?: boolean
  cytoskeleton?: boolean
  camera?: V3Tuple
  target?: V3Tuple
}

function parseV3(raw: string | null): V3Tuple | undefined {
  if (!raw) return undefined
  const parts = raw.split(",").map(Number)
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return undefined
  return [parts[0], parts[1], parts[2]]
}

function readCaptureInit(): CaptureInit {
  const dev = !!(import.meta as { env?: { DEV?: boolean } }).env?.DEV
  try {
    const q = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null
    if (!q) return { enabled: dev, still: false }
    const still = q.get("xp-still") === "1"
    const shadowProbe = q.get("xp-shadow-probe") === "1"
    const chRaw = q.get("xp-ch")
    const ch = chRaw !== null && Number.isInteger(Number(chRaw)) ? Number(chRaw) : undefined
    const pRaw = q.get("xp-p")
    const p =
      pRaw !== null && Number.isFinite(Number(pRaw))
        ? Math.min(1, Math.max(0, Number(pRaw)))
        : undefined
    const vRaw = q.get("xp-view")
    const view = vRaw === "a" || vRaw === "b" ? vRaw : undefined
    const lRaw = q.get("xp-labels")
    const labels = lRaw === "0" ? false : lRaw === "1" ? true : undefined
    const cRaw = q.get("xp-cyto")
    const cytoskeleton = cRaw === "0" ? false : cRaw === "1" ? true : undefined
    const camera = parseV3(q.get("xp-cam"))
    const target = parseV3(q.get("xp-tgt"))
    const hasParam =
      still ||
      shadowProbe ||
      q.get("xp-capture") === "1" ||
      ch !== undefined ||
      p !== undefined ||
      view !== undefined ||
      labels !== undefined ||
      cytoskeleton !== undefined ||
      camera !== undefined ||
      target !== undefined
    return {
      enabled: dev || hasParam,
      still,
      shadowProbe,
      chapter: ch,
      progress: p,
      view,
      labels,
      cytoskeleton,
      camera,
      target,
    }
  } catch {
    return { enabled: dev, still: false }
  }
}

export const CAPTURE_INIT: CaptureInit = readCaptureInit()

let stillMode = CAPTURE_INIT.still
const stillListeners = new Set<() => void>()
export const isCaptureStill = (): boolean => stillMode
export function setCaptureStill(on: boolean) {
  if (on === stillMode) return
  stillMode = on
  stillListeners.forEach((l) => l())
}
export const subscribeCaptureStill = (listener: () => void): (() => void) => {
  stillListeners.add(listener)
  return () => {
    stillListeners.delete(listener)
  }
}

let shadowProbeMode = Boolean(CAPTURE_INIT.shadowProbe)
const shadowProbeListeners = new Set<() => void>()
export const isShadowProbe = (): boolean => shadowProbeMode
export function setShadowProbe(on: boolean) {
  if (on === shadowProbeMode) return
  shadowProbeMode = on
  shadowProbeListeners.forEach((l) => l())
}
export function subscribeShadowProbe(listener: () => void): () => void {
  shadowProbeListeners.add(listener)
  return () => {
    shadowProbeListeners.delete(listener)
  }
}

export interface CaptureCameraPose {
  position?: V3Tuple
  target?: V3Tuple
}

export interface CaptureCameraBridge {
  setPose: (pose: CaptureCameraPose | null) => void
  getPose: () => {
    position: V3Tuple
    target: V3Tuple
    fov: number
    viewOffset: Record<string, number | boolean> | null
  } | null
}

export interface CaptureRendererBridge {
  gl: THREE.WebGLRenderer
  scene: THREE.Scene
  camera: THREE.Camera
}

export interface CaptureStoreBridge {
  getState: () => {
    chapter: number
    views: ("a" | "b")[]
    labels: boolean
    cytoskeleton: boolean
    live3d: boolean
  }
  getProgress: () => number
  goTo: (chapter: number) => void
  scrub: (p: number) => void
  setView: (v: "a" | "b") => void
  setLabels: (v: boolean) => void
  setCytoskeleton: (v: boolean) => void
}

let cameraBridge: CaptureCameraBridge | null = null
let rendererBridge: CaptureRendererBridge | null = null
let storeBridge: CaptureStoreBridge | null = null
let aoMounted = false

export function registerAOMounted(mounted: boolean) {
  aoMounted = mounted
}

export function registerCaptureCamera(bridge: CaptureCameraBridge | null) {
  cameraBridge = bridge
  if (bridge && (CAPTURE_INIT.camera || CAPTURE_INIT.target)) {
    bridge.setPose({ position: CAPTURE_INIT.camera, target: CAPTURE_INIT.target })
  }
}

export function registerCaptureRenderer(bridge: CaptureRendererBridge | null) {
  rendererBridge = bridge
}

export function registerCaptureStore(bridge: CaptureStoreBridge) {
  storeBridge = bridge
  installWindowApi()
}

export interface CaptureRequest {
  chapter?: number
  progress?: number
  view?: "a" | "b"
  labels?: boolean
  cytoskeleton?: boolean
  still?: boolean
  shadowProbe?: boolean
  ao?: AOMode
  lighting?: LightingMode
  palette?: PaletteMode
  finish?: SurfaceFinishLevel | boolean
  scatter?: boolean
  camera?: V3Tuple | null
  target?: V3Tuple | null
}

function waitFrames(n = 3): Promise<void> {
  return new Promise((resolve) => {
    let rem = Math.max(1, n)
    const step = () => {
      if (--rem <= 0) resolve()
      else requestAnimationFrame(step)
    }
    requestAnimationFrame(step)
  })
}

async function sampleRenderStats(): Promise<{
  calls: number
  triangles: number
  programs: number
  geometries: number
  textures: number
} | null> {
  const rb = rendererBridge
  if (!rb) return null
  const { gl } = rb
  const prevAuto = gl.info.autoReset
  gl.info.autoReset = false
  gl.info.reset()
  await waitFrames(1)
  const out = {
    calls: gl.info.render.calls,
    triangles: gl.info.render.triangles,
    programs: gl.info.programs?.length ?? 0,
    geometries: gl.info.memory.geometries,
    textures: gl.info.memory.textures,
  }
  gl.info.autoReset = prevAuto
  return out
}

export interface ExpressionCaptureApi {
  setState: (req: CaptureRequest) => Promise<void>
  waitSettled: (frames?: number) => Promise<void>
  getMetrics: () => Promise<Record<string, unknown>>
  resetCameraOverride: () => void
}

let installed = false
function installWindowApi() {
  if (installed || !CAPTURE_INIT.enabled || typeof window === "undefined") return
  installed = true
  const api: ExpressionCaptureApi = {
    async setState(req) {
      if (req.still !== undefined) setCaptureStill(req.still)
      if (req.shadowProbe !== undefined) setShadowProbe(req.shadowProbe)
      const patch: LookSettingsPatch = {}
      if (req.lighting !== undefined) patch.lighting = req.lighting
      if (req.palette !== undefined) patch.palette = req.palette
      if (req.ao !== undefined) patch.aoMode = req.ao
      if (req.scatter !== undefined) patch.scatter = req.scatter
      if (req.finish !== undefined) {
        patch.finish = typeof req.finish === "boolean" ? (req.finish ? "on" : "off") : req.finish
      }
      if (Object.keys(patch).length > 0) lookSettings.set(patch)
      if (storeBridge) {
        if (req.chapter !== undefined) storeBridge.goTo(req.chapter)
        if (req.view !== undefined) storeBridge.setView(req.view)
        if (req.labels !== undefined) storeBridge.setLabels(req.labels)
        if (req.cytoskeleton !== undefined) storeBridge.setCytoskeleton(req.cytoskeleton)
        if (req.progress !== undefined) storeBridge.scrub(req.progress)
      }
      // Let React/SceneDirector layout effects settle before overriding camera pose.
      await waitFrames(2)
      if (req.camera === null && req.target === null) {
        cameraBridge?.setPose(null)
      } else if (req.camera !== undefined || req.target !== undefined) {
        cameraBridge?.setPose({
          position: req.camera ?? undefined,
          target: req.target ?? undefined,
        })
      }
      await waitFrames(3)
    },
    waitSettled: (frames = 3) => waitFrames(frames),
    async getMetrics() {
      const rb = rendererBridge
      const sb = storeBridge
      const st = sb?.getState()
      const look = lookSettings.get()
      const glInfo = await sampleRenderStats()
      return {
        still: stillMode,
        shadowProbe: shadowProbeMode,
        chapter: st?.chapter ?? null,
        progress: sb?.getProgress() ?? null,
        view: st ? st.views[st.chapter] : null,
        labels: st?.labels ?? null,
        cytoskeleton: st?.cytoskeleton ?? null,
        live3d: st?.live3d ?? null,
        rendering: {
          lighting: look.lighting,
          legacyBaseline: look.legacyBaseline,
          palette: look.palette,
          finish: look.finish,
          scatter: look.scatter,
          aoMode: look.aoMode,
          aoActive: look.aoActive,
          aoMounted,
        },
        camera: cameraBridge?.getPose() ?? null,
        shadows: rb
          ? {
              enabled: rb.gl.shadowMap.enabled,
              type: rb.gl.shadowMap.type,
              keyCastShadow:
                (rb.scene.getObjectByName("xp-key-light") as THREE.DirectionalLight | undefined)
                  ?.castShadow ?? false,
            }
          : null,
        canvas: rb
          ? {
              dpr: rb.gl.getPixelRatio(),
              drawingBuffer: [rb.gl.domElement.width, rb.gl.domElement.height],
              clientSize: [rb.gl.domElement.clientWidth, rb.gl.domElement.clientHeight],
            }
          : null,
        glInfo,
      }
    },
    resetCameraOverride() {
      cameraBridge?.setPose(null)
    },
  }
  ;(window as unknown as { __xpCapture?: ExpressionCaptureApi }).__xpCapture = api
}
