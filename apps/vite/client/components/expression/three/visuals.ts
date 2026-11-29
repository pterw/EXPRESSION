// Shared optical look: molecular palette (fixed across chapters) + per-chapter stage profiles.
// Pure data, no Three.js runtime import, so the DOM shell and fallback can use it too.
// Colours are sRGB hex inputs; Three.js converts them to linear working space once.
import { getPaletteMode, subscribePaletteMode, type PaletteMode } from "./lookPreview"

// Task 02 palette (against the accepted studio light). Previous cad4500 values in trailing comments.
const MOLECULAR_TASK02 = {
  dna: "#498DA5", // was #569AAF
  dnaAlt: "#91CBD5", // was #91D0DB
  rna: "#DCA14B", // was #E6A052
  machinery: "#777EA4", // was #8389AB
  machineryAlt: "#9893B7", // was #A9A6C5
  peptide: "#E9D6AC",
  intron: "#AC91C9",
  trna: "#699F89", // was #87B5A0 (tRNA body)
  /** Export receptor: a rose unique to the escort proteins, distinct from pore / machinery violet. */
  receptor: "#D9768E",
  membrane: "#7BAA99", // was #86B7A4
  nucleus: "#6287A5", // was #678DA8
  mitochondria: "#BC896D",
  /** Rough / smooth ER: muted periwinkle, clearly apart from the green cell membrane. */
  er: "#678FBA", // was #7296C0
  /** Spliceosome subunits: U1 (5′ site) indigo, U2 (branch point) moss — distinct from the body and intron. */
  u1: "#5466B0",
  u2: "#7E9C6A",
  /** Golgi actual surface (was an unused #A78CA6 here while the scene hardcoded #C3829F). */
  golgi: "#B87699",
} as const

/**
 * Authored variants that sit beside a semantic role (one source each; previously hardcoded at the
 * callsites). Interior / accent tones stay deliberately distinct from their parent role.
 */
const ORGANELLE_TASK02 = {
  /** tRNA anticodon end (vertex-colour blend target from MOLECULAR_COLORS.trna). Was #5F8A76. */
  trnaAnticodon: "#4F7D6B",
  /** Translation small subunit: cooler slate-blue of the machinery family. Was #7D93BE. */
  ribosomeSmall: "#7088B1",
  /** Large-subunit interior wall seen through Reveal: a step deeper than machineryAlt. Was #77749E. */
  ribosomeInner: "#6B6890",
  /** Golgi lumen (deep wine) behind the rose surface. */
  golgiLumen: "#76405E",
  /** Release factor: coral, apart from the ribosome and tRNAs. */
  releaseFactor: "#E07A5F",
  /** Pol II domains: distinct members of the machinery family (core = machinery #777EA4). */
  polJaw: "#5E6C9C", // deeper blue slate (was #6B7194; cad4500 #767C9E)
  polStalk: "#A089B8", // warmer lilac (was #8E8BB1; cad4500 #9A98BC)
  polKnob: "#8493BF", // cooler periwinkle (was #8186A8; cad4500 #8C90B0)
  polClamp: "#928ABB", // lavender front clamp calibrated for clear surface relief under key light
} as const

/**
 * Legend / fallback swatches (UI only, never shader inputs). Slightly lighter than the physical base
 * colours where a small swatch on the dark UI would otherwise read muddy.
 */
const DISPLAY_TASK02 = {
  dna: "#5A9DB4",
  dnaAlt: "#9BD2DB",
  rna: "#E2A955",
  machinery: "#868DB2",
  machineryAlt: "#A5A0C3",
  peptide: "#E9D6AC",
  intron: "#AC91C9",
  trna: "#7AAE98",
  receptor: "#D9768E",
  u1: "#5D6FBA",
  u2: "#7E9C6A",
  factor: ORGANELLE_TASK02.releaseFactor,
  ribosomeSmall: "#7C93BB",
} as const
type Palette<T> = { -readonly [K in keyof T]: string }
type Finish = { trnaCoat: number; chromatinCoat: number; rungCoat: number }
const FINISH_TASK02: Finish = { trnaCoat: 0.1, chromatinCoat: 0.1, rungCoat: 0.1 }

/*
 * DEV-ONLY palette comparison (About → Palette). Literal snapshot of the pre-Task-02 (cad4500 + Task 01)
 * colours, including the values that were hardcoded at callsites. Remove with the comparison control.
 */
const MOLECULAR_PREVIOUS: Palette<typeof MOLECULAR_TASK02> = {
  ...MOLECULAR_TASK02,
  dna: "#569AAF",
  dnaAlt: "#91D0DB",
  rna: "#E6A052",
  machinery: "#8389AB",
  machineryAlt: "#A9A6C5",
  trna: "#87B5A0",
  membrane: "#86B7A4",
  nucleus: "#678DA8",
  er: "#7296C0",
  golgi: "#C3829F",
}
const ORGANELLE_PREVIOUS: Palette<typeof ORGANELLE_TASK02> = {
  ...ORGANELLE_TASK02,
  trnaAnticodon: "#5F8A76",
  ribosomeSmall: "#7D93BE",
  ribosomeInner: "#77749E",
  polJaw: "#767C9E",
  polStalk: "#9A98BC",
  polKnob: "#8C90B0",
  polClamp: "#A9A6C5",
}
const DISPLAY_PREVIOUS: Palette<typeof DISPLAY_TASK02> = {
  ...DISPLAY_TASK02,
  dna: "#569AAF",
  dnaAlt: "#91D0DB",
  rna: "#E6A052",
  machinery: "#8389AB",
  machineryAlt: "#A9A6C5",
  trna: "#87B5A0",
  u1: "#5466B0",
  ribosomeSmall: "#756D9D",
}
const FINISH_PREVIOUS: Finish = { trnaCoat: 0.12, chromatinCoat: 0.12, rungCoat: 0.14 }

/**
 * Live palette records. Read them when materials are built (scene useMemo / build functions), never
 * cache them at module scope: the dev comparison swaps the values and remounts the 3D scenes.
 */
export const MOLECULAR_COLORS: Palette<typeof MOLECULAR_TASK02> = { ...MOLECULAR_TASK02 }
export const ORGANELLE_COLORS: Palette<typeof ORGANELLE_TASK02> = { ...ORGANELLE_TASK02 }
export const DISPLAY_COLORS: Palette<typeof DISPLAY_TASK02> = { ...DISPLAY_TASK02 }
/** Task 02 clearcoat trims (tRNA, chromatin, DNA bases), swapped with the palette. */
export const PALETTE_FINISH: Finish = { ...FINISH_TASK02 }

function applyPalette(mode: PaletteMode) {
  const prev = mode === "previous"
  Object.assign(MOLECULAR_COLORS, prev ? MOLECULAR_PREVIOUS : MOLECULAR_TASK02)
  Object.assign(ORGANELLE_COLORS, prev ? ORGANELLE_PREVIOUS : ORGANELLE_TASK02)
  Object.assign(DISPLAY_COLORS, prev ? DISPLAY_PREVIOUS : DISPLAY_TASK02)
  Object.assign(PALETTE_FINISH, prev ? FINISH_PREVIOUS : FINISH_TASK02)
}
// Subscribed at module load, before any React consumer, so values are swapped before re-render.
applyPalette(getPaletteMode())
subscribePaletteMode(() => {
  applyPalette(getPaletteMode())
  // Review aid: confirms the swap (the 3D scenes then remount and rebuild every material).
  console.info(
    `[EXPRESSION] palette → ${getPaletteMode()}: rna ${MOLECULAR_COLORS.rna}, dna ${MOLECULAR_COLORS.dna}, trna ${MOLECULAR_COLORS.trna}, machinery ${MOLECULAR_COLORS.machinery}`
  )
})

/** CSS custom properties consumed by `.xp-swatch[data-kind=…]` in expression.css. */
export const swatchVars = () =>
  Object.fromEntries(Object.entries(DISPLAY_COLORS).map(([k, v]) => [`--xp-c-${k}`, v])) as Record<
    string,
    string
  >

export type MolecularRole = keyof typeof MOLECULAR_COLORS

/**
 * Optical A/B switches, read once from the URL (no UI). Defaults: refined materials + sculpted light,
 * ambient occlusion OFF until approved in preview.
 *   ?xp-mat=baseline    previous uniform satin materials
 *   ?xp-light=baseline  previous light multipliers (SHAPE_BASELINE)
 *   ?xp-ao=1            experimental GTAO pass (EffectComposer → GTAO → OutputPass)
 */
function readFlags() {
  let q: URLSearchParams | null = null
  try {
    q = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null
  } catch {
    q = null
  }
  return {
    roleMaterials: q?.get("xp-mat") !== "baseline",
    sculptLight: q?.get("xp-light") !== "baseline",
    ao: q?.get("xp-ao") === "1",
  }
}
export const RENDER_FLAGS = readFlags()

export interface SceneLook {
  backgroundCenter: string
  backgroundEdge: string
  fogColor: string
  keyColor: string
  fillColor: string
  rimColor: string
  skyColor: string
  groundColor: string
  keyIntensity: number
  fillIntensity: number
  rimIntensity: number
  hemisphereIntensity: number
  ambientIntensity: number
  envIntensity: number
  exposure: number
}

/** One uniform stage backdrop for every chapter (the cell chapter's). */
const STAGE_BG = { backgroundCenter: "#51717A", backgroundEdge: "#213741", fogColor: "#36535C" }

// Chapter order: cell, transcription, processing, export, translation.
const LOOKS: SceneLook[] = [
  {
    // Same molecular-scale backdrop as the later chapters, shown defocused behind the cell.
    backgroundCenter: "#51717A",
    backgroundEdge: "#213741",
    fogColor: "#36535C",
    keyColor: "#FFF2E0",
    fillColor: "#A6CBD6",
    rimColor: "#C8E6EE",
    skyColor: "#D4E8EC",
    groundColor: "#253D46",
    keyIntensity: 2.0,
    fillIntensity: 0.85,
    rimIntensity: 0.55,
    hemisphereIntensity: 0.62,
    ambientIntensity: 0.07,
    envIntensity: 0.4,
    exposure: 1.05,
  },
  {
    backgroundCenter: "#42636B",
    backgroundEdge: "#172D38",
    fogColor: "#2B4852",
    keyColor: "#FFF0DC",
    fillColor: "#9FC6D8",
    rimColor: "#BFE3F0",
    skyColor: "#CFE6EC",
    groundColor: "#223A43",
    keyIntensity: 2.1,
    fillIntensity: 0.75,
    rimIntensity: 0.55,
    hemisphereIntensity: 0.55,
    ambientIntensity: 0.06,
    envIntensity: 0.35,
    exposure: 1.05,
  },
  {
    backgroundCenter: "#51717A",
    backgroundEdge: "#213741",
    fogColor: "#36535C",
    keyColor: "#FFF0DC",
    fillColor: "#A6CBD6",
    rimColor: "#C8E6EE",
    skyColor: "#D4E8EC",
    groundColor: "#243B44",
    keyIntensity: 2.0,
    fillIntensity: 0.8,
    rimIntensity: 0.5,
    hemisphereIntensity: 0.55,
    ambientIntensity: 0.06,
    envIntensity: 0.35,
    exposure: 1.02,
  },
  {
    backgroundCenter: "#547B80",
    backgroundEdge: "#233C45",
    fogColor: "#385A61",
    keyColor: "#FFEFD8",
    fillColor: "#A2CCD8",
    rimColor: "#CBE8EF",
    skyColor: "#F3E7D2",
    groundColor: "#2F5563",
    keyIntensity: 1.95,
    fillIntensity: 0.8,
    rimIntensity: 0.5,
    hemisphereIntensity: 0.6,
    ambientIntensity: 0.06,
    envIntensity: 0.35,
    exposure: 1.0,
  },
  {
    backgroundCenter: "#536D72",
    backgroundEdge: "#253941",
    fogColor: "#37525A",
    keyColor: "#FFE9CC",
    fillColor: "#A7C8D1",
    rimColor: "#D0E6EC",
    skyColor: "#E2EEE8",
    groundColor: "#2E4A52",
    keyIntensity: 2.15,
    fillIntensity: 0.75,
    rimIntensity: 0.5,
    hemisphereIntensity: 0.55,
    ambientIntensity: 0.06,
    envIntensity: 0.35,
    exposure: 1.0,
  },
]

export const SCENE_LOOKS: SceneLook[] = LOOKS.map((l) => ({ ...l, ...STAGE_BG }))

/** Multipliers applied on top of each chapter look by the shared rig. */
export interface ShapeMultipliers {
  key: number
  fill: number
  rim: number
  hemi: number
  ambient: number
  env: number
  exposure: number
}
/** Legacy ?xp-light=baseline multipliers (pre-sculpt pass). */
export const SHAPE_BASELINE: ShapeMultipliers = {
  key: 1.5,
  fill: 0.5,
  rim: 1.9,
  hemi: 0.42,
  ambient: 0.35,
  env: 0.65,
  exposure: 1.04,
}
/** Literal snapshot of the accepted cad4500 multipliers ("Previous" in the comparison). Do not edit. */
export const SHAPE_PREVIOUS: ShapeMultipliers = {
  key: 1.3,
  fill: 0.85,
  rim: 1.6,
  hemi: 0.42,
  ambient: 0.35,
  env: 0.85,
  exposure: 1.04,
}
/**
 * Studio candidate: the broad environment key carries more of the form, so the direct key steps down
 * and fill drops for a deeper lit-to-shadow gradient; rim restrained; hemisphere / ambient trimmed so
 * the shadow side is defined by the environment's fill panel rather than flat ambient. Exposure kept.
 */
export const SHAPE_STUDIO: ShapeMultipliers = {
  key: 1.12,
  fill: 0.7,
  rim: 1.25,
  hemi: 0.4,
  ambient: 0.3,
  env: 0.92,
  exposure: 1.04,
}

/**
 * Authored studio environment (PMREM source). Main softboxes align with the direct rig
 * (key [-6,9,8], fill [8,1.5,6], broadened rim [3,6,-9]) plus a subtle rear-left bounce and
 * lower-hemisphere fill so 360° orbit views (back of Cell, Pol II, nuclear basket, ribosome
 * underside) retain rich sculptural form turn without competing with the front key.
 */
export const STUDIO_ENV = {
  radius: 14,
  enclosureColor: "#8FA3AC",
  /** Linear multipliers of the enclosure colour overhead / underfoot. */
  enclosureTop: 0.3,
  enclosureBottom: 0.21,
  panels: [
    {
      name: "key",
      position: [-6, 8, 7] as [number, number, number],
      size: [9, 6] as [number, number],
      color: "#FFF1E1",
      radiance: 5.0,
    },
    {
      name: "fill",
      position: [7, 2, 5] as [number, number, number],
      size: [7, 7] as [number, number],
      color: "#C7E0E5",
      radiance: 1.25,
    },
    {
      name: "rim",
      position: [3, 6, -9] as [number, number, number],
      size: [9, 5] as [number, number],
      color: "#D5ECEB",
      radiance: 1.75,
    },
    {
      name: "backFill",
      position: [-8, 0.5, -7] as [number, number, number],
      size: [9, 6] as [number, number],
      color: "#A9C8D4",
      radiance: 0.95,
    },
    {
      name: "underBounce",
      position: [0, -9, 1] as [number, number, number],
      size: [11, 11] as [number, number],
      color: "#7FA2AC",
      radiance: 0.62,
    },
  ],
}

export function stageGradient(look: SceneLook) {
  return `radial-gradient(ellipse 78% 72% at 46% 46%, ${look.backgroundCenter} 0%, ${look.backgroundEdge} 100%)`
}
