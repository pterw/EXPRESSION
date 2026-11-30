import tseslint from "typescript-eslint"
import reactHooks from "eslint-plugin-react-hooks"

// Lint rules only; Prettier owns style. Errors fail `pnpm lint`, warnings
// are reported and do not.
export default tseslint.config(
  // Build output, and the git-ignored local mercury-* files.
  {
    ignores: ["**/dist/**", "**/mercury-*"],
  },
  ...tseslint.configs.recommended,
  {
    files: ["**/*.{ts,tsx}"],
    // react-hooks 5.2.0 recommended: rules-of-hooks (error) and
    // exhaustive-deps (warn), nothing else.
    plugins: { "react-hooks": reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Outliers above 40 carry an eslint-disable-next-line with a
      // reason at the function.
      complexity: ["error", 40],
    },
  }
)
