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
    const mode: LightingMode =
      env === "previous" || env === "studio" ? env : legacyBaseline ? "previous" : "studio"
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

/*
 * Review mode. While true, the About popover shows the review toggles (Palette (dev)) in every build,
 * including the preview URL. Set to false (and remove the comparison code) once all toggles and
 * lighting options are finalized.
 */
export const REVIEW_TOOLS = true

/*
 * DEV-ONLY palette comparison (About → Palette, remove after review).
 * "task02" = current palette (default); "previous" = the pre-Task-02 colours. ?xp-palette=previous
 * sets the initial value; the live control wins afterwards. Switching remounts the 3D scenes so every
 * memoized material and vertex-colour attribute is rebuilt from the swapped values.
 */
/*
 * Surface finish pilot (Task 03): About → Surface finish On/Off. Drives one shared 0/1 amplitude
 * uniform (three/surfaceFinish.ts), so switching never remounts scenes or compiles new programs.
 * Default On; ?xp-finish=0 starts Off; the live control wins afterwards.
 */
let finish = (() => {
  try {
    return !(
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("xp-finish") === "0"
    )
  } catch {
    return true
  }
})()
const finishListeners = new Set<() => void>()
export const getSurfaceFinishEnabled = (): boolean => finish
/** Review-only ×3 exaggeration (About → Surface finish → ×3), to confirm the effect is live. */
let exaggerated = false
export const getSurfaceFinishExaggerated = (): boolean => exaggerated
export function setSurfaceFinishExaggerated(on: boolean) {
  if (on === exaggerated && finish) return
  exaggerated = on
  finish = true
  finishListeners.forEach((l) => l())
}
export function setSurfaceFinishEnabled(on: boolean) {
  if (on === finish && !exaggerated) return
  finish = on
  exaggerated = false
  finishListeners.forEach((l) => l())
}
export function subscribeSurfaceFinishEnabled(listener: () => void): () => void {
  finishListeners.add(listener)
  return () => {
    finishListeners.delete(listener)
  }
}

/*
 * Soft scattering experiment (Task 05): About → Soft scattering Off/On. One shared 0/1 uniform
 * (three/softScatter.ts); default ON (approved); ?xp-scatter=0 starts Off for A/B; the live control wins.
 */
let scatter = (() => {
  try {
    return !(
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("xp-scatter") === "0"
    )
  } catch {
    return true
  }
})()
const scatterListeners = new Set<() => void>()
export const getSoftScatterEnabled = (): boolean => scatter
export function setSoftScatterEnabled(on: boolean) {
  if (on === scatter) return
  scatter = on
  scatterListeners.forEach((l) => l())
}
export function subscribeSoftScatterEnabled(listener: () => void): () => void {
  scatterListeners.add(listener)
  return () => {
    scatterListeners.delete(listener)
  }
}

/*
 * Contact shading experiment (Task 06): About → Contact shading Off/Translation/Global. Default GLOBAL
 * (approved); ?xp-ao=0 starts Off, ?xp-ao=1 starts Translation; the live control wins. "supported" turns false for the
 * session if the GTAO setup / render fails (the ordinary renderer is restored). "active" reports
 * whether AO is actually being applied this moment (eligible view + fully opaque frame).
 */
/**
 * "translation" = the guarded Task 06 scope (Translation Overview, opaque frames only).
 * "global"      = review-only: every chapter / view, no translucency pause (known artefacts accepted).
 */
export type AOMode = "off" | "translation" | "global"
let aoMode: AOMode = (() => {
  try {
    const v =
      typeof window !== "undefined"
        ? new URLSearchParams(window.location.search).get("xp-ao")
        : null
    return v === "0" || v === "off"
      ? "off"
      : v === "1" || v === "translation"
        ? "translation"
        : "global"
  } catch {
    return "global"
  }
})()
let aoSupported = true
let aoActive = false
const aoListeners = new Set<() => void>()
const emitAO = () => aoListeners.forEach((l) => l())
export const getAOEnabled = (): boolean => aoMode !== "off" && aoSupported
export const getAOMode = (): AOMode => (aoSupported ? aoMode : "off")
export function setAOMode(next: AOMode) {
  if (next === aoMode) return
  aoMode = next
  emitAO()
}
export const getAOSupported = (): boolean => aoSupported
export const getAOActive = (): boolean => aoActive
export function setAOEnabled(on: boolean) {
  setAOMode(on ? "translation" : "off")
}
export function setAOActive(on: boolean) {
  if (on === aoActive) return
  aoActive = on
  emitAO()
}
export function markAOUnsupported(reason: string) {
  console.warn(`[EXPRESSION] contact shading disabled: ${reason}`)
  aoSupported = false
  aoMode = "off"
  aoActive = false
  emitAO()
}
export function subscribeAOEnabled(listener: () => void): () => void {
  aoListeners.add(listener)
  return () => {
    aoListeners.delete(listener)
  }
}

export type PaletteMode = "previous" | "task02"
let palette: PaletteMode = (() => {
  try {
    return typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("xp-palette") === "previous"
      ? "previous"
      : "task02"
  } catch {
    return "task02"
  }
})()
const paletteListeners = new Set<() => void>()
export const getPaletteMode = (): PaletteMode => palette
export function setPaletteMode(next: PaletteMode) {
  if (next === palette) return
  palette = next
  paletteListeners.forEach((l) => l())
}
export function subscribePaletteMode(listener: () => void): () => void {
  paletteListeners.add(listener)
  return () => {
    paletteListeners.delete(listener)
  }
}
