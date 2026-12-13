import { CHAPTERS } from "./chapters"
import { useLookSettings } from "./three/lookSettings"
import { getPalette } from "./three/visuals"

// Same semantic roles as the 3D stage and legend (one source: visuals palette, read per render so
// the dev palette comparison applies here too).
const LINE = "hsl(203.2 24.4% 34%)"

function Schematic({ chapter }: { chapter: number }) {
  const palette = useLookSettings((s) => s.palette)
  const D = getPalette(palette).display
  const RNA = D.rna
  const DNA = D.dna
  const DNA2 = D.dnaAlt
  const MACH = D.machineryAlt
  const PEP = D.peptide
  const INTRON = D.intron
  const TRNA = D.trna
  if (chapter === 0)
    return (
      <g>
        <ellipse
          cx="200"
          cy="120"
          rx="170"
          ry="95"
          fill="hsl(205 30% 14%)"
          stroke={LINE}
          strokeWidth="3"
        />
        <circle cx="160" cy="112" r="48" fill="hsl(206 35% 22%)" stroke={DNA} strokeWidth="3" />
        <circle cx="150" cy="104" r="14" fill="hsl(263 20% 35%)" />
        <path
          d="M205 118 C 240 100, 260 150, 300 140"
          stroke={RNA}
          strokeWidth="4"
          fill="none"
          strokeLinecap="round"
        />
        <circle cx="306" cy="140" r="8" fill={MACH} />
      </g>
    )
  if (chapter === 1)
    return (
      <g>
        <path d="M20 110 C 80 90, 120 130, 160 110" stroke={DNA} strokeWidth="6" fill="none" />
        <path d="M20 130 C 80 150, 120 110, 160 130" stroke={DNA2} strokeWidth="6" fill="none" />
        <path d="M240 110 C 290 90, 330 130, 380 110" stroke={DNA} strokeWidth="6" fill="none" />
        <path d="M240 130 C 290 150, 330 110, 380 130" stroke={DNA2} strokeWidth="6" fill="none" />
        <ellipse cx="200" cy="118" rx="62" ry="50" fill={MACH} opacity="0.85" />
        <path
          d="M190 100 C 170 60, 120 50, 90 40"
          stroke={RNA}
          strokeWidth="5"
          fill="none"
          strokeLinecap="round"
        />
      </g>
    )
  if (chapter === 2)
    return (
      <g strokeLinecap="round" fill="none">
        <path d="M40 150 L150 150" stroke={RNA} strokeWidth="7" />
        <path
          d="M150 150 C 160 70, 240 70, 250 150"
          stroke={INTRON}
          strokeWidth="5"
          strokeDasharray="9 7"
        />
        <path d="M250 150 L360 150" stroke={RNA} strokeWidth="7" />
        <circle cx="34" cy="150" r="8" fill="hsl(160 20% 90%)" stroke="none" />
        <path d="M366 150 L392 150" stroke={RNA} strokeWidth="4" strokeDasharray="2 5" />
      </g>
    )
  if (chapter === 3)
    return (
      <g>
        <path d="M0 90 Q200 70 400 90" stroke={LINE} strokeWidth="10" fill="none" />
        <path d="M0 140 Q200 120 400 140" stroke={LINE} strokeWidth="10" fill="none" />
        <rect x="168" y="70" width="20" height="76" rx="8" fill={MACH} />
        <rect x="212" y="70" width="20" height="76" rx="8" fill={MACH} />
        <path
          d="M200 220 C 200 160, 200 80, 260 30"
          stroke={RNA}
          strokeWidth="5"
          fill="none"
          strokeLinecap="round"
        />
      </g>
    )
  return (
    <g>
      <path d="M10 160 L390 160" stroke={RNA} strokeWidth="5" strokeLinecap="round" />
      <ellipse cx="200" cy="184" rx="80" ry="26" fill={D.ribosomeSmall} />
      <ellipse cx="205" cy="110" rx="95" ry="52" fill={MACH} opacity="0.9" />
      <path
        d="M190 156 L190 112 L214 92"
        stroke={TRNA}
        strokeWidth="8"
        fill="none"
        strokeLinecap="round"
      />
      <circle cx="222" cy="86" r="9" fill={PEP} />
      <circle cx="230" cy="66" r="9" fill={PEP} />
      <circle cx="236" cy="46" r="9" fill={PEP} />
    </g>
  )
}

export function IllustratedView({ chapter }: { chapter: number }) {
  return (
    <div className="absolute inset-0 flex items-center justify-center p-ds-2xl">
      <svg
        viewBox="0 0 400 240"
        className="h-full max-h-[420px] w-full max-w-[720px]"
        role="img"
        aria-label={`Illustrated view: ${CHAPTERS[chapter].name}`}
      >
        <Schematic chapter={chapter} />
      </svg>
      <p className="absolute bottom-ds-md right-ds-md rounded-md border border-border bg-background/80 px-ds-sm py-ds-xs font-caption text-caption text-muted-foreground">
        Illustrated view
      </p>
    </div>
  )
}
