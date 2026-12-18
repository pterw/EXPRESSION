import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Canvas, useThree } from "@react-three/fiber"
import * as THREE from "three"
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js"
import { SceneDirector } from "./SceneDirector"
import { LabelProjector } from "./LabelProjector"
import { CellScene } from "./scenes/CellScene"
import { TranscriptionScene } from "./scenes/TranscriptionScene"
import { ProcessingScene } from "./scenes/ProcessingScene"
import { ExportScene } from "./scenes/ExportScene"
import { TranslationScene } from "./scenes/TranslationScene"
import { actions, store, useXState } from "./store"
import {
  resolveKeyCastShadow,
  SCENE_LOOKS,
  SHAPE_BASELINE,
  SHAPE_PREVIOUS,
  SHAPE_STUDIO,
} from "./three/visuals"
import { createStudioEnvironment } from "./three/studioEnvironment"
import { publishScatterKey } from "./three/softScatter"
import { shouldMountAO, useLookSettings, type LightingMode } from "./three/lookSettings"
import { AOComposer } from "./three/AOComposer"
import {
  CAPTURE_INIT,
  isShadowProbe,
  registerCaptureRenderer,
  subscribeShadowProbe,
} from "./three/capture"

function CaptureBridge() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const camera = useThree((s) => s.camera)
  useEffect(() => {
    if (!CAPTURE_INIT.enabled) return
    registerCaptureRenderer({ gl, scene, camera })
    return () => registerCaptureRenderer(null)
  }, [gl, scene, camera])
  return null
}

/**
 * Soft pixel budget from the measured stage: d = min(device, cap, max(0.7, √(3M / area))).
 * Owns renderer DPR cleanly (Canvas does not pass a conflicting controlled `dpr` prop) and
 * listens for devicePixelRatio changes (monitor moves, zoom, or mobile DPR emulation).
 */
function DprManager() {
  const size = useThree((s) => s.size)
  const setDpr = useThree((s) => s.setDpr)
  const viewportDpr = useThree((s) => s.viewport.dpr)
  const [deviceDpr, setDeviceDpr] = useState(() =>
    typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1
  )

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return
    const mq = window.matchMedia(`(resolution: ${deviceDpr}dppx)`)
    const onChange = () => setDeviceDpr(window.devicePixelRatio || 1)
    mq.addEventListener?.("change", onChange)
    return () => mq.removeEventListener?.("change", onChange)
  }, [deviceDpr])

  useEffect(() => {
    const area = Math.max(1, size.width * size.height)
    const cap = 1.5
    const d = Math.min(deviceDpr, cap, Math.max(0.7, Math.sqrt(3e6 / area)))
    if (Math.abs(d - viewportDpr) > 0.01) setDpr(d)
  }, [size.width, size.height, deviceDpr, setDpr, viewportDpr])
  return null
}

/**
 * Locally generated environment for image-based lighting (no network fetch). Two PMREM sources:
 * "studio" (authored panels, default) and "previous" (the stock RoomEnvironment, accepted cad4500 look).
 * Each is baked at most once per canvas mount (studio on mount, previous lazily on first compare) and
 * only `scene.environment` is swapped, so scenes, camera and playback are untouched.
 * Fallback: studio capture error → RoomEnvironment → no environment (direct rig only).
 */
function LocalEnvironment() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const mode = useLookSettings((s) => s.lighting)
  const cache = useRef<{
    pmrem: THREE.PMREMGenerator | null
    targets: Partial<Record<LightingMode, THREE.WebGLRenderTarget | null>>
  }>({
    pmrem: null,
    targets: {},
  })

  // Ownership: every baked target and the generator are disposed on unmount / renderer change.
  useEffect(() => {
    const c = cache.current
    return () => {
      const owned = Object.values(c.targets)
      if (owned.some((t) => t && scene.environment === t.texture)) scene.environment = null
      owned.forEach((t) => t?.dispose())
      c.targets = {}
      c.pmrem?.dispose()
      c.pmrem = null
    }
  }, [gl, scene])

  useEffect(() => {
    const c = cache.current
    const bake = (kind: LightingMode): THREE.WebGLRenderTarget | null => {
      if (kind in c.targets) return c.targets[kind] ?? null
      let rt: THREE.WebGLRenderTarget | null = null
      try {
        if (!c.pmrem) c.pmrem = new THREE.PMREMGenerator(gl)
        if (kind === "studio") {
          const src = createStudioEnvironment()
          try {
            rt = c.pmrem.fromScene(src.scene, 0.04)
          } finally {
            src.dispose()
          }
        } else {
          const room = new RoomEnvironment()
          try {
            rt = c.pmrem.fromScene(room, 0.04)
          } finally {
            ;(room as unknown as { dispose?: () => void }).dispose?.()
          }
        }
      } catch {
        rt?.dispose()
        rt = null
      }
      c.targets[kind] = rt
      return rt
    }
    const rt = bake(mode) ?? (mode === "studio" ? bake("previous") : null)
    scene.environment = rt ? rt.texture : null
  }, [mode, gl, scene])
  return null
}

/**
 * Light multipliers applied on top of each chapter look.
 * BASELINE (previous pass, kept for ?xp-light=baseline A/B): key 1.5 / fill 0.5 gave a configured
 * key:fill of ~7:1 in the cell (3.0 / 0.425) and ~8.4:1 in transcription, so shadow sides went flat and
 * dark while lit sides blew towards white on the glossier materials.
 * SCULPT (default): key down, fill and environment up, rim slightly softer → configured key:fill ~3.6:1
 * (cell 2.6 / 0.72) and ~4.3:1 (transcription), with the soft PMREM room carrying the turn of form.
 * These are intensity settings, not measured irradiance. Exposure is unchanged.
 */
// Values live in three/visuals.ts: SHAPE_BASELINE (legacy URL), SHAPE_PREVIOUS (cad4500 snapshot,
// formerly SHAPE_SCULPT) and SHAPE_STUDIO (candidate under review).
/** One shared key / fill / rim / hemisphere rig; values switch per chapter look and lighting mode. */
function Rig({ shadowProbe = false }: { shadowProbe?: boolean }) {
  const chapter = useXState((s) => s.chapter)
  const viewportDpr = useThree((s) => s.viewport.dpr)
  const look = useLookSettings((s) => s.lighting + (s.legacyBaseline ? ":legacy" : ""))
  const SHAPE = look.startsWith("studio")
    ? SHAPE_STUDIO
    : look.endsWith(":legacy")
      ? SHAPE_BASELINE
      : SHAPE_PREVIOUS
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  const key = useRef<THREE.DirectionalLight>(null)
  const fill = useRef<THREE.DirectionalLight>(null)
  const rim = useRef<THREE.DirectionalLight>(null)
  const hemi = useRef<THREE.HemisphereLight>(null)
  const amb = useRef<THREE.AmbientLight>(null)

  useEffect(() => {
    const L = SCENE_LOOKS[chapter]
    if (key.current) {
      key.current.castShadow = resolveKeyCastShadow(chapter, shadowProbe)
      key.current.color.set(L.keyColor)
      key.current.intensity = L.keyIntensity * SHAPE.key
      const halfExtent = chapter === 0 ? 7.5 : 5.5
      const mapSize = viewportDpr < 1 ? 512 : 1024
      const shadow = key.current.shadow
      shadow.camera.left = -halfExtent
      shadow.camera.right = halfExtent
      shadow.camera.top = halfExtent
      shadow.camera.bottom = -halfExtent
      shadow.camera.near = 1
      shadow.camera.far = chapter === 0 ? 32 : 26
      shadow.camera.updateProjectionMatrix()
      shadow.bias = -0.0005
      shadow.normalBias = 0.03
      if (shadow.mapSize.x !== mapSize || shadow.mapSize.y !== mapSize) {
        shadow.mapSize.set(mapSize, mapSize)
        if (shadow.map) {
          shadow.map.dispose()
          shadow.map = null
        }
      }
      // Soft scattering reads the same authored key (no duplicate light).
      const kp = key.current.position
      publishScatterKey(key.current.color, key.current.intensity, [kp.x, kp.y, kp.z])
    }
    if (fill.current) {
      fill.current.color.set(L.fillColor)
      fill.current.intensity = L.fillIntensity * SHAPE.fill
    }
    if (rim.current) {
      rim.current.color.set(L.rimColor)
      rim.current.intensity = L.rimIntensity * SHAPE.rim
    }
    if (hemi.current) {
      hemi.current.color.set(L.skyColor)
      hemi.current.groundColor.set(L.groundColor)
      hemi.current.intensity = L.hemisphereIntensity * SHAPE.hemi
    }
    if (amb.current) amb.current.intensity = L.ambientIntensity * SHAPE.ambient
    gl.toneMappingExposure = L.exposure * SHAPE.exposure
    const fog = scene.fog as THREE.Fog | null
    fog?.color.set(L.fogColor)
    scene.environmentIntensity = L.envIntensity * SHAPE.env
  }, [chapter, gl, scene, SHAPE, viewportDpr, shadowProbe])

  return (
    <>
      <hemisphereLight ref={hemi} args={["#cfe3ea", "#1a2c33", 0.6]} />
      {/* Key: above, front-left. Fill: opposite front, weaker (~2.5:1). Rim: behind. */}
      <directionalLight
        ref={key}
        name="xp-key-light"
        castShadow={resolveKeyCastShadow(chapter, shadowProbe)}
        position={[-6, 9, 8]}
        intensity={2.8}
        color="#fff3e2"
      />
      <directionalLight ref={fill} position={[8, 1.5, 6]} intensity={0.8} color="#a9cfe0" />
      <directionalLight ref={rim} position={[3, 6, -10]} intensity={0.9} color="#d8ecf5" />
      <ambientLight ref={amb} intensity={0.06} />
    </>
  )
}

/** Isolated WP1 shadow-map probe (active only under opt-in ?xp-shadow-probe=1 / capture API). */
function ShadowProbe() {
  return (
    <group name="xp-shadow-probe">
      <mesh castShadow position={[0, 1.35, 0]}>
        <sphereGeometry args={[0.85, 36, 24]} />
        <meshPhysicalMaterial color="#8AA8B8" roughness={0.42} metalness={0.05} />
      </mesh>
      <mesh receiveShadow position={[0, -0.4, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[8, 8]} />
        <meshPhysicalMaterial color="#DDE6EA" roughness={0.9} metalness={0} />
      </mesh>
    </group>
  )
}

export default function StageCanvas({
  onReady,
  onLost,
}: {
  onReady: () => void
  onLost: () => void
}) {
  const cleanup = useRef<(() => void) | null>(null)
  const pointerDown = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => () => cleanup.current?.(), [])
  // DEV-ONLY palette comparison: remount the scene subtree (not the camera / director / labels) so every
  // memoized material and vertex-colour attribute is rebuilt from the swapped palette.
  const palette = useLookSettings((s) => s.palette)
  const ao = useLookSettings(shouldMountAO)
  const shadowProbe = useSyncExternalStore(subscribeShadowProbe, isShadowProbe, isShadowProbe)
  // Lazy-mount each chapter on first visit so initial boot builds only the active scene's geometry.
  const chapter = useXState((s) => s.chapter)
  const [visited, setVisited] = useState<number>(() => 1 << chapter)
  useEffect(() => {
    setVisited((mask) => mask | (1 << chapter))
  }, [chapter])
  const mounted = (idx: number) => ((visited | (1 << chapter)) & (1 << idx)) !== 0

  return (
    <Canvas
      camera={{ fov: 36, near: 0.1, far: 200, position: [8, 5, 11] }}
      dpr={[0.7, 1.5]}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      onPointerMissed={(e) => {
        if (!store.get().selected) return
        const down = pointerDown.current
        if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return
        actions.select(null)
      }}
      onCreated={({ gl }) => {
        // Single colour pipeline: sRGB inputs → linear working space → ACES → one sRGB output.
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.outputColorSpace = THREE.SRGBColorSpace
        gl.setClearColor(0x000000, 0)
        // Needed for the translation Reveal cut (material clipping planes).
        gl.localClippingEnabled = true
        gl.shadowMap.enabled = true
        gl.shadowMap.type = THREE.PCFShadowMap
        const el = gl.domElement
        const lost = (e: Event) => {
          e.preventDefault()
          onLost()
        }
        const onDown = (e: PointerEvent) => {
          pointerDown.current = { x: e.clientX, y: e.clientY }
        }
        cleanup.current?.()
        el.addEventListener("webglcontextlost", lost)
        el.addEventListener("pointerdown", onDown)
        cleanup.current = () => {
          el.removeEventListener("webglcontextlost", lost)
          el.removeEventListener("pointerdown", onDown)
        }
        onReady()
      }}
    >
      <fog attach="fog" args={["#C6DAD5", 14, 40]} />
      <LocalEnvironment />
      <Rig shadowProbe={shadowProbe} />
      <DprManager />
      <CaptureBridge />
      <SceneDirector />
      <group key={palette} visible={!shadowProbe}>
        {mounted(0) && <CellScene />}
        {mounted(1) && <TranscriptionScene />}
        {mounted(2) && <ProcessingScene />}
        {mounted(3) && <ExportScene />}
        {mounted(4) && <TranslationScene />}
      </group>
      {shadowProbe && <ShadowProbe />}
      <LabelProjector />
      {/* Task 06 contact shading: mounted only while About → Contact shading is On (no canvas remount). */}
      {ao && <AOComposer />}
    </Canvas>
  )
}
