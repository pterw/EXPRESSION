// Task 03 pilot: UV-independent meso/micro surface finish for existing PBR materials.
//
// An opt-in onBeforeCompile extension (chained after any existing hook) that samples a smooth,
// zero-centred two-octave 3D value noise in OBJECT-LOCAL rest space (captured after <begin_vertex>),
// so the finish stays attached when the mesh moves, rotates or scales. One sample drives:
//   colour     diffuseColor.rgb *= 1 + n · colourAmount        (alpha untouched)
//   roughness  roughnessFactor += n · roughnessAmount, clamped to [0.15, 1]
//   normal     surface-gradient bump (Mikkelsen) from screen-space derivatives of -vViewPosition,
//              height = n · bumpHeight (local units, × object scale), tilt bounded to ~12°.
// Both octaves fade smoothly as their features approach pixel size (no aliasing, no LOD pops).
// A single shared amplitude uniform (About → Surface finish) zeroes every channel without recompiling.
import * as THREE from "three"
import { lookSettings, type SurfaceFinishLevel } from "./lookSettings"
import { extendMaterialShader } from "./shaderExtension"
import {
  applyFresnelRim,
  applySoftScatter,
  SCATTER,
  type FresnelRimProfile,
  type ScatterProfile,
} from "./softScatter"

export type SurfaceProfile = {
  /** Broad-octave frequency in cycles per local unit (fine octave = 3×). */
  frequency: number
  /** Multiplicative linear colour variation (e.g. 0.035 = ±3.5%). */
  colourAmount: number
  /** Absolute roughness variation. */
  roughnessAmount: number
  /** Bump height in local geometry units (not an angle or pixel count). */
  bumpHeight: number
}

/**
 * Shared amplitude for every finished material (stable object; never reallocated):
 * 0 = Off, 1 = On, EXAGGERATE = review-only ×3 so the code path is unmistakable in preview.
 */
export const EXAGGERATE = 3
const level = (finish: SurfaceFinishLevel) =>
  finish === "off" ? 0 : finish === "x3" ? EXAGGERATE : 1
export const XP_FINISH_AMP = { value: level(lookSettings.get().finish) }
lookSettings.subscribe(() => {
  const next = level(lookSettings.get().finish)
  if (XP_FINISH_AMP.value !== next) XP_FINISH_AMP.value = next
})
const DEV = !!(import.meta as { env?: { DEV?: boolean } }).env?.DEV
let compiled = 0

const VERSION = "xpFinish-v2"

const VERT_DECL = /* glsl */ `
varying vec3 vXpFinishPos;
varying float vXpFinishScale;`
const VERT_BODY = /* glsl */ `
vXpFinishPos = transformed;
vXpFinishScale = length((modelMatrix * vec4(1.0, 0.0, 0.0, 0.0)).xyz);`

const FRAG_DECL = /* glsl */ `
uniform float uXpFinishAmp;
uniform float uXpFinishFreq;
uniform float uXpFinishColour;
uniform float uXpFinishRough;
uniform float uXpFinishBump;
uniform vec3 uXpFinishOffset;
varying vec3 vXpFinishPos;
varying float vXpFinishScale;
float xpFinishHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.71, 0.113, 0.419));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
// Smooth value noise, zero-centred in [-1, 1].
float xpFinishNoise(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  vec3 u = f * f * (3.0 - 2.0 * f);
  float a = mix(xpFinishHash(i), xpFinishHash(i + vec3(1.0, 0.0, 0.0)), u.x);
  float b = mix(xpFinishHash(i + vec3(0.0, 1.0, 0.0)), xpFinishHash(i + vec3(1.0, 1.0, 0.0)), u.x);
  float c = mix(xpFinishHash(i + vec3(0.0, 0.0, 1.0)), xpFinishHash(i + vec3(1.0, 0.0, 1.0)), u.x);
  float d = mix(xpFinishHash(i + vec3(0.0, 1.0, 1.0)), xpFinishHash(i + vec3(1.0, 1.0, 1.0)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z) * 2.0 - 1.0;
}`

/** Sample once (shared by colour, roughness and normal); then the colour tint. */
const FRAG_SAMPLE = /* glsl */ `
vec3 xpFinishP = (vXpFinishPos + uXpFinishOffset) * uXpFinishFreq;
// Broad cycles per pixel: fade each octave as its features approach pixel size.
float xpFinishFoot = length(fwidth(vXpFinishPos)) * uXpFinishFreq;
float xpFinishFadeB = 1.0 - smoothstep(0.2, 0.5, xpFinishFoot);
float xpFinishFadeF = 1.0 - smoothstep(0.2, 0.5, xpFinishFoot * 3.0);
float xpFinishN = (xpFinishNoise(xpFinishP) * xpFinishFadeB
  + 0.38 * xpFinishFadeF * xpFinishNoise(xpFinishP * 3.0 + vec3(17.3, 5.1, 9.7))) / 1.38;
// Value noise clusters near zero (typical |n| ≈ 0.3); stretch contrast smoothly without hard-clamp flat plateaus.
float xpFinishRaw = xpFinishN * 1.85;
xpFinishN = xpFinishRaw / (1.0 + 0.55 * abs(xpFinishRaw));
diffuseColor.rgb *= 1.0 + xpFinishN * uXpFinishColour * uXpFinishAmp;`

const FRAG_ROUGH = /* glsl */ `
if (uXpFinishAmp > 0.0) roughnessFactor = clamp(roughnessFactor + xpFinishN * uXpFinishRough * uXpFinishAmp, 0.15, 1.0);`

const FRAG_NORMAL = /* glsl */ `
{
  // Surface-gradient bump (UV-free). Height lies along the shaded normal; derivatives are taken
  // before any branch so they stay in uniform control flow.
  float xpH = xpFinishN * uXpFinishBump * vXpFinishScale * uXpFinishAmp;
  vec3 xpDpx = dFdx(-vViewPosition);
  vec3 xpDpy = dFdy(-vViewPosition);
  float xpDhx = dFdx(xpH);
  float xpDhy = dFdy(xpH);
  vec3 xpR1 = cross(xpDpy, normal);
  vec3 xpR2 = cross(normal, xpDpx);
  float xpDet = dot(xpDpx, xpR1);
  if (abs(xpDet) > 1e-14) {
    vec3 xpG = (xpDhx * xpR1 + xpDhy * xpR2) / xpDet;
    float xpGl = length(xpG);
    // Skip degenerate / non-finite gradients; bound the tilt (~12° at On, wider only when exaggerated).
    if (xpGl > 1e-8 && xpGl < 1e4) {
      xpG *= min(1.0, 0.21 * max(1.0, uXpFinishAmp) / xpGl);
      normal = normalize(normal - xpG);
    }
  }
}`

/**
 * Attaches the UV-independent surface finish extension to `material` via `extendMaterialShader`.
 * The colour tint runs in `fragmentColorTint`, guaranteeing it executes after any base/lumen colour
 * assignment without caller ordering flags. Idempotent per material.
 */
export function applySurfaceFinish<T extends THREE.MeshPhysicalMaterial>(
  material: T,
  profile: SurfaceProfile,
  options: {
    name?: string
    /**
     * Added to the local sample position: give parts of one assembly their rest offset in the shared
     * parent space so the field continues across their joins instead of restarting per mesh.
     */
    offset?: [number, number, number]
  } = {}
): T {
  if (options.name) material.name = options.name
  const safe = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)
  return extendMaterialShader(material, {
    id: "xpFinish",
    key: VERSION,
    uniforms: {
      uXpFinishAmp: XP_FINISH_AMP,
      uXpFinishFreq: { value: safe(profile.frequency) },
      uXpFinishColour: { value: safe(profile.colourAmount) },
      uXpFinishRough: { value: safe(profile.roughnessAmount) },
      uXpFinishBump: { value: safe(profile.bumpHeight) },
      uXpFinishOffset: { value: new THREE.Vector3(...(options.offset ?? [0, 0, 0])) },
    },
    slots: {
      vertexCommon: VERT_DECL,
      vertexBegin: VERT_BODY,
      fragmentCommon: FRAG_DECL,
      fragmentColorTint: FRAG_SAMPLE,
      fragmentRoughness: FRAG_ROUGH,
      fragmentNormal: FRAG_NORMAL,
    },
    onApplied: (mat) => {
      if (DEV)
        console.info(
          `[EXPRESSION] surface finish patched into shader #${++compiled} (${mat.name || mat.type})`
        )
    },
  })
}

/** A common surface scale for the two subunits and the softer inner wall. */
export const RIBOSOME_FINISH: SurfaceProfile = {
  frequency: 5,
  colourAmount: 0.105,
  roughnessAmount: 0.14,
  bumpHeight: 0.014,
}
/** Interior wall behind the Reveal front: same field, slightly softer so the two layers don't compete. */
export const RIBOSOME_INNER_FINISH: SurfaceProfile = {
  frequency: 5,
  colourAmount: 0.06,
  roughnessAmount: 0.1,
  bumpHeight: 0.01,
}

/* ---------- Task 04: family rollout (relative to the accepted pilot) ---------- */

/**
 * Build a family profile from multipliers of the accepted pilot (RIBOSOME_FINISH = 1×).
 * `frequency` is chosen per object so the visible feature count matches the intent (pilot ≈ 17.5
 * broad cycles across a 3.5-unit ribosome). Bump strength is RELATIVE SLOPE: the height is scaled by
 * pilotFreq / frequency, so a broader field gets proportionally taller, equally gentle relief.
 */
export function familyProfile(
  frequency: number,
  colour: number,
  roughness: number,
  bump: number
): SurfaceProfile {
  const P = RIBOSOME_FINISH
  return {
    frequency,
    colourAmount: P.colourAmount * colour,
    roughnessAmount: P.roughnessAmount * roughness,
    bumpHeight: (P.bumpHeight * P.frequency * bump) / frequency,
  }
}

/**
 * Uniform finish (revised after review): every element gets the SAME relative change. Feature size
 * is normalized to the object (PILOT_CYCLES broad cycles across its size, as on the accepted
 * ribosome), colour and roughness amplitudes equal the pilot, and the bump keeps the pilot's slope
 * (height scales with feature size). Previously the cell families were deliberately weaker and
 * coarser, which is why the cell scene changed much less than the polymerase.
 */
export const PILOT_CYCLES = RIBOSOME_FINISH.frequency * 3.5
export function sizedProfile(size: number, bump = 1): SurfaceProfile {
  return familyProfile(PILOT_CYCLES / Math.max(0.1, size), 1, 1, bump)
}

/** Largest bounding-box extent of a geometry in its LOCAL units (the space the finish samples). */
export function geoSize(geo: THREE.BufferGeometry) {
  if (!geo.boundingBox) geo.computeBoundingBox()
  const b = geo.boundingBox
  if (!b || b.isEmpty()) return 1
  return Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z)
}

const auditRows: {
  name: string
  size: number
  freq: number
  colour: number
  rough: number
  slope: number
}[] = []
let auditTimer: ReturnType<typeof setTimeout> | null = null
/**
 * Uniform profile measured from the actual geometry (feature count per object = PILOT_CYCLES), with
 * a dev-console audit row so the per-element relative change can be checked.
 * `slope` = broad-octave bump slope (2π·h·f), identical for every element at bump = 1.
 */
export function finishFor(
  name: string,
  geo: THREE.BufferGeometry | THREE.BufferGeometry[],
  bump = 1
): SurfaceProfile {
  const size = Array.isArray(geo) ? Math.max(...geo.map(geoSize)) : geoSize(geo)
  const p = sizedProfile(size, bump)
  if (DEV) {
    auditRows.push({
      name,
      size: +size.toFixed(2),
      freq: +p.frequency.toFixed(2),
      colour: p.colourAmount,
      rough: p.roughnessAmount,
      slope: +(2 * Math.PI * p.bumpHeight * p.frequency).toFixed(3),
    })
    if (auditTimer) clearTimeout(auditTimer)
    auditTimer = setTimeout(() => {
      console.info(
        "[EXPRESSION] surface finish audit (same colour / roughness / slope = same relative change):"
      )
      console.table(auditRows.splice(0))
    }, 0)
  }
  return p
}

export type BiologicalMaterialClass =
  | "lipidMembrane"
  | "nucleicAcid"
  | "enzymeGlobular"
  | "activeSite"

export interface BiologicalPreset {
  readonly roughness: number
  readonly metalness: number
  readonly clearcoat: number
  readonly clearcoatRoughness: number
  readonly finish: SurfaceProfile
  readonly fresnel?: FresnelRimProfile
  readonly scatter?: ScatterProfile
}

/** Named biological material-class presets differentiating membrane, nucleic acid, enzyme, and catalytic surfaces. */
export const BIOLOGICAL_PRESETS: Record<BiologicalMaterialClass, BiologicalPreset> = {
  lipidMembrane: {
    roughness: 0.42,
    metalness: 0.02,
    clearcoat: 0.16,
    clearcoatRoughness: 0.35,
    finish: { frequency: 4.2, colourAmount: 0.08, roughnessAmount: 0.12, bumpHeight: 0.012 },
    fresnel: { color: "#A9DCE8", power: 2.6, strength: 0.24 },
    scatter: SCATTER,
  },
  nucleicAcid: {
    roughness: 0.68,
    metalness: 0,
    clearcoat: 0,
    clearcoatRoughness: 0.5,
    finish: { frequency: 7, colourAmount: 0.06, roughnessAmount: 0.08, bumpHeight: 0.008 },
    fresnel: { color: "#88BFD6", power: 3.2, strength: 0.1 },
  },
  enzymeGlobular: {
    roughness: 0.35,
    metalness: 0.04,
    clearcoat: 0.08,
    clearcoatRoughness: 0.28,
    finish: RIBOSOME_FINISH,
    fresnel: { color: "#B8D6F0", power: 2.8, strength: 0.18 },
    scatter: { strength: 0.1, thickness: 0.45, tint: SCATTER.tint },
  },
  activeSite: {
    roughness: 0.28,
    metalness: 0.05,
    clearcoat: 0.22,
    clearcoatRoughness: 0.2,
    finish: { frequency: 6.5, colourAmount: 0.05, roughnessAmount: 0.06, bumpHeight: 0.007 },
    fresnel: { color: "#FFE5B8", power: 2.2, strength: 0.3 },
  },
}

/**
 * Applies a biological material class preset onto `material` while preserving its semantic base color.
 */
export function applyBiologicalPreset<T extends THREE.MeshPhysicalMaterial>(
  material: T,
  presetClass: BiologicalMaterialClass,
  options: { name?: string; offset?: [number, number, number] } = {}
): T {
  const preset = BIOLOGICAL_PRESETS[presetClass]
  material.roughness = preset.roughness
  material.metalness = preset.metalness
  material.clearcoat = preset.clearcoat
  material.clearcoatRoughness = preset.clearcoatRoughness
  applySurfaceFinish(material, preset.finish, options)
  if (preset.fresnel) applyFresnelRim(material, preset.fresnel)
  if (preset.scatter) applySoftScatter(material, preset.scatter)
  return material
}
