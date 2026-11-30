// Task 03 pilot: UV-independent meso/micro surface finish for existing PBR materials.
//
// An opt-in onBeforeCompile extension (chained after any existing hook) that samples a smooth,
// zero-centred two-octave 3D value noise in OBJECT-LOCAL rest space (captured after <begin_vertex>),
// so the finish stays attached when the mesh moves, rotates or scales. One sample drives:
//   colour     diffuseColor.rgb *= 1 + n · colourAmount        (alpha untouched)
//   roughness  roughnessFactor += n · roughnessAmount, clamped to [0.15, 1]
//   normal     surface-gradient bump (Mikkelsen) from screen-space derivatives of -vViewPosition,
//              height = n · bumpHeight (local units, × object scale), tilt bounded to ~9°.
// Both octaves fade smoothly as their features approach pixel size (no aliasing, no LOD pops).
// A single shared amplitude uniform (About → Surface finish) zeroes every channel without recompiling.
import * as THREE from "three"
import {
  getSurfaceFinishEnabled,
  getSurfaceFinishExaggerated,
  subscribeSurfaceFinishEnabled,
} from "./lookPreview"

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
const level = () =>
  getSurfaceFinishEnabled() ? (getSurfaceFinishExaggerated() ? EXAGGERATE : 1) : 0
export const XP_FINISH_AMP = { value: level() }
subscribeSurfaceFinishEnabled(() => {
  XP_FINISH_AMP.value = level()
})
const DEV = !!(import.meta as { env?: { DEV?: boolean } }).env?.DEV
let compiled = 0

const VERSION = "xpFinish-v1"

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
  + 0.25 * xpFinishFadeF * xpFinishNoise(xpFinishP * 3.0 + vec3(17.3, 5.1, 9.7))) / 1.25;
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

function insertAfter(src: string, anchor: string, code: string) {
  return src.replace(anchor, `${anchor}\n${code}`)
}
function insertBefore(src: string, anchor: string, code: string) {
  return src.replace(anchor, `${code}\n${anchor}`)
}

/**
 * Chains the finish after the material's existing onBeforeCompile and keeps its program cache key
 * (prefix) so prior shader variants never collide. Idempotent per material.
 * tintAfterLumen: insert the colour tint just before <alphamap_fragment>, i.e. after any colour a
 * previous hook wrote at <color_fragment> (lumen materials), instead of right after <color_fragment>.
 */
export function applySurfaceFinish<T extends THREE.MeshPhysicalMaterial>(
  material: T,
  profile: SurfaceProfile,
  options: {
    tintAfterLumen?: boolean
    name?: string
    /**
     * Added to the local sample position: give parts of one assembly their rest offset in the shared
     * parent space so the field continues across their joins instead of restarting per mesh.
     */
    offset?: [number, number, number]
  } = {}
): T {
  const ud = material.userData as { xpFinish?: boolean }
  if (ud.xpFinish) return material
  ud.xpFinish = true
  if (options.name) material.name = options.name
  const safe = (v: number) => (Number.isFinite(v) && v > 0 ? v : 0)
  const uniforms = {
    uXpFinishAmp: XP_FINISH_AMP,
    uXpFinishFreq: { value: safe(profile.frequency) },
    uXpFinishColour: { value: safe(profile.colourAmount) },
    uXpFinishRough: { value: safe(profile.roughnessAmount) },
    uXpFinishBump: { value: safe(profile.bumpHeight) },
    uXpFinishOffset: { value: new THREE.Vector3(...(options.offset ?? [0, 0, 0])) },
  }
  // Capture BEFORE replacing: the default key is derived from the callback source.
  const prevHook = material.onBeforeCompile
  const prevKey = material.customProgramCacheKey()
  const after = !!options.tintAfterLumen
  const colourAnchor = after ? "#include <alphamap_fragment>" : "#include <color_fragment>"

  material.onBeforeCompile = (shader, renderer) => {
    prevHook.call(material, shader, renderer)
    const v = shader.vertexShader
    const f = shader.fragmentShader
    const anchors = [
      v.includes("#include <common>"),
      v.includes("#include <begin_vertex>"),
      f.includes("#include <common>"),
      f.includes(colourAnchor),
      f.includes("#include <roughnessmap_fragment>"),
      f.includes("#include <normal_fragment_maps>"),
    ]
    if (anchors.some((ok) => !ok) || f.includes("uXpFinishAmp")) {
      console.warn("[EXPRESSION] surface finish skipped: shader anchors missing or already patched")
      return
    }
    Object.assign(shader.uniforms, uniforms)
    shader.vertexShader = insertAfter(
      insertAfter(v, "#include <common>", VERT_DECL),
      "#include <begin_vertex>",
      VERT_BODY
    )
    let fs = insertAfter(f, "#include <common>", FRAG_DECL)
    fs = after
      ? insertBefore(fs, colourAnchor, FRAG_SAMPLE)
      : insertAfter(fs, colourAnchor, FRAG_SAMPLE)
    fs = insertAfter(fs, "#include <roughnessmap_fragment>", FRAG_ROUGH)
    fs = insertAfter(fs, "#include <normal_fragment_maps>", FRAG_NORMAL)
    shader.fragmentShader = fs
    // Dev confirmation that the patch really ran (once per material compile).
    if (DEV)
      console.info(
        `[EXPRESSION] surface finish patched into shader #${++compiled} (${material.name || material.type})`
      )
  }
  // Structural variant only (no animated values, no random ids).
  const key = `${prevKey}|${VERSION}${after ? ":lumen" : ""}`
  material.customProgramCacheKey = () => key
  material.needsUpdate = true
  return material
}

/**
 * Pilot profiles. The ribosome subunits are unit-scaled meshes ~3.5 units across: broad 4 cycles /
 * unit gives shallow undulations; fine octave at 12 / unit, ¼ amplitude. Raised from the plan's
 * starting values (0.035 / 0.05 / 0.005), which read as no change in preview.
 */
export const RIBOSOME_FINISH: SurfaceProfile = {
  frequency: 4,
  colourAmount: 0.07,
  roughnessAmount: 0.12,
  bumpHeight: 0.012,
}
/** Interior wall behind the Reveal front: same field, slightly softer so the two layers don't compete. */
export const RIBOSOME_INNER_FINISH: SurfaceProfile = {
  frequency: 4,
  colourAmount: 0.06,
  roughnessAmount: 0.1,
  bumpHeight: 0.01,
}

/* ---------- Task 04: family rollout (relative to the accepted pilot) ---------- */

/**
 * Build a family profile from multipliers of the accepted pilot (RIBOSOME_FINISH = 1×).
 * `frequency` is chosen per object so the visible feature count matches the intent (pilot ≈ 14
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

/** Presets by approximate object size (local units across). Prefer finishFor(geometry) (measured). */
export const FINISH = {
  /** Golgi cisternae stack (~1.2 across). */
  golgi: sizedProfile(1.2),
  /** Rough + smooth ER share ONE field (same frequency) so the junction stays seamless (~2.5). */
  er: sizedProfile(2.5),
  /** Nuclear envelope (~2.9 across). */
  nucleus: sizedProfile(2.9),
  /** Cell cutaway shell (~8.4 across); cut rims stay untextured. */
  cellShell: sizedProfile(8.4),
  /** Cytoplasmic face of the cut shell. */
  cellInner: sizedProfile(8.4),
  /** Mitochondrial outer membrane (~1.3 long). */
  mitoOuter: sizedProfile(1.3),
  /** Mitochondrial inner membrane / cristae: same colour / roughness change, half bump (no false folds). */
  mitoInner: sizedProfile(1.3, 0.5),
  /** Pol II (~3.5 across, = pilot). */
  machinery: sizedProfile(3.5),
  /** Spliceosome body (~1.9 across). */
  spliceosome: sizedProfile(1.9),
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
