// Runs Prettier over the files git tracks, so untracked files never fail
// the check. Usage: node scripts/prettier-tracked.mjs --check | --write
import { execFileSync, spawnSync } from "node:child_process"
import { existsSync } from "node:fs"
import { createRequire } from "node:module"

const mode = process.argv[2]
if (mode !== "--check" && mode !== "--write") {
  console.error("usage: node scripts/prettier-tracked.mjs --check | --write")
  process.exit(2)
}

const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
  .split("\0")
  .filter(Boolean)
  .filter(existsSync)
const prettier = createRequire(import.meta.url).resolve("prettier/bin/prettier.cjs")
const result = spawnSync(process.execPath, [prettier, mode, "--ignore-unknown", ...files], {
  stdio: "inherit",
})
process.exit(result.status ?? 1)
