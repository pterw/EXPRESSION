import { useSyncExternalStore } from "react"
import { CHAPTERS } from "./chapters"

export type ViewMode = "a" | "b"
export type CameraKind = "init" | "chapter" | "reset"

export interface XState {
  chapter: number
  playing: boolean
  guided: boolean
  views: ViewMode[]
  labels: boolean
  selected: string | null
  hovered: string | null
  cameraToken: number
  cameraKind: CameraKind
  reducedMotion: boolean
}

const prefersReduced =
  typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

let state: XState = {
  chapter: 0,
  playing: false,
  guided: false,
  views: CHAPTERS.map((): ViewMode => "a"),
  labels: true,
  selected: null,
  hovered: null,
  cameraToken: 0,
  cameraKind: "init",
  reducedMotion: prefersReduced,
}

// Single shared playhead for the current chapter (0–1). Not React state: read in rAF/useFrame.
let progress = 0
let dwell = 0
const DWELL_SECONDS = 1.4
const LAST = CHAPTERS.length - 1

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
  dwell = 0
  setProgress(0)
  set({
    chapter: i,
    selected: null,
    hovered: null,
    cameraToken: state.cameraToken + 1,
    cameraKind: "chapter",
    ...patch,
  })
}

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
  togglePlay() {
    if (state.playing) {
      set({ playing: false })
      return
    }
    const guidedContinues = state.guided && state.chapter < LAST
    if (progress >= 1 && !guidedContinues) {
      dwell = 0
      setProgress(0)
    }
    set({ playing: true })
  },
  scrub(v: number) {
    dwell = 0
    setProgress(v)
    if (state.playing) set({ playing: false })
  },
  /** User grabbed the scene / picked a structure during the guided tour. */
  interrupt() {
    if (state.guided && state.playing) set({ playing: false })
  },
  setView(v: ViewMode) {
    const views = [...state.views]
    views[state.chapter] = v
    set({ views })
  },
  toggleLabels() {
    set({ labels: !state.labels })
  },
  select(id: string | null) {
    if (id) actions.interrupt()
    set({ selected: id })
  },
  toggleSelect(id: string) {
    actions.select(state.selected === id ? null : id)
  },
  hover(id: string | null) {
    if (state.hovered !== id) set({ hovered: id })
  },
  resetCamera() {
    set({ cameraToken: state.cameraToken + 1, cameraKind: "reset" })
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
    if (dwell > 0) {
      dwell -= dt
      if (dwell <= 0) enterChapter(state.chapter + 1, {})
      return
    }
    const p = progress + dt / CHAPTERS[state.chapter].duration
    if (p >= 1) {
      setProgress(1)
      if (state.guided && state.chapter < LAST) dwell = DWELL_SECONDS
      else set({ playing: false, guided: false })
    } else {
      setProgress(p)
    }
  }
  raf = requestAnimationFrame(tick)

  const onVisibility = () => {
    if (document.hidden && state.playing) set({ playing: false })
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
    () => sel(state),
  )
}

export function useProgress<T>(sel: (p: number) => T): T {
  return useSyncExternalStore(
    store.subscribeProgress,
    () => sel(progress),
    () => sel(progress),
  )
}
