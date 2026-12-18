import * as THREE from "three"
import { smoothstep, lumenMaterial, mat, roleMat, roleParams } from "../three/helpers"
import { extendMaterialShader } from "../three/shaderExtension"
import { applyFresnelRim, applySoftScatter, SCATTER } from "../three/softScatter"
import {
  applyBiologicalPreset,
  applySurfaceFinish,
  type SurfaceProfile,
} from "../three/surfaceFinish"
import { getPalette } from "../three/visuals"

/** Resting opacity of the whole-cell membrane. */
export const WHOLE_OPACITY = 0.34

export interface ShadowProps {
  readonly castShadow: boolean
  readonly receiveShadow: boolean
}

// Even the isolated shadow probe must not enlist an organelle as a caster.
const diffuse = { castShadow: false, receiveShadow: false } as const
export const CELL_SHADOW_RULES = {
  memOuter: diffuse,
  memRim: diffuse,
  memInner: diffuse,
  memWhole: diffuse,
  nucleus: diffuse,
  nucleolus: diffuse,
  chromatin: diffuse,
  pore: diffuse,
  er: diffuse,
  ser: diffuse,
  golgi: diffuse,
  mitoOuter: diffuse,
  mitoOuterIn: diffuse,
  mitoRim: diffuse,
  mitoInner: diffuse,
  centrosome: diffuse,
  featured: diffuse,
  ribo: diffuse,
  lyso: diffuse,
  lysoCore: diffuse,
  mitoMatrix: diffuse,
  cargo: diffuse,
  peroxiCore: diffuse,
  peroxi: diffuse,
  vesicle: diffuse,
  microtubule: diffuse,
  microfilament: diffuse,
  microfilamentWedge: diffuse,
  pcm: diffuse,
  rna: diffuse,
  sel: diffuse,
  hit: diffuse,
} as const satisfies Record<string, ShadowProps>

export type CellShadowRole = keyof typeof CELL_SHADOW_RULES

/** Returns shadow casting and reception props for a Ch0 mesh role. */
export function cellShadowProps(role: CellShadowRole): ShadowProps {
  return CELL_SHADOW_RULES[role]
}

/** Smooth periodic 2D value noise (tileable over [0, period)) for procedural lipid-membrane textures. */
function tileNoise2(x: number, y: number, period: number, seed: number) {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const xf = x - xi
  const yf = y - yi
  const u = xf * xf * (3 - 2 * xf)
  const v = yf * yf * (3 - 2 * yf)
  const hash = (ix: number, iy: number) => {
    const px = ((ix % period) + period) % period
    const py = ((iy % period) + period) % period
    let h = Math.imul(px * 374761393 + py * 668265263 + seed * 1442695041, 1274126177)
    h = Math.imul(h ^ (h >>> 13), 1274126177)
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295
  }
  const a = hash(xi, yi)
  const b = hash(xi + 1, yi)
  const c = hash(xi, yi + 1)
  const d = hash(xi + 1, yi + 1)
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v
}

/**
 * Deterministic tileable biological lipid-membrane PBR texture set:
 * - `map` (`SRGBColorSpace`): subtle organic lipid-domain luminance/hue variation around white
 *   (preserves vertex-coloured maturation & junction gradients).
 * - `roughnessMap` (`NoColorSpace`): velvety lipid-raft micro-sheen variation.
 * - `bumpMap` (`NoColorSpace`): fine multi-octave membrane dimpling relief.
 * Callers own the returned textures and dispose them with their materials (`disposeResources`).
 */
export function createMembraneTextures(seed: number, anisotropy = 4, size = 256) {
  const colorData = new Uint8Array(size * size * 4)
  const roughData = new Uint8Array(size * size * 4)
  const bumpData = new Uint8Array(size * size * 4)

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      // 3-octave tileable organic fBm + gentle lipid-raft cellular mottling
      const n1 = tileNoise2(u * 6, v * 6, 6, seed + 11)
      const n2 = tileNoise2(u * 14, v * 14, 14, seed + 37)
      const n3 = tileNoise2(u * 30, v * 30, 30, seed + 73)
      const fbm = n1 * 0.56 + n2 * 0.3 + n3 * 0.14
      const fine = n2 * 0.45 + n3 * 0.55

      const idx = (y * size + x) * 4
      // Subtle ±7% organic luminance modulation near white so vertex colours stay faithful.
      const lum = Math.round(THREE.MathUtils.clamp((0.93 + 0.12 * fbm) * 255, 224, 255))
      const warm = Math.round(
        THREE.MathUtils.clamp((0.92 + 0.13 * (fbm * 0.8 + n1 * 0.2)) * 255, 222, 255)
      )
      const cool = Math.round(
        THREE.MathUtils.clamp((0.94 + 0.11 * (fbm * 0.8 + (1 - n1) * 0.2)) * 255, 226, 255)
      )
      colorData[idx] = warm
      colorData[idx + 1] = lum
      colorData[idx + 2] = cool
      colorData[idx + 3] = 255

      // Scalar roughness multiplier in [0.76, 1.00] (soft satin ridges, velvetier troughs).
      const rough = Math.round(
        THREE.MathUtils.clamp((0.76 + 0.24 * (1 - fbm * 0.7 - fine * 0.3)) * 255, 185, 255)
      )
      roughData[idx] = roughData[idx + 1] = roughData[idx + 2] = rough
      roughData[idx + 3] = 255

      // Multi-octave height field for delicate membrane micro-relief.
      const bump = Math.round(THREE.MathUtils.clamp((fbm * 0.65 + fine * 0.35) * 255, 0, 255))
      bumpData[idx] = bumpData[idx + 1] = bumpData[idx + 2] = bump
      bumpData[idx + 3] = 255
    }
  }

  const setup = (data: Uint8Array<ArrayBuffer>, isColor: boolean) => {
    const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
    tex.generateMipmaps = true
    tex.minFilter = THREE.LinearMipmapLinearFilter
    tex.magFilter = THREE.LinearFilter
    tex.anisotropy = Math.max(1, anisotropy)
    tex.needsUpdate = true
    return tex
  }

  return {
    map: setup(colorData, true),
    roughnessMap: setup(roughData, false),
    bumpMap: setup(bumpData, false),
  }
}

/**
 * Close-range occluder fade: fragments nearer than `far` to the camera become gradually more
 * transparent (down to `min` at `near`). Geometry and raycasting are untouched, so picking is
 * unaffected. Composes order-independently with `applySurfaceFinish` and other extensions.
 */
export function nearFade<T extends THREE.Material>(m: T, near = 0.9, far = 2.2, min = 0.42): T {
  m.transparent = true
  return extendMaterialShader(m, {
    id: "nearFade",
    key: "near-fade-v1",
    uniforms: {
      uNearFadeNear: { value: near },
      uNearFadeFar: { value: far },
      uNearFadeMin: { value: min },
    },
    slots: {
      vertexCommon: "varying vec3 vNfW;",
      vertexProject: "vNfW = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      fragmentCommon:
        "uniform float uNearFadeNear;\nuniform float uNearFadeFar;\nuniform float uNearFadeMin;\nvarying vec3 vNfW;",
      fragmentColorBase:
        "diffuseColor.a *= mix(uNearFadeMin, 1.0, smoothstep(uNearFadeNear, uNearFadeFar, distance(vNfW, cameraPosition)));",
    },
  })
}

/**
 * Translucent whole-cell membrane material with frosted laboratory-glass Fresnel rim weighting
 * and an azimuthal cutaway-wedge closure sweep driven by `uViewMix` (0 = Cutaway, 1 = Translucent).
 */
export function translucentShellMaterial(
  color: string,
  uViewMix: { value: number },
  wedge: { gapStart?: number; gapLength?: number } = {}
) {
  const gapStart = wedge.gapStart ?? 0.02
  const gapLen = wedge.gapLength ?? Math.PI / 2 - 0.04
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
  return extendMaterialShader(m, {
    id: "memWholeSweep",
    key: "mem-whole-fresnel-sweep-v2",
    uniforms: {
      uViewMix,
      uGapCenter: { value: gapStart + gapLen * 0.5 },
      uGapHalf: { value: gapLen * 0.5 },
    },
    slots: {
      vertexCommon: "varying vec3 vShellP;",
      vertexBegin: "vShellP = position;",
      fragmentCommon: `uniform float uViewMix;
uniform float uGapCenter;
uniform float uGapHalf;
varying vec3 vShellP;`,
      fragmentAlpha: `{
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
}`,
    },
  })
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
  opts: { min: number; max: number; tipColor: string }
): T {
  const tip = new THREE.Color(opts.tipColor)
  return extendMaterialShader(material, {
    id: "cytoGrowth",
    key: "cyto-grow-v1",
    uniforms: {
      uCytoGrow,
      uCytoMin: { value: opts.min },
      uCytoMax: { value: opts.max },
      uTipColor: { value: tip },
    },
    slots: {
      vertexCommon: "attribute vec2 aGrowth;\nvarying vec2 vCytoG;",
      vertexBegin: "vCytoG = aGrowth;",
      fragmentCommon: `uniform float uCytoGrow;
uniform float uCytoMin;
uniform float uCytoMax;
uniform vec3 uTipColor;
varying vec2 vCytoG;`,
      fragmentClip: `float xpCytoSpan = max(0.001, uCytoMax - uCytoMin);
float xpCytoLin = clamp((uCytoGrow - uCytoMin - vCytoG.y * xpCytoSpan * 0.36) / (xpCytoSpan * 0.64), 0.0, 1.0);
float xpCytoFront = 1.0 - pow(1.0 - xpCytoLin, 2.2);
if (xpCytoFront < 0.002 || vCytoG.x > xpCytoFront) discard;
float xpCytoTip = smoothstep(max(0.0, xpCytoFront - 0.11), xpCytoFront, vCytoG.x)
  * (1.0 - smoothstep(0.90, 1.0, xpCytoFront))
  * smoothstep(0.0, 0.08, xpCytoFront);`,
      fragmentLight: "outgoingLight += uTipColor * (xpCytoTip * 0.55);",
    },
  })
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
  return extendMaterialShader(m, {
    id: "peroxiFresnel",
    key: "peroxi-fresnel-v1",
    slots: {
      fragmentAlpha: `{
  vec3 xpPV = normalize(vViewPosition);
  float xpPF = pow(1.0 - abs(dot(normalize(vNormal), xpPV)), 1.9);
  diffuseColor.a *= mix(0.46, 1.38, xpPF);
}`,
    },
  })
}

export interface CellMaterialFinish {
  cellShell: SurfaceProfile
  nucleus: SurfaceProfile
  nucleolus: SurfaceProfile
  er: SurfaceProfile
  golgi: SurfaceProfile
  mito: SurfaceProfile[]
  mitoInner: SurfaceProfile[]
  featured: SurfaceProfile
}

export interface CreateCellMaterialsParams {
  maxAnisotropy: number
  wedge: { gapStart?: number; gapLength?: number }
  finish: CellMaterialFinish
  mitoCount: number
  mitoClip: THREE.Plane[][]
  golgiClip: THREE.Plane[]
  lysosomeCount: number
  peroxisomeCount: number
  uViewMix: { value: number }
  uCytoGrow: { value: number }
}

function lysosomeShell() {
  return applyFresnelRim(
    roleMat("membrane", "#A03F6C", {
      roughness: 0.4,
      clearcoat: 0.26,
      clearcoatRoughness: 0.26,
      vertexColors: true,
      transparent: true,
      opacity: 0.54,
      depthWrite: false,
    }),
    { color: "#E097B8", power: 2.8, strength: 0.16 }
  )
}

export type CellMaterials = ReturnType<typeof createCellMaterials>

/** The dissolving cutaway must release depth before the inner vesicles draw. */
export function applyCellViewFade(
  m: Pick<CellMaterials, "memInner" | "memRim" | "memOuter" | "memWhole">,
  t: number
) {
  m.memInner.opacity = 1 - smoothstep(0, 0.52, t)
  m.memRim.opacity = 1 - smoothstep(0.04, 0.62, t)
  m.memOuter.opacity = 1 - smoothstep(0, 0.85, t)
  m.memInner.depthWrite = m.memRim.depthWrite = m.memOuter.depthWrite = t <= 0.005
  m.memWhole.opacity = WHOLE_OPACITY
  m.memWhole.depthWrite = false
}

/** Builds all CellScene materials; reads live palette records at call time so palette swaps remount cleanly. */
export function createCellMaterials({
  maxAnisotropy,
  wedge,
  finish,
  mitoCount,
  mitoClip,
  golgiClip,
  lysosomeCount,
  peroxisomeCount,
  uViewMix,
  uCytoGrow,
}: CreateCellMaterialsParams) {
  const { molecular: C, organelle: O, finish: PALETTE_FINISH } = getPalette()
  const aniso = Math.min(4, maxAnisotropy)
  const erTex = createMembraneTextures(31, aniso)
  const golgiTex = createMembraneTextures(79, aniso)
  return {
    memOuter: applySoftScatter(
      applyFresnelRim(
        applySurfaceFinish(
          nearFade(
            roleMat("membrane", C.membrane, {
              roughness: 0.38,
              clearcoat: 0.2,
              clearcoatRoughness: 0.32,
              vertexColors: true,
            }),
            0.75,
            1.9,
            0.62
          ),
          finish.cellShell,
          { name: "cell-shell" }
        ),
        { color: "#B8E6DE", power: 2.6, strength: 0.22 }
      ),
      SCATTER
    ),
    memRim: applySoftScatter(
      applyFresnelRim(
        applySurfaceFinish(
          nearFade(
            roleMat("membrane", "#88B9AA", {
              roughness: 0.34,
              clearcoat: 0.24,
              clearcoatRoughness: 0.24,
              side: THREE.FrontSide,
            }),
            0.75,
            1.9,
            0.62
          ),
          finish.cellShell,
          { name: "cell-rim" }
        ),
        { color: "#E2F6EE", power: 2.4, strength: 0.26 }
      ),
      SCATTER
    ),
    memInner: applySurfaceFinish(
      nearFade(
        roleMat("membrane", "#94BDB9", { roughness: 0.82, clearcoat: 0, vertexColors: true })
      ),
      finish.cellShell,
      { name: "cell-inner" }
    ),
    memWhole: translucentShellMaterial(C.membrane, uViewMix, wedge),
    lyso: Array.from({ length: lysosomeCount }, lysosomeShell),
    lysoBud: lysosomeShell(),
    lysoCore: roleMat("protein", "#7A2D4F", { roughness: 0.58 }),
    peroxi: Array.from({ length: peroxisomeCount }, () => translucentPeroxiMaterial("#8EA96A")),
    peroxiCore: roleMat("protein", "#D2DF9E", { roughness: 0.55 }),
    centriole: roleMat("fibre", "#D2AE58", { roughness: 0.6 }),
    microtubule: cytoGrowthMaterial(roleMat("fibre", "#82B2CE", { roughness: 0.68 }), uCytoGrow, {
      min: 0.06,
      max: 0.84,
      tipColor: "#DCEEF7",
    }),
    microfilament: cytoGrowthMaterial(roleMat("fibre", "#C6D5E0", { roughness: 0.72 }), uCytoGrow, {
      min: 0.45,
      max: 1.0,
      tipColor: "#E4EEF5",
    }),
    microfilamentWedge: cytoGrowthMaterial(
      roleMat("fibre", "#C6D5E0", {
        roughness: 0.72,
        transparent: true,
        opacity: 0,
        depthWrite: false,
      }),
      uCytoGrow,
      { min: 0.45, max: 1.0, tipColor: "#E4EEF5" }
    ),
    pcm: mat("#E2C98A", {
      roughness: 0.6,
      clearcoat: 0,
      sheen: 0,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }),
    nucleus: applySoftScatter(
      applyFresnelRim(
        applySurfaceFinish(
          roleMat("membrane", "#ffffff", {
            roughness: 0.48,
            clearcoat: 0.18,
            clearcoatRoughness: 0.32,
            side: THREE.DoubleSide,
            vertexColors: true,
            emissive: C.nucleus,
          }),
          finish.nucleus,
          { name: "nuclear-envelope" }
        ),
        { color: "#A2CAE3", power: 2.9, strength: 0.18 }
      ),
      SCATTER
    ),
    pore: applyFresnelRim(roleMat("protein", "#8D90B4", { roughness: 0.54, clearcoat: 0.1 }), {
      color: "#C6CAE8",
      power: 3.0,
      strength: 0.14,
    }),
    nucleolus: applySurfaceFinish(
      roleMat("protein", "#5B6788", { roughness: 0.74 }),
      finish.nucleolus,
      { name: "nucleolus" }
    ),
    chromatin: (() => {
      const m = applyBiologicalPreset(
        roleMat("nucleic", "#ffffff", {
          vertexColors: true,
          emissive: "#6BC7C9",
        }),
        "nucleicAcid",
        { name: "chromatin" }
      )
      m.clearcoat = PALETTE_FINISH.chromatinCoat
      return m
    })(),
    er: applySoftScatter(
      applyFresnelRim(
        applySurfaceFinish(
          lumenMaterial(
            "#ffffff",
            "#3E5578",
            roleParams("membrane", "#ffffff", {
              roughness: 0.5,
              clearcoat: 0.16,
              clearcoatRoughness: 0.36,
              vertexColors: true,
              emissive: C.er,
              map: erTex.map,
              roughnessMap: erTex.roughnessMap,
              bumpMap: erTex.bumpMap,
              bumpScale: 0.008,
            })
          ),
          finish.er,
          { name: "rough-er" }
        ),
        { color: "#9BBCE0", power: 3.0, strength: 0.14 }
      ),
      SCATTER
    ),
    ser: applySoftScatter(
      applyFresnelRim(
        applySurfaceFinish(
          roleMat("membrane", "#ffffff", {
            roughness: 0.32,
            clearcoat: 0.28,
            clearcoatRoughness: 0.22,
            vertexColors: true,
            emissive: "#78B6D2",
            sheenColor: new THREE.Color("#88CBD6"),
            map: erTex.map,
            roughnessMap: erTex.roughnessMap,
            bumpMap: erTex.bumpMap,
            bumpScale: 0.009,
          }),
          finish.er,
          { name: "smooth-er" }
        ),
        { color: "#B8E6F2", power: 2.4, strength: 0.24 }
      ),
      SCATTER
    ),
    ribo: roleMat("protein", "#5D5A9E", { roughness: 0.6, vertexColors: true }),
    golgi: applySoftScatter(
      applyFresnelRim(
        applySurfaceFinish(
          lumenMaterial(
            "#ffffff",
            O.golgiLumen,
            roleParams("membrane", "#ffffff", {
              roughness: 0.36,
              clearcoat: 0.26,
              clearcoatRoughness: 0.24,
              vertexColors: true,
              emissive: C.golgi,
              sheenColor: new THREE.Color(C.golgi),
              map: golgiTex.map,
              roughnessMap: golgiTex.roughnessMap,
              bumpMap: golgiTex.bumpMap,
              bumpScale: 0.009,
              clippingPlanes: golgiClip,
            })
          ),
          finish.golgi,
          { name: "golgi" }
        ),
        { color: "#F7C5D8", power: 2.5, strength: 0.22 }
      ),
      { strength: 0.18, thickness: 0.25, tint: new THREE.Color("#FFD7C2") }
    ),
    vesicle: mat("#D6A8C2", {
      roughness: 0.28,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    }),
    cargo: roleMat("protein", "#F0D6E4", { roughness: 0.6 }),
    mitoOuter: Array.from({ length: mitoCount }, (_, i) =>
      applySoftScatter(
        applyFresnelRim(
          applySurfaceFinish(
            roleMat("membrane", C.mitochondria, {
              roughness: 0.42,
              clearcoat: 0.2,
              clearcoatRoughness: 0.3,
            }),
            finish.mito[i],
            {
              name: "mito-outer",
            }
          ),
          { color: "#E4BA9E", power: 2.7, strength: 0.18 }
        ),
        SCATTER
      )
    ),
    mitoOuterIn: mat("#B5856E", { roughness: 0.72, clearcoat: 0, sheen: 0 }),
    mitoRim: mat("#D2A78F", { roughness: 0.58, clearcoat: 0, sheen: 0, side: THREE.DoubleSide }),
    mitoMatrix: mitoClip.map((clippingPlanes) =>
      mat("#6F4230", { roughness: 0.84, clippingPlanes, clipIntersection: true })
    ),
    mitoInner: Array.from({ length: mitoCount }, (_, i) =>
      applySoftScatter(
        applySurfaceFinish(
          mat("#ffffff", {
            roughness: 0.64,
            clearcoat: 0,
            sheen: 0.18,
            sheenRoughness: 0.65,
            sheenColor: new THREE.Color("#F2B892"),
            side: THREE.DoubleSide,
            vertexColors: true,
            emissive: "#B86B45",
            emissiveIntensity: 0,
            clippingPlanes: mitoClip[i],
            clipIntersection: true,
          }),
          finish.mitoInner[i],
          { name: "mito-inner" }
        ),
        { strength: 0.22, thickness: 0.18, tint: new THREE.Color("#FFD8B0") }
      )
    ),
    featured: applyBiologicalPreset(
      applySurfaceFinish(
        roleMat("protein", C.machineryAlt, { vertexColors: true }),
        finish.featured,
        { name: "cell-featured-large" }
      ),
      "enzymeGlobular",
      { name: "cell-featured-large" }
    ),
    featuredSmall: applyBiologicalPreset(
      applySurfaceFinish(roleMat("protein", C.machinery, { vertexColors: true }), finish.featured, {
        name: "cell-featured-small",
      }),
      "enzymeGlobular",
      { name: "cell-featured-small" }
    ),
    hit: new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    rna: roleMat("nucleic", C.rna, { roughness: 0.45, emissiveIntensity: 0.08 }),
    sel: new THREE.MeshBasicMaterial({
      color: "#78D9D0",
      transparent: true,
      opacity: 0.55,
      side: THREE.BackSide,
      depthWrite: false,
    }),
  }
}
