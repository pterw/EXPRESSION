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

export function stageGradient(look: SceneLook) {
  return `radial-gradient(ellipse 78% 72% at 46% 46%, ${look.backgroundCenter} 0%, ${look.backgroundEdge} 100%)`
}
