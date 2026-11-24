import { ArrowRight, Crosshair, RotateCcw, Home, X } from "lucide-react"
import { CHAPTERS, END_COPY } from "./chapters"
import { actions, useProgress, useXState } from "./store"
import { CODONS, readingCodon } from "./timeline"

function CodonStrip() {
  const idx = useProgress(readingCodon)
  return (
    <details className="rounded-lg border border-border bg-background/40 p-ds-md">
      <summary className="cursor-pointer font-label text-label font-medium text-foreground">Show codons</summary>
      <p className="mt-ds-sm font-body text-sm text-muted-foreground">Illustrative fragment, read three letters at a time.</p>
      <ol className="mt-ds-sm grid grid-cols-6 gap-1">
        {CODONS.map((c, i) => (
          <li
            key={c.codon}
            data-active={i === idx}
            className="flex flex-col items-center gap-0.5 rounded-md border border-transparent py-ds-xs data-[active=true]:border-ring data-[active=true]:bg-accent"
          >
            <span className="font-caption text-caption text-[hsl(36.6_83.2%_64.9%)]">{c.codon}</span>
            <span className="font-caption text-xs text-muted-foreground">{c.aa}</span>
          </li>
        ))}
      </ol>
    </details>
  )
}

export function ContextPanel() {
  const chapter = useXState((s) => s.chapter)
  const selected = useXState((s) => s.selected)
  const atEnd = useProgress((p) => p >= 0.97)
  const ch = CHAPTERS[chapter]
  const sel = ch.hotspots.find((h) => h.id === selected)
  const ended = chapter === CHAPTERS.length - 1 && atEnd

  return (
    <aside className="xp-context flex flex-col gap-ds-lg rounded-lg border border-border bg-card/80 p-ds-lg" aria-labelledby="xp-question">
      <p className="sr-only" aria-live="polite">
        Chapter {chapter + 1} of {CHAPTERS.length}: {ch.name}
      </p>

      <div className="flex items-center justify-between gap-ds-sm border-b border-border pb-ds-sm">
        <p className="font-caption text-caption text-primary">{ch.number} / 05</p>
        <p className="truncate font-caption text-caption text-muted-foreground">{ch.location}</p>
      </div>

      <div className="flex flex-col gap-ds-sm">
        <p className="font-label text-label font-medium text-muted-foreground">{ch.name}</p>
        <h2
          id="xp-question"
          className="font-heading text-[length:clamp(1.125rem,1rem+0.35vw,1.75rem)] font-semibold leading-[1.15] tracking-[-0.025em] text-foreground"
        >
          {ch.question}
        </h2>
        <p className="max-w-[48ch] font-body text-[length:clamp(0.875rem,0.83rem+0.16vw,1.125rem)] leading-normal text-foreground">{ch.copy}</p>
        {ch.note && (
          <p className="max-w-[48ch] font-body text-[length:clamp(0.8125rem,0.78rem+0.12vw,0.9375rem)] leading-normal text-muted-foreground">{ch.note}</p>
        )}
      </div>

      {ended && (
        <div className="flex flex-col gap-ds-md rounded-lg border border-[hsl(43.3_59.2%_79.8%)]/40 bg-background/50 p-ds-md">
          <p className="font-body text-body leading-normal text-foreground">{END_COPY}</p>
          <div className="flex flex-wrap gap-ds-sm">
            <button type="button" className="ds-button ds-button-primary min-h-11" onClick={actions.startJourney}>
              <RotateCcw className="size-4" aria-hidden />
              Replay journey
            </button>
            <button type="button" className="ds-button ds-button-secondary min-h-11" onClick={() => actions.goTo(0)}>
              <Home className="size-4" aria-hidden />
              Return to cell
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-ds-sm">
        <h3 className="font-caption text-caption text-muted-foreground">In this view</h3>
        <ul className="flex flex-col gap-ds-xs">
          {ch.hotspots.map((h, index) => (
            <li key={h.id}>
              <button
                type="button"
                data-index={index}
                aria-pressed={selected === h.id}
                onClick={() => actions.toggleSelect(h.id)}
                onMouseEnter={() => actions.hover(h.id)}
                onMouseLeave={() => actions.hover(null)}
                onFocus={() => actions.hover(h.id)}
                onBlur={() => actions.hover(null)}
                className="flex min-h-10 w-full items-center justify-between gap-ds-sm rounded-lg border border-border bg-secondary/60 px-ds-md py-ds-sm text-left font-label text-label font-medium text-foreground transition-colors duration-150 ease-out hover:border-muted-foreground hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-ring aria-pressed:bg-accent"
              >
                {h.name}
                <Crosshair className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div aria-live="polite" className="min-h-[5.5rem]">
        {sel ? (
          <div className="flex flex-col gap-ds-sm rounded-lg border border-ring/60 bg-background/50 p-ds-md">
            <div className="flex items-center justify-between gap-ds-sm">
              <h4 className="font-heading text-label font-semibold text-foreground">{sel.name}</h4>
              <button
                type="button"
                className="ds-button min-h-10 px-ds-sm text-muted-foreground hover:bg-accent"
                aria-label="Clear selection"
                onClick={() => actions.select(null)}
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <p className="font-body text-sm leading-normal text-muted-foreground">{sel.description}</p>
            {sel.navigate !== undefined && (
              <button type="button" className="ds-button ds-button-secondary min-h-10 self-start" onClick={() => actions.goTo(sel.navigate!)}>
                Go to {CHAPTERS[sel.navigate].name}
                <ArrowRight className="size-4" aria-hidden />
              </button>
            )}
          </div>
        ) : (
          <p className="font-body text-sm leading-normal text-muted-foreground">Select a structure here or in the model to learn what it does.</p>
        )}
      </div>

      {chapter === CHAPTERS.length - 1 && <CodonStrip />}
    </aside>
  )
}
