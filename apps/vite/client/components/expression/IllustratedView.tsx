import { useId } from "react"
import { CHAPTERS } from "./chapters"
import {
  EXPORT,
  cellTravel,
  exportHead,
  exportPhaseId,
  exportRelease,
  processingPhase,
  txPhase,
} from "./message"
import { BASE_HIGHLIGHT_COLORS, codingBaseHighlightWeights } from "./translationBaseCues"
import { useProgress } from "./store"
import { useLookSettings } from "./three/lookSettings"
import { getPalette, swatchVars, type PaletteBundle } from "./three/visuals"
import {
  CODONS,
  TL,
  lerp,
  tlArrive,
  tlFactorIn,
  tlFactorOut,
  tlInitArrive,
  tlJoin,
  tlPhase,
  tlPresent,
  tlRelease,
  tlScan,
  tlShift,
  tlSplit,
  tlTerminalExit,
} from "./timeline"

const PEPTIDE_NAMES = CODONS.filter((c) => c.aa !== "Stop").map((c) => c.aa)
const STOP_CODON = CODONS.find((c) => c.aa === "Stop")?.codon ?? "UAA"

interface PaletteProps {
  D: PaletteBundle["display"]
  M: PaletteBundle["molecular"]
  p: number
}

function SvgLabel({
  x,
  y,
  children,
  anchor = "middle",
  fill = "var(--foreground)",
  size = 10.5,
  opacity = 1,
}: {
  x: number
  y: number
  children: string
  anchor?: "start" | "middle" | "end"
  fill?: string
  size?: number
  opacity?: number
}) {
  return (
    <text x={x} y={y} textAnchor={anchor} fill={fill} fontSize={size} opacity={opacity}>
      {children}
    </text>
  )
}

function CapGlyph({ cx, cy, fill, r = 6.5 }: { cx: number; cy: number; fill: string; r?: number }) {
  return (
    <g data-role="cap" data-semantic-role="rna">
      <circle cx={cx} cy={cy} r={r + 2.5} fill={fill} fillOpacity="0.28" />
      <circle cx={cx} cy={cy} r={r} fill={fill} stroke="var(--foreground)" strokeWidth="1.5" />
    </g>
  )
}

function cellPhaseLabel(t: number): string {
  if (t < 0.28) return "nucleus"
  if (t < 0.52) return "export"
  if (t < 0.9) return "cytoplasm"
  return "ribosome"
}

function cubicPoint(
  t: number,
  p0: [number, number],
  p1: [number, number],
  p2: [number, number],
  p3: [number, number]
): [number, number] {
  const u = 1 - t
  const b0 = u * u * u
  const b1 = 3 * u * u * t
  const b2 = 3 * u * t * t
  const b3 = t * t * t
  return [
    b0 * p0[0] + b1 * p1[0] + b2 * p2[0] + b3 * p3[0],
    b0 * p0[1] + b1 * p1[1] + b2 * p2[1] + b3 * p3[1],
  ]
}

function CellSchematic({ D, M, p }: PaletteProps) {
  const t = cellTravel(p)
  const [mx, my] = cubicPoint(t, [142, 134], [218, 128], [278, 138], [362, 138])

  return (
    <g data-role="cell-overview">
      {/* Plasma membrane cutaway shell */}
      <ellipse
        cx="240"
        cy="135"
        rx="212"
        ry="104"
        fill={M.membrane}
        fillOpacity="0.14"
        stroke={M.membrane}
        strokeWidth="3"
      />
      <ellipse
        cx="240"
        cy="135"
        rx="205"
        ry="97"
        fill="none"
        stroke={M.membrane}
        strokeOpacity="0.45"
        strokeWidth="1.2"
        strokeDasharray="6 4"
      />

      {/* Cytoplasmic organelles for spatial context */}
      <path
        d="M204 72 Q242 54 274 78 Q290 96 254 104 Q226 106 208 90 Z"
        fill={M.er}
        fillOpacity="0.28"
        stroke={M.er}
        strokeWidth="1.8"
      />
      <path
        d="M294 176 Q326 164 352 178 M298 188 Q326 177 348 190 M304 199 Q326 190 344 201"
        fill="none"
        stroke={M.golgi}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <ellipse
        cx="132"
        cy="202"
        rx="24"
        ry="12"
        transform="rotate(-14 132 202)"
        fill={M.mitochondria}
        fillOpacity="0.34"
        stroke={M.mitochondria}
        strokeWidth="1.8"
      />

      {/* Nuclear envelope with nuclear pore opening toward the cytoplasm */}
      <circle
        cx="148"
        cy="135"
        r="64"
        fill={M.nucleus}
        fillOpacity="0.26"
        stroke={M.nucleus}
        strokeWidth="3"
        strokeDasharray="368 34"
        strokeDashoffset="-16"
      />
      <circle
        cx="148"
        cy="135"
        r="57"
        fill="none"
        stroke={M.nucleus}
        strokeOpacity="0.6"
        strokeWidth="1.4"
        strokeDasharray="326 32"
        strokeDashoffset="-14"
      />
      {/* Pore channel markers at envelope gap */}
      <rect x="206" y="121" width="12" height="8" rx="3" fill={D.machinery} />
      <rect x="206" y="141" width="12" height="8" rx="3" fill={D.machinery} />

      {/* Chromatin inside nucleus */}
      <path
        d="M110 118 C126 94 152 98 164 114 C176 130 142 152 122 152"
        fill="none"
        stroke={D.dna}
        strokeWidth="3.5"
        strokeLinecap="round"
        data-role="dna"
      />
      <path
        d="M114 122 C130 100 154 104 166 119 C174 135 144 157 126 156"
        fill="none"
        stroke={D.dnaAlt}
        strokeWidth="2.2"
        strokeLinecap="round"
        data-role="dna"
      />

      {/* Route guide & target cytoplasmic ribosome */}
      <path
        d="M142 134 C218 128 278 138 362 138"
        fill="none"
        stroke={D.rna}
        strokeOpacity="0.45"
        strokeWidth="2"
        strokeDasharray="5 5"
      />
      <g data-role="ribosome" transform="translate(384 138)">
        <ellipse cx="0" cy="14" rx="20" ry="10" fill={D.ribosomeSmall} />
        <ellipse cx="0" cy="-6" rx="26" ry="17" fill={D.machinery} />
      </g>

      {/* Moving illustrative mRNA packet */}
      <g data-role="mrna-packet" transform={`translate(${mx} ${my})`}>
        <path
          d="M-20 0 Q-10 -6 0 0 T20 0"
          fill="none"
          stroke={D.rna}
          strokeWidth="4.5"
          strokeLinecap="round"
        />
        <CapGlyph cx={-23} cy={0} fill={D.peptide} r={4.5} />
        <circle cx={24} cy={0} r="2.2" fill={D.rna} />
        <circle cx={29} cy={1} r="2" fill={D.rna} opacity="0.8" />
        <SvgLabel x={0} y={-14} fill={D.rna} size={9.5}>
          mRNA
        </SvgLabel>
      </g>

      <SvgLabel x={148} y={62} fill="var(--foreground)">
        Nucleus
      </SvgLabel>
      <SvgLabel x={136} y={172} fill={D.dnaAlt} size={9.5}>
        DNA
      </SvgLabel>
      <SvgLabel x={228} y={114} fill={D.machineryAlt} size={9.5}>
        Nuclear pore
      </SvgLabel>
      <SvgLabel x={384} y={108} fill="var(--foreground)">
        Ribosome
      </SvgLabel>
      <SvgLabel x={346} y={54} fill={M.membrane} size={9.5}>
        Cytoplasm
      </SvgLabel>
    </g>
  )
}

function TranscriptionSchematic({ D, p }: PaletteProps) {
  const tx = txPhase(p)
  const polX = lerp(132, 316, tx.elong) + tx.cont * 24
  const anchorPolX = lerp(132, 316, tx.elong)
  const bubble = 26 * tx.open
  const liftY = tx.lift * 46
  const leftBubble = Math.max(46, polX - 42)
  const rightBubble = Math.min(434, polX + 42)

  // RNA chain tracks Pol II up to cleavage, then separates to an independent free pose clear of Pol II.
  const rnaLen = 190 * tx.elong
  const cleaveTailX = anchorPolX - 4
  const cleaveTailY = 142
  const cleaveHeadX = cleaveTailX - rnaLen
  const cleaveHeadY = cleaveTailY - 48 * Math.min(1, tx.elong * 1.15)
  const headX = lerp(cleaveHeadX, 56, tx.release)
  const headY = lerp(cleaveHeadY, 86, tx.release)
  const tailX = lerp(cleaveTailX, 242, tx.release)
  const tailY = lerp(cleaveTailY, 86, tx.release)
  const ex1End = 0.34
  const intronEnd = 0.68
  const uEx1 = tx.elong > 0 ? Math.min(1, ex1End / tx.elong) : 1
  const uInt = tx.elong > 0 ? Math.min(1, intronEnd / tx.elong) : 1
  const xEx1 = lerp(headX, tailX, uEx1)
  const yEx1 = lerp(headY, tailY, uEx1)
  const xInt = lerp(headX, tailX, uInt)
  const yInt = lerp(headY, tailY, uInt)

  return (
    <g data-role="transcription">
      {/* Double-stranded DNA opening around polymerase */}
      <path
        data-role="dna"
        d={`M34 152 L${leftBubble} 152 C${leftBubble + 18} ${152 - bubble}, ${rightBubble - 18} ${152 - bubble}, ${rightBubble} 152 L446 152`}
        fill="none"
        stroke={D.dnaAlt}
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path
        data-role="dna"
        d={`M34 166 L${leftBubble} 166 C${leftBubble + 18} ${166 + bubble}, ${rightBubble - 18} ${166 + bubble}, ${rightBubble} 166 L446 166`}
        fill="none"
        stroke={D.dna}
        strokeWidth="4.5"
        strokeLinecap="round"
      />

      {/* Nascent or cleaved pre-mRNA (Exon 1 -> dashed Intron -> Exon 2) */}
      {tx.elong > 0.02 && (
        <g data-role="transcript" data-released={tx.release >= 0.95 ? "true" : "false"}>
          <line
            data-role="rna-exon1"
            x1={headX}
            y1={headY}
            x2={xEx1}
            y2={yEx1}
            stroke={D.rna}
            strokeWidth="5.5"
            strokeLinecap="round"
          />
          {tx.elong > ex1End && (
            <line
              data-role="rna-intron"
              x1={xEx1}
              y1={yEx1}
              x2={xInt}
              y2={yInt}
              stroke={D.intron}
              strokeWidth="4.5"
              strokeDasharray="6 4"
              strokeLinecap="round"
            />
          )}
          {tx.elong > intronEnd && (
            <line
              data-role="rna-exon2"
              x1={xInt}
              y1={yInt}
              x2={tailX}
              y2={tailY}
              stroke={D.rna}
              strokeWidth="5.5"
              strokeLinecap="round"
            />
          )}
          {tx.cap > 0.05 && (
            <g opacity={tx.cap}>
              <CapGlyph cx={headX - 8} cy={headY - 2} fill={D.peptide} r={5.5} />
              <SvgLabel x={headX - 8} y={headY + 15} fill="var(--foreground)" size={9.5}>
                5′ cap
              </SvgLabel>
            </g>
          )}
        </g>
      )}

      {/* Transient capping enzyme */}
      {tx.capEnzyme > 0.05 && (
        <g
          data-role="cap-enzyme"
          opacity={tx.capEnzyme}
          transform={`translate(${headX - 22} ${headY - 34})`}
        >
          <ellipse
            cx="0"
            cy="0"
            rx="14"
            ry="9"
            fill={D.machineryAlt}
            stroke={D.machinery}
            strokeWidth="1.5"
          />
          <SvgLabel x={0} y={-14} fill={D.machineryAlt} size={9}>
            Capping enzyme
          </SvgLabel>
        </g>
      )}

      {/* RNA polymerase II */}
      <g
        data-role="pol2"
        data-x={polX.toFixed(2)}
        data-y={(156 - liftY).toFixed(2)}
        opacity={1 - 0.25 * tx.lift}
        transform={`translate(${polX} ${156 - liftY})`}
      >
        <ellipse cx="0" cy="0" rx="46" ry="32" fill={D.machinery} fillOpacity="0.92" />
        <path
          d="M-30 -10 A32 22 0 0 1 30 -10"
          fill="none"
          stroke={D.machineryAlt}
          strokeWidth="6"
          strokeLinecap="round"
        />
        <SvgLabel x={0} y={4} fill="var(--foreground)">
          RNA polymerase
        </SvgLabel>
      </g>

      <SvgLabel x={56} y={188} fill={D.dna} size={9.5}>
        DNA template
      </SvgLabel>
      {tx.elong > 0.45 && (
        <SvgLabel x={(xEx1 + xInt) / 2} y={(yEx1 + yInt) / 2 - 12} fill={D.intron} size={9.5}>
          Intron
        </SvgLabel>
      )}
    </g>
  )
}

function ProcessingSchematic({ D, p }: PaletteProps) {
  const pr = processingPhase(p)
  const gone = pr.depart >= 0.999
  const joinShift = pr.join * 44
  const ex1End = 180 + joinShift
  const ex2Start = 296 - joinShift
  const tailBeads = Array.from({ length: 7 }, (_, j) => j).filter((j) => pr.tail(j) > 0.2)
  const u1Vis = pr.u1In * (1 - pr.u1Out)
  const u2Vis = pr.u2 * (1 - 0.85 * pr.depart)
  const bodyVis = pr.body * (1 - 0.85 * pr.depart)
  const departY = pr.depart * 56

  // Lariat folds from an open intron arch into a closed loop anchored at the branch point + 3' tail.
  const branchX = 238
  const branchY = 128 - departY
  const intLeftX = pr.cut1 ? lerp(ex1End + 8, branchX, pr.swing) : ex1End
  const intLeftY = pr.cut1 ? lerp(154 - departY, branchY, pr.swing) : 154 - departY
  const intRightX = pr.cut2 ? lerp(ex2Start - 6, branchX + 28, pr.join) : ex2Start
  const intRightY = (pr.cut2 ? lerp(154, 136, pr.join) : 154) - departY
  const archY = 104 - 22 * pr.swing - departY

  return (
    <g data-role="processing">
      {/* 5' cap + Exon 1 */}
      <CapGlyph cx={52 + joinShift} cy={154} fill={D.peptide} r={6} />
      <line
        data-role="exon1"
        x1={60 + joinShift}
        y1={154}
        x2={ex1End}
        y2={154}
        stroke={D.rna}
        strokeWidth="6.5"
        strokeLinecap="round"
      />

      {/* Exon 2 + ligated bridge */}
      <line
        data-role="exon2"
        x1={ex2Start}
        y1={154}
        x2={402 - joinShift}
        y2={154}
        stroke={D.rna}
        strokeWidth="6.5"
        strokeLinecap="round"
      />
      {pr.ligated && (
        <line
          data-role="ligated-junction"
          x1={ex1End}
          y1={154}
          x2={ex2Start}
          y2={154}
          stroke={D.rna}
          strokeWidth="6.5"
          strokeLinecap="round"
        />
      )}

      {/* Growing 3' poly(A) tail */}
      {tailBeads.length > 0 && (
        <g data-role="polya-tail">
          {tailBeads.map((j) => (
            <circle
              key={j}
              cx={408 - joinShift + j * 11}
              cy={154}
              r="3.2"
              fill={D.rna}
              opacity={0.75 + 0.25 * pr.tail(j)}
            />
          ))}
          <SvgLabel x={418 - joinShift} y={176} fill={D.rna} size={9.5}>
            Poly(A) tail
          </SvgLabel>
        </g>
      )}

      {/* Poly(A) polymerase */}
      {pr.pap > 0.05 && (
        <g data-role="pap" opacity={pr.pap} transform={`translate(${414 - joinShift} 128)`}>
          <ellipse cx="0" cy="0" rx="18" ry="11" fill={D.machineryAlt} />
          <SvgLabel x={0} y={-15} fill={D.machineryAlt} size={9}>
            PAP
          </SvgLabel>
        </g>
      )}

      {/* Export receptors loading onto mature mRNA */}
      {[124, 212, 316].map((rx, k) => {
        const rec = pr.receptor(k)
        if (rec <= 0.1) return null
        return (
          <g key={k} data-role="export-receptor" opacity={rec} transform={`translate(${rx} 142)`}>
            <rect x="-7" y="-5" width="14" height="10" rx="4" fill={D.receptor} />
          </g>
        )
      })}
      {pr.receptor(1) > 0.3 && (
        <SvgLabel x={212} y={128} fill={D.receptor} size={9.5}>
          Export receptors
        </SvgLabel>
      )}

      {/* Spliceosome cradle + U1/U2 + intron lariat */}
      {bodyVis > 0.05 && (
        <g data-role="spliceosome" opacity={bodyVis} transform={`translate(238 ${112 - departY})`}>
          <ellipse cx="0" cy="0" rx="54" ry="30" fill={D.machinery} fillOpacity="0.88" />
          <SvgLabel x={0} y={-35} fill={D.machineryAlt} size={9.5}>
            Spliceosome
          </SvgLabel>
        </g>
      )}
      {u1Vis > 0.05 && (
        <g data-role="u1" opacity={u1Vis} transform={`translate(${ex1End - 2} 136)`}>
          <circle cx="0" cy="0" r="11" fill={D.u1} />
          <SvgLabel x={-14} y={-14} fill={D.u1} size={9}>
            U1
          </SvgLabel>
        </g>
      )}
      {u2Vis > 0.05 && (
        <g data-role="u2" opacity={u2Vis} transform={`translate(${branchX + 12} ${branchY + 2})`}>
          <circle cx="0" cy="0" r="11" fill={D.u2} />
          <SvgLabel x={20} y={4} fill={D.u2} size={9}>
            U2
          </SvgLabel>
        </g>
      )}
      {!gone && (
        <g
          data-role="intron-lariat"
          data-loop-closed={pr.branchBond ? "true" : "false"}
          opacity={1 - 0.8 * pr.depart}
        >
          {pr.branchBond ? (
            <>
              <path
                data-role="intron-loop"
                d={`M${branchX} ${branchY} C${branchX - 30} ${branchY - 4}, ${branchX - 30} ${branchY - 42}, ${branchX} ${branchY - 42} C${branchX + 30} ${branchY - 42}, ${branchX + 30} ${branchY - 4}, ${branchX} ${branchY} Z`}
                fill="none"
                stroke={D.intron}
                strokeWidth="4.5"
                strokeDasharray="6 4"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <line
                data-role="intron-tail"
                x1={branchX}
                y1={branchY}
                x2={intRightX}
                y2={intRightY}
                stroke={D.intron}
                strokeWidth="4.5"
                strokeDasharray="6 4"
                strokeLinecap="round"
              />
              <circle
                data-role="lariat-bond"
                cx={branchX}
                cy={branchY}
                r="4.5"
                fill={D.peptide}
                stroke={D.intron}
                strokeWidth="1.5"
              />
            </>
          ) : (
            <path
              d={`M${intLeftX} ${intLeftY} C${intLeftX + 10} ${archY}, ${intRightX - 10} ${archY}, ${intRightX} ${intRightY}`}
              fill="none"
              stroke={D.intron}
              strokeWidth="4.5"
              strokeDasharray="6 4"
              strokeLinecap="round"
            />
          )}
          <SvgLabel x={238} y={archY + 14} fill={D.intron} size={9.5}>
            Intron
          </SvgLabel>
        </g>
      )}

      <SvgLabel x={52 + joinShift} y={176} fill="var(--foreground)" size={9.5}>
        5′ cap
      </SvgLabel>
      <SvgLabel x={118 + joinShift} y={176} fill={D.rna} size={9.5}>
        Exon 1
      </SvgLabel>
      <SvgLabel x={346 - joinShift} y={176} fill={D.rna} size={9.5}>
        Exon 2
      </SvgLabel>
    </g>
  )
}

function ExportSchematic({ D, M, p }: PaletteProps) {
  const phaseId = exportPhaseId(p)
  const head = exportHead(p)
  const capArc = head + EXPORT.CAP_LEAD
  const tailArc = head - (EXPORT.NB - 1) * EXPORT.BSP

  // Map shared EXPORT channel faces directly onto the drawn bilayer faces (y = 120 cyto, y = 150 nuc).
  const CYTO_Y = 120
  const NUC_Y = 150
  const arcPoint = (arc: number): [number, number] => {
    if (arc > EXPORT.CYTO_FACE) {
      const d = arc - EXPORT.CYTO_FACE
      return [240 + Math.min(182, Math.max(0, d - 1.4) * 20), Math.max(38, CYTO_Y - d * 9.5)]
    }
    if (arc < EXPORT.NUC_FACE) {
      const d = EXPORT.NUC_FACE - arc
      return [240 - Math.min(168, Math.max(0, d - 1.2) * 18), Math.min(234, NUC_Y + d * 9.5)]
    }
    const u = (arc - EXPORT.NUC_FACE) / (EXPORT.CYTO_FACE - EXPORT.NUC_FACE)
    return [240, lerp(NUC_Y, CYTO_Y, u)]
  }
  const [capX, capY] = arcPoint(capArc)
  const [tailX, tailY] = arcPoint(tailArc)
  const mrnaArcs = [
    ...Array.from({ length: 21 }, (_, idx) => lerp(tailArc, capArc, idx / 20)),
    ...[EXPORT.NUC_FACE - 1.2, EXPORT.NUC_FACE, EXPORT.CYTO_FACE, EXPORT.CYTO_FACE + 1.4].filter(
      (a) => a > tailArc && a < capArc
    ),
  ].sort((a, b) => a - b)
  const mrnaD = mrnaArcs
    .map((a, idx) => {
      const [x, y] = arcPoint(a)
      return `${idx === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`
    })
    .join(" ")

  const capSide =
    capArc >= EXPORT.CYTO_FACE ? "cytoplasm" : capArc <= EXPORT.NUC_FACE ? "nucleus" : "pore"
  const tailSide =
    tailArc >= EXPORT.CYTO_FACE ? "cytoplasm" : tailArc <= EXPORT.NUC_FACE ? "nucleus" : "pore"

  return (
    <g
      data-role="nuclear-export"
      data-phase={phaseId}
      data-cyto-face={CYTO_Y}
      data-nuc-face={NUC_Y}
    >
      {/* Double-bilayer nuclear envelope separated by the nuclear pore */}
      <g data-role="nuclear-envelope">
        <path
          d={`M26 ${CYTO_Y} L204 ${CYTO_Y} M276 ${CYTO_Y} L454 ${CYTO_Y}`}
          stroke={M.nucleus}
          strokeWidth="5"
          strokeLinecap="round"
        />
        <path
          d={`M26 ${NUC_Y} L204 ${NUC_Y} M276 ${NUC_Y} L454 ${NUC_Y}`}
          stroke={M.nucleus}
          strokeWidth="5"
          strokeLinecap="round"
        />
        <rect x="196" y={CYTO_Y} width="24" height={NUC_Y - CYTO_Y} rx="6" fill={D.machinery} />
        <rect x="260" y={CYTO_Y} width="24" height={NUC_Y - CYTO_Y} rx="6" fill={D.machinery} />
        {/* Nuclear basket */}
        <path
          d={`M208 ${NUC_Y + 4} L220 198 L260 198 L272 ${NUC_Y + 4}`}
          fill="none"
          stroke={D.machineryAlt}
          strokeWidth="2.2"
          strokeDasharray="4 3"
        />
      </g>

      <SvgLabel x={66} y={54} fill="var(--muted-foreground)" size={10}>
        CYTOPLASM
      </SvgLabel>
      <SvgLabel x={66} y={224} fill="var(--muted-foreground)" size={10}>
        NUCLEUS
      </SvgLabel>
      <SvgLabel x={340} y={139} fill={D.machineryAlt} size={9.5}>
        Nuclear pore complex
      </SvgLabel>

      {/* Moving mRNA thread from tail -> pore -> cap */}
      <path
        data-role="mrna-strand"
        d={mrnaD}
        fill="none"
        stroke={D.rna}
        strokeWidth="5.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <g
        data-role="cap"
        data-side={capSide}
        data-y={capY.toFixed(2)}
        transform={`translate(${capX} ${capY})`}
      >
        <circle cx="0" cy="0" r="8.5" fill={D.peptide} fillOpacity="0.28" />
        <circle cx="0" cy="0" r="6" fill={D.peptide} stroke="var(--foreground)" strokeWidth="1.5" />
        <SvgLabel x={16} y={4} anchor="start" fill="var(--foreground)" size={9.5}>
          5′ cap
        </SvgLabel>
      </g>
      <g
        data-role="polya-tail"
        data-side={tailSide}
        data-y={tailY.toFixed(2)}
        transform={`translate(${tailX} ${tailY})`}
      >
        <circle cx="0" cy="0" r="4" fill={D.rna} />
        <circle cx="-8" cy="3" r="3" fill={D.rna} opacity="0.85" />
        <SvgLabel x={-14} y={5} anchor="end" fill={D.rna} size={9.5}>
          3′ poly(A) tail
        </SvgLabel>
      </g>

      {/* Position-governed export receptors detaching on the cytoplasmic side */}
      {EXPORT.CARRIERS.map((beadIdx, k) => {
        const carrierArc = head - beadIdx * EXPORT.BSP
        const [cx, cy] = arcPoint(carrierArc)
        const rel = exportRelease(p, k)
        const released = rel >= 0.95
        const rx = cx + (k % 2 === 0 ? -1 : 1) * rel * 46
        const ry = cy - rel * 12
        return (
          <g
            key={k}
            data-role="export-receptor"
            data-released={released ? "true" : "false"}
            data-x={rx.toFixed(2)}
            data-y={ry.toFixed(2)}
            opacity={1 - 0.55 * rel}
            transform={`translate(${rx} ${ry})`}
          >
            <circle
              cx="0"
              cy="0"
              r="6"
              fill={D.receptor}
              stroke="var(--foreground)"
              strokeWidth="1"
            />
          </g>
        )
      })}
    </g>
  )
}

function TranslationSchematic({ D, p }: PaletteProps) {
  const tl = tlPhase(p)
  const weights = codingBaseHighlightWeights(p)
  const initArr = tlInitArrive(p)
  const scan = tlScan(p)
  const join = tlJoin(p)
  const split = tlSplit(p)
  const shift = tlShift(p)
  const factorAlpha = tlFactorIn(p) * (1 - tlFactorOut(p))
  const release = tlRelease(p)
  const present = tlPresent(p)
  const separated = split > 0.5
  const isFreeStart = tl.id === "free" && initArr <= 0.01

  // Horizontal codon layout centered on active ribosome window.
  const codonStart = 124
  const codonStep = 50
  const mY = 186
  const activeX = lerp(66, codonStart + shift * codonStep, scan)
  const smallY = mY + 38 + split * 20
  const largeY = 112 - (1 - join) * 34 - split * 28
  const exitTrna = tlTerminalExit(CODONS.length - 3, p)
  const pTrnaExit = tlTerminalExit(CODONS.length - 2, p)
  const released = tl.holder.kind === "released"
  const holderCodon = tl.holder.kind === "trna" ? tl.holder.codon : -1
  const holderArrive =
    holderCodon === 0
      ? initArr
      : holderCodon >= 1 && holderCodon <= TL.CYCLES
        ? tlArrive(holderCodon, p)
        : 1
  const holderX = holderCodon >= 0 ? (scan < 1 ? activeX : codonStart + holderCodon * codonStep) : 0
  const holderY = mY - 26 - (1 - holderArrive) * 16
  const arrivingCycle =
    tl.cycle >= 1 && tl.cycle !== holderCodon && tlArrive(tl.cycle, p) > 0.05 ? tl.cycle : -1
  const arrivingOffset = arrivingCycle >= 1 ? (1 - tlArrive(arrivingCycle, p)) * 18 : 0
  const chainOriginX =
    scan < 1
      ? activeX
      : codonStart + (holderCodon >= 0 ? holderCodon : CODONS.length - 2) * codonStep
  const chainYShift = scan < 1 ? (1 - initArr) * 16 : 0

  const travel = Math.max(release * 0.35, present)
  function residuePoint(r: number) {
    const dist = tl.residues - 1 - r
    // Present the released chain in the open space left of the large subunit.
    return {
      x: lerp(chainOriginX + 18 - dist * 18, 96 + r * 28, travel),
      y: lerp(104 - chainYShift - dist * 16, 74 + (r % 2 === 0 ? -9 : 9), travel),
    }
  }

  return (
    <g data-role="translation" data-phase={tl.id}>
      {/* Cytoplasmic mRNA and 6 explicit codon steps */}
      <line
        data-role="utr5"
        x1={56}
        y1={mY}
        x2={codonStart - 10}
        y2={mY}
        stroke="#7C8594"
        strokeWidth="4.2"
        strokeLinecap="round"
      />
      <SvgLabel x={86} y={mY + 15}>
        5′ UTR
      </SvgLabel>
      <line
        data-role="mrna"
        x1={codonStart - 10}
        y1={mY}
        x2="432"
        y2={mY}
        stroke={D.rna}
        strokeWidth="5.5"
        strokeLinecap="round"
      />
      <CapGlyph cx={48} cy={mY} fill={D.peptide} r={6} />
      <SvgLabel x={48} y={mY + 15} size={9.5}>
        5′ cap
      </SvgLabel>

      {/* Bound machinery stays strictly unmounted at p=0.02 ("free") */}
      {!isFreeStart && initArr > 0.01 && (
        <g
          data-role="ribosome-small"
          data-separated={separated ? "true" : "false"}
          opacity={initArr}
          transform={`translate(${activeX + 18} ${smallY})`}
        >
          <ellipse cx="0" cy="0" rx="68" ry="16" fill={D.ribosomeSmall} />
          <SvgLabel x={0} y={3.5} fill="var(--foreground)" size={9}>
            40S
          </SvgLabel>
        </g>
      )}

      {!isFreeStart && join > 0.01 && (
        <g
          data-role="ribosome-large"
          data-separated={separated ? "true" : "false"}
          opacity={join}
          transform={`translate(${activeX + 20} ${largeY})`}
        >
          <ellipse cx="0" cy="0" rx="84" ry="44" fill={D.machinery} fillOpacity="0.92" />
          <path
            d="M-38 -24 L40 -24"
            stroke={D.machineryAlt}
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.7"
          />
          <SvgLabel x={-48} y={-24} fill="var(--foreground)" size={9.5}>
            60S
          </SvgLabel>
        </g>
      )}

      {!isFreeStart && tl.pSite >= 0 && tl.pSite !== holderCodon && pTrnaExit < 0.95 && (
        <g
          data-role="trna"
          data-holder="false"
          data-codon={tl.pSite}
          data-x={(codonStart + tl.pSite * codonStep).toFixed(2)}
          opacity={tl.holder.kind === "released" ? 1 - pTrnaExit : Math.max(0.25, 1 - exitTrna)}
          transform={`translate(${codonStart + tl.pSite * codonStep} ${mY - 26})`}
        >
          <path
            d="M0 22 L0 -26 L18 -40"
            fill="none"
            stroke={D.trna}
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {!isFreeStart && arrivingCycle >= 1 && (
        <g
          data-role="trna"
          data-holder="false"
          data-codon={arrivingCycle}
          data-x={(codonStart + arrivingCycle * codonStep).toFixed(2)}
          opacity={tlArrive(arrivingCycle, p)}
          transform={`translate(${codonStart + arrivingCycle * codonStep} ${mY - 26 - arrivingOffset})`}
        >
          <path
            d="M0 22 L0 -26 L18 -40"
            fill="none"
            stroke={D.trna}
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      )}

      {!isFreeStart && tl.holder.kind === "trna" && (
        <g
          data-role="trna"
          data-holder="true"
          data-codon={holderCodon}
          data-x={holderX.toFixed(2)}
          opacity={scan < 1 ? initArr : Math.max(0.25, 1 - Math.max(exitTrna, pTrnaExit))}
          transform={`translate(${holderX} ${holderY})`}
        >
          <path
            d="M0 22 L0 -26 L18 -40"
            fill="none"
            stroke={D.trna}
            strokeWidth="7"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <SvgLabel x={-18} y={-28} fill={D.trna} size={9}>
            tRNA
          </SvgLabel>
        </g>
      )}

      {!isFreeStart && factorAlpha > 0.05 && (
        <g
          data-role="release-factor"
          opacity={factorAlpha}
          transform={`translate(${codonStart + 5 * codonStep} ${mY - 38})`}
        >
          <ellipse cx="0" cy="0" rx="15" ry="24" fill={D.factor} />
          <SvgLabel x={22} y={-10} anchor="start" fill={D.factor} size={9.5}>
            Release factor
          </SvgLabel>
        </g>
      )}

      {/* Growing or released five-amino-acid peptide (Met-Ala-Phe-Glu-Leu) */}
      {!isFreeStart && tl.residues > 0 && (
        <g data-role="peptide-chain" data-released={released ? "true" : "false"}>
          {PEPTIDE_NAMES.slice(0, tl.residues).map((name, r) => {
            const { x: rx, y: ry } = residuePoint(r)
            const { x: px, y: py } = residuePoint(r - 1)
            return (
              <g key={name}>
                {r > 0 && (
                  <line
                    data-role="peptide-bond"
                    x1={px}
                    y1={py}
                    x2={rx}
                    y2={ry}
                    stroke={D.rna}
                    strokeWidth="3"
                  />
                )}
                <circle
                  data-role="peptide-residue"
                  data-residue={name}
                  cx={rx}
                  cy={ry}
                  r="8"
                  fill={D.peptide}
                  stroke={D.machinery}
                  strokeWidth="1.2"
                />
                <SvgLabel x={rx} y={ry - 12} fill="var(--foreground)" size={8.5}>
                  {name}
                </SvgLabel>
              </g>
            )
          })}
        </g>
      )}
      {/* Paint the contact points over the tRNA stems, including the middle base. */}
      {CODONS.map((c, idx) => {
        const cx = codonStart + idx * codonStep
        const isP = tl.pSite === idx
        const isA = tl.aSite === idx
        return (
          <g key={c.codon} data-role="codon-slot" data-codon={c.codon} data-x={cx}>
            {[...c.codon].map((base, b) => {
              const w = weights[idx * 3 + b]
              const color = BASE_HIGHLIGHT_COLORS[base as keyof typeof BASE_HIGHLIGHT_COLORS]
              return (
                <circle
                  key={b}
                  data-role="codon-base"
                  data-base={base}
                  data-weight={w.toFixed(3)}
                  cx={cx + (b - 1) * 10}
                  cy={mY - 5}
                  r={3.2 + w}
                  fill={
                    w === 0
                      ? D.rna
                      : w === 1
                        ? color
                        : `color-mix(in srgb, ${color} ${w * 100}%, ${D.rna})`
                  }
                  stroke="var(--background)"
                  strokeWidth={w}
                />
              )
            })}
            <SvgLabel
              x={cx}
              y={mY + 15}
              fill={
                c.codon === STOP_CODON
                  ? D.factor
                  : isP || isA
                    ? D.peptide
                    : "var(--muted-foreground)"
              }
            >
              {c.codon}
            </SvgLabel>
          </g>
        )
      })}
    </g>
  )
}

function phaseFor(chapter: number, p: number): string {
  if (chapter === 0) return cellPhaseLabel(cellTravel(p))
  if (chapter === 1) return txPhase(p).id
  if (chapter === 2) return processingPhase(p).id
  if (chapter === 3) return exportPhaseId(p)
  return tlPhase(p).id
}

export function IllustratedView({ chapter }: { chapter: number }) {
  const p = useProgress((v) => v)
  const palette = useLookSettings((s) => s.palette)
  const bundle = getPalette(palette)
  const ch = CHAPTERS[chapter] ?? CHAPTERS[0]
  const phaseId = phaseFor(chapter, p)
  const titleId = useId()
  const descId = useId()

  return (
    <div
      className="xp-illustrated absolute inset-0 flex items-center justify-center"
      style={swatchVars(palette)}
    >
      <svg
        viewBox="0 0 480 270"
        className="xp-illustrated-svg h-full w-full max-w-[740px]"
        role="img"
        aria-labelledby={titleId}
        aria-describedby={descId}
        data-chapter={chapter}
        data-phase={phaseId}
        data-palette={palette}
      >
        <title id={titleId}>{`Illustrated view: ${ch.name}`}</title>
        <desc id={descId}>
          {`${ch.name} (${ch.location}), phase ${phaseId} at ${Math.round(p * 100)}% progress.`}
        </desc>
        {chapter === 0 && <CellSchematic D={bundle.display} M={bundle.molecular} p={p} />}
        {chapter === 1 && <TranscriptionSchematic D={bundle.display} M={bundle.molecular} p={p} />}
        {chapter === 2 && <ProcessingSchematic D={bundle.display} M={bundle.molecular} p={p} />}
        {chapter === 3 && <ExportSchematic D={bundle.display} M={bundle.molecular} p={p} />}
        {chapter === 4 && <TranslationSchematic D={bundle.display} M={bundle.molecular} p={p} />}
      </svg>
    </div>
  )
}
