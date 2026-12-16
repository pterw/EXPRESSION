import { useSyncExternalStore } from "react"

export const AO_TRANSLATION_CHAPTER = 4

export type LightingMode = "previous" | "studio"
export type SurfaceFinishLevel = "off" | "on" | "x3"
export type AOMode = "off" | "translation" | "global"
export type PaletteMode = "previous" | "task02"

export interface LookSettings {
  lighting: LightingMode
  legacyBaseline: boolean
  palette: PaletteMode
  finish: SurfaceFinishLevel
  scatter: boolean
  aoMode: AOMode
  aoSupported: boolean
  aoActive: boolean
  readonly roleMaterials: boolean
  readonly reviewToolsVisible: boolean
}

export type LookSettingsPatch = Partial<
  Omit<LookSettings, "legacyBaseline" | "aoSupported" | "roleMaterials" | "reviewToolsVisible">
>

export interface LookStore {
  get: () => LookSettings
  subscribe: (listener: () => void) => () => void
  set: (patch: LookSettingsPatch) => boolean
  markAOUnsupported: (reason: string) => boolean
}

function readInitialSearch(): string {
  try {
    return typeof window !== "undefined" ? window.location.search : ""
  } catch {
    return ""
  }
}

function parseAOMode(raw: string | null): AOMode {
  if (raw === "0" || raw === "off") return "off"
  if (raw === "1" || raw === "translation") return "translation"
  if (raw === "global") return "global"
  return "off"
}

/** Parse query-string look preview and baseline flags into initial LookSettings. */
export function parseLookSettings(search = "", dev = false): LookSettings {
  const q = new URLSearchParams(search)
  const legacyBaseline = q.get("xp-light") === "baseline"
  const env = q.get("xp-env")
  const lighting: LightingMode =
    env === "previous" || env === "studio" ? env : legacyBaseline ? "previous" : "studio"
  return {
    lighting,
    legacyBaseline,
    palette: q.get("xp-palette") === "previous" ? "previous" : "task02",
    finish: q.get("xp-finish") === "0" ? "off" : "on",
    scatter: q.get("xp-scatter") !== "0",
    aoMode: parseAOMode(q.get("xp-ao")),
    aoSupported: true,
    aoActive: false,
    roleMaterials: q.get("xp-mat") !== "baseline",
    reviewToolsVisible: dev || q.get("xp-review") === "1",
  }
}

/** Apply a partial settings update while enforcing lighting-baseline and AO invariants. */
export function applyLookPatch(state: LookSettings, patch: LookSettingsPatch): LookSettings {
  const lighting = patch.lighting ?? state.lighting
  // Any explicit lighting choice leaves the legacy baseline rig until reload.
  const legacyBaseline = patch.lighting !== undefined ? false : state.legacyBaseline
  const palette = patch.palette ?? state.palette
  const finish = patch.finish ?? state.finish
  const scatter = patch.scatter ?? state.scatter
  const aoMode: AOMode = !state.aoSupported ? "off" : (patch.aoMode ?? state.aoMode)
  const aoActive =
    state.aoSupported && aoMode !== "off" ? (patch.aoActive ?? state.aoActive) : false

  if (
    lighting === state.lighting &&
    legacyBaseline === state.legacyBaseline &&
    palette === state.palette &&
    finish === state.finish &&
    scatter === state.scatter &&
    aoMode === state.aoMode &&
    aoActive === state.aoActive
  ) {
    return state
  }

  return {
    ...state,
    lighting,
    legacyBaseline,
    palette,
    finish,
    scatter,
    aoMode,
    aoActive,
  }
}

/** Transition AO into the permanently unsupported fallback state. */
export function disableUnsupportedAO(state: LookSettings): LookSettings {
  if (!state.aoSupported && state.aoMode === "off" && !state.aoActive) return state
  return {
    ...state,
    aoSupported: false,
    aoMode: "off",
    aoActive: false,
  }
}

/** Report whether translation-scoped contact shading is eligible for this chapter/view. */
export function isAOEligible(chapter: number, view: "a" | "b"): boolean {
  return chapter === AO_TRANSLATION_CHAPTER && view !== "b"
}

/** Resolve active AO scope, returning "off" whenever WebGL2 AO is unsupported. */
export function effectiveAOMode(state: LookSettings): AOMode {
  return state.aoSupported ? state.aoMode : "off"
}

/** Report whether the AO post-processing composer should mount for the current look settings. */
export function shouldMountAO(state: LookSettings): boolean {
  return effectiveAOMode(state) !== "off"
}

/** Create an external store holding one immutable LookSettings snapshot. */
export function createLookStore(initial: LookSettings): LookStore {
  let state = initial
  const listeners = new Set<() => void>()

  const notify = () => {
    listeners.forEach((fn) => fn())
  }

  return {
    get: () => state,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set: (patch) => {
      const next = applyLookPatch(state, patch)
      if (next === state) return false
      state = next
      notify()
      return true
    },
    markAOUnsupported: (reason) => {
      const next = disableUnsupportedAO(state)
      if (next === state) return false
      console.warn(`[EXPRESSION] contact shading disabled: ${reason}`)
      state = next
      notify()
      return true
    },
  }
}

const DEV = Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV)
export const lookSettings = createLookStore(parseLookSettings(readInitialSearch(), DEV))

export function useLookSettings(): LookSettings
export function useLookSettings<T>(selector: (state: LookSettings) => T): T
export function useLookSettings<T = LookSettings>(
  selector?: (state: LookSettings) => T
): LookSettings | T {
  const getSnapshot = () => {
    const state = lookSettings.get()
    return selector ? selector(state) : state
  }
  return useSyncExternalStore(lookSettings.subscribe, getSnapshot, getSnapshot)
}
