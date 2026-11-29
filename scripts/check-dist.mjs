import { statSync } from "node:fs"

const file = "apps/vite/dist/index.html"
let size = 0
try {
  size = statSync(file).size
} catch {
  size = 0
}

if (size === 0) {
  console.error(`check-dist: ${file} is missing or empty`)
  process.exit(1)
}
console.log(`check-dist: ${file} ok (${size} bytes)`)
