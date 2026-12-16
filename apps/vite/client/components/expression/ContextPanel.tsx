import { useEffect, useRef, useState } from "react"
import { ArrowRight, ChevronDown, ChevronRight, Crosshair, Home, RotateCcw, X } from "lucide-react"
import { CHAPTERS, END_COPY, type Hotspot } from "./chapters"
import { canFocus, representative } from "./labels"
import { actions, useProgress, useXState } from "./store"
import { CODONS, tlPhase } from "./timeline"

function CodonStrip() {
  const aIdx = useProgress((p) => tlPhase(p).aSite)
  const pIdx = useProgress((p) => tlPhase(p).pSite)
  return (
    <details
      className="rounded-lg border border-border/50 bg-background/30 p-ds-sm"
      onToggle={(e) => {
        if (e.currentTarget.open) {
          e.currentTarget.scrollIntoView({ block: "nearest", behavior: "instant" })
        }
      }}
    >
      <summary className="cursor-pointer font-label text-label font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        Show codons
      </summary>
      <p className="mt-ds-xs font-body text-xs leading-snug text-muted-foreground">
        Illustrative fragment, read 5′→3′ in triplets. P holds the chain; A receives the next tRNA.
      </p>
      <ol className="mt-ds-xs grid grid-cols-6 gap-1">
        {CODONS.map((c, i) => (
          <li
            key={c.codon}
            data-active={i === aIdx}
            data-site={i === pIdx ? "P" : undefined}
            className="flex flex-col items-center gap-0.5 rounded-md border border-transparent py-ds-xs data-[active=true]:border-primary data-[active=true]:bg-accent data-[site=P]:border-border data-[site=P]:bg-secondary"
          >
            <span className="font-caption text-caption text-[hsl(36.6_83.2%_64.9%)]">
              {c.codon}
            </span>
            <span className="font-caption text-xs text-muted-foreground">{c.aa}</span>
            <span className="font-caption text-[11px] leading-none text-primary">
              {i === pIdx ? "P" : i === aIdx ? "A" : "·"}
            </span>
          </li>
        ))}
      </ol>
    </details>
  )
}

function instanceNote(id: string, inst: string | null) {
  if (id === "cell.ribosome") {
    if (inst?.startsWith("er-"))
      return "This ribosome is bound to rough ER. The journey follows a free ribosome in the cytoplasm instead."
    if (inst?.startsWith("free-")) return "A free ribosome in the cytoplasm."
    return "The featured free ribosome, enlarged for visibility. The journey ends here."
  }
  if (inst && (id === "cell.mitochondria" || id === "cell.pore" || id === "cell.vesicle"))
    return "One of several in this cell."
  return null
}

function SelectedCard({ sel, instance }: { sel: Hotspot; instance: string | null }) {
  const live3d = useXState((s) => s.live3d)
  const [hint, setHint] = useState<string | null>(null)
  useEffect(() => setHint(null), [sel.id, instance])
  const note = instanceNote(sel.id, instance)

  return (
    <div className="flex flex-col gap-ds-xs rounded-md border-l-2 border-primary/70 bg-background/40 py-ds-xs pl-ds-sm pr-ds-xs">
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
      <p className="font-body text-sm leading-snug text-foreground">{sel.description}</p>
      {note && <p className="font-body text-xs leading-snug text-muted-foreground">{note}</p>}
      <div className="flex flex-wrap gap-ds-sm">
        {live3d && (
          <button
            type="button"
            className="ds-button ds-button-secondary min-h-10"
            onClick={() => {
              if (canFocus(sel.id, instance)) {
                setHint(null)
                actions.focusSelection()
              } else {
                setHint(
                  "Not visible right now. Try the other view, or move the playhead to when it appears."
                )
              }
            }}
          >
            <Crosshair className="size-4" aria-hidden />
            Focus structure
          </button>
        )}
        {sel.cta && (
          <button
            type="button"
            className="ds-button ds-button-secondary min-h-10"
            onClick={() => actions.goTo(sel.cta!.chapter)}
          >
            {sel.cta.label}
            <ArrowRight className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {hint && <p className="font-body text-sm leading-normal text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function ContextPanel() {
  const chapter = useXState((s) => s.chapter)
  const selected = useXState((s) => s.selected)
  const selectedInstance = useXState((s) => s.selectedInstance)
  const atEnd = useProgress((p) => p >= 0.97)
  const [expanded, setExpanded] = useState(false)
  const [canScrollDown, setCanScrollDown] = useState(false)
  const asideRef = useRef<HTMLElement>(null)
  const ch = CHAPTERS[chapter]
  const sel = ch.hotspots.find((h) => h.id === selected)
  const ended = chapter === CHAPTERS.length - 1 && atEnd
  const isCell = chapter === 0
  const chips =
    isCell && !expanded ? ch.hotspots.filter((h) => h.primary || h.id === selected) : ch.hotspots
  const dna = ch.flow.includes("dna")
  const rna = ch.flow.includes("rna")
  const protein = ch.flow.includes("protein")

  useEffect(() => setExpanded(false), [chapter])

  useEffect(() => {
    const el = asideRef.current
    if (!el) return
    const check = () => {
      setCanScrollDown(el.scrollHeight - el.clientHeight - el.scrollTop > 8)
    }
    check()
    el.addEventListener("scroll", check, { passive: true })
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => {
      el.removeEventListener("scroll", check)
      ro.disconnect()
    }
  }, [chapter, selected, expanded, ended])

  return (
    <aside
      ref={asideRef}
      className="xp-context relative flex flex-col gap-ds-md rounded-xl border border-border/50 bg-card/60 p-ds-md"
      aria-labelledby="xp-question"
    >
      <p className="sr-only" aria-live="polite">
        Chapter {chapter + 1} of {CHAPTERS.length}: {ch.name}
      </p>

      <div className="flex items-center justify-between gap-ds-sm border-b border-border/50 pb-ds-sm">
        <p className="shrink-0 whitespace-nowrap font-caption text-caption text-primary">
          {ch.number} / 05
        </p>
        <nav aria-label="Location" className="flex min-w-0 items-center gap-ds-xs">
          {chapter > 0 && (
            <>
              <button
                type="button"
                onClick={() => actions.goTo(0)}
                className="shrink-0 whitespace-nowrap rounded-sm font-caption text-caption text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring"
              >
                Cell
              </button>
              <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden />
            </>
          )}
          <p className="truncate font-caption text-caption text-muted-foreground">{ch.location}</p>
        </nav>
      </div>

      <div className="flex flex-col gap-ds-xs">
        <p className="font-label text-label font-medium text-muted-foreground">
          {ch.name} · {ch.subtitle}
        </p>
        <h2
          id="xp-question"
          className="font-heading text-[length:clamp(1.375rem,1.08rem+0.7vw,2.1rem)] font-bold leading-[1.1] tracking-[-0.03em] text-foreground"
        >
          {ch.headline}
        </h2>
        <p className="max-w-[48ch] font-body text-[length:clamp(0.875rem,0.84rem+0.12vw,1rem)] leading-snug text-foreground">
          {ch.copy}
        </p>
        {ch.note && (
          <p className="max-w-[48ch] font-body text-[length:clamp(0.8125rem,0.78rem+0.1vw,0.875rem)] leading-snug text-muted-foreground">
            {ch.note}
          </p>
        )}
      </div>

      <ol
        className="flex items-center gap-ds-sm font-caption text-caption"
        aria-label="From gene to protein"
      >
        <li>
          <span
            data-active={dna}
            className="rounded-md border border-border/50 px-ds-sm py-ds-xs text-muted-foreground data-[active=true]:border-primary data-[active=true]:bg-accent data-[active=true]:text-foreground"
          >
            DNA
          </span>
        </li>
        <li aria-hidden className="text-muted-foreground">
          <ArrowRight className="size-3" />
        </li>
        <li>
          <span
            data-active={rna}
            className="rounded-md border border-border/50 px-ds-sm py-ds-xs text-muted-foreground data-[active=true]:border-primary data-[active=true]:bg-accent data-[active=true]:text-foreground"
          >
            RNA
          </span>
        </li>
        <li aria-hidden className="text-muted-foreground">
          <ArrowRight className="size-3" />
        </li>
        <li>
          <span
            data-active={protein}
            className="rounded-md border border-border/50 px-ds-sm py-ds-xs text-muted-foreground data-[active=true]:border-primary data-[active=true]:bg-accent data-[active=true]:text-foreground"
          >
            Protein
          </span>
        </li>
      </ol>

      {ended && (
        <div className="flex flex-col gap-ds-md rounded-lg border border-[hsl(43.3_59.2%_79.8%)]/40 bg-background/50 p-ds-md">
          <p className="font-body text-body leading-normal text-foreground">{END_COPY}</p>
          <div className="flex flex-wrap gap-ds-sm">
            <button
              type="button"
              className="ds-button ds-button-primary min-h-11"
              onClick={actions.startJourney}
            >
              <RotateCcw className="size-4" aria-hidden />
              Replay journey
            </button>
            <button
              type="button"
              className="ds-button ds-button-secondary min-h-11"
              onClick={() => actions.goTo(0)}
            >
              <Home className="size-4" aria-hidden />
              Return to cell
            </button>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-ds-sm">
        <h3 className="font-caption text-caption tracking-[0.08em] text-muted-foreground">
          A CLOSER LOOK
        </h3>

        <div aria-live="polite">
          {sel ? (
            <SelectedCard sel={sel} instance={selectedInstance} />
          ) : (
            <p className="font-body text-sm leading-normal text-muted-foreground">
              Select a structure here or in the model to learn what it does.
            </p>
          )}
        </div>

        <ul className="flex flex-wrap gap-ds-xs">
          {chips.map((h, index) => (
            <li key={h.id}>
              <button
                type="button"
                data-index={index}
                aria-pressed={selected === h.id}
                onClick={() => actions.toggleType(h.id, representative(h.id))}
                onMouseEnter={() => actions.hover(h.id, representative(h.id))}
                onMouseLeave={() => actions.hover(null)}
                onFocus={() => actions.hover(h.id, representative(h.id))}
                onBlur={() => actions.hover(null)}
                className="flex min-h-10 items-center justify-between gap-ds-sm rounded-lg border border-border bg-secondary/60 px-ds-sm py-ds-xs text-left font-label text-label font-medium text-foreground transition-colors duration-150 ease-out hover:border-muted-foreground hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-accent"
              >
                {h.name}
              </button>
            </li>
          ))}
        </ul>
        {isCell && (
          <button
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded((e) => !e)}
            className="group ds-button min-h-10 self-start px-ds-sm text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <ChevronDown
              className="size-4 transition-transform duration-150 group-aria-expanded:rotate-180"
              aria-hidden
            />
            {expanded ? "Fewer structures" : `All structures (${ch.hotspots.length})`}
          </button>
        )}
      </div>

      {chapter === CHAPTERS.length - 1 && <CodonStrip />}

      <p className="mt-auto border-t border-border/50 pt-ds-sm font-heading text-label font-semibold leading-snug text-foreground">
        {ch.takeaway}
      </p>
      {canScrollDown && (
        <div
          aria-hidden="true"
          data-scroll-hint="true"
          className="pointer-events-none sticky -bottom-ds-md -mx-ds-md flex h-7 shrink-0 items-end justify-center bg-gradient-to-t from-card via-card/85 to-transparent pb-1"
        >
          <span className="h-1 w-8 rounded-full bg-border" />
        </div>
      )}
    </aside>
  )
}
