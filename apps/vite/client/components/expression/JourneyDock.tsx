import { useEffect, useRef } from "react"
import { ChevronLeft, ChevronRight, Pause, Play, Route } from "lucide-react"
import { CHAPTERS } from "./chapters"
import { actions, store, useXState } from "./store"

export function JourneyDock() {
  const chapter = useXState((s) => s.chapter)
  const playing = useXState((s) => s.playing)
  const guided = useXState((s) => s.guided)
  const rangeRef = useRef<HTMLInputElement>(null)
  const outRef = useRef<HTMLOutputElement>(null)
  const barRef = useRef<HTMLSpanElement>(null)

  // Progress UI is updated imperatively (no per-frame React renders).
  useEffect(() => {
    const update = () => {
      const p = store.getProgress()
      if (rangeRef.current) rangeRef.current.value = String(Math.round(p * 1000))
      if (outRef.current) outRef.current.textContent = `${Math.round(p * 100)}%`
      if (barRef.current) barRef.current.style.transform = `scaleX(${p})`
    }
    update()
    return store.subscribeProgress(update)
  }, [chapter])

  const last = CHAPTERS.length - 1

  return (
    <div className="xp-dock flex flex-col gap-ds-sm rounded-lg border border-border/50 bg-card/60 p-ds-sm">
      <nav aria-label="Journey chapters" className="xp-rail">
        <ol className="grid grid-cols-5 gap-ds-xs">
          {CHAPTERS.map((c, i) => (
            <li key={c.id} className="min-w-0">
              <button
                type="button"
                onClick={() => actions.goTo(i)}
                aria-current={i === chapter ? "step" : undefined}
                className="group relative flex h-full min-h-12 w-full min-w-0 flex-col items-start gap-0.5 rounded-lg border border-transparent px-ds-sm pb-ds-sm pt-ds-xs text-left text-muted-foreground transition-colors duration-150 ease-out hover:border-border/70 hover:bg-secondary/70 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-[current=step]:border-primary/40 aria-[current=step]:bg-secondary aria-[current=step]:text-foreground lg:flex-row lg:items-center lg:gap-ds-sm"
              >
                <span className="font-caption text-caption text-muted-foreground/80 group-aria-[current=step]:text-primary">
                  {c.number}
                </span>
                <span className="min-w-0 break-words font-label text-label font-medium leading-tight xl:text-base">
                  {c.name}
                </span>
                {i === chapter && (
                  <span className="pointer-events-none absolute inset-x-ds-sm bottom-1 h-0.5 overflow-hidden rounded-full bg-border">
                    <span ref={barRef} className="block h-full origin-left bg-primary" />
                  </span>
                )}
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <div className="flex flex-wrap items-center gap-ds-sm">
        <button
          type="button"
          className="ds-button ds-button-primary min-h-11 min-w-[10.5rem]"
          onClick={actions.startJourney}
        >
          <Route className="size-4" aria-hidden />
          Start journey
        </button>
        <div className="flex items-center gap-ds-xs">
          <button
            type="button"
            className="ds-button ds-button-secondary min-h-11 px-ds-sm"
            onClick={actions.prev}
            disabled={chapter === 0}
            aria-label="Previous chapter"
          >
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <button
            type="button"
            className="ds-button ds-button-secondary min-h-11 min-w-[7.25rem]"
            onClick={actions.togglePlay}
            aria-pressed={playing}
          >
            {playing ? (
              <Pause className="size-4" aria-hidden />
            ) : (
              <Play className="size-4" aria-hidden />
            )}
            {playing ? "Pause" : "Play"}
          </button>
          <button
            type="button"
            className="ds-button ds-button-secondary min-h-11 px-ds-sm"
            onClick={actions.next}
            disabled={chapter === last}
            aria-label="Next chapter"
          >
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>

        <div className="flex min-w-[12rem] flex-1 items-center gap-ds-sm">
          <label
            htmlFor="xp-progress"
            className="whitespace-nowrap font-caption text-caption text-muted-foreground"
          >
            Animation progress
          </label>
          <input
            ref={rangeRef}
            id="xp-progress"
            type="range"
            min={0}
            max={1000}
            step={1}
            defaultValue={0}
            className="xp-range h-11 min-w-0 flex-1 cursor-pointer rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            onInput={(e) => actions.scrub(Number(e.currentTarget.value) / 1000)}
          />
          <output
            ref={outRef}
            htmlFor="xp-progress"
            className="w-10 text-right font-caption text-caption tabular-nums text-foreground"
          >
            0%
          </output>
        </div>

        <p className="min-w-[6.5rem] font-caption text-caption text-muted-foreground">
          {guided ? "Guided tour" : "Free explore"}
        </p>
      </div>
    </div>
  )
}
