// Advisory browser smoke test for the built site (not part of `pnpm test`).
//
// Serves a build output with Vite's preview server and drives headless
// Chromium through Playwright. It checks that the stage canvas is not
// blank (when WebGL is available), that ?xp-fallback=1 shows the
// illustrated view, that direct entry and reload on a missing route serve
// the same HTML shell and render "Page not found", and that no uncaught
// page errors, console errors (generic failed-resource logs excepted), or
// same-origin document/script/stylesheet failures occur. Exits non-zero
// when a check fails.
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
const errors = []

function check(ok, message) {
  findings.push(`- ${ok ? "PASS" : "FAIL"}: ${message}`)
  if (!ok) failures.push(message)
}

// Uncaught errors, console errors, and same-origin asset/document failures.
const TRACKED_RESOURCE_TYPES = new Set(["document", "script", "stylesheet"])

function isTrackedSameOriginAsset(request, baseOrigin) {
  try {
    const url = new URL(request.url())
    return url.origin === baseOrigin && TRACKED_RESOURCE_TYPES.has(request.resourceType())
  } catch {
    return false
  }
}

function watchErrors(page, getLabel, baseOrigin) {
  const label = () => (typeof getLabel === "function" ? getLabel() : getLabel)
  page.on("pageerror", (error) => errors.push(`${label()} pageerror: ${error.message}`))
  page.on("console", (message) => {
    if (message.type() !== "error") return
    if (message.text().startsWith("Failed to load resource")) return
    errors.push(`${label()} console.error: ${message.text()}`)
  })
  page.on("requestfailed", (request) => {
    if (!isTrackedSameOriginAsset(request, baseOrigin)) return
    const reason = request.failure()?.errorText ?? "unknown"
    errors.push(
      `${label()} requestfailed (${request.resourceType()}): ${request.url()} (${reason})`
    )
  })
  page.on("response", (response) => {
    const request = response.request()
    if (!isTrackedSameOriginAsset(request, baseOrigin)) return
    if (response.status() >= 400) {
      errors.push(
        `${label()} HTTP ${response.status()} (${request.resourceType()}): ${response.url()}`
      )
      return
    }
    const type = request.resourceType()
    const contentType = (response.headers()["content-type"] ?? "").toLowerCase()
    if ((type === "script" || type === "stylesheet") && contentType.includes("text/html")) {
      errors.push(`${label()} unexpected HTML (${type}): ${response.url()}`)
    }
  })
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

async function readResponseText(response) {
  if (!response) return ""
  try {
    return await response.text()
  } catch {
    return ""
  }
}

async function checkCanvas(page) {
  await page.addStyleTag({ content: CANVAS_ONLY_CSS })
  // The stage animates, so the element never counts as "stable" for
  // locator.screenshot; clip a page screenshot to its box instead.
  const clip = await page.locator(".xp-canvas canvas").first().boundingBox()
  if (!clip || clip.width <= 0 || clip.height <= 0) {
    check(false, "canvas has non-zero bounding box")
    return
  }
  try {
    const png = await page.screenshot({ path: join(outDir, "stage-canvas.png"), clip })
    const stddev = await canvasStdDev(page, png)
    console.log(`canvas luminance stddev: ${stddev.toFixed(2)}`)
    check(stddev > MIN_STDDEV, `canvas is not blank (stddev ${stddev.toFixed(2)} > ${MIN_STDDEV})`)
  } catch (error) {
    check(false, `canvas screenshot failed: ${error.message}`)
  }
}

async function checkStage(browser, baseUrl, baseOrigin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  watchErrors(page, "stage", baseOrigin)
  try {
    await page.goto(baseUrl, { waitUntil: "load", timeout: STEP_TIMEOUT_MS })
    const hasWebGL = await page.evaluate(() => {
      const probe = document.createElement("canvas")
      return Boolean(probe.getContext("webgl2") ?? probe.getContext("webgl"))
    })
    let ready = false
    if (!hasWebGL) {
      findings.push("- SKIP: WebGL unavailable, canvas check not run")
    } else {
      ready = await appears(page.locator('.xp-canvas[data-ready="true"]'))
      check(ready, "the stage reports ready")
    }
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
    )
    // Saved on every path, so a failed or skipped check still leaves a picture.
    await page.screenshot({ path: join(outDir, "stage-page.png") })
    if (ready) await checkCanvas(page)
  } catch (error) {
    throw new Error(`stage: ${error.message}`, { cause: error })
  } finally {
    await page.close()
  }
}

async function checkMissingStop(page, stopLabel, response, expectedUrl, expectedShellHtml) {
  const status = response?.status() ?? null
  check(status === 200, `${stopLabel}: returns HTTP 200 (got ${status})`)
  const body = await readResponseText(response)
  check(
    expectedShellHtml.length > 0 && body === expectedShellHtml,
    `${stopLabel}: serves the same unrendered HTML shell as fallback`
  )
  check(
    page.url() === expectedUrl,
    `${stopLabel}: keeps exact URL ${expectedUrl} (got ${page.url()})`
  )
  const notFound = page.locator("#root main").getByText("Page not found", { exact: true })
  check(await appears(notFound), `${stopLabel}: shows Page not found inside #root main`)
  const shellCount = await page.locator(".xp-shell").count()
  const illustratedCount = await page.getByRole("img", { name: /^Illustrated view/ }).count()
  const canvasCount = await page.locator(".xp-canvas, canvas").count()
  check(
    shellCount === 0 && illustratedCount === 0 && canvasCount === 0,
    `${stopLabel}: renders no .xp-shell, illustrated image, or stage canvas`
  )
}

async function checkFallback(browser, baseUrl, baseOrigin) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  let phase = "fallback"
  watchErrors(page, () => phase, baseOrigin)
  try {
    const fallbackResponse = await page.goto(`${baseUrl}?xp-fallback=1`, {
      waitUntil: "load",
      timeout: STEP_TIMEOUT_MS,
    })
    const fallbackShellHtml = await readResponseText(fallbackResponse)
    check(
      fallbackResponse?.status() === 200 && fallbackShellHtml.length > 0,
      "?xp-fallback=1 returns HTTP 200 HTML shell"
    )
    const view = page.getByRole("img", { name: /^Illustrated view/ }).first()
    const found = await appears(view)
    check(found, "?xp-fallback=1 renders the illustrated view")
    await page.screenshot({ path: join(outDir, "fallback-page.png") })

    const missingUrl = new URL("missing/chapter/?xp-fallback=1", baseUrl).href
    phase = "missing-page entry"
    const entryResponse = await page.goto(missingUrl, {
      waitUntil: "load",
      timeout: STEP_TIMEOUT_MS,
    })
    await checkMissingStop(page, phase, entryResponse, missingUrl, fallbackShellHtml)

    phase = "missing-page reload"
    const reloadResponse = await page.reload({ waitUntil: "load", timeout: STEP_TIMEOUT_MS })
    await checkMissingStop(page, phase, reloadResponse, missingUrl, fallbackShellHtml)
  } catch (error) {
    throw new Error(`${phase}: ${error.message}`, { cause: error })
  } finally {
    await page.close()
  }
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
  let aborted = false
  try {
    const { port } = server.httpServer.address()
    const baseUrl = `http://127.0.0.1:${port}/`
    const baseOrigin = new URL(baseUrl).origin
    browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader-webgl"] })
    await checkStage(browser, baseUrl, baseOrigin)
    await checkFallback(browser, baseUrl, baseOrigin)
  } catch (error) {
    aborted = true
    check(false, `smoke run aborted: ${error.message}`)
  } finally {
    try {
      await browser?.close()
    } finally {
      await server.close()
    }
  }
  if (!aborted || errors.length > 0) {
    check(
      errors.length === 0,
      "no uncaught page errors, console errors, or same-origin asset failures"
    )
    for (const error of errors) findings.push(`  - ${error}`)
  }
  findings.push(`- Screenshots: ${outDir}`)
  report()
  process.exitCode = failures.length === 0 ? 0 : 1
}

await main()
