// Advisory browser smoke test for the built site (not part of `pnpm test`).
//
// Serves a build output with Vite's preview server and drives headless
// Chromium through Playwright. It checks that the stage canvas is not
// blank, that the page raises no uncaught errors or console errors (failed
// resource loads excepted), and that ?xp-fallback=1 shows the illustrated
// view. Exits non-zero when a check fails.
//
// Usage: node tests/smoke.browser.mjs [dist directory]
// Screenshots go to $SMOKE_OUT (default: a folder in the system temp dir).
// Findings are appended to $GITHUB_STEP_SUMMARY when it is set.
import { appendFileSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { preview } from "vite"

const appRoot = fileURLToPath(new URL("..", import.meta.url))
const distDir = resolve(process.argv[2] ?? join(appRoot, "dist"))
const outDir = resolve(process.env.SMOKE_OUT ?? join(tmpdir(), "expression-smoke"))
// Below this standard deviation of luminance (0-255) the canvas counts as blank.
const MIN_STDDEV = 2
const STEP_TIMEOUT_MS = 30000

const findings = []
const failures = []

function check(ok, message) {
  findings.push(`- ${ok ? "PASS" : "FAIL"}: ${message}`)
  if (!ok) failures.push(message)
}

// Uncaught errors and console errors, except failed resource loads.
function watchErrors(page, label) {
  const errors = []
  page.on("pageerror", (error) => errors.push(`${label} pageerror: ${error.message}`))
  page.on("console", (message) => {
    if (message.type() !== "error") return
    if (message.text().startsWith("Failed to load resource")) return
    errors.push(`${label} console.error: ${message.text()}`)
  })
  return errors
}

// Hides everything but canvases over a solid page, so only WebGL pixels count.
const CANVAS_ONLY_CSS =
  "html, body { background: #000 !important }" +
  " body * { visibility: hidden !important }" +
  " canvas { visibility: visible !important }"

function appears(locator) {
  return locator
    .waitFor({ state: "visible", timeout: STEP_TIMEOUT_MS })
    .then(() => true)
    .catch(() => false)
}

// Standard deviation of the screenshot's luminance, measured in the page.
async function canvasStdDev(page, png) {
  return page.evaluate(async (base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }))
    const scratch = new OffscreenCanvas(bitmap.width, bitmap.height)
    const context = scratch.getContext("2d")
    context.drawImage(bitmap, 0, 0)
    const { data } = context.getImageData(0, 0, bitmap.width, bitmap.height)
    let sum = 0
    let sumSquares = 0
    const count = data.length / 4
    for (let i = 0; i < data.length; i += 4) {
      const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      sum += y
      sumSquares += y * y
    }
    const mean = sum / count
    return Math.sqrt(Math.max(0, sumSquares / count - mean * mean))
  }, png.toString("base64"))
}

async function checkStage(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = watchErrors(page, "stage")
  await page.goto(baseUrl, { waitUntil: "load", timeout: STEP_TIMEOUT_MS })
  const hasWebGL = await page.evaluate(() => {
    const probe = document.createElement("canvas")
    return Boolean(probe.getContext("webgl2") ?? probe.getContext("webgl"))
  })
  if (!hasWebGL) {
    findings.push("- SKIP: WebGL unavailable, canvas check not run")
  } else {
    const ready = await appears(page.locator('.xp-canvas[data-ready="true"]'))
    check(ready, "the stage reports ready")
    if (ready) {
      const canvas = page.locator(".xp-canvas canvas").first()
      await page.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
      )
      await page.screenshot({ path: join(outDir, "stage-page.png") })
      await page.addStyleTag({ content: CANVAS_ONLY_CSS })
      // The stage animates, so the element never counts as "stable" for
      // locator.screenshot; clip a page screenshot to its box instead.
      const clip = await canvas.boundingBox()
      const png = await page.screenshot({ path: join(outDir, "stage-canvas.png"), clip })
      const stddev = await canvasStdDev(page, png)
      console.log(`canvas luminance stddev: ${stddev.toFixed(2)}`)
      check(
        stddev > MIN_STDDEV,
        `canvas is not blank (stddev ${stddev.toFixed(2)} > ${MIN_STDDEV})`
      )
    }
  }
  if (!hasWebGL) await page.screenshot({ path: join(outDir, "stage-page.png") })
  await page.close()
  return errors
}

async function checkFallback(browser, baseUrl) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = watchErrors(page, "fallback")
  await page.goto(`${baseUrl}?xp-fallback=1`, { waitUntil: "load", timeout: STEP_TIMEOUT_MS })
  const view = page.getByRole("img", { name: /^Illustrated view/ }).first()
  const found = await appears(view)
  check(found, "?xp-fallback=1 renders the illustrated view")
  await page.screenshot({ path: join(outDir, "fallback-page.png") })
  await page.close()
  return errors
}

function report() {
  const text = ["## Browser smoke", "", ...findings, ""].join("\n")
  console.log(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`)
}

async function main() {
  mkdirSync(outDir, { recursive: true })
  const server = await preview({
    root: appRoot,
    configFile: false,
    logLevel: "warn",
    build: { outDir: distDir },
    preview: { port: 0, host: "127.0.0.1", open: false },
  })
  let browser
  try {
    const { port } = server.httpServer.address()
    const baseUrl = `http://127.0.0.1:${port}/`
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader-webgl"] })
    const errors = [
      ...(await checkStage(browser, baseUrl)),
      ...(await checkFallback(browser, baseUrl)),
    ]
    check(errors.length === 0, "no uncaught page errors or console errors")
    for (const error of errors) findings.push(`  - ${error}`)
  } catch (error) {
    check(false, `smoke run aborted: ${error.message}`)
  } finally {
    try {
      await browser?.close()
    } finally {
      await server.close()
    }
  }
  findings.push(`- Screenshots: ${outDir}`)
  report()
  process.exitCode = failures.length === 0 ? 0 : 1
}

await main()
