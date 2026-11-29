import { useEffect, useState, useSyncExternalStore } from "react"
import { Info, X } from "lucide-react"
import { useXState } from "./store"
import {
  getAOActive,
  getAOMode,
  getAOSupported,
  setAOMode,
  subscribeAOEnabled,
} from "./three/lookPreview"
import {
  getLightingMode,
  getPaletteMode,
  getSoftScatterEnabled,
  getSurfaceFinishEnabled,
  getSurfaceFinishExaggerated,
  REVIEW_TOOLS,
  setLightingMode,
  setPaletteMode,
  setSoftScatterEnabled,
  setSurfaceFinishEnabled,
  setSurfaceFinishExaggerated,
  subscribeLightingMode,
  subscribePaletteMode,
  subscribeSoftScatterEnabled,
  subscribeSurfaceFinishEnabled,
} from "./three/lookPreview"

const finishLevel = () =>
  !getSurfaceFinishEnabled() ? "off" : getSurfaceFinishExaggerated() ? "x3" : "on"

export function Header() {
  const [open, setOpen] = useState(false)
  // Temporary preview comparison (remove once the lighting look is accepted).
  const lighting = useSyncExternalStore(subscribeLightingMode, getLightingMode, getLightingMode)
  // DEV-ONLY palette comparison (remove after review).
  const palette = useSyncExternalStore(subscribePaletteMode, getPaletteMode, getPaletteMode)
  // Task 03 pilot comparison (temporary).
  const finish = useSyncExternalStore(subscribeSurfaceFinishEnabled, finishLevel, finishLevel)
  // Task 05 experiment (temporary, default On).
  const scatter = useSyncExternalStore(
    subscribeSoftScatterEnabled,
    getSoftScatterEnabled,
    getSoftScatterEnabled
  )
  // Task 06 experiment (temporary, default Global). Eligible only in Translation → Overview.
  const aoMode = useSyncExternalStore(subscribeAOEnabled, getAOMode, getAOMode)
  const aoSupported = useSyncExternalStore(subscribeAOEnabled, getAOSupported, getAOSupported)
  const aoActive = useSyncExternalStore(subscribeAOEnabled, getAOActive, getAOActive)
  const aoEligible = useXState((s) => s.chapter === 4 && s.views[4] !== "b")

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open])

  return (
    <header className="xp-header relative flex items-start justify-between gap-ds-md">
      <div className="min-w-0">
        <p className="font-caption text-caption tracking-[0.14em] text-muted-foreground">
          INTERACTIVE CELL ATLAS
        </p>
        <div className="mt-ds-xs flex flex-wrap items-baseline gap-x-ds-md gap-y-ds-xs">
          <h1 className="font-display text-[length:clamp(1.75rem,1.2rem+1.5vw,3.25rem)] font-bold leading-[1.02] tracking-[-0.045em] text-foreground">
            EXPRESSION
          </h1>
          <p className="font-display text-[length:clamp(1rem,0.9rem+0.4vw,1.5rem)] font-medium tracking-[-0.02em] text-muted-foreground">
            From gene to protein
          </p>
        </div>
        <p className="xp-mobile-note mt-ds-xs font-body text-sm text-muted-foreground">
          Best explored on a larger screen.
        </p>
      </div>

      <div className="relative shrink-0">
        <button
          type="button"
          className="ds-button ds-button-secondary min-h-11"
          aria-expanded={open}
          aria-controls="xp-about"
          onClick={() => setOpen((o) => !o)}
        >
          <Info className="size-4" aria-hidden />
          About
        </button>
        {open && (
          <div
            id="xp-about"
            role="region"
            aria-label="About this exhibit"
            className="absolute right-0 top-[calc(100%+0.5rem)] z-30 flex w-[min(46rem,calc(100vw-2rem))] flex-col gap-ds-sm rounded-lg border border-border bg-popover p-ds-md shadow-2xl"
          >
            <div className="flex items-center justify-between gap-ds-sm">
              <h2 className="font-heading text-label font-semibold text-foreground">
                About this exhibit
              </h2>
              <button
                type="button"
                className="ds-button min-h-10 px-ds-sm text-muted-foreground hover:bg-accent"
                aria-label="Close about"
                onClick={() => setOpen(false)}
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <p className="font-body text-sm leading-normal text-muted-foreground">
              EXPRESSION follows one illustrative message from a gene in the nucleus to a short
              chain of amino acids in the cytoplasm.
            </p>
            <p className="font-body text-sm leading-normal text-muted-foreground">
              Shapes, sizes and timing are simplified for clarity. The sequence is an illustrative
              fragment, not a real gene.
            </p>
            {/* Review controls: stacked full-width on narrow screens, one row from sm up. */}
            <div className="flex min-w-0 flex-col gap-y-ds-xs sm:flex-row sm:flex-wrap sm:items-stretch sm:gap-x-ds-lg">
              <div
                role="group"
                aria-labelledby="xp-lighting-label"
                className="flex min-w-0 flex-wrap items-center justify-between gap-ds-sm border-t border-border pt-ds-sm"
              >
                <span
                  id="xp-lighting-label"
                  className="font-caption text-caption text-muted-foreground"
                >
                  Lighting (preview)
                </span>
                <div className="flex gap-ds-xs">
                  <button
                    type="button"
                    aria-pressed={lighting === "previous"}
                    onClick={() => setLightingMode("previous")}
                    className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    aria-pressed={lighting === "studio"}
                    onClick={() => setLightingMode("studio")}
                    className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                  >
                    Studio
                  </button>
                </div>
              </div>
              {REVIEW_TOOLS && (
                <div
                  role="group"
                  aria-labelledby="xp-palette-label"
                  className="flex min-w-0 flex-wrap items-center justify-between gap-ds-sm border-t border-border pt-ds-sm"
                >
                  <span
                    id="xp-palette-label"
                    className="font-caption text-caption text-muted-foreground"
                  >
                    Palette (dev)
                  </span>
                  <div className="flex gap-ds-xs">
                    <button
                      type="button"
                      aria-pressed={palette === "previous"}
                      onClick={() => setPaletteMode("previous")}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      aria-pressed={palette === "task02"}
                      onClick={() => setPaletteMode("task02")}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                    >
                      Task 02
                    </button>
                  </div>
                </div>
              )}
              {REVIEW_TOOLS && (
                <div
                  role="group"
                  aria-labelledby="xp-finish-label"
                  className="flex min-w-0 flex-wrap items-center justify-between gap-ds-sm border-t border-border pt-ds-sm"
                >
                  <span
                    id="xp-finish-label"
                    className="font-caption text-caption text-muted-foreground"
                  >
                    Surface finish
                  </span>
                  <div className="flex gap-ds-xs">
                    <button
                      type="button"
                      aria-pressed={finish === "off"}
                      onClick={() => setSurfaceFinishEnabled(false)}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                    >
                      Off
                    </button>
                    <button
                      type="button"
                      aria-pressed={finish === "on"}
                      onClick={() => setSurfaceFinishEnabled(true)}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                    >
                      On
                    </button>
                    <button
                      type="button"
                      aria-pressed={finish === "x3"}
                      aria-label="Surface finish exaggerated three times (review only)"
                      onClick={() => setSurfaceFinishExaggerated(true)}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                    >
                      ×3
                    </button>
                  </div>
                </div>
              )}
              {REVIEW_TOOLS && (
                <div
                  role="group"
                  aria-labelledby="xp-scatter-label"
                  className="flex min-w-0 flex-wrap items-center justify-between gap-ds-sm border-t border-border pt-ds-sm"
                >
                  <span
                    id="xp-scatter-label"
                    className="font-caption text-caption text-muted-foreground"
                  >
                    Soft scattering
                  </span>
                  <div className="flex gap-ds-xs">
                    <button
                      type="button"
                      aria-pressed={!scatter}
                      onClick={() => setSoftScatterEnabled(false)}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                    >
                      Off
                    </button>
                    <button
                      type="button"
                      aria-pressed={scatter}
                      onClick={() => setSoftScatterEnabled(true)}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                    >
                      On
                    </button>
                  </div>
                </div>
              )}
              {REVIEW_TOOLS && (
                <div
                  role="group"
                  aria-labelledby="xp-ao-label"
                  className="flex min-w-0 flex-wrap items-center justify-between gap-ds-sm border-t border-border pt-ds-sm"
                >
                  <div className="flex min-w-0 flex-col">
                    <span
                      id="xp-ao-label"
                      className="font-caption text-caption text-muted-foreground"
                    >
                      Contact shading (experimental)
                    </span>
                    <p
                      className="font-caption text-caption text-muted-foreground"
                      aria-live="polite"
                    >
                      {!aoSupported
                        ? "Unavailable on this device"
                        : aoMode === "off"
                          ? "Translation = safe scope · Global = review"
                          : aoMode === "global"
                            ? "Global · all chapters (review only)"
                            : aoActive
                              ? "Active"
                              : aoEligible
                                ? "Paused while parts are translucent"
                                : "Inactive here · Translation Overview only"}
                    </p>
                  </div>
                  <div className="flex gap-ds-xs">
                    <button
                      type="button"
                      aria-pressed={aoMode === "off"}
                      onClick={() => setAOMode("off")}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary"
                    >
                      Off
                    </button>
                    <button
                      type="button"
                      aria-pressed={aoMode === "translation"}
                      disabled={!aoSupported}
                      onClick={() => setAOMode("translation")}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary disabled:opacity-50"
                    >
                      Translation
                    </button>
                    <button
                      type="button"
                      aria-pressed={aoMode === "global"}
                      disabled={!aoSupported}
                      onClick={() => setAOMode("global")}
                      className="ds-button ds-button-secondary min-h-10 px-ds-sm aria-pressed:border-primary aria-pressed:text-primary disabled:opacity-50"
                    >
                      Global
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </header>
  )
}
