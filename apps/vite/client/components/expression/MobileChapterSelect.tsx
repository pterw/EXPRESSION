import { CHAPTERS } from "./chapters"
import { actions, useXState } from "./store"

export function MobileChapterSelect() {
  const chapter = useXState((s) => s.chapter)
  return (
    <div className="xp-mobile-select flex-col gap-ds-xs">
      <label
        htmlFor="xp-chapter"
        className="font-label text-label font-medium text-muted-foreground"
      >
        Chapter
      </label>
      <select
        id="xp-chapter"
        className="ds-input min-h-11 w-full"
        value={chapter}
        onChange={(e) => actions.goTo(Number(e.target.value))}
      >
        {CHAPTERS.map((c, i) => (
          <option key={c.id} value={i}>
            {c.number} / 05 · {c.name}
          </option>
        ))}
      </select>
    </div>
  )
}
