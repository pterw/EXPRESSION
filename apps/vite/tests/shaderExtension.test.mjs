import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { MeshPhysicalMaterial, ShaderLib, UniformsUtils } from "three"
import { createServer } from "vite"

const expr = "/client/components/expression"

let server
let shaderExt
let helpers
let surfaceFinish
let softScatter
let cellMaterials

function compilePhysical(material, overrides = {}) {
  const shader = {
    uniforms: UniformsUtils.clone(ShaderLib.physical.uniforms),
    vertexShader: overrides.vertexShader ?? ShaderLib.physical.vertexShader,
    fragmentShader: overrides.fragmentShader ?? ShaderLib.physical.fragmentShader,
  }
  material.onBeforeCompile(shader, {})
  return shader
}

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  shaderExt = await server.ssrLoadModule(`${expr}/three/shaderExtension.ts`)
  helpers = await server.ssrLoadModule(`${expr}/three/helpers.ts`)
  surfaceFinish = await server.ssrLoadModule(`${expr}/three/surfaceFinish.ts`)
  softScatter = await server.ssrLoadModule(`${expr}/three/softScatter.ts`)
  cellMaterials = await server.ssrLoadModule(`${expr}/scenes/cellMaterials.ts`)
})

after(() => server?.close())

/**
 * Given an opaque physical surface using the default blend mode,
 * When it fades out and back in or revisits the same blend mode,
 * Then Three receives exactly one shader invalidation per mode change.
 */
test("fading surfaces refresh the opaque shader only at blend transitions", () => {
  const material = new MeshPhysicalMaterial()
  const initial = material.version
  for (const [opacity, transparent, depthWrite, updates] of [
    [1, false, true, 0],
    [0.95, true, true, 1],
    [0.3, true, false, 1],
    [1, false, true, 2],
    [0.3, true, false, 3],
  ]) {
    helpers.setFadeOpacity(material, opacity)
    assert.equal(material.opacity, opacity)
    assert.equal(material.transparent, transparent)
    assert.equal(material.depthWrite, depthWrite)
    assert.equal(material.version - initial, updates)
  }
  material.dispose()
})

/**
 * Given all declared shader slots in `SHADER_SLOTS`,
 * When each slot's anchor is checked against Three.js `ShaderLib.physical`,
 * Then every vertex and fragment anchor exists in the corresponding shader template.
 */
test("all declared shader slots map to anchors present in ShaderLib.physical", () => {
  const templates = {
    vertex: ShaderLib.physical.vertexShader,
    fragment: ShaderLib.physical.fragmentShader,
  }
  const entries = Object.entries(shaderExt.SHADER_SLOTS)
  assert.ok(entries.length > 0)
  for (const [slot, spec] of entries) {
    assert.ok(
      templates[spec.stage].includes(spec.anchor),
      `slot "${slot}" anchor "${spec.anchor}" missing from ${spec.stage} template`
    )
  }
})

/**
 * Given two physical materials that attach base-color, tint, alpha, and light extensions in
 * opposite orders (including two extensions sharing `fragmentColorBase`),
 * When both materials compile against `ShaderLib.physical`,
 * Then the pipeline emits `color_fragment` -> `fragmentColorBase` (FIFO) -> `fragmentColorTint`
 * -> `alphamap_fragment` -> `fragmentAlpha` -> `fragmentLight` -> `opaque_fragment`.
 */
test("shader slots enforce pipeline ordering independent of attachment order", (t) => {
  const { extendMaterialShader } = shaderExt
  const makeBaseA = () => ({
    id: "base-a",
    key: "base-a-v1",
    slots: { fragmentColorBase: "// SLOT_BASE_A" },
  })
  const makeBaseB = () => ({
    id: "base-b",
    key: "base-b-v1",
    slots: { fragmentColorBase: "// SLOT_BASE_B" },
  })
  const makeTint = () => ({
    id: "tint",
    key: "tint-v1",
    slots: { fragmentColorTint: "// SLOT_TINT" },
  })
  const makeAlpha = () => ({
    id: "alpha",
    key: "alpha-v1",
    slots: { fragmentAlpha: "// SLOT_ALPHA" },
  })
  const makeLight = () => ({
    id: "light",
    key: "light-v1",
    slots: { fragmentLight: "// SLOT_LIGHT" },
  })

  const forward = new MeshPhysicalMaterial()
  const reverse = new MeshPhysicalMaterial()
  t.after(() => {
    forward.dispose()
    reverse.dispose()
  })

  extendMaterialShader(forward, makeBaseA())
  extendMaterialShader(forward, makeBaseB())
  extendMaterialShader(forward, makeTint())
  extendMaterialShader(forward, makeAlpha())
  extendMaterialShader(forward, makeLight())

  // Attach tint/light/alpha BEFORE base-a/base-b; slot semantics must still place base before tint.
  extendMaterialShader(reverse, makeLight())
  extendMaterialShader(reverse, makeAlpha())
  extendMaterialShader(reverse, makeTint())
  extendMaterialShader(reverse, makeBaseA())
  extendMaterialShader(reverse, makeBaseB())

  for (const mat of [forward, reverse]) {
    const { fragmentShader } = compilePhysical(mat)
    const markers = [
      "#include <color_fragment>",
      "// SLOT_BASE_A",
      "// SLOT_BASE_B",
      "// SLOT_TINT",
      "#include <alphamap_fragment>",
      "// SLOT_ALPHA",
      "// SLOT_LIGHT",
      "#include <opaque_fragment>",
    ]
    let prev = -1
    for (const marker of markers) {
      const idx = fragmentShader.indexOf(marker)
      assert.ok(idx > prev, `expected "${marker}" after previous marker (idx=${idx}, prev=${prev})`)
      prev = idx
    }
  }
})

/**
 * Given distinct materials with single, stacked, and duplicate-id extensions,
 * When `customProgramCacheKey()` is queried and the shaders are compiled,
 * Then distinct stacks produce distinct keys and duplicate ids are ignored without duplicating code.
 */
test("cache keys reflect composed extensions and duplicate ids are idempotent", (t) => {
  const { extendMaterialShader } = shaderExt
  const matSingle = new MeshPhysicalMaterial()
  const matStacked = new MeshPhysicalMaterial()
  t.after(() => {
    matSingle.dispose()
    matStacked.dispose()
  })

  extendMaterialShader(matSingle, {
    id: "ext-one",
    key: "one-v1",
    uniforms: { uOne: { value: 1 } },
    slots: { fragmentCommon: "uniform float uOne;" },
  })
  // Duplicate logical id should be ignored even if key/code differ.
  extendMaterialShader(matSingle, {
    id: "ext-one",
    key: "one-v2-ignored",
    slots: { fragmentCommon: "uniform float uOneIgnored;" },
  })

  extendMaterialShader(matStacked, {
    id: "ext-one",
    key: "one-v1",
    uniforms: { uOne: { value: 1 } },
    slots: { fragmentCommon: "uniform float uOne;" },
  })
  extendMaterialShader(matStacked, {
    id: "ext-two",
    key: "two-v1",
    uniforms: { uTwo: { value: 2 } },
    slots: { fragmentCommon: "uniform float uTwo;" },
  })

  assert.notEqual(matSingle.customProgramCacheKey(), matStacked.customProgramCacheKey())
  assert.ok(matSingle.customProgramCacheKey().includes("one-v1"))
  assert.equal(matSingle.customProgramCacheKey().includes("one-v2-ignored"), false)
  assert.ok(matStacked.customProgramCacheKey().includes("one-v1"))
  assert.ok(matStacked.customProgramCacheKey().includes("two-v1"))

  const compiledSingle = compilePhysical(matSingle)
  assert.equal(compiledSingle.fragmentShader.match(/uniform float uOne;/g)?.length, 1)
  assert.equal(compiledSingle.fragmentShader.includes("uOneIgnored"), false)
})

/**
 * Given a material that already defines a raw `onBeforeCompile` hook and `customProgramCacheKey`,
 * When `extendMaterialShader` attaches a new extension,
 * Then both the pre-existing hook and key are preserved alongside the new extension.
 */
test("pre-existing raw onBeforeCompile hook and cache key are preserved", (t) => {
  const { extendMaterialShader } = shaderExt
  const mat = new MeshPhysicalMaterial()
  t.after(() => mat.dispose())

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uLegacy = { value: 42 }
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <common>",
      "#include <common>\n// LEGACY_HOOK"
    )
  }
  mat.customProgramCacheKey = () => "legacy-v1"

  extendMaterialShader(mat, {
    id: "modern",
    key: "modern-v1",
    uniforms: { uModern: { value: 7 } },
    slots: { fragmentAlpha: "// MODERN_HOOK" },
  })

  assert.equal(mat.customProgramCacheKey(), "legacy-v1|modern-v1")
  const compiled = compilePhysical(mat)
  assert.equal(compiled.uniforms.uLegacy.value, 42)
  assert.equal(compiled.uniforms.uModern.value, 7)
  assert.ok(compiled.fragmentShader.includes("// LEGACY_HOOK"))
  assert.ok(compiled.fragmentShader.includes("// MODERN_HOOK"))
})

/**
 * Given a material with an incompatible extension (missing anchor or missing `requireFragment`
 * token) and a valid sibling extension,
 * When compiled against a fragment shader lacking those anchors,
 * Then the incompatible extension warns and skips without leaking uniforms while the valid sibling
 * still applies cleanly.
 */
test("missing anchor or required fragment token skips only the incompatible extension", (t) => {
  const { extendMaterialShader } = shaderExt
  const mat = new MeshPhysicalMaterial()
  t.after(() => mat.dispose())

  const applied = []
  extendMaterialShader(mat, {
    id: "bad-anchor",
    key: "bad-anchor-v1",
    uniforms: { uBadAnchor: { value: 9 } },
    slots: {
      vertexCommon: "// SHOULD_NOT_EMIT_PARTIAL_VERTEX",
      fragmentRoughness: "// MISSING_ROUGHNESS",
    },
    onApplied: () => applied.push("bad-anchor"),
  })
  extendMaterialShader(mat, {
    id: "bad-token",
    key: "bad-token-v1",
    uniforms: { uBadToken: { value: 10 } },
    slots: { fragmentLight: "// MISSING_OUTGOING_LIGHT" },
    requireFragment: ["vec3 outgoingLight"],
    onApplied: () => applied.push("bad-token"),
  })
  extendMaterialShader(mat, {
    id: "good-sibling",
    key: "good-sibling-v1",
    uniforms: { uGood: { value: 3 } },
    slots: { fragmentCommon: "// GOOD_SIBLING" },
    onApplied: () => applied.push("good-sibling"),
  })

  const warnings = []
  const origWarn = console.warn
  console.warn = (msg) => warnings.push(String(msg))
  t.after(() => {
    console.warn = origWarn
  })

  const strippedFragment = ShaderLib.physical.fragmentShader
    .replace("#include <roughnessmap_fragment>", "")
    .replace("vec3 outgoingLight =", "vec3 unusedLight =")

  const compiled = compilePhysical(mat, { fragmentShader: strippedFragment })

  assert.equal(warnings.length, 2)
  assert.ok(warnings[0].includes("bad-anchor-v1"))
  assert.ok(warnings[1].includes("bad-token-v1"))
  assert.equal(compiled.uniforms.uBadAnchor, undefined)
  assert.equal(compiled.uniforms.uBadToken, undefined)
  assert.equal(compiled.vertexShader.includes("SHOULD_NOT_EMIT_PARTIAL_VERTEX"), false)
  assert.equal(compiled.fragmentShader.includes("MISSING_OUTGOING_LIGHT"), false)
  assert.equal(compiled.uniforms.uGood.value, 3)
  assert.ok(compiled.fragmentShader.includes("// GOOD_SIBLING"))
  assert.deepEqual(applied, ["good-sibling"])
})

/**
 * Given a lumen material composed with `applySurfaceFinish` and `applySoftScatter`, and a
 * non-lumen material composed with `applySurfaceFinish` and `applySoftScatter`,
 * When both are compiled against `THREE.ShaderLib.physical`,
 * Then cache keys stay distinct, `uLumen` precedes `xpFinishN` colour tint, and `xpFinishN`
 * precedes `uXpScatterAmp` before `#include <opaque_fragment>` without any ordering flag.
 */
test("lumenMaterial composes with applySurfaceFinish and applySoftScatter in pipeline order", (t) => {
  const { lumenMaterial, mat } = helpers
  const { applySurfaceFinish, sizedProfile } = surfaceFinish
  const { applySoftScatter, SCATTER } = softScatter

  const profile = sizedProfile(2.5)
  const withLumen = applySoftScatter(
    applySurfaceFinish(lumenMaterial("#ffffff", "#3E5578"), profile, { name: "test-lumen" }),
    SCATTER
  )
  const withoutLumen = applySoftScatter(
    applySurfaceFinish(mat("#ffffff"), profile, { name: "test-plain" }),
    SCATTER
  )
  t.after(() => {
    withLumen.dispose()
    withoutLumen.dispose()
  })

  assert.notEqual(withLumen.customProgramCacheKey(), withoutLumen.customProgramCacheKey())
  assert.ok(withLumen.customProgramCacheKey().includes("lumen-v1"))
  assert.ok(withLumen.customProgramCacheKey().includes("xpFinish-v2"))
  assert.ok(withLumen.customProgramCacheKey().includes("xpScatter-v1"))

  const compiled = compilePhysical(withLumen)
  const markers = [
    "#include <color_fragment>",
    "diffuseColor.rgb = uLumen;",
    "float xpFinishN =",
    "#include <alphamap_fragment>",
    "if (uXpScatterAmp > 0.0)",
    "#include <opaque_fragment>",
  ]
  let prev = -1
  for (const marker of markers) {
    const idx = compiled.fragmentShader.indexOf(marker)
    assert.ok(idx > prev, `expected "${marker}" in order (idx=${idx}, prev=${prev})`)
    prev = idx
  }
})

/**
 * Given two physical materials where `nearFade` and `applySurfaceFinish` are attached in opposite
 * orders,
 * When both compile against `THREE.ShaderLib.physical`,
 * Then neither overwrites the other, both include `near-fade-v1` and `xpFinish-v2` in their
 * cache key, and both emit `vNfW` before `float xpFinishN =`.
 */
test("nearFade and applySurfaceFinish compose order-independently", (t) => {
  const { mat } = helpers
  const { applySurfaceFinish, sizedProfile } = surfaceFinish
  const { nearFade } = cellMaterials

  const profile = sizedProfile(8.4)
  const fadeFirst = applySurfaceFinish(nearFade(mat("#7BAA99")), profile, { name: "fade-first" })
  const finishFirst = nearFade(
    applySurfaceFinish(mat("#7BAA99"), profile, { name: "finish-first" })
  )
  t.after(() => {
    fadeFirst.dispose()
    finishFirst.dispose()
  })

  for (const m of [fadeFirst, finishFirst]) {
    const key = m.customProgramCacheKey()
    assert.ok(key.includes("near-fade-v1"), `missing near-fade-v1 in key: ${key}`)
    assert.ok(key.includes("xpFinish-v2"), `missing xpFinish-v2 in key: ${key}`)

    const compiled = compilePhysical(m)
    assert.ok(compiled.vertexShader.includes("vNfW"))
    assert.ok(compiled.vertexShader.includes("vXpFinishPos"))
    const nfIdx = compiled.fragmentShader.indexOf("vNfW")
    const finIdx = compiled.fragmentShader.indexOf("float xpFinishN =")
    assert.ok(nfIdx > 0 && finIdx > nfIdx, `expected vNfW (${nfIdx}) before xpFinishN (${finIdx})`)
  }
})

/**
 * Given the cell-specific shader materials (`translucentShellMaterial`, `cytoGrowthMaterial`, and
 * `translucentPeroxiMaterial`),
 * When compiled against `THREE.ShaderLib.physical`,
 * Then each has a distinct cache key and injects its uniforms and shader code cleanly.
 */
test("cell material factories compile cleanly with distinct cache keys", (t) => {
  const { mat } = helpers
  const { cytoGrowthMaterial, translucentPeroxiMaterial, translucentShellMaterial } = cellMaterials

  const shell = translucentShellMaterial(
    "#7BAA99",
    { value: 0.5 },
    { gapStart: 0.1, gapLength: 1.2 }
  )
  const cyto = cytoGrowthMaterial(
    mat("#82B2CE"),
    { value: 0.4 },
    { min: 0.06, max: 0.84, tipColor: "#DCEEF7" }
  )
  const peroxi = translucentPeroxiMaterial("#8EA96A")
  t.after(() => {
    shell.dispose()
    cyto.dispose()
    peroxi.dispose()
  })

  const keys = [shell, cyto, peroxi].map((m) => m.customProgramCacheKey())
  assert.equal(new Set(keys).size, 3)

  const cShell = compilePhysical(shell)
  assert.ok(cShell.fragmentShader.includes("uViewMix"))
  assert.equal(cShell.uniforms.uGapCenter.value, 0.1 + 0.6)

  const cCyto = compilePhysical(cyto)
  assert.ok(cCyto.vertexShader.includes("aGrowth"))
  assert.ok(cCyto.fragmentShader.includes("uCytoGrow"))

  const cPeroxi = compilePhysical(peroxi)
  assert.ok(cPeroxi.fragmentShader.includes("xpPF"))
})

/**
 * Given real `THREE.MeshPhysicalMaterial` instances styled with `applyBiologicalPreset` and
 * `applyFresnelRim`,
 * When stacked extensions compile and `updateFresnelRim` updates uniform values,
 * Then semantic base colors stay preserved, stacked structural cache keys stay intact, and
 * uniform-only updates leave `customProgramCacheKey()` and `material.version` unchanged.
 */
test("biological presets and Fresnel rim stack structurally and update uniforms without recompile", (t) => {
  const { mat } = helpers
  const { BIOLOGICAL_PRESETS, applyBiologicalPreset } = surfaceFinish
  const { updateFresnelRim } = softScatter

  const classes = ["lipidMembrane", "nucleicAcid", "enzymeGlobular", "activeSite"]
  assert.notEqual(
    BIOLOGICAL_PRESETS.lipidMembrane.roughness,
    BIOLOGICAL_PRESETS.nucleicAcid.roughness
  )

  const compiledKeys = new Set()
  for (const cls of classes) {
    const baseHex = "#5A9B8E"
    const m = applyBiologicalPreset(mat(baseHex), cls, { name: `preset-${cls}` })
    t.after(() => m.dispose())

    assert.equal(`#${m.color.getHexString().toUpperCase()}`, baseHex)
    assert.equal(m.roughness, BIOLOGICAL_PRESETS[cls].roughness)

    const keyBefore = m.customProgramCacheKey()
    assert.ok(keyBefore.includes("xpFinish-v2"), `${cls} key missing xpFinish-v2`)
    assert.ok(keyBefore.includes("xpFresnel-v1"), `${cls} key missing xpFresnel-v1`)
    if (BIOLOGICAL_PRESETS[cls].scatter) {
      assert.ok(keyBefore.includes("xpScatter-v1"), `${cls} key missing xpScatter-v1`)
    }
    compiledKeys.add(keyBefore)

    const compiled = compilePhysical(m)
    const finIdx = compiled.fragmentShader.indexOf("float xpFinishN =")
    const frIdx = compiled.fragmentShader.indexOf("float xpFrTerm =")
    const opqIdx = compiled.fragmentShader.indexOf("#include <opaque_fragment>")
    assert.ok(finIdx > 0 && frIdx > finIdx && opqIdx > frIdx, `${cls} shader slot order invalid`)

    const versionBefore = m.version
    assert.equal(updateFresnelRim(m, { color: "#FFFFFF", power: 4, strength: 0.45 }), true)
    assert.equal(m.customProgramCacheKey(), keyBefore, `${cls} cache key changed on uniform edit`)
    assert.equal(m.version, versionBefore, `${cls} material.version changed on uniform edit`)
    assert.equal(compiled.uniforms.uXpFresnelPower.value, 4)
    assert.equal(compiled.uniforms.uXpFresnelStrength.value, 0.45)
  }

  // Distinct preset classes with vs without scatter keep distinct structural cache keys
  assert.equal(compiledKeys.size, 2)
})
