// Composable shader-extension dispatcher for Three.js materials.
//
// Why this module exists: Three.js stores a single `onBeforeCompile` callback and
// `customProgramCacheKey` function per material. Writing those fields directly at callsites causes
// later wrappers to clobber earlier hooks or drop cache keys, and forces callers to coordinate
// attachment order manually. This module preserves any pre-existing hook/key, orders snippets by
// semantic pipeline slot rather than call order, validates required anchors per extension before
// patching, and keeps extension state out of `material.userData`.
import * as THREE from "three"

export interface ShaderSlotSpec {
  readonly stage: "vertex" | "fragment"
  readonly anchor: string
  readonly pos: "before" | "after"
}

export const SHADER_SLOTS = {
  vertexCommon: { stage: "vertex", anchor: "#include <common>", pos: "after" },
  vertexUv: { stage: "vertex", anchor: "#include <uv_vertex>", pos: "after" },
  vertexBegin: { stage: "vertex", anchor: "#include <begin_vertex>", pos: "after" },
  vertexProject: { stage: "vertex", anchor: "#include <project_vertex>", pos: "after" },
  vertexWorldPos: { stage: "vertex", anchor: "#include <worldpos_vertex>", pos: "after" },
  fragmentCommon: { stage: "fragment", anchor: "#include <common>", pos: "after" },
  fragmentClip: { stage: "fragment", anchor: "#include <clipping_planes_fragment>", pos: "after" },
  fragmentColorBase: { stage: "fragment", anchor: "#include <color_fragment>", pos: "after" },
  fragmentColorTint: { stage: "fragment", anchor: "#include <alphamap_fragment>", pos: "before" },
  fragmentAlpha: { stage: "fragment", anchor: "#include <alphamap_fragment>", pos: "after" },
  fragmentRoughness: {
    stage: "fragment",
    anchor: "#include <roughnessmap_fragment>",
    pos: "after",
  },
  fragmentNormal: { stage: "fragment", anchor: "#include <normal_fragment_maps>", pos: "after" },
  fragmentLight: { stage: "fragment", anchor: "#include <opaque_fragment>", pos: "before" },
} as const satisfies Record<string, ShaderSlotSpec>

export type ShaderSlot = keyof typeof SHADER_SLOTS

export interface ShaderExtension {
  /** Unique logical id per extension family; duplicate ids on the same material are ignored. */
  id: string
  /** Structural cache key appended to `customProgramCacheKey()` (never animated values). */
  key: string
  uniforms?: Record<string, THREE.IUniform>
  slots: Partial<Record<ShaderSlot, string>>
  /** Optional extra substrings required in `fragmentShader` (e.g. `"vec3 outgoingLight"`). */
  requireFragment?: string[]
  /** Optional callback invoked once per compile when this extension is actually applied. */
  onApplied?: (material: THREE.Material) => void
}

interface ExtensionState {
  baseHook: THREE.Material["onBeforeCompile"]
  baseKey: string
  extensions: ShaderExtension[]
}

const extensionStates = new WeakMap<THREE.Material, ExtensionState>()

function applyInsertion(source: string, spec: ShaderSlotSpec, snippet: string) {
  const replacement =
    spec.pos === "before" ? `${snippet}\n${spec.anchor}` : `${spec.anchor}\n${snippet}`
  return source.replace(spec.anchor, replacement)
}

function canApplyExtension(
  ext: ShaderExtension,
  vertexShader: string,
  fragmentShader: string
): boolean {
  for (const [slot, code] of Object.entries(ext.slots) as [ShaderSlot, string | undefined][]) {
    if (!code) continue
    const spec = SHADER_SLOTS[slot]
    const target = spec.stage === "vertex" ? vertexShader : fragmentShader
    if (!target.includes(spec.anchor)) return false
  }
  if (ext.requireFragment) {
    for (const token of ext.requireFragment) {
      if (!fragmentShader.includes(token)) return false
    }
  }
  return true
}

/**
 * Attaches a declarative shader extension to `material` without overwriting prior hooks or cache
 * keys. Idempotent per `ext.id`: re-attaching the same logical extension is a no-op.
 *
 * Invariants:
 * - Pre-existing `onBeforeCompile` and `customProgramCacheKey()` run before registered slots.
 * - Extensions whose required shader anchors are missing are skipped individually with a warning,
 *   leaving sibling extensions and the base shader intact.
 */
export function extendMaterialShader<T extends THREE.Material>(
  material: T,
  ext: ShaderExtension
): T {
  let state = extensionStates.get(material)
  if (!state) {
    // Capture original hook and key BEFORE installing the dispatcher.
    state = {
      baseHook: material.onBeforeCompile,
      baseKey: material.customProgramCacheKey(),
      extensions: [],
    }
    extensionStates.set(material, state)
    const captured = state

    material.onBeforeCompile = (shader, renderer) => {
      captured.baseHook.call(material, shader, renderer)
      const buckets = new Map<ShaderSlot, string[]>()
      const applied: ShaderExtension[] = []

      for (const item of captured.extensions) {
        if (!canApplyExtension(item, shader.vertexShader, shader.fragmentShader)) {
          console.warn(
            `[EXPRESSION] shader extension "${item.key}" skipped: required shader anchor missing`
          )
          continue
        }
        if (item.uniforms) Object.assign(shader.uniforms, item.uniforms)
        for (const [slot, code] of Object.entries(item.slots) as [
          ShaderSlot,
          string | undefined,
        ][]) {
          if (!code) continue
          const list = buckets.get(slot)
          if (list) list.push(code)
          else buckets.set(slot, [code])
        }
        applied.push(item)
      }

      for (const [slot, snippets] of buckets) {
        const spec = SHADER_SLOTS[slot]
        const joined = snippets.join("\n")
        if (spec.stage === "vertex") {
          shader.vertexShader = applyInsertion(shader.vertexShader, spec, joined)
        } else {
          shader.fragmentShader = applyInsertion(shader.fragmentShader, spec, joined)
        }
      }

      for (const item of applied) item.onApplied?.(material)
    }

    material.customProgramCacheKey = () =>
      [captured.baseKey, ...captured.extensions.map((item) => item.key)].filter(Boolean).join("|")
  }

  if (state.extensions.some((item) => item.id === ext.id)) return material
  state.extensions.push(ext)
  material.needsUpdate = true
  return material
}
