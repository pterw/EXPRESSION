import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { fileURLToPath } from "node:url"
import * as THREE from "three"
import { createServer } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const expr = "/client/components/expression"

let server
let er
let cellMaterials
let helpers

before(async () => {
  server = await createServer({
    root: appRoot,
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  er = await server.ssrLoadModule(`${expr}/scenes/cellEr.ts`)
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

test("the ER track clamps to distinct inner and outer cisternae", () => {
  // These local-space anchors are the two authored ends of the track.
  // Copy scalars immediately because erPath reuses its sample object.
  const cases = [
    { u: -0.2, radius: 1.56, angle: 1.75 },
    { u: 0, radius: 1.56, angle: 1.75 },
    { u: 1, radius: 2.16, angle: 1.95 },
    { u: 1.2, radius: 2.16, angle: 1.95 },
  ]
  const radii = []
  for (const { u, radius, angle } of cases) {
    const { R, a } = er.erPath(u)
    assert.ok(Math.abs(R - radius) < 1e-6, `radius at u=${u}: ${R}`)
    assert.ok(Math.abs(a - angle) < 1e-6, `angle at u=${u}: ${a}`)
    radii.push(R)
  }
  assert.ok(radii[0] < radii.at(-1), "inner and outer track ends must differ")
})

test("the ER sheet tapers at the longitudinal tip and both side edges", () => {
  const nearTip = 0.995
  assert.ok(er.erProfile(nearTip, 0.5) > 0, "the center still has thickness before the tip")
  for (const [u, v] of [
    [nearTip, 0],
    [nearTip, 1],
    [1, 0],
    [1, 0.5],
    [1, 1],
  ]) {
    const thickness = er.erProfile(u, v)
    assert.ok(Math.abs(thickness) < 1e-6, `expected a closed edge at (${u}, ${v}): ${thickness}`)
  }
})

/**
 * GIVEN the Golgi's six stacked cisternae,
 * WHEN its implicit surface is built,
 * THEN a central ray crosses all six sacs and color matures cis to trans.
 */
test("Golgi preserves cis-to-trans polarity and six separate cisternae", async (t) => {
  const { buildGolgi } = await server.ssrLoadModule(`${expr}/scenes/cellParts.ts`)
  const { geo } = buildGolgi()
  const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })
  const mesh = new THREE.Mesh(geo, material)
  t.after(() => {
    geo.dispose()
    material.dispose()
  })

  const ray = new THREE.Raycaster(new THREE.Vector3(0, -1.2, 0), new THREE.Vector3(0, 1, 0), 0, 3)
  assert.equal(
    ray.intersectObject(mesh, false).length,
    12,
    "six separate sacs expose twelve crossings"
  )

  const position = geo.getAttribute("position")
  const color = geo.getAttribute("color")
  const bands = {
    cis: { count: 0, red: 0 },
    trans: { count: 0, red: 0 },
  }
  for (let i = 0; i < position.count; i++) {
    const band = position.getY(i) < -0.25 ? bands.cis : position.getY(i) > 0.25 ? bands.trans : null
    if (!band) continue
    band.count++
    band.red += color.getX(i)
  }

  assert.ok(bands.cis.count > 0 && bands.trans.count > 0, "both Golgi faces need sampled vertices")
  assert.ok(
    bands.trans.red / bands.trans.count > bands.cis.red / bands.cis.count,
    "the trans-facing Golgi surface is warmer than its cis-facing surface"
  )
})
