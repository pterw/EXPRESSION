// Temporary lighting comparison for preview review (no Three.js import; read with useSyncExternalStore).
//
// "studio"   authored environment + art-directed rig multipliers (default under review).
// "previous" the accepted cad4500 look: RoomEnvironment PMREM + SHAPE_SCULPT multipliers.
//
// Precedence: URL flags set the initial mode only (?xp-env=previous|studio; the older
// ?xp-light=baseline also starts on "previous", with the legacy baseline multipliers). Once the
// About → Lighting control is used, the live choice wins and the legacy URL baseline is dropped.
export type LightingMode = "previous" | "studio"

function readInitial(): { mode: LightingMode; legacyBaseline: boolean } {
  try {
    const q = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null
    const legacyBaseline = q?.get("xp-light") === "baseline"
    const env = q?.get("xp-env")
    const mode: LightingMode = env === "previous" || env === "studio" ? env : legacyBaseline ? "previous" : "studio"
    return { mode, legacyBaseline }
  } catch {
    return { mode: "studio", legacyBaseline: false }
  }
}

const initial = readInitial()
let mode: LightingMode = initial.mode
let interacted = false
const listeners = new Set<() => void>()

export const getLightingMode = (): LightingMode => mode
/** True only while the legacy ?xp-light=baseline flag is in force (before any live interaction). */
export const isLegacyBaseline = (): boolean => initial.legacyBaseline && !interacted
export function setLightingMode(next: LightingMode) {
  interacted = true
  if (next === mode) {
    listeners.forEach((l) => l())
    return
  }
  mode = next
  listeners.forEach((l) => l())
}
export function subscribeLightingMode(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
