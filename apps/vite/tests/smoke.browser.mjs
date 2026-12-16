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
import { appendFileSync, mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { build, preview } from "vite"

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

async function waitCanvasReady(page) {
  const ready = await appears(page.locator('.xp-canvas[data-ready="true"]'))
  if (!ready) return false
  await page.evaluate(async () => {
    const deadline = performance.now() + 10000
    while (performance.now() < deadline) {
      if (window.__xpCapture) {
        const m = await window.__xpCapture.getMetrics()
        if (m.live3d && m.glInfo) break
      }
      await new Promise((r) => requestAnimationFrame(r))
    }
    if (window.__xpCapture) await window.__xpCapture.waitSettled(8)
  })
  return true
}

/**
 * Measure settled, visible 3D DOM before CANVAS_ONLY_CSS hides chrome/labels:
 * verifies HUD top chrome height (<= 35% stage height) and transformed painted-child
 * (.xp-label[data-on="true"] > div) bounds & counts at Ch1 Reveal p=0.42 and Ch4 Reveal p=0.48.
 */
async function checkHudAndLabels(browser, baseUrl, baseOrigin, opts) {
  const ctx = await browser.newContext({
    viewport: { width: opts.width, height: opts.height },
    deviceScaleFactor: opts.dpr,
  })
  const page = await ctx.newPage()
  watchErrors(page, `${opts.name}-hud`, baseOrigin)
  try {
    await page.goto(`${baseUrl}?xp-capture=1&xp-still=1`, {
      waitUntil: "load",
      timeout: STEP_TIMEOUT_MS,
    })
    const hasWebGL = await page.evaluate(() => {
      const c = document.createElement("canvas")
      return Boolean(c.getContext("webgl2") ?? c.getContext("webgl"))
    })
    if (!hasWebGL) {
      findings.push(`- SKIP: WebGL unavailable, ${opts.name} HUD/label check not run`)
      return
    }
    const ready = await waitCanvasReady(page)
    check(ready, `${opts.name}: stage canvas ready for HUD/label check`)
    if (!ready) return

    for (const pose of [
      { ch: 1, p: 0.42, view: "b", name: "Ch1 Reveal p=0.42" },
      { ch: 4, p: 0.48, view: "b", name: "Ch4 Reveal p=0.48" },
    ]) {
      await page.evaluate(
        ({ ch, p, view }) => window.__xpCapture.setState({ chapter: ch, progress: p, view }),
        pose
      )
      await page.evaluate(() => window.__xpCapture.waitSettled(10))
      const res = await page.evaluate(() => {
        const stage = document.querySelector(".xp-stage")
        const topEl = stage?.querySelector('[data-reserve="top"]')
        const botEl = stage?.querySelector('[data-reserve="bottom"]')
        if (!stage || !topEl || !botEl) return null
        const sr = stage.getBoundingClientRect()
        const tr = topEl.getBoundingClientRect()
        const br = botEl.getBoundingClientRect()
        const painted = [...stage.querySelectorAll('.xp-label[data-on="true"] > div')].map((el) => {
          const r = el.getBoundingClientRect()
          return {
            text: el.textContent?.trim() ?? "",
            left: r.left,
            top: r.top,
            right: r.right,
            bottom: r.bottom,
          }
        })
        return {
          stage: { left: sr.left, top: sr.top, right: sr.right, bottom: sr.bottom, h: sr.height },
          topBottom: tr.bottom,
          botTop: br.top,
          topBudgetMax: sr.top + sr.height * 0.35,
          painted,
        }
      })
      check(res !== null, `${opts.name} ${pose.name}: stage and reserve chrome present`)
      if (!res) continue
      check(
        res.topBottom <= res.topBudgetMax,
        `${opts.name} ${pose.name}: top HUD stays within 35% of stage height (${(res.topBottom - res.stage.top).toFixed(1)} <= ${(res.stage.h * 0.35).toFixed(1)})`
      )
      if (opts.mobile) {
        check(
          res.painted.length >= 1 && res.painted.length <= 1,
          `${opts.name} ${pose.name}: mobile shows 1 painted label (got ${res.painted.length})`
        )
      } else {
        check(
          res.painted.length > 1,
          `${opts.name} ${pose.name}: desktop shows > 1 painted labels (got ${res.painted.length})`
        )
      }
      for (const lbl of res.painted) {
        const inside =
          lbl.left >= res.stage.left &&
          lbl.right <= res.stage.right &&
          lbl.top >= res.topBottom &&
          lbl.bottom <= res.botTop
        check(inside, `${opts.name} ${pose.name}: painted label "${lbl.text}" clears HUD/edges`)
      }
    }

    if (opts.checkCodons) {
      await page.evaluate(() =>
        window.__xpCapture.setState({ chapter: 4, progress: 0.48, view: "a" })
      )
      await page.evaluate(() => window.__xpCapture.waitSettled(5))
      await page
        .locator("aside.xp-context")
        .getByRole("button", { name: "Ribosome", exact: true })
        .click()
      await page.locator("aside.xp-context summary", { hasText: "Show codons" }).click()
      await page.evaluate(() => window.__xpCapture.waitSettled(3))
      const codon = await page.evaluate(() => {
        const aside = document.querySelector("aside.xp-context")
        const details = aside?.querySelector("details")
        const ol = details?.querySelector("ol")
        if (!aside || !details || !ol) return null
        const items = [...ol.querySelectorAll("li")]
        const ctxRect = aside.getBoundingClientRect()
        const olRect = ol.getBoundingClientRect()
        return {
          open: details.open,
          visibleItems: items.filter((n) => n.offsetHeight > 0 && n.offsetWidth > 0).length,
          olTop: olRect.top,
          olBottom: olRect.bottom,
          minTop: Math.max(ctxRect.top, 0),
          maxBottom: Math.min(ctxRect.bottom, window.innerHeight),
        }
      })
      check(codon !== null && codon.open === true, `${opts.name}: CodonStrip details.open === true`)
      check(
        codon !== null && codon.visibleItems === 6,
        `${opts.name}: CodonStrip <ol> renders 6 visible codons (got ${codon?.visibleItems})`
      )
      check(
        codon !== null && codon.olTop >= codon.minTop && codon.olBottom <= codon.maxBottom,
        `${opts.name}: CodonStrip <ol> contained within aside.xp-context and viewport`
      )
    }

    await page.screenshot({ path: join(outDir, `${opts.name}-stage.png`) })
  } catch (error) {
    throw new Error(`${opts.name}-hud: ${error.message}`, { cause: error })
  } finally {
    await ctx.close()
  }
}

async function checkMobileFallback(browser, baseUrl, baseOrigin) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
  })
  const page = await ctx.newPage()
  watchErrors(page, "mobile-fallback", baseOrigin)
  try {
    await page.goto(`${baseUrl}?xp-fallback=1`, { waitUntil: "load", timeout: STEP_TIMEOUT_MS })
    const view = page.getByRole("img", { name: /^Illustrated view/ }).first()
    check(await appears(view), "mobile ?xp-fallback=1 renders the illustrated view")
    const stageLabels = await page.locator(".xp-label").count()
    check(stageLabels === 0, "mobile ?xp-fallback=1 mounts no 3D StageLabels")
    await page.screenshot({ path: join(outDir, "mobile-fallback-page.png") })
  } catch (error) {
    throw new Error(`mobile-fallback: ${error.message}`, { cause: error })
  } finally {
    await ctx.close()
  }
}

async function checkKeyboardAndSlider(browser, baseUrl, baseOrigin) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  watchErrors(page, "keyboard-slider", baseOrigin)
  try {
    await page.goto(`${baseUrl}?xp-capture=1&xp-still=1`, {
      waitUntil: "load",
      timeout: STEP_TIMEOUT_MS,
    })
    const ready = await waitCanvasReady(page)
    check(ready, "keyboard-slider: stage ready")
    if (!ready) return

    // 1. Select a structure and focus #xp-progress
    await page
      .locator("aside.xp-context")
      .getByRole("button", { name: "Nucleus", exact: true })
      .click()
    const clearBtn = page.locator('[aria-label="Clear selection"]')
    check((await clearBtn.count()) === 1, "keyboard-slider: selection active before slider test")

    const slider = page.locator("#xp-progress")
    await slider.focus()
    const focusId = await page.evaluate(() => document.activeElement?.id)
    check(focusId === "xp-progress", "keyboard-slider: #xp-progress holds focus")

    // 2. Native ArrowRight advances slider value without changing chapter
    const valBefore = Number(await slider.inputValue())
    await page.keyboard.press("ArrowRight")
    const valAfter = Number(await slider.inputValue())
    const chStill0 = await page.locator("aside.xp-context").textContent()
    check(
      valAfter > valBefore && /01 \/ 05/.test(chStill0 ?? ""),
      `keyboard-slider: ArrowRight scrubs natively (${valBefore} -> ${valAfter}) within Ch0`
    )

    // 3. Escape clears selection while #xp-progress stays focused
    await page.keyboard.press("Escape")
    check(
      (await clearBtn.count()) === 0,
      "keyboard-slider: Escape clears selection on slider focus"
    )

    // 4. ] advances chapter (0 -> 1) and [ returns chapter (1 -> 0) on slider focus
    await slider.focus()
    await page.keyboard.press("]")
    await page.evaluate(() => window.__xpCapture.waitSettled(2))
    const ch1Text = await page.locator("aside.xp-context").textContent()
    check(/02 \/ 05/.test(ch1Text ?? ""), "keyboard-slider: ] advances chapter on slider focus")

    await slider.focus()
    await page.keyboard.press("[")
    await page.evaluate(() => window.__xpCapture.waitSettled(2))
    const ch0Text = await page.locator("aside.xp-context").textContent()
    check(/01 \/ 05/.test(ch0Text ?? ""), "keyboard-slider: [ returns chapter on slider focus")

    // 5. Text-input and contentEditable exemption ignores Escape/[ / ] / r
    await page
      .locator("aside.xp-context")
      .getByRole("button", { name: "Nucleus", exact: true })
      .click()
    await page.evaluate(() => {
      const inp = document.createElement("input")
      inp.id = "xp-test-text"
      inp.type = "text"
      document.body.appendChild(inp)
      const ce = document.createElement("div")
      ce.id = "xp-test-editable"
      ce.contentEditable = "true"
      document.body.appendChild(ce)
    })
    for (const sel of ["#xp-test-text", "#xp-test-editable"]) {
      await page.locator(sel).focus()
      await page.keyboard.press("Escape")
      await page.keyboard.press("]")
      await page.keyboard.press("[")
    }
    const selSurvived = (await clearBtn.count()) === 1
    const chSurvived = /01 \/ 05/.test((await page.locator("aside.xp-context").textContent()) ?? "")
    await page.evaluate(() => {
      document.getElementById("xp-test-text")?.remove()
      document.getElementById("xp-test-editable")?.remove()
    })
    check(
      selSurvived && chSurvived,
      "keyboard-slider: text input and contentEditable ignore Escape/]/["
    )
  } catch (error) {
    throw new Error(`keyboard-slider: ${error.message}`, { cause: error })
  } finally {
    await page.close()
  }
}

async function checkNonRootBasename(browser, outDirRoot) {
  const lessonDist = join(outDirRoot, "lesson-dist")
  let lessonServer
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  try {
    await build({
      root: appRoot,
      base: "/lesson/",
      logLevel: "silent",
      build: { outDir: lessonDist, emptyOutDir: true },
    })
    lessonServer = await preview({
      root: appRoot,
      base: "/lesson/",
      logLevel: "warn",
      build: { outDir: lessonDist },
      preview: { port: 0, host: "127.0.0.1", open: false },
    })
    const { port } = lessonServer.httpServer.address()
    const baseOrigin = `http://127.0.0.1:${port}`
    const lessonHome = `${baseOrigin}/lesson/`
    const missingUrl = `${baseOrigin}/lesson/missing/chapter/?xp-fallback=1`
    let phase = "lesson-entry"
    watchErrors(page, () => phase, baseOrigin)

    const entryResp = await page.goto(missingUrl, { waitUntil: "load", timeout: STEP_TIMEOUT_MS })
    check(entryResp?.status() === 200, `non-root 404 entry returns HTTP 200`)
    check(page.url() === missingUrl, `non-root 404 entry preserves URL ${missingUrl}`)
    const notFoundEntry = await appears(
      page.locator("#root main").getByText("Page not found", { exact: true })
    )
    check(notFoundEntry, "non-root 404 entry shows Page not found inside #root main")

    phase = "lesson-reload"
    const reloadResp = await page.reload({ waitUntil: "load", timeout: STEP_TIMEOUT_MS })
    check(reloadResp?.status() === 200, `non-root 404 reload returns HTTP 200`)
    check(page.url() === missingUrl, `non-root 404 reload preserves URL ${missingUrl}`)
    const notFoundReload = await appears(
      page.locator("#root main").getByText("Page not found", { exact: true })
    )
    check(notFoundReload, "non-root 404 reload shows Page not found inside #root main")

    phase = "lesson-home-link"
    const homeLink = page.locator("#root main a").first()
    const hrefAttr = await homeLink.getAttribute("href")
    check(
      hrefAttr === "/lesson" || hrefAttr === "/lesson/",
      `non-root NotFound Link href preserves /lesson/ basename (got ${hrefAttr})`
    )
    await homeLink.click()
    await appears(page.locator(".xp-shell"))
    check(
      page.url() === lessonHome,
      `non-root NotFound Link returns to ${lessonHome} (got ${page.url()})`
    )
    const homeShell = (await page.locator(".xp-shell").count()) === 1
    check(homeShell, "non-root home Link renders .xp-shell")
  } catch (error) {
    throw new Error(`non-root-basename: ${error.message}`, { cause: error })
  } finally {
    await page.close()
    await lessonServer?.close()
    rmSync(lessonDist, { recursive: true, force: true })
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
    await checkKeyboardAndSlider(browser, baseUrl, baseOrigin)
    await checkHudAndLabels(browser, baseUrl, baseOrigin, {
      name: "desktop-1440",
      width: 1440,
      height: 900,
      dpr: 1,
      mobile: false,
      checkCodons: true,
    })
    await checkHudAndLabels(browser, baseUrl, baseOrigin, {
      name: "mobile-390",
      width: 390,
      height: 844,
      dpr: 3,
      mobile: true,
      checkCodons: false,
    })
    await checkFallback(browser, baseUrl, baseOrigin)
    await checkMobileFallback(browser, baseUrl, baseOrigin)
    await checkNonRootBasename(browser, outDir)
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
