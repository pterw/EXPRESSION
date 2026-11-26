// Shared optical look: molecular palette (fixed across chapters) + per-chapter stage profiles.
// Pure data, no Three.js runtime import, so the DOM shell and fallback can use it too.
// Colours are sRGB hex inputs; Three.js converts them to linear working space once.

export const MOLECULAR_COLORS = {
  dna: "#569AAF",
  dnaAlt: "#91D0DB",
  rna: "#E6A052",
  machinery: "#8389AB",
  machineryAlt: "#A9A6C5",
  peptide: "#E9D6AC",
  intron: "#AC91C9",
  trna: "#87B5A0",
  /** Export receptor: a rose unique to the escort proteins, distinct from pore / machinery violet. */
  receptor: "#D9768E",
  membrane: "#86B7A4",
  nucleus: "#678DA8",
  mitochondria: "#BC896D",
  /** Rough / smooth ER: muted periwinkle, clearly apart from the green cell membrane. */
  er: "#7296C0",
  /** Spliceosome subunits: U1 (5′ site) indigo, U2 (branch point) moss — distinct from the body and intron. */
  u1: "#5466B0",
  u2: "#7E9C6A",
  golgi: "#A78CA6",
} as const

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
    groundColor: "#1E3138",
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
    groundColor: "#1A2C33",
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
    groundColor: "#1E3138",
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
    groundColor: "#22414C",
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
    groundColor: "#22353B",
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
export const SHAPE_BASELINE: ShapeMultipliers = { key: 1.5, fill: 0.5, rim: 1.9, hemi: 0.42, ambient: 0.35, env: 0.65, exposure: 1.04 }
/** Literal snapshot of the accepted cad4500 multipliers ("Previous" in the comparison). Do not edit. */
export const SHAPE_PREVIOUS: ShapeMultipliers = { key: 1.3, fill: 0.85, rim: 1.6, hemi: 0.42, ambient: 0.35, env: 0.85, exposure: 1.04 }
/**
 * Studio candidate: the broad environment key carries more of the form, so the direct key steps down
 * and fill drops for a deeper lit-to-shadow gradient; rim restrained; hemisphere / ambient trimmed so
 * the shadow side is defined by the environment's fill panel rather than flat ambient. Exposure kept.
 */
export const SHAPE_STUDIO: ShapeMultipliers = { key: 1.12, fill: 0.7, rim: 1.25, hemi: 0.4, ambient: 0.3, env: 0.92, exposure: 1.04 }

/**
 * Authored studio environment (PMREM source). Positions match the direct rig directions
 * (key [-6,9,8], fill [8,1.5,6], rim [3,6,-10]); radiance ratio key : fill : rim = 4 : 1 : 2.
 * Linear radiance values, artistic starting points (not photometric units).
 */
export const STUDIO_ENV = {
  radius: 14,
  enclosureColor: "#8FA3AC",
  /** Linear multipliers of the enclosure colour overhead / underfoot (≈0.09 / 0.045 linear). */
  enclosureTop: 0.3,
  enclosureBottom: 0.15,
  panels: [
    { name: "key", position: [-6, 8, 7] as [number, number, number], size: [9, 6] as [number, number], color: "#FFF1E1", radiance: 5.0 },
    { name: "fill", position: [7, 2, 5] as [number, number, number], size: [7, 7] as [number, number], color: "#C7E0E5", radiance: 1.25 },
    { name: "rim", position: [3, 6, -9] as [number, number, number], size: [5, 2] as [number, number], color: "#D5ECEB", radiance: 2.5 },
  ],
}

export function stageGradient(look: SceneLook) {
  return `radial-gradient(ellipse 78% 72% at 46% 46%, ${look.backgroundCenter} 0%, ${look.backgroundEdge} 100%)`
}
