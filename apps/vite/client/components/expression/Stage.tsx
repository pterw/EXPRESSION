import { Component, lazy, Suspense, useEffect, useState, type KeyboardEvent, type ReactNode } from "react"
import { RotateCcw, Tag } from "lucide-react"
import { CHAPTERS, SWATCH, chapterLabels } from "./chapters"
import { labelElRef } from "./labels"
import { actions, useXState } from "./store"
import { IllustratedView } from "./IllustratedView"

const StageCanvas = lazy(() => import("./StageCanvas"))

function hasWebGL() {
  try {
    const c = document.createElement("canvas")
    return !!(c.getContext("webgl2") || c.getContext("webgl"))
  } catch {
    return false
  }
}

class CanvasBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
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

function StageLabels({ chapter }: { chapter: number }) {
  const selected = useXState((s) => s.selected)
  const labels = chapterLabels(CHAPTERS[chapter])
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden="true">
      {labels.map((l) => (
        <div key={l.id} ref={labelElRef(l.id)} className="xp-label pointer-events-none absolute left-0 top-0" data-on="false">
          <div className="flex -translate-x-1/2 -translate-y-full flex-col items-center">
            {l.hotspot ? (
              <button
                type="button"
                tabIndex={-1}
                data-selected={selected === l.id}
                onClick={() => {
                  const h = l.hotspot!
                  if (h.navigate !== undefined) actions.goTo(h.navigate)
                  else actions.toggleSelect(h.id)
                }}
                onMouseEnter={() => actions.hover(l.id)}
                onMouseLeave={() => actions.hover(null)}
                className="pointer-events-auto whitespace-nowrap rounded-md border border-border bg-background/90 px-ds-sm py-ds-xs font-label text-[13px] font-medium leading-tight text-foreground transition-colors duration-150 hover:border-primary data-[selected=true]:border-ring data-[selected=true]:bg-accent"
              >
                {l.text}
              </button>
            ) : (
              <span className="whitespace-nowrap rounded-md border border-border bg-background/90 px-ds-sm py-ds-xs font-label text-[13px] font-medium leading-tight text-[hsl(43.3_59.2%_79.8%)]">
                {l.text}
              </span>
            )}
            <span className="h-3 w-px bg-muted-foreground/70" />
            <span className="size-1.5 rounded-full bg-foreground" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function Stage() {
  const chapter = useXState((s) => s.chapter)
  const view = useXState((s) => s.views[s.chapter])
  const labelsOn = useXState((s) => s.labels)
  const [mode, setMode] = useState<"loading" | "ready" | "fallback">(() => (hasWebGL() ? "loading" : "fallback"))
  const ch = CHAPTERS[chapter]
  const live = mode !== "fallback"

  useEffect(() => {
    document.body.style.cursor = ""
  }, [chapter])

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === " " && e.target === e.currentTarget) {
      e.preventDefault()
      actions.togglePlay()
    }
  }

  return (
    <section
      className="xp-stage overflow-hidden rounded-lg border border-border bg-background focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      aria-label={`Model stage: ${ch.location}. Press Space to play or pause.`}
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_48%_46%,var(--accent)_0%,var(--card)_42%,var(--background)_88%)]" />

      {live && (
        <div className="absolute inset-0">
          <CanvasBoundary onError={() => setMode("fallback")}>
            <Suspense fallback={null}>
              <StageCanvas onReady={() => setMode("ready")} onLost={() => setMode("fallback")} />
            </Suspense>
          </CanvasBoundary>
        </div>
      )}
      {!live && <IllustratedView chapter={chapter} />}

      <div key={chapter} className="xp-fade pointer-events-none absolute inset-0 bg-background" />

      {mode === "ready" && <StageLabels chapter={chapter} />}
      {mode === "loading" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <p className="font-caption text-caption text-muted-foreground">Preparing the cell…</p>
        </div>
      )}

      {/* Top-left: location + compact legend */}
      <div className="pointer-events-none absolute left-ds-md top-ds-md flex max-w-[62%] flex-col gap-ds-xs">
        <p className="font-caption text-caption tracking-[0.08em] text-foreground">
          {ch.location.toUpperCase()} <span className="text-muted-foreground">/ {ch.stageView}</span>
        </p>
        <ul className="flex flex-wrap items-center gap-x-ds-md gap-y-ds-xs">
          <li className="font-caption text-caption text-muted-foreground">{ch.scale}</li>
          {ch.legend.map((item) => (
            <li key={item.label} className="flex items-center gap-ds-xs font-caption text-caption text-muted-foreground">
              <span className={`h-1.5 w-4 rounded-full ${SWATCH[item.kind]}`} aria-hidden />
              {item.label}
            </li>
          ))}
        </ul>
      </div>

      {/* Top-right: view + labels */}
      {live && (
        <div className="pointer-events-none absolute right-ds-md top-ds-md flex flex-wrap justify-end gap-ds-sm">
          {ch.views && (
            <div role="group" aria-label="View" className="pointer-events-auto flex rounded-lg border border-border bg-background/85 p-0.5">
              <button
                type="button"
                aria-pressed={view === "a"}
                onClick={() => actions.setView("a")}
                className="min-h-10 rounded-md px-ds-md font-label text-label font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-secondary aria-pressed:text-foreground"
              >
                {ch.views[0]}
              </button>
              <button
                type="button"
                aria-pressed={view === "b"}
                onClick={() => actions.setView("b")}
                className="min-h-10 rounded-md px-ds-md font-label text-label font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:bg-secondary aria-pressed:text-foreground"
              >
                {ch.views[1]}
              </button>
            </div>
          )}
          <button
            type="button"
            aria-pressed={labelsOn}
            onClick={actions.toggleLabels}
            className="pointer-events-auto flex min-h-10 items-center gap-ds-xs rounded-lg border border-border bg-background/85 px-ds-md font-label text-label font-medium text-muted-foreground transition-colors duration-150 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-pressed:border-muted-foreground aria-pressed:text-foreground"
          >
            <Tag className="size-4" aria-hidden />
            Labels
          </button>
        </div>
      )}

      {/* Bottom: hint + reset */}
      {live && (
        <>
          <p className="pointer-events-none absolute bottom-ds-md left-ds-md max-w-[60%] font-caption text-caption text-muted-foreground">
            Drag to orbit · Scroll or pinch to zoom
          </p>
          <button
            type="button"
            onClick={actions.resetCamera}
            className="absolute bottom-ds-md right-ds-md flex min-h-10 items-center gap-ds-xs rounded-lg border border-border bg-background/85 px-ds-md font-label text-label font-medium text-foreground transition-colors duration-150 hover:bg-secondary focus-visible:outline-2 focus-visible:outline-ring"
          >
            <RotateCcw className="size-4" aria-hidden />
            Reset view
          </button>
        </>
      )}
    </section>
  )
}
