// Task 05: selective soft-scattering APPROXIMATION (illustrative, not measured SSS or a volume solver).
//
// Thin membranes / proteins seen against the key light pick up a little light "through" them: an
// opt-in PBR extension adds a bounded, tinted term in the linear lighting stage (before
// <opaque_fragment>, i.e. before fog, tone mapping and sRGB output). The term is driven by:
//   back      smoothstep(-0.2, 0.9, -dot(N, L)) — faces turned away from the key (soft into the terminator)
//   viewAlign 0.5 + 0.5·clamp(dot(V, -L), 0, 1) — broad: strongest when looking towards the light
//   thin      1 − thickness proxy (per material, normalized [0, 1], authored — not measured)
// scaled by the diffuse albedo, a subdued tint and the accepted key radiance, and capped at 25% of
// the albedo. L is the key's fixed WORLD direction converted with the live viewMatrix, so it stays
// world-locked while orbiting (no camera headlight, no Fresnel rim). Alpha, depth, sorting,
// emissive (selection) and render order are untouched. One shared 0/1 uniform toggles it.
import * as THREE from "three"
import { lookSettings } from "./lookSettings"
import { extendMaterialShader } from "./shaderExtension"

export type ScatterProfile = {
  /** Fraction of key radiance × albedo added at full backlight (membrane ~0.025–0.06). */
  strength: number
  /** Illustrative normalized thickness [0, 1] (0 = very thin, 1 = no scattering). */
  thickness: number
  /** Subdued tint (sRGB input, converted to linear by THREE.Color). */
  tint: THREE.Color
}

/** Shared uniforms (stable objects). The rig publishes the accepted key light into them. */
export const XP_SCATTER_AMP = { value: lookSettings.get().scatter ? 1 : 0 }
lookSettings.subscribe(() => {
  const next = lookSettings.get().scatter ? 1 : 0
  if (XP_SCATTER_AMP.value !== next) XP_SCATTER_AMP.value = next
})
/** Surface-to-light direction of the key in world space (normalized). */
export const XP_SCATTER_KEY_DIR = { value: new THREE.Vector3(-6, 9, 8).normalize() }
/** Key radiance (linear colour × intensity), published by the rig per chapter / lighting mode. */
export const XP_SCATTER_KEY = { value: new THREE.Color(1, 1, 1).multiplyScalar(2) }

/** Called by the rig whenever the key changes (never per frame). */
export function publishScatterKey(
  color: THREE.Color,
  intensity: number,
  position: [number, number, number]
) {
  XP_SCATTER_KEY.value.copy(color).multiplyScalar(Math.max(0, intensity))
  XP_SCATTER_KEY_DIR.value.set(...position).normalize()
}

const VERSION = "xpScatter-v1"

const FRAG_DECL = /* glsl */ `
uniform float uXpScatterAmp;
uniform float uXpScatterStrength;
uniform float uXpScatterThin;
uniform vec3 uXpScatterTint;
uniform vec3 uXpScatterKey;
uniform vec3 uXpScatterKeyDir;`

const FRAG_ADD = /* glsl */ `
if (uXpScatterAmp > 0.0) {
  // World-locked key direction in view space (viewMatrix is live, so it tracks orbit correctly).
  vec3 xpScL = normalize((viewMatrix * vec4(uXpScatterKeyDir, 0.0)).xyz);
  vec3 xpScV = normalize(vViewPosition);
  float xpScBack = smoothstep(-0.2, 0.9, -dot(normal, xpScL));
  float xpScView = 0.5 + 0.5 * clamp(dot(xpScV, -xpScL), 0.0, 1.0);
  vec3 xpScAdd = diffuseColor.rgb * uXpScatterTint * uXpScatterKey
    * (uXpScatterStrength * uXpScatterThin * xpScBack * xpScView * uXpScatterAmp);
  // Bounded relative to the albedo: lifts backlit thin regions, never reads as emission.
  outgoingLight += min(xpScAdd, diffuseColor.rgb * 0.3);
}`

/**
 * Attaches the soft-scattering extension via `extendMaterialShader`. Idempotent per material; skips
 * with a warning if the r170 lighting anchors are missing.
 */
export function applySoftScatter<T extends THREE.MeshPhysicalMaterial>(
  material: T,
  profile: ScatterProfile
): T {
  const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)
  return extendMaterialShader(material, {
    id: "xpScatter",
    key: VERSION,
    uniforms: {
      uXpScatterAmp: XP_SCATTER_AMP,
      uXpScatterKey: XP_SCATTER_KEY,
      uXpScatterKeyDir: XP_SCATTER_KEY_DIR,
      uXpScatterStrength: {
        value: Number.isFinite(profile.strength) ? Math.min(0.2, Math.max(0, profile.strength)) : 0,
      },
      uXpScatterThin: { value: 1 - clamp01(profile.thickness) },
      uXpScatterTint: { value: profile.tint.clone() },
    },
    slots: {
      fragmentCommon: FRAG_DECL,
      fragmentLight: FRAG_ADD,
    },
    requireFragment: ["vec3 outgoingLight"],
  })
}

/**
 * ONE universal profile (revised after review: the 0.045 pilot was negligible). Albedo-relative, so
 * each element keeps its own hue and gets the same relative lift: at full backlight about 0.15 × 0.7 ×
 * key (≈ 2.2) ≈ 0.23 of its albedo (cap 0.3 not reached). Neutral warm tint (no per-element hue shift).
 */
export const SCATTER: ScatterProfile = {
  strength: 0.15,
  thickness: 0.3,
  tint: new THREE.Color("#FFE9DC"),
}

export interface FresnelRimProfile {
  color: THREE.Color | string | number
  power: number
  strength: number
}

interface FresnelUniforms {
  uXpFresnelColor: { value: THREE.Color }
  uXpFresnelPower: { value: number }
  uXpFresnelStrength: { value: number }
}

const fresnelUniformMap = new WeakMap<THREE.Material, FresnelUniforms>()

const FRESNEL_VERSION = "xpFresnel-v1"

const FRESNEL_DECL = /* glsl */ `
uniform vec3 uXpFresnelColor;
uniform float uXpFresnelPower;
uniform float uXpFresnelStrength;`

const FRESNEL_ADD = /* glsl */ `
if (uXpFresnelStrength > 0.0) {
  vec3 xpFrV = normalize(vViewPosition);
  vec3 xpFrN = normalize(normal);
  float xpFrTerm = pow(clamp(1.0 - abs(dot(xpFrN, xpFrV)), 0.0, 1.0), uXpFresnelPower);
  outgoingLight += uXpFresnelColor * (xpFrTerm * uXpFresnelStrength);
}`

function safeFresnelPower(v: number) {
  return Number.isFinite(v) && v > 0 ? Math.min(8, Math.max(0.5, v)) : 2.5
}

function safeFresnelStrength(v: number) {
  return Number.isFinite(v) && v >= 0 ? Math.min(1, v) : 0
}

/**
 * Attaches a view-space grazing Fresnel rim extension via `extendMaterialShader`.
 * Uniform edits via `updateFresnelRim` mutate existing uniforms without recompiling.
 */
export function applyFresnelRim<T extends THREE.MeshPhysicalMaterial>(
  material: T,
  profile: FresnelRimProfile
): T {
  const uniforms: FresnelUniforms = {
    uXpFresnelColor: { value: new THREE.Color(profile.color) },
    uXpFresnelPower: { value: safeFresnelPower(profile.power) },
    uXpFresnelStrength: { value: safeFresnelStrength(profile.strength) },
  }
  fresnelUniformMap.set(material, uniforms)
  return extendMaterialShader(material, {
    id: "xpFresnel",
    key: FRESNEL_VERSION,
    uniforms: {
      uXpFresnelColor: uniforms.uXpFresnelColor,
      uXpFresnelPower: uniforms.uXpFresnelPower,
      uXpFresnelStrength: uniforms.uXpFresnelStrength,
    },
    slots: {
      fragmentCommon: FRESNEL_DECL,
      fragmentLight: FRESNEL_ADD,
    },
    requireFragment: ["vec3 outgoingLight"],
  })
}

/** Updates an attached Fresnel rim extension in-place (zero program recompile or version bump). */
export function updateFresnelRim(
  material: THREE.Material,
  patch: Partial<FresnelRimProfile>
): boolean {
  const u = fresnelUniformMap.get(material)
  if (!u) return false
  if (patch.color !== undefined) u.uXpFresnelColor.value.set(patch.color)
  if (patch.power !== undefined) u.uXpFresnelPower.value = safeFresnelPower(patch.power)
  if (patch.strength !== undefined) u.uXpFresnelStrength.value = safeFresnelStrength(patch.strength)
  return true
}
