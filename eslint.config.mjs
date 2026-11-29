import tseslint from "typescript-eslint"
import reactHooks from "eslint-plugin-react-hooks"

// Lint rules only; Prettier owns style. Errors fail `pnpm lint`, warnings
// are reported and do not.
export default tseslint.config(
  // Build output, and the git-ignored local mercury-* files.
  {
    ignores: ["**/dist/**", "**/node_modules/**", "**/.turbo/**", "**/mercury-*"],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    // react-hooks 5.2.0 recommended: rules-of-hooks (error) and
    // exhaustive-deps (warn), nothing else.
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Measured max outside the outliers below is 40.
      complexity: ["error", 40],
    },
  },
  {
    // Named outliers above 40 (scene build and per-frame functions):
    // still reported, as warnings, until they are split up.
    files: [
      "apps/vite/client/components/expression/scenes/cellBuild.ts",
      "apps/vite/client/components/expression/scenes/TranscriptionScene.tsx",
      "apps/vite/client/components/expression/scenes/TranslationScene.tsx",
      "apps/vite/client/components/expression/scenes/ProcessingScene.tsx",
      "apps/vite/client/components/expression/LabelProjector.tsx",
    ],
    rules: { complexity: ["warn", 40] },
  }
)
