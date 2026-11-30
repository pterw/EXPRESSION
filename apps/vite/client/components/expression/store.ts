import { useSyncExternalStore } from "react"
import { CHAPTERS } from "./chapters"
import { CAPTURE_INIT, registerCaptureStore } from "./three/capture"

export type ViewMode = "a" | "b"
export type CameraKind = "init" | "chapter" | "reset" | "focus"

export interface XState {
  chapter: number
  playing: boolean
  guided: boolean
  views: ViewMode[]
  labels: boolean
  /** Cell chapter: show the cytoskeleton (microtubules + cortical actin microfilaments). Off by default. */
  cytoskeleton: boolean
  /** Guided journey camera unlocked by the user (orbit / zoom or the Follow toggle); reset per chapter. */
  cameraFree: boolean
  /** Structure type id (metadata lookup). */
  selected: string | null
  /** Specific instance of that type, e.g. "2" for the third mitochondrion; null for single structures. */
  selectedInstance: string | null
  hovered: string | null
  hoveredInstance: string | null
  cameraToken: number
  cameraKind: CameraKind
  /** True during the last moments of the between-chapter pause, while the stage fades out. */
  fading: boolean
  /**
   * Journey hand-over: the stage stays covered after a chapter change until the new chapter has
   * actually rendered a few frames (first-use shader compiles would otherwise freeze the canvas on
   * the previous chapter's last frame while the cover fades, reading as a stutter back).
   */
  entering: boolean
  reducedMotion: boolean
  /** True once the WebGL stage is rendering (false in the illustrated fallback). */
  live3d: boolean
}

const prefersReduced =
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

const LAST = CHAPTERS.length - 1
const initChapter =
  CAPTURE_INIT.chapter !== undefined ? Math.min(LAST, Math.max(0, CAPTURE_INIT.chapter)) : 0
const initViews = CHAPTERS.map((c, i): ViewMode => {
  if (i === initChapter && CAPTURE_INIT.view) return CAPTURE_INIT.view
  return c.id === "transcription" || c.id === "translation" ? "b" : "a"
})

let state: XState = {
  chapter: initChapter,
  playing: false,
  guided: false,
  // Reveal by default for the two molecular close-ups; a user's choice is kept on revisit.
  views: initViews,
  labels: CAPTURE_INIT.labels ?? true,
  cytoskeleton: CAPTURE_INIT.cytoskeleton ?? false,
  cameraFree: false,
  selected: null,
  selectedInstance: null,
  hovered: null,
  hoveredInstance: null,
  cameraToken: 0,
  cameraKind: "init",
  fading: false,
  entering: false,
  reducedMotion: prefersReduced,
  live3d: false,
}

// Single shared playhead for the current chapter (0–1). Not React state: read in rAF/useFrame.
let progress = CAPTURE_INIT.progress ?? 0
/**
 * Guided tour has no pause at chapter boundaries: the stage fades out over the last
 * FADE_OUT_SECONDS of a chapter, and the playhead carries its overflow into the next chapter.
 * Every chapter's terminal event completes before 1 − (FADE_OUT_SECONDS + 1 s) / duration, so the
 * concluding state is held in clear view before the fade (see message.ts / timeline.ts).
 */
export const FADE_OUT_SECONDS = 1.5

const listeners = new Set<() => void>()
const progressListeners = new Set<() => void>()

function set(patch: Partial<XState>) {
  state = { ...state, ...patch }
  listeners.forEach((l) => l())
}
function setProgress(p: number) {
  progress = Math.min(1, Math.max(0, p))
  progressListeners.forEach((l) => l())
}

export const store = {
  get: () => state,
  getProgress: () => progress,
  subscribe(l: () => void) {
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  },
  subscribeProgress(l: () => void) {
    progressListeners.add(l)
    return () => {
      progressListeners.delete(l)
    }
  },
}

function enterChapter(i: number, patch: Partial<XState>) {
  setProgress(0)
  set({
    chapter: i,
    selected: null,
    selectedInstance: null,
    hovered: null,
    hoveredInstance: null,
    cameraToken: state.cameraToken + 1,
    cameraKind: "chapter",
    cameraFree: false,
    fading: false,
    entering: false,
    ...patch,
  })
}

export const isSelected = (s: XState, id: string, instanceKey: string | null = null) =>
  s.selected === id && s.selectedInstance === instanceKey

export const actions = {
  startJourney() {
    enterChapter(0, { guided: true, playing: true })
  },
  goTo(i: number) {
    if (i < 0 || i > LAST || i === state.chapter) return
    enterChapter(i, { guided: false, playing: false })
  },
  prev() {
    actions.goTo(state.chapter - 1)
  },
  next() {
    actions.goTo(state.chapter + 1)
  },
  /** Play always runs the journey through to the final chapter; at the very end it restarts. */
  togglePlay() {
    if (state.playing) {
      set({ playing: false, fading: false })
      return
    }
    if (state.chapter === LAST && progress >= 1) {
      actions.startJourney()
      return
    }
    set({ playing: true, guided: true })
  },
  scrub(v: number) {
    setProgress(v)
    if (state.playing) set({ playing: false, fading: false })
  },
  /** User picked a structure during the tour (orbiting does not pause the journey). */
  interrupt() {
    if (state.guided && state.playing) set({ playing: false, fading: false })
  },
  setView(v: ViewMode) {
    const views = [...state.views]
    views[state.chapter] = v
    set({ views })
  },
  toggleLabels() {
    set({ labels: !state.labels })
  },
  setLabels(v: boolean) {
    if (state.labels !== v) set({ labels: v })
  },
  toggleCytoskeleton() {
    set({ cytoskeleton: !state.cytoskeleton })
  },
  setCytoskeleton(v: boolean) {
    if (state.cytoskeleton !== v) set({ cytoskeleton: v })
  },
  setCameraFree(v: boolean) {
    if (state.cameraFree !== v) set({ cameraFree: v })
  },
  endEntering() {
    if (state.entering) set({ entering: false })
  },
  /** Selection never changes progress or chapter. */
  select(id: string | null, instanceKey: string | null = null) {
    if (id) actions.interrupt()
    set({ selected: id, selectedInstance: id ? instanceKey : null })
  },
  /** Same specific instance toggles off; another instance of the same type moves the selection. */
  toggleSelect(id: string, instanceKey: string | null = null) {
    if (isSelected(state, id, instanceKey)) actions.select(null)
    else actions.select(id, instanceKey)
  },
  /** Type-level toggle used by the side catalog (resolves a representative instance). */
  toggleType(id: string, representativeKey: string | null) {
    if (state.selected === id) actions.select(null)
    else actions.select(id, representativeKey)
  },
  hover(id: string | null, instanceKey: string | null = null) {
    const inst = id ? instanceKey : null
    if (state.hovered !== id || state.hoveredInstance !== inst)
      set({ hovered: id, hoveredInstance: inst })
  },
  /** Explicit camera move toward the selected structure; unlocks guided follow until Reset or Follow toggle. */
  focusSelection() {
    if (!state.selected) return
    set({ cameraToken: state.cameraToken + 1, cameraKind: "focus", cameraFree: true })
  },
  resetCamera() {
    set({ cameraToken: state.cameraToken + 1, cameraKind: "reset", cameraFree: false })
  },
  setLive3d(v: boolean) {
    if (state.live3d !== v) set({ live3d: v })
  },
}

let running = false
export function startEngine() {
  if (running) return () => {}
  running = true
  let raf = 0
  let last = performance.now()

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick)
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000))
    last = now
    if (!state.playing) return
    const dur = CHAPTERS[state.chapter].duration
    const p = progress + dt / dur
    const continues = state.guided && state.chapter < LAST
    if (continues && (1 - p) * dur <= FADE_OUT_SECONDS && !state.fading) set({ fading: true })
    if (p >= 1) {
      if (continues) {
        const carry = (p - 1) * dur
        enterChapter(state.chapter + 1, { entering: true })
        setProgress(carry / CHAPTERS[state.chapter].duration)
      } else {
        setProgress(1)
        set({ playing: false, guided: false })
      }
    } else {
      setProgress(p)
    }
  }
  raf = requestAnimationFrame(tick)

  const onVisibility = () => {
    if (document.hidden && state.playing) set({ playing: false, fading: false })
    last = performance.now()
  }
  document.addEventListener("visibilitychange", onVisibility)

  const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)")
  const onMq = () => set({ reducedMotion: !!mq?.matches })
  mq?.addEventListener?.("change", onMq)

  return () => {
    running = false
    cancelAnimationFrame(raf)
    document.removeEventListener("visibilitychange", onVisibility)
    mq?.removeEventListener?.("change", onMq)
  }
}

export function useXState<T>(sel: (s: XState) => T): T {
  return useSyncExternalStore(
    store.subscribe,
    () => sel(state),
    () => sel(state)
  )
}

export function useProgress<T>(sel: (p: number) => T): T {
  return useSyncExternalStore(
    store.subscribeProgress,
    () => sel(progress),
    () => sel(progress)
  )
}

registerCaptureStore({
  getState: () => state,
  getProgress: () => progress,
  goTo: actions.goTo,
  scrub: actions.scrub,
  setView: actions.setView,
  setLabels: actions.setLabels,
  setCytoskeleton: actions.setCytoskeleton,
})
