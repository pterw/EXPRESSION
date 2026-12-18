import assert from "node:assert/strict"
import test, { after, before } from "node:test"
import { createServer } from "vite"

const expr = "/client/components/expression"

let server
let mod
let visuals

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  })
  mod = await server.ssrLoadModule(`${expr}/three/lookSettings.ts`)
  visuals = await server.ssrLoadModule(`${expr}/three/visuals.ts`)
})

after(() => server?.close())

/**
 * Given: query strings exercising URL look flags and precedence rules.
 * When: parseLookSettings parses each query string.
 * Then: defaults, explicit overrides, and xp-env over xp-light precedence hold.
 */
test("parseLookSettings resolves URL flag defaults and precedence", () => {
  const cases = [
    {
      name: "empty defaults",
      search: "",
      expected: {
        lighting: "studio",
        legacyBaseline: false,
        palette: "task02",
        finish: "on",
        scatter: true,
        aoMode: "off",
        aoSupported: true,
        aoActive: false,
        roleMaterials: true,
        reviewToolsVisible: false,
      },
    },
    {
      name: "xp-light=baseline selects previous + legacyBaseline",
      search: "?xp-light=baseline",
      expected: {
        lighting: "previous",
        legacyBaseline: true,
        palette: "task02",
        finish: "on",
        scatter: true,
        aoMode: "off",
        aoSupported: true,
        aoActive: false,
        roleMaterials: true,
        reviewToolsVisible: false,
      },
    },
    {
      name: "xp-env overrides xp-light lighting while retaining legacyBaseline flag",
      search: "?xp-light=baseline&xp-env=studio",
      expected: {
        lighting: "studio",
        legacyBaseline: true,
        palette: "task02",
        finish: "on",
        scatter: true,
        aoMode: "off",
        aoSupported: true,
        aoActive: false,
        roleMaterials: true,
        reviewToolsVisible: false,
      },
    },
    {
      name: "xp-env=previous without baseline leaves legacyBaseline false",
      search: "?xp-env=previous&xp-palette=previous&xp-finish=0&xp-scatter=0&xp-mat=baseline",
      expected: {
        lighting: "previous",
        legacyBaseline: false,
        palette: "previous",
        finish: "off",
        scatter: false,
        aoMode: "off",
        aoSupported: true,
        aoActive: false,
        roleMaterials: false,
        reviewToolsVisible: false,
      },
    },
    {
      name: "xp-ao=0 maps to off",
      search: "?xp-ao=0",
      expected: { ...mod.parseLookSettings(""), aoMode: "off" },
    },
    {
      name: "xp-ao=off maps to off",
      search: "?xp-ao=off",
      expected: { ...mod.parseLookSettings(""), aoMode: "off" },
    },
    {
      name: "xp-ao=1 maps to translation",
      search: "?xp-ao=1",
      expected: { ...mod.parseLookSettings(""), aoMode: "translation" },
    },
    {
      name: "xp-ao=translation maps to translation",
      search: "?xp-ao=translation",
      expected: { ...mod.parseLookSettings(""), aoMode: "translation" },
    },
    {
      name: "xp-ao=global maps to global",
      search: "?xp-ao=global",
      expected: { ...mod.parseLookSettings(""), aoMode: "global" },
    },
  ]

  for (const c of cases) {
    assert.deepEqual(mod.parseLookSettings(c.search), c.expected, c.name)
  }

  const reviewCases = [
    { name: "prod default hides review tools", search: "", dev: false, visible: false },
    { name: "dev default shows review tools", search: "", dev: true, visible: true },
    {
      name: "xp-review=0 in dev still keeps review tools visible",
      search: "?xp-review=0",
      dev: true,
      visible: true,
    },
    {
      name: "xp-review=1 shows review tools in prod",
      search: "?xp-review=1",
      dev: false,
      visible: true,
    },
    {
      name: "xp-review=1 shows review tools in dev",
      search: "?xp-review=1",
      dev: true,
      visible: true,
    },
  ]
  for (const c of reviewCases) {
    assert.equal(mod.parseLookSettings(c.search, c.dev).reviewToolsVisible, c.visible, c.name)
  }
})

/**
 * Given: a look store initialized with legacy baseline lighting.
 * When: patches update unrelated flags, clear legacyBaseline on lighting change,
 *       apply no-op updates, or turn aoMode off while aoActive is true.
 * Then: subscribers fire only on real transitions, references stay stable on
 *       no-ops, lighting selection clears legacyBaseline, and aoMode=off resets aoActive.
 */
test("createLookStore enforces state invariants and notification discipline", () => {
  const store = mod.createLookStore(mod.parseLookSettings("?xp-light=baseline"))
  let notifications = 0
  const unsub = store.subscribe(() => {
    notifications += 1
  })

  const s0 = store.get()
  assert.equal(s0.lighting, "previous")
  assert.equal(s0.legacyBaseline, true)

  // Unrelated patch keeps legacyBaseline intact
  assert.equal(store.set({ palette: "previous" }), true)
  const s1 = store.get()
  assert.notEqual(s1, s0)
  assert.equal(s1.palette, "previous")
  assert.equal(s1.legacyBaseline, true)
  assert.equal(notifications, 1)

  // Repeat identical patch is a no-op with identical object identity
  assert.equal(store.set({ palette: "previous" }), false)
  assert.equal(store.get(), s1)
  assert.equal(notifications, 1)

  // Explicit lighting patch clears legacyBaseline even when mode stays "previous"
  assert.equal(store.set({ lighting: "previous" }), true)
  const s2 = store.get()
  assert.equal(s2.lighting, "previous")
  assert.equal(s2.legacyBaseline, false)
  assert.equal(notifications, 2)

  // Repeat same lighting patch is now a no-op
  assert.equal(store.set({ lighting: "previous" }), false)
  assert.equal(store.get(), s2)
  assert.equal(notifications, 2)

  // Turning aoMode off atomically clears aoActive
  assert.equal(store.set({ aoMode: "translation", aoActive: true }), true)
  assert.equal(store.get().aoActive, true)
  assert.equal(store.set({ aoMode: "off" }), true)
  assert.equal(store.get().aoMode, "off")
  assert.equal(store.get().aoActive, false)

  unsub()
})

/**
 * Given: an initialized look store with global AO active.
 * When: markAOUnsupported is called once, repeated, and followed by AO re-enable patches.
 * Then: the warning logs once, aoSupported drops to false, aoMode/aoActive stay off,
 *       and unrelated settings continue accepting updates.
 */
test("markAOUnsupported warns once and prevents AO from re-enabling", () => {
  const store = mod.createLookStore(mod.parseLookSettings("?xp-ao=global"))
  store.set({ aoActive: true })
  let notifications = 0
  store.subscribe(() => {
    notifications += 1
  })

  const warnings = []
  const origWarn = console.warn
  console.warn = (...args) => warnings.push(args.join(" "))
  try {
    assert.equal(store.markAOUnsupported("context lost"), true)
    assert.equal(store.markAOUnsupported("context lost again"), false)
  } finally {
    console.warn = origWarn
  }

  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /contact shading disabled: context lost/)
  assert.equal(notifications, 1)
  assert.deepEqual(
    {
      aoSupported: store.get().aoSupported,
      aoMode: store.get().aoMode,
      aoActive: store.get().aoActive,
    },
    { aoSupported: false, aoMode: "off", aoActive: false }
  )

  // Subsequent AO enable attempts remain rejected
  assert.equal(store.set({ aoMode: "global", aoActive: true }), false)
  assert.equal(mod.effectiveAOMode(store.get()), "off")
  assert.equal(notifications, 1)

  // Unrelated patch still applies cleanly
  assert.equal(store.set({ finish: "x3" }), true)
  assert.equal(store.get().finish, "x3")
  assert.equal(store.get().aoMode, "off")
  assert.equal(notifications, 2)
})

/**
 * Given: chapter indices, views ("a" and "b"), and AO support states.
 * When: isAOEligible and effectiveAOMode evaluate boundary cases.
 * Then: only translation chapter (4) overview ("a") is eligible, and
 *       unsupported AO always resolves to "off".
 */
test("isAOEligible and effectiveAOMode match translation chapter and support boundaries", () => {
  const viewCases = [
    { chapter: 0, view: "a", expected: false },
    { chapter: 3, view: "a", expected: false },
    { chapter: 4, view: "a", expected: true },
    { chapter: 4, view: "b", expected: false },
    { chapter: 5, view: "a", expected: false },
  ]
  for (const c of viewCases) {
    assert.equal(mod.isAOEligible(c.chapter, c.view), c.expected, `ch ${c.chapter} view ${c.view}`)
  }

  const supported = { ...mod.parseLookSettings("?xp-ao=translation"), aoSupported: true }
  const unsupported = { ...supported, aoSupported: false }
  assert.equal(mod.effectiveAOMode(supported), "translation")
  assert.equal(mod.effectiveAOMode(unsupported), "off")

  const mountCases = [
    { name: "off does not mount AO", state: mod.parseLookSettings(""), expected: false },
    {
      name: "unsupported does not mount AO even when global requested",
      state: { ...mod.parseLookSettings("?xp-ao=global"), aoSupported: false },
      expected: false,
    },
    { name: "global mounts AO", state: mod.parseLookSettings("?xp-ao=global"), expected: true },
    {
      name: "translation mounts AO",
      state: mod.parseLookSettings("?xp-ao=translation"),
      expected: true,
    },
  ]
  for (const c of mountCases) {
    assert.equal(mod.shouldMountAO(c.state), c.expected, c.name)
  }
})

/**
 * Given: frozen PALETTE_TASK02 and PALETTE_PREVIOUS bundles and default lookSettings.
 * When: inspecting freeze state, comparing distinct roles, and toggling lookSettings palette.
 * Then: outer and inner palette records are frozen, key roles differ across modes,
 *       and getPalette/swatchVars track the active mode without mutating either palette.
 */
test("palette bundles are deeply frozen and switch without mutation", () => {
  const bundles = [visuals.PALETTE_TASK02, visuals.PALETTE_PREVIOUS]
  for (const bundle of bundles) {
    assert.equal(Object.isFrozen(bundle), true)
    for (const slice of [bundle.molecular, bundle.organelle, bundle.display, bundle.finish]) {
      assert.equal(Object.isFrozen(slice), true)
    }
  }

  assert.notEqual(
    visuals.PALETTE_TASK02.molecular.rna,
    visuals.PALETTE_PREVIOUS.molecular.rna,
    "task02 and previous RNA colors must be distinct"
  )
  assert.notEqual(
    visuals.PALETTE_TASK02.display.rna,
    visuals.PALETTE_PREVIOUS.display.rna,
    "task02 and previous display RNA swatches must be distinct"
  )

  const orig = mod.lookSettings.get().palette
  const snapTask02 = structuredClone(visuals.PALETTE_TASK02)
  const snapPrevious = structuredClone(visuals.PALETTE_PREVIOUS)
  try {
    mod.lookSettings.set({ palette: "previous" })
    assert.equal(visuals.getPalette(), visuals.PALETTE_PREVIOUS)
    assert.equal(visuals.swatchVars()["--xp-c-rna"], visuals.PALETTE_PREVIOUS.display.rna)

    mod.lookSettings.set({ palette: "task02" })
    assert.equal(visuals.getPalette(), visuals.PALETTE_TASK02)
    assert.equal(visuals.swatchVars()["--xp-c-rna"], visuals.PALETTE_TASK02.display.rna)
    assert.equal(visuals.getPalette("previous"), visuals.PALETTE_PREVIOUS)

    assert.deepEqual(visuals.PALETTE_TASK02, snapTask02)
    assert.deepEqual(visuals.PALETTE_PREVIOUS, snapPrevious)
  } finally {
    mod.lookSettings.set({ palette: orig })
  }
})

test("SCENE_LOOKS disables key-light shadows on Cell and Export while keeping Ch1, Ch2, and Ch4 active", () => {
  const expected = [false, true, true, false, true]
  assert.deepEqual(
    visuals.SCENE_LOOKS.map((look) => look.castShadow),
    expected
  )
  for (const [chapter, cast] of expected.entries()) {
    assert.equal(visuals.resolveKeyCastShadow(chapter, false), cast)
    assert.equal(visuals.resolveKeyCastShadow(chapter, true), true)
  }
})
