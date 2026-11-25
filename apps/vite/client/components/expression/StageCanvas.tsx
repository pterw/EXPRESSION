import { useEffect, useRef } from "react"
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
import { useXState } from "./store"
import { RENDER_FLAGS, SCENE_LOOKS } from "./three/visuals"
import { AOComposer } from "./three/AOComposer"

/**
 * Soft pixel budget from the measured stage: d = min(device, cap, max(0.7, √(3M / area))).
 * The 0.7 floor means very large stages may exceed 3M pixels slightly; never above device DPR.
 */
function DprManager() {
  const size = useThree((s) => s.size)
  const setDpr = useThree((s) => s.setDpr)
  const viewportDpr = useThree((s) => s.viewport.dpr)
  useEffect(() => {
    const device = window.devicePixelRatio || 1
    const area = Math.max(1, size.width * size.height)
    const cap = size.width < 768 ? 1 : 1.5
    const d = Math.min(device, cap, Math.max(0.7, Math.sqrt(3e6 / area)))
    if (Math.abs(d - viewportDpr) > 0.01) setDpr(d)
  }, [size.width, size.height, setDpr, viewportDpr])
  return null
}

/** Locally generated soft environment for broad specular response (no network fetch). */
function LocalEnvironment() {
  const gl = useThree((s) => s.gl)
  const scene = useThree((s) => s.scene)
  useEffect(() => {
    let target: THREE.WebGLRenderTarget | null = null
    const pmrem = new THREE.PMREMGenerator(gl)
    const room = new RoomEnvironment()
    try {
      target = pmrem.fromScene(room, 0.04)
      scene.environment = target.texture
    } catch {
      scene.environment = null
    }
    ;(room as unknown as { dispose?: () => void }).dispose?.()
    pmrem.dispose()
    return () => {
      if (target && scene.environment === target.texture) scene.environment = null
      target?.dispose()
    }
  }, [gl, scene])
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
const SHAPE_BASELINE = { key: 1.5, fill: 0.5, rim: 1.9, hemi: 0.42, ambient: 0.35, env: 0.65, exposure: 1.04 }
const SHAPE_SCULPT = { key: 1.3, fill: 0.85, rim: 1.6, hemi: 0.42, ambient: 0.35, env: 0.85, exposure: 1.04 }
const SHAPE = RENDER_FLAGS.sculptLight ? SHAPE_SCULPT : SHAPE_BASELINE

/** One shared key / fill / rim / hemisphere rig; values switch per chapter look. */
function Rig() {
  const chapter = useXState((s) => s.chapter)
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
      key.current.color.set(L.keyColor)
      key.current.intensity = L.keyIntensity * SHAPE.key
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
  }, [chapter, gl, scene])


  return (
    <>
      <hemisphereLight ref={hemi} args={["#cfe3ea", "#1a2c33", 0.6]} />
      {/* Key: above, front-left. Fill: opposite front, weaker (~2.5:1). Rim: behind. */}
      <directionalLight ref={key} position={[-6, 9, 8]} intensity={2.8} color="#fff3e2" />
      <directionalLight ref={fill} position={[8, 1.5, 6]} intensity={0.8} color="#a9cfe0" />
      <directionalLight ref={rim} position={[3, 6, -10]} intensity={0.9} color="#d8ecf5" />
      <ambientLight ref={amb} intensity={0.06} />
    </>
  )
}

export default function StageCanvas({ onReady, onLost }: { onReady: () => void; onLost: () => void }) {
  const cleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => cleanup.current?.(), [])

  return (
    <Canvas
      camera={{ fov: 36, near: 0.1, far: 200, position: [8, 5, 11] }}
      dpr={1}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        // Single colour pipeline: sRGB inputs → linear working space → ACES → one sRGB output.
        gl.toneMapping = THREE.ACESFilmicToneMapping
        gl.outputColorSpace = THREE.SRGBColorSpace
        gl.setClearColor(0x000000, 0)
        // Needed for the translation Reveal cut (material clipping planes).
        gl.localClippingEnabled = true
        const el = gl.domElement
        const lost = (e: Event) => {
          e.preventDefault()
          onLost()
        }
        cleanup.current?.()
        el.addEventListener("webglcontextlost", lost)
        cleanup.current = () => el.removeEventListener("webglcontextlost", lost)
        onReady()
      }}
    >
      <fog attach="fog" args={["#C6DAD5", 14, 40]} />
      <LocalEnvironment />
      <Rig />
      <DprManager />
      <SceneDirector />
      <CellScene />
      <TranscriptionScene />
      <ProcessingScene />
      <ExportScene />
      <TranslationScene />
      <LabelProjector />
      {RENDER_FLAGS.ao && <AOComposer />}
    </Canvas>
  )
}
