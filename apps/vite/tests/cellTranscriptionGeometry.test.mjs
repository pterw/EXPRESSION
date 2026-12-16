import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import * as THREE from "three"
import { createServer } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const expr = "/client/components/expression"

let server
let cellMaterials
let helpers

before(async () => {
  server = await createServer({
    root: appRoot,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  cellMaterials = await server.ssrLoadModule(`${expr}/scenes/cellMaterials.ts`)
  helpers = await server.ssrLoadModule(`${expr}/three/helpers.ts`)
})

after(() => server?.close())

/**
 * Given Ch0 cell materials constructed with live presets and Fresnel rims,
 * When comparing plasma membrane, cutaway rim, inner wall, nuclear envelope, chromatin, ER/SER, Golgi, mitochondria, and featured ribosome,
 * Then roughness profiles and shader cache keys differ clearly across biological roles.
 */
test("Ch0 materials differentiate organelle roughness and shader extension keys", () => {
  const sampleProfile = {
    frequency: 4.5,
    colourAmount: 0.08,
    roughnessAmount: 0.1,
    bumpHeight: 0.01,
  }
  const mats = cellMaterials.createCellMaterials({
    maxAnisotropy: 4,
    wedge: { gapStart: 0.02, gapLength: Math.PI / 2 - 0.04 },
    finish: {
      cellShell: sampleProfile,
      nucleus: sampleProfile,
      nucleolus: sampleProfile,
      er: sampleProfile,
      golgi: sampleProfile,
      mito: [sampleProfile, sampleProfile, sampleProfile],
      mitoInner: [sampleProfile, sampleProfile, sampleProfile],
      featured: sampleProfile,
    },
    mitoCount: 3,
    mitoClip: [[], [], []],
    golgiClip: [],
    lysosomeCount: 2,
    peroxisomeCount: 2,
    uViewMix: { value: 0 },
    uCytoGrow: { value: 1 },
  })

  try {
    const classRoughness = [
      mats.memOuter.roughness,
      mats.memRim.roughness,
      mats.memInner.roughness,
      mats.nucleus.roughness,
      mats.chromatin.roughness,
      mats.er.roughness,
      mats.ser.roughness,
      mats.golgi.roughness,
      mats.mitoOuter[0].roughness,
      mats.mitoInner[0].roughness,
      mats.featured.roughness,
    ]
    const spread = Math.max(...classRoughness) - Math.min(...classRoughness)
    assert.ok(spread >= 0.35, `expected biological roughness spread >= 0.35, got ${spread}`)

    // Structural contrasts between coupled membrane/organelle pairs
    assert.ok(
      mats.memInner.roughness > mats.memOuter.roughness,
      "velvety inner leaflet must stay rougher than phospholipid exterior"
    )
    assert.ok(
      mats.memRim.roughness < mats.memOuter.roughness,
      "cutaway bevel rim must stay crisper than outer cell shell"
    )
    assert.ok(
      mats.ser.roughness < mats.er.roughness,
      "smooth ER must retain sleeker specular roughness than rough ER"
    )
    assert.ok(
      mats.mitoInner[0].roughness > mats.mitoOuter[0].roughness,
      "cristae inner wall must stay matter than outer mitochondrial capsule"
    )
    assert.notEqual(
      mats.nucleus.roughness,
      mats.chromatin.roughness,
      "nuclear envelope and chromatin must not share identical roughness"
    )
    assert.notEqual(
      mats.memOuter.roughness,
      mats.golgi.roughness,
      "plasma membrane and Golgi stack must use distinct surface roughness"
    )

    // Distinct shader cache keys confirm separate material extension composition
    const memKey = mats.memOuter.customProgramCacheKey()
    const erKey = mats.er.customProgramCacheKey()
    const chromaKey = mats.chromatin.customProgramCacheKey()
    const mitoInnerKey = mats.mitoInner[0].customProgramCacheKey()
    assert.notEqual(memKey, erKey)
    assert.notEqual(memKey, chromaKey)
    assert.notEqual(erKey, mitoInnerKey)
    assert.ok(mats.memRim.customProgramCacheKey().includes("xpFresnel"))
  } finally {
    helpers.disposeResources(mats)
  }
})

/**
 * Given CELL_SHADOW_RULES and cellShadowProps in scenes/cellMaterials.ts,
 * When querying cutaway shells, translucent shells, cytoskeleton, and hero organelles,
 * Then non-casting shells keep castShadow=false (memWhole receiveShadow=false) while hero organelles cast and receive.
 */
test("CELL_SHADOW_RULES excludes membrane shells/translucent layers from casting while enabling hero organelles", () => {
  const cases = [
    ["memOuter", false, true],
    ["memRim", false, true],
    ["memInner", false, true],
    ["memWhole", false, false],
    ["vesicle", false, false],
    ["peroxi", false, false],
    ["microtubule", false, false],
    ["microfilament", false, false],
    ["microfilamentWedge", false, false],
    ["pcm", false, false],
    ["nucleus", true, true],
    ["er", true, true],
    ["ser", true, true],
    ["golgi", true, true],
    ["mitoOuter", true, true],
    ["centrosome", true, true],
    ["featured", true, true],
    ["ribo", true, true],
  ]

  for (const [role, expectedCast, expectedReceive] of cases) {
    const props = cellMaterials.cellShadowProps(role)
    assert.deepEqual(
      props,
      cellMaterials.CELL_SHADOW_RULES[role],
      `cellShadowProps("${role}") diverged from CELL_SHADOW_RULES`
    )
    assert.equal(
      props.castShadow,
      expectedCast,
      `${role}.castShadow expected ${expectedCast}, got ${props.castShadow}`
    )
    assert.equal(
      props.receiveShadow,
      expectedReceive,
      `${role}.receiveShadow expected ${expectedReceive}, got ${props.receiveShadow}`
    )
  }
  assert.ok(new THREE.Color().isColor)
})
