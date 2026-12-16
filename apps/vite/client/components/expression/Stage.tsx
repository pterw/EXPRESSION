import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react"
import { Network, RotateCcw, Tag, Video } from "lucide-react"
import { CHAPTERS, chapterLabels } from "./chapters"
import { labelElRef, representative } from "./labels"
import { actions, store, useProgress, useXState } from "./store"
import { eventCaption } from "./sceneEvents"
import { IllustratedView } from "./IllustratedView"
import { SCENE_LOOKS, stageGradient, swatchVars } from "./three/visuals"
import { useLookSettings } from "./three/lookSettings"
import { isCaptureStill, subscribeCaptureStill } from "./three/capture"

const StageCanvas = lazy(() => import("./StageCanvas"))

/** Review aid: ?xp-fallback=1 forces the illustrated fallback view (to compare its palette). */
const forceFallback = () => {
  try {
    return new URLSearchParams(window.location.search).get("xp-fallback") === "1"
  } catch {
    return false
  }
}

function hasWebGL() {
  try {
    const c = document.createElement("canvas")
    return !!(c.getContext("webgl2") || c.getContext("webgl"))
  } catch {
    return false
  }
}

class CanvasBoundary extends Component<
  { onError: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onError()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

/** Instance the label currently points at: the selected / hovered one, else the representative. */
function labelInstance(id: string) {
  const s = store.get()
  if (s.selected === id) return s.selectedInstance
  if (s.hovered === id) return s.hoveredInstance
  return representative(id)
}

function StageLabels({ chapter }: { chapter: number }) {
  const selected = useXState((s) => s.selected)
  const labels = chapterLabels(CHAPTERS[chapter])
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {labels.map((l, index) => (
        <div
          key={l.id}
          ref={labelElRef(l.id)}
          data-index={index}
          className="xp-label pointer-events-none absolute left-0 top-0"
          data-on="false"
        >
          <div className="flex -translate-x-1/2 -translate-y-full flex-col items-center">
            {l.hotspot ? (
              <button
                type="button"
                tabIndex={-1}
                data-selected={selected === l.id}
                onClick={() => actions.toggleSelect(l.id, labelInstance(l.id))}
                onMouseEnter={() => actions.hover(l.id, labelInstance(l.id))}
                onMouseLeave={() => actions.hover(null)}
                className="pointer-events-auto whitespace-nowrap rounded-md border border-foreground/30 bg-background px-ds-sm py-ds-xs font-label text-[13px] font-medium leading-tight text-foreground shadow-lg transition-colors duration-150 hover:border-primary data-[selected=true]:border-primary data-[selected=true]:bg-accent"
              >
                {l.text}
              </button>
            ) : (
              <span className="whitespace-nowrap rounded-md border border-foreground/30 bg-background px-ds-sm py-ds-xs font-label text-[13px] font-medium leading-tight text-foreground shadow-lg">
                {l.text}
              </span>
            )}
            <span className="h-3 w-px bg-foreground shadow-[0_0_0_1px_var(--background)]" />
            <span className="size-2 rounded-full border border-background bg-primary" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** Scale-aware backdrop: contextual cell filaments for Ch0, quiet lab depth field for nm molecules. */
function CellBackdrop({ chapter }: { chapter: number }) {
  if (chapter === 0) {
    return (
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
        viewBox="0 0 1600 900"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
        data-backdrop="cellular"
      >
        <defs>
          <filter id="xp-cell-blur" x="-10%" y="-10%" width="120%" height="120%">
            <feGaussianBlur stdDeviation="16" />
          </filter>
        </defs>
        <g filter="url(#xp-cell-blur)" fill="none" strokeLinecap="round">
          <path
            d="M-80 180 C 220 60, 420 320, 720 200 S 1180 40, 1700 230"
            stroke="#6F98A6"
            strokeWidth="14"
          />
          <path
            d="M-60 470 C 260 380, 380 620, 700 540 S 1220 330, 1680 520"
            stroke="#6F98A6"
            strokeWidth="12"
          />
          <path
            d="M-100 760 C 200 660, 520 860, 860 760 S 1300 620, 1700 800"
            stroke="#5E8796"
            strokeWidth="16"
          />
          <path d="M120 -40 C 260 220, 80 520, 300 940" stroke="#7FA3A2" strokeWidth="8" />
          <path d="M1380 -40 C 1240 260, 1460 560, 1300 940" stroke="#7FA3A2" strokeWidth="8" />
          <g fill="#7E8AA6" stroke="none">
            <ellipse cx="300" cy="150" rx="38" ry="28" />
            <ellipse cx="720" cy="200" rx="34" ry="26" />
            <ellipse cx="1180" cy="110" rx="40" ry="30" />
            <ellipse cx="420" cy="520" rx="36" ry="27" />
            <ellipse cx="1240" cy="400" rx="38" ry="28" />
            <ellipse cx="600" cy="810" rx="40" ry="30" />
            <ellipse cx="1320" cy="700" rx="34" ry="26" />
          </g>
          <g fill="#8E98B0" stroke="none" opacity="0.6">
            <circle cx="960" cy="620" r="60" />
            <circle cx="180" cy="640" r="48" />
            <circle cx="1500" cy="260" r="54" />
          </g>
        </g>
      </svg>
    )
  }

  const compartment = chapter <= 2 ? "nucleus" : chapter === 3 ? "envelope" : "cytoplasm"
  const glowColor = chapter <= 2 ? "#74A8BE" : chapter === 3 ? "#7BA8B0" : "#6FA0A8"
  const bokehColor = chapter <= 2 ? "#8EB8CC" : chapter === 3 ? "#8AB5BD" : "#87B6AC"

  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full opacity-25"
      viewBox="0 0 1600 900"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      data-backdrop={compartment}
    >
      <defs>
        <radialGradient id="xp-mol-depth" cx="46%" cy="46%" r="58%">
          <stop offset="0%" stopColor={glowColor} stopOpacity="0.22" />
          <stop offset="65%" stopColor={glowColor} stopOpacity="0.06" />
          <stop offset="100%" stopColor={glowColor} stopOpacity="0" />
        </radialGradient>
        <filter id="xp-mol-bokeh" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="24" />
        </filter>
      </defs>
      <rect width="1600" height="900" fill="url(#xp-mol-depth)" />
      <g filter="url(#xp-mol-bokeh)" fill={bokehColor} opacity="0.32">
        <circle cx="260" cy="180" r="56" />
        <circle cx="1360" cy="240" r="68" />
        <circle cx="340" cy="730" r="48" />
        <circle cx="1290" cy="700" r="52" />
      </g>
      <g stroke={glowColor} strokeOpacity="0.09" strokeWidth="1" fill="none">
        <line x1="0" y1="225" x2="1600" y2="225" />
        <line x1="0" y1="450" x2="1600" y2="450" />
        <line x1="0" y1="675" x2="1600" y2="675" />
        <line x1="400" y1="0" x2="400" y2="900" />
        <line x1="800" y1="0" x2="800" y2="900" />
        <line x1="1200" y1="0" x2="1200" y2="900" />
      </g>
    </svg>
  )
}

function EventCaption({ chapter }: { chapter: number }) {
  const caption = useProgress((p) => eventCaption(chapter, p))
  return (
    <p className="w-fit max-w-[min(100%,68ch)] rounded-md border border-border border-l-[3px] border-l-primary bg-background/95 px-ds-md py-ds-sm font-body text-[length:clamp(0.875rem,0.83rem+0.2vw,1rem)] font-medium leading-[1.45] text-pretty text-foreground shadow-md">
      {caption}
    </p>
  )
}

export function Stage() {
  const chapter = useXState((s) => s.chapter)
  const view = useXState((s) => s.views[s.chapter])
  const labelsOn = useXState((s) => s.labels)
  const cytoOn = useXState((s) => s.cytoskeleton)
  const journey = useXState((s) => s.guided && s.playing)
  const following = useXState((s) => !s.cameraFree)
  const exiting = useXState((s) => (s.fading && s.playing) || (s.entering && s.live3d))
  // Fade-out paints the NEXT chapter's look; the post-cut hold paints the (new) current one.
  const fadingOut = useXState((s) => s.fading && s.playing)
  const [mode, setMode] = useState<"loading" | "ready" | "fallback">(() =>
    hasWebGL() && !forceFallback() ? "loading" : "fallback"
  )
  const ch = CHAPTERS[chapter]
  const look = SCENE_LOOKS[chapter]
  // The exit fade paints the NEXT chapter's exact stage background, so the cut is invisible.
  const nextLook = SCENE_LOOKS[Math.min(chapter + 1, SCENE_LOOKS.length - 1)]
  const live = mode !== "fallback"
  // DEV-ONLY palette comparison: re-render legend swatches and the fallback view on switch.
  const palette = useLookSettings((s) => s.palette)
  const still = useSyncExternalStore(subscribeCaptureStill, isCaptureStill, isCaptureStill)

  useEffect(() => {
    document.body.style.cursor = ""
  }, [chapter])
  useEffect(() => {
    actions.setLive3d(mode === "ready")
    return () => {
      document.body.style.cursor = ""
    }
  }, [mode])

  useEffect(() => {
    const isTextEntry = (el: HTMLElement | null): boolean => {
      if (!el) return false
      if (el.isContentEditable) return true
      if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true
      if (el.tagName === "INPUT") {
        const type = (el as HTMLInputElement).type.toLowerCase()
        return type !== "range" && type !== "button"
      }
      return false
    }
    const onGlobalKey = (e: globalThis.KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (isTextEntry(target)) return
      if (e.key === "Escape") {
        if (store.get().selected) {
          e.preventDefault()
          actions.select(null)
        }
      } else if (e.key === "r" || e.key === "R") {
        if (store.get().live3d) {
          e.preventDefault()
          actions.resetCamera()
        }
      } else if (e.key === "[") {
        e.preventDefault()
        actions.prev()
      } else if (e.key === "]") {
        e.preventDefault()
        actions.next()
      }
    }
    window.addEventListener("keydown", onGlobalKey)
    return () => window.removeEventListener("keydown", onGlobalKey)
  }, [])

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === " " && e.target === e.currentTarget) {
      e.preventDefault()
      actions.togglePlay()
    }
  }

  return (
    <section
      className="xp-stage overflow-hidden rounded-xl border border-border bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      style={swatchVars(palette)}
      data-still={still ? "true" : undefined}
      aria-label={`Model stage: ${ch.location}. Press Space to play or pause.`}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      {/* Optical stage background: independent of the UI palette, crossfades per chapter */}
      <div
        className="xp-optic pointer-events-none absolute inset-0"
        style={{ backgroundImage: stageGradient(look) }}
      />
      <CellBackdrop chapter={chapter} />
      <div className="xp-vignette pointer-events-none absolute inset-0" />

      {live && (
        <div className="xp-canvas absolute inset-0" data-ready={mode === "ready"}>
          <CanvasBoundary onError={() => setMode("fallback")}>
            <Suspense fallback={null}>
              <StageCanvas onReady={() => setMode("ready")} onLost={() => setMode("fallback")} />
            </Suspense>
          </CanvasBoundary>
        </div>
      )}
      {!live && <IllustratedView chapter={chapter} />}

      <div
        key={chapter}
        className="xp-fade pointer-events-none absolute inset-0"
        style={{ backgroundImage: stageGradient(look) }}
      />
      {/* Journey crossfade: the stage dims out before the next chapter fades in. */}
      <div
        className="xp-exit pointer-events-none absolute inset-0"
        data-on={exiting}
        style={{ backgroundImage: stageGradient(fadingOut ? nextLook : look) }}
      />

      {mode === "ready" && <StageLabels chapter={chapter} />}
      {mode === "loading" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <p
            role="status"
            className="flex items-baseline rounded-lg border border-border bg-background px-ds-lg py-ds-md font-label text-label font-medium text-foreground shadow-md"
          >
            Loading the cell
            <span className="xp-dots font-caption" aria-hidden="true">
              ...
            </span>
          </p>
        </div>
      )}

      {/* Top chrome: location + legend (left), view + labels (right). Measured as a reserved band. */}
      <div
        className="pointer-events-none absolute inset-x-ds-xs top-ds-xs flex flex-wrap items-start justify-between gap-ds-xs sm:inset-x-ds-md sm:top-ds-md sm:gap-ds-sm"
        data-reserve="top"
      >
        <div className="flex min-w-0 max-w-full flex-col gap-0.5 rounded-lg border border-border/60 bg-background/90 px-ds-xs py-1 sm:gap-ds-xs sm:px-ds-sm sm:py-ds-xs">
          <p className="font-caption text-[11px] leading-tight tracking-[0.08em] text-foreground sm:text-caption">
            {ch.location.toUpperCase()}{" "}
            {!live && <span className="text-primary">· Illustrated view </span>}
            <span className="text-muted-foreground">
              / {ch.stageViews && live ? ch.stageViews[view === "b" ? 1 : 0] : ch.stageView}
            </span>
          </p>
          <ul className="flex flex-wrap items-center gap-x-ds-xs gap-y-0.5 sm:gap-x-ds-md sm:gap-y-ds-xs">
            <li className="xp-scale font-caption text-caption text-muted-foreground">{ch.scale}</li>
            {ch.legend.map((item, index) => (
              <li
                key={item.label}
                data-index={index}
                className="flex items-center gap-1 font-body text-xs font-medium text-foreground sm:gap-ds-xs sm:text-sm"
              >
                <span
                  className="xp-swatch h-2 w-3 rounded-full sm:w-4"
                  data-kind={item.kind}
                  aria-hidden
                />
                {item.label}
              </li>
            ))}
          </ul>
        </div>

        {live && (
          <div className="ml-auto flex flex-wrap justify-end gap-ds-xs sm:gap-ds-sm">
            {ch.views && (
              <div
                role="group"
                aria-label="View"
                className="pointer-events-auto flex rounded-lg border border-border bg-background p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={view === "a"}
                  onClick={() => actions.setView("a")}
                  className="min-h-9 rounded-md px-ds-xs font-label text-xs font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-secondary aria-pressed:text-foreground aria-pressed:shadow-[inset_0_-2px_0_var(--primary)] sm:min-h-10 sm:px-ds-md sm:text-label"
                >
                  {ch.views[0]}
                </button>
                <button
                  type="button"
                  aria-pressed={view === "b"}
                  onClick={() => actions.setView("b")}
                  className="min-h-9 rounded-md px-ds-xs font-label text-xs font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-secondary aria-pressed:text-foreground aria-pressed:shadow-[inset_0_-2px_0_var(--primary)] sm:min-h-10 sm:px-ds-md sm:text-label"
                >
                  {ch.views[1]}
                </button>
              </div>
            )}
            {ch.id === "cell" && (
              <button
                type="button"
                aria-pressed={cytoOn}
                onClick={actions.toggleCytoskeleton}
                aria-label="Cytoskeleton"
                className="pointer-events-auto flex min-h-9 min-w-9 items-center justify-center gap-ds-xs rounded-lg border border-border bg-background px-ds-xs font-label text-label font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-muted-foreground aria-pressed:text-foreground sm:min-h-10 sm:min-w-10 sm:px-ds-md"
              >
                <Network className="size-4" aria-hidden />
                <span className="max-sm:sr-only">Cytoskeleton</span>
              </button>
            )}
            {journey && (
              <button
                type="button"
                aria-pressed={following}
                onClick={() => actions.setCameraFree(following)}
                title={
                  following
                    ? "The camera follows the message. Click, or drag the model, to explore freely."
                    : "Click to let the camera follow the message again."
                }
                aria-label="Follow"
                className="pointer-events-auto flex min-h-9 min-w-9 items-center justify-center gap-ds-xs rounded-lg border border-border bg-background px-ds-xs font-label text-label font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-muted-foreground aria-pressed:text-foreground sm:min-h-10 sm:min-w-10 sm:px-ds-md"
              >
                <Video className="size-4" aria-hidden />
                <span className="max-sm:sr-only">Follow</span>
              </button>
            )}
            <button
              type="button"
              aria-pressed={labelsOn}
              onClick={actions.toggleLabels}
              aria-label="Labels"
              className="pointer-events-auto flex min-h-9 min-w-9 items-center justify-center gap-ds-xs rounded-lg border border-border bg-background px-ds-xs font-label text-label font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-muted-foreground aria-pressed:text-foreground sm:min-h-10 sm:min-w-10 sm:px-ds-md"
            >
              <Tag className="size-4" aria-hidden />
              <span className="max-sm:sr-only">Labels</span>
            </button>
          </div>
        )}
      </div>

      {/* Bottom chrome: event caption (left), hint + reset (right). */}
      <div
        className="pointer-events-none absolute inset-x-ds-xs bottom-ds-xs flex flex-wrap items-end justify-between gap-ds-xs sm:inset-x-ds-md sm:bottom-ds-md sm:gap-ds-sm"
        data-reserve="bottom"
      >
        <div className="min-w-0 flex-1 basis-52 sm:basis-64">
          <EventCaption chapter={chapter} />
        </div>
        {live && (
          <div className="ml-auto flex shrink-0 items-center gap-ds-sm">
            <p className="hidden whitespace-nowrap rounded-md bg-background/80 px-ds-sm py-ds-xs font-body text-sm text-muted-foreground xl:block">
              Drag to orbit · Scroll or pinch to zoom
            </p>
            <button
              type="button"
              onClick={actions.resetCamera}
              aria-label="Reset view"
              className="pointer-events-auto flex min-h-9 min-w-9 items-center justify-center gap-ds-xs rounded-lg border border-border bg-background px-ds-xs font-label text-label font-medium text-foreground transition-colors duration-150 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring sm:min-h-10 sm:min-w-10 sm:px-ds-md"
            >
              <RotateCcw className="size-4" aria-hidden />
              <span className="max-sm:sr-only">Reset view</span>
            </button>
          </div>
        )}
      </div>
    </section>
  )
}
