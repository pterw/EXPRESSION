import * as THREE from "three"
import { mat } from "../three/helpers"
import { MEM_SHELL } from "./cellBuild"

/** Resting opacity of the whole-cell membrane. */
export const WHOLE_OPACITY = 0.34

const GAP_START = MEM_SHELL.gapStart ?? 0.02
const GAP_LEN = MEM_SHELL.gapLength ?? Math.PI / 2 - 0.04
const GAP_CENTER = GAP_START + GAP_LEN * 0.5
const GAP_HALF = GAP_LEN * 0.5

/**
 * Translucent whole-cell membrane material with frosted laboratory-glass Fresnel rim weighting
 * and an azimuthal cutaway-wedge closure sweep driven by `uViewMix` (0 = Cutaway, 1 = Translucent).
 * During the transition, the front 90° cutaway opening smoothly seals inward from both cut lips
 * with a whisper-soft luminous leading rim, while the back 270° crossfades in complement to the
 * cutaway shell (zero double-wall ghosting or circular clearcoat glare).
 */
export function translucentShellMaterial(color: string, uViewMix: { value: number }) {
  const m = mat(color, {
    roughness: 0.54,
    clearcoat: 0.14,
    clearcoatRoughness: 0.52,
    sheen: 0.18,
    sheenRoughness: 0.72,
    transparent: true,
    opacity: WHOLE_OPACITY,
    depthWrite: false,
  })
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uViewMix = uViewMix
    sh.uniforms.uGapCenter = { value: GAP_CENTER }
    sh.uniforms.uGapHalf = { value: GAP_HALF }
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vShellP;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvShellP = position;")
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uViewMix;
uniform float uGapCenter;
uniform float uGapHalf;
varying vec3 vShellP;`
      )
      .replace(
        "#include <alphamap_fragment>",
        `#include <alphamap_fragment>
{
  vec3 xpV = normalize(vViewPosition);
  float xpFres = pow(1.0 - abs(dot(normalize(vNormal), xpV)), 2.2);
  float xpAng = atan(vShellP.z, vShellP.x);
  float xpD = abs(atan(sin(xpAng - uGapCenter), cos(xpAng - uGapCenter)));
  float xpInWedge = 1.0 - smoothstep(uGapHalf - 0.06, uGapHalf + 0.04, xpD);
  float xpWedgePos = clamp(1.0 - xpD / uGapHalf, 0.0, 1.0);
  float xpSweep = smoothstep(0.08, 0.95, uViewMix);
  float xpLead = xpSweep * 1.24;
  float xpWedgeMask = 1.0 - smoothstep(xpLead - 0.20, xpLead, xpWedgePos);
  float xpBackMask = smoothstep(0.08, 0.92, uViewMix);
  float xpRegion = mix(xpBackMask, xpWedgeMask, xpInWedge);
  float xpRimBand = xpWedgeMask * (1.0 - xpWedgeMask) * 4.0 * xpInWedge * sin(3.14159265 * xpSweep);
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.16 + vec3(0.025, 0.055, 0.05), xpFres * 0.65);
  diffuseColor.rgb += vec3(0.08, 0.16, 0.15) * xpRimBand;
  diffuseColor.a = clamp(diffuseColor.a * xpRegion * mix(0.42, 1.50, xpFres) + 0.09 * xpRimBand, 0.0, 1.0);
}`
      )
  }
  m.customProgramCacheKey = () => "mem-whole-fresnel-sweep-v2"
  return m
}

/**
 * GPU progressive polymerization shader for cytoskeleton filaments (microtubules emerging from the
 * centrosome MTOC, followed by cortical actin weaving along the cell cortex). Reads per-vertex
 * `aGrowth` = (normalized arc t in [0, 1], per-filament stagger delay in [0, 1]) and highlights the
 * advancing growing tip before settling cleanly to base material shading at rest.
 */
export function cytoGrowthMaterial<T extends THREE.MeshPhysicalMaterial>(
  material: T,
  uCytoGrow: { value: number },
  opts: { min: number; max: number; tipColor: string; tag: string }
): T {
  const tip = new THREE.Color(opts.tipColor)
  const prev = material.onBeforeCompile
  const prevKey = material.customProgramCacheKey()
  material.onBeforeCompile = (sh, r) => {
    prev.call(material, sh, r)
    sh.uniforms.uCytoGrow = uCytoGrow
    sh.uniforms.uCytoMin = { value: opts.min }
    sh.uniforms.uCytoMax = { value: opts.max }
    sh.uniforms.uTipColor = { value: tip }
    sh.vertexShader = sh.vertexShader
      .replace(
        "#include <common>",
        "#include <common>\nattribute vec2 aGrowth;\nvarying vec2 vCytoG;"
      )
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCytoG = aGrowth;")
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
uniform float uCytoGrow;
uniform float uCytoMin;
uniform float uCytoMax;
uniform vec3 uTipColor;
varying vec2 vCytoG;`
      )
      .replace(
        "#include <clipping_planes_fragment>",
        `#include <clipping_planes_fragment>
float xpCytoSpan = max(0.001, uCytoMax - uCytoMin);
float xpCytoLin = clamp((uCytoGrow - uCytoMin - vCytoG.y * xpCytoSpan * 0.36) / (xpCytoSpan * 0.64), 0.0, 1.0);
float xpCytoFront = 1.0 - pow(1.0 - xpCytoLin, 2.2);
if (xpCytoFront < 0.002 || vCytoG.x > xpCytoFront) discard;
float xpCytoTip = smoothstep(max(0.0, xpCytoFront - 0.11), xpCytoFront, vCytoG.x)
  * (1.0 - smoothstep(0.90, 1.0, xpCytoFront))
  * smoothstep(0.0, 0.08, xpCytoFront);`
      )
      .replace(
        "#include <opaque_fragment>",
        `outgoingLight += uTipColor * (xpCytoTip * 0.55);
#include <opaque_fragment>`
      )
  }
  const key = `${prevKey}|cyto-grow-${opts.tag}-v1`
  material.customProgramCacheKey = () => key
  material.needsUpdate = true
  return material
}

/** Fresnel-weighted translucent membrane for peroxisomes so the internal crystalline core reads crisply. */
export function translucentPeroxiMaterial(color: string) {
  const m = mat(color, {
    roughness: 0.42,
    clearcoat: 0.16,
    clearcoatRoughness: 0.4,
    transparent: true,
    opacity: 0.64,
    depthWrite: false,
  })
  m.onBeforeCompile = (sh) => {
    sh.fragmentShader = sh.fragmentShader.replace(
      "#include <alphamap_fragment>",
      `#include <alphamap_fragment>
{
  vec3 xpPV = normalize(vViewPosition);
  float xpPF = pow(1.0 - abs(dot(normalize(vNormal), xpPV)), 1.9);
  diffuseColor.a *= mix(0.46, 1.38, xpPF);
}`
    )
  }
  m.customProgramCacheKey = () => "peroxi-fresnel-v1"
  return m
}
