import { useEffect } from "react"
import { Canvas, useThree } from "@react-three/fiber"
import { SceneDirector } from "./SceneDirector"
import { LabelProjector } from "./LabelProjector"
import { CellScene } from "./scenes/CellScene"
import { TranscriptionScene } from "./scenes/TranscriptionScene"
import { ProcessingScene } from "./scenes/ProcessingScene"
import { ExportScene } from "./scenes/ExportScene"
import { TranslationScene } from "./scenes/TranslationScene"

/** Caps render resolution from the measured stage pixel area (DOM stays crisp). */
function DprManager() {
  const size = useThree((s) => s.size)
  const setDpr = useThree((s) => s.setDpr)
  useEffect(() => {
    const device = window.devicePixelRatio || 1
    const area = Math.max(1, size.width * size.height)
    let d = size.width < 768 ? 1 : Math.min(device, 1.5)
    if (area * d * d > 3e6) d = Math.max(0.75, Math.sqrt(3e6 / area))
    setDpr(d)
  }, [size.width, size.height, setDpr])
  return null
}

function Lights() {
  return (
    <>
      <hemisphereLight args={["#cfe3ea", "#0a1218", 0.6]} />
      <directionalLight position={[6, 9, 7]} intensity={2.1} color="#fff3e2" />
      <directionalLight position={[-8, 2, -5]} intensity={0.8} color="#86b4d6" />
      <ambientLight intensity={0.12} />
    </>
  )
}

export default function StageCanvas({ onReady, onLost }: { onReady: () => void; onLost: () => void }) {
  return (
    <Canvas
      camera={{ fov: 36, near: 0.1, far: 200, position: [8, 5, 11] }}
      dpr={1}
      gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
      onCreated={({ gl }) => {
        gl.setClearColor(0x000000, 0)
        gl.domElement.addEventListener("webglcontextlost", (e) => {
          e.preventDefault()
          onLost()
        })
        onReady()
      }}
    >
      <fog attach="fog" args={["#080F16", 14, 40]} />
      <Lights />
      <DprManager />
      <SceneDirector />
      <LabelProjector />
      <CellScene />
      <TranscriptionScene />
      <ProcessingScene />
      <ExportScene />
      <TranslationScene />
    </Canvas>
  )
}
