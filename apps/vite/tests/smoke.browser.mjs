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
// Repeated desktop Cell frames can exhaust the SwiftShader time budget.
// Keep layout in CSS pixels and the initial, mobile and SVG checks at full scale.
const DESKTOP_WEBGL_DPR = 0.375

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

async function checkCanvas(page, name = "stage-canvas") {
  // The stage animates, so the element never counts as "stable" for
  // locator.screenshot; clip a page screenshot to its box instead.
  const clip = await page.locator(".xp-canvas canvas").first().boundingBox()
  if (!clip || clip.width <= 0 || clip.height <= 0) {
    check(false, "canvas has non-zero bounding box")
    return
  }
  try {
    const png = await page.screenshot({ path: join(outDir, `${name}.png`), clip })
    const stddev = await canvasStdDev(page, png)
    console.log(`${name} luminance stddev: ${stddev.toFixed(2)}`)
    check(stddev > MIN_STDDEV, `${name} is not blank (stddev ${stddev.toFixed(2)} > ${MIN_STDDEV})`)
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
    if (window.__xpCapture) await window.__xpCapture.waitSettled(3)
  })
  return true
}

// Visit the preset before close-ups. Clearing a camera override restores
// orbit limits but the current pose lasts until reset or chapter change.
async function checkRepairedViews(page) {
  const capture = async (name, state) => {
    const m = await page.evaluate(async (pose) => {
      await window.__xpCapture.setState(pose)
      return window.__xpCapture.getMetrics()
    }, state)
    check(
      m.live3d &&
        m.still &&
        m.chapter === state.chapter &&
        m.view === state.view &&
        m.progress === state.progress &&
        m.glInfo?.calls > 0 &&
        m.glInfo.triangles > 0,
      `${name}: rendered requested frame`
    )
    if (state.camera) {
      check(
        ["position", "target"].every((key) => {
          const expected = key === "position" ? state.camera : state.target
          return expected.every((n, i) => Math.abs(m.camera?.[key][i] - n) < 1e-5)
        }),
        `${name}: camera and target match the close-up`
      )
    }
    if (state.chapter === 0 && state.view === "a") {
      check(m.glInfo?.calls <= 75 && m.glInfo.triangles <= 650000, `${name}: Cell within budget`)
    }
    await checkCanvas(page, name)
  }
  const cell = { chapter: 0, progress: 0.25, view: "a", camera: null, target: null }
  await page.evaluate((pose) => window.__xpCapture.setState(pose), cell)
  for (const [name, view] of [
    ["Translucent", "b"],
    ["Cutaway", "a"],
  ]) {
    const button = page.getByRole("button", { name, exact: true })
    await button.click()
    await page.evaluate(() => window.__xpCapture.waitSettled(4))
    const active = await page.evaluate(async () => (await window.__xpCapture.getMetrics()).view)
    check(
      (await button.getAttribute("aria-pressed")) === "true" && active === view,
      `Cell switched to ${name}`
    )
    const style = await page.addStyleTag({ content: CANVAS_ONLY_CSS })
    await checkCanvas(page, `toggle-${view}`)
    await style.evaluate((el) => el.remove())
  }
  await page.addStyleTag({ content: CANVAS_ONLY_CSS })
  for (const [chapter, progress, view, camera = null, target = null, detail = ""] of [
    [0, 0.25, "a"],
    [0, 0.5, "b"],
    [0, 0.25, "a", [2.82, 1.37, -0.37], [1.12, 0.32, -1.87], "-golgi"],
    [0, 0.25, "a", [3.66, 0.94, 0.95], [2.3, 0.1, -0.25], "-mito"],
    [0, 0.25, "a", [2.7, 1.35, 2.25], [0.65, 0.1, 0.45], "-nucleus"],
    [0, 0.25, "b", [-1.9, 6.6, -0.1], [-1.3, 0, -0.5], "-er"],
    [1, 0.58, "a"],
    [1, 0.58, "b"],
    [2, 0.35, "a"],
    [2, 0.58, "a"],
    [3, 0.52, "a"],
    [3, 0.8, "a"],
    [3, 0.52, "a", [3, 0.22, 7], [-2.35, -0.45, 1.8], "-edge"],
    [4, 0.48, "a"],
    [4, 0.48, "b"],
    [4, 0.61, "a"],
    [4, 0.69, "b"],
  ]) {
    await capture(`ch${chapter}-${progress}-${view}${detail}`, {
      chapter,
      progress,
      view,
      camera,
      target,
    })
  }
}

function rectIntersectionArea(a, b) {
  return (
    Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))
  )
}

/**
 * Measure settled, visible 3D DOM before CANVAS_ONLY_CSS hides chrome/labels:
 * verifies HUD top chrome height (<= 35% stage height) and transformed painted-child
 * (.xp-label[data-on="true"] > div) bounds & counts and the two pairs that must fit even on narrow stages.
 */
async function checkHudAndLabels(browser, baseUrl, baseOrigin, opts) {
  const ctx = await browser.newContext({
    viewport: { width: opts.width, height: opts.height },
    deviceScaleFactor: opts.dpr,
  })
  const page = await ctx.newPage()
  watchErrors(page, `${opts.name}-hud`, baseOrigin)
  try {
    await page.goto(`${baseUrl}?xp-capture=1&xp-still=1&xp-ch=1`, {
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

    const viewport = await page.evaluate(async () => ({
      width: innerWidth,
      height: innerHeight,
      canvas: (await window.__xpCapture.getMetrics()).canvas,
    }))
    check(
      viewport.width === opts.width && viewport.height === opts.height,
      `${opts.name}: ${viewport.width}×${viewport.height} CSS pixels, buffer ${viewport.canvas?.drawingBuffer.join("×")}`
    )
    const chain = ["Ribosome", "Polypeptide chain"]
    for (const pose of [
      { ch: 1, p: 0.42, view: "b", name: "Ch1 Reveal p=0.42" },
      {
        ch: 3,
        p: 0.52,
        view: "a",
        name: "Ch3 p=0.52",
        pair: ["Nuclear pore", "Cytoplasm · filaments"],
      },
      { ch: 4, p: 0.48, view: "b", name: "Ch4 Reveal p=0.48", pair: chain },
      { ch: 4, p: 0.48, view: "a", name: "Ch4 Overview p=0.48", pair: chain },
    ]) {
      await page.evaluate(
        ({ ch, p, view }) => window.__xpCapture.setState({ chapter: ch, progress: p, view }),
        pose
      )
      await page.evaluate(() => window.__xpCapture.waitSettled(4))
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
            visible:
              r.width > 0 &&
              r.height > 0 &&
              el.checkVisibility({ opacityProperty: true, visibilityProperty: true }),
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
      if (pose.pair) {
        const [a, b] = pose.pair.map((name) => res.painted.find((lbl) => lbl.text === name))
        check(
          a?.visible && b?.visible && rectIntersectionArea(a, b) === 0,
          `${opts.name} ${pose.name}: visible, separated ${pose.pair.join(" and ")} (saw ${res.painted.map((l) => l.text).join(", ")})`
        )
      } else if (opts.mobile) {
        check(
          res.painted.length === 1,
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
    if (!opts.mobile) await checkRepairedViews(page)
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
  const page = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: DESKTOP_WEBGL_DPR,
  })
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
    if (ready) {
      await page.addStyleTag({ content: CANVAS_ONLY_CSS })
      await checkCanvas(page)
    }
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

function assertNoFallback3dControls(names) {
  const forbidden = new Set([
    "Cutaway",
    "Translucent",
    "Overview",
    "Reveal",
    "Cytoskeleton",
    "Follow",
    "Labels",
    "Reset view",
    "Focus structure",
  ])
  return names.filter((n) => forbidden.has(n))
}

async function scrubFallbackProgress(page, p) {
  await page.evaluate((value) => {
    const el = document.getElementById("xp-progress")
    if (!el) throw new Error("missing #xp-progress")
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set
    setter?.call(el, String(Math.round(value * 1000)))
    el.dispatchEvent(new Event("input", { bubbles: true }))
  }, p)
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  )
}

async function setFallbackChapter(page, chapterIndex, mobile) {
  if (mobile) {
    await page.locator("#xp-chapter").selectOption(String(chapterIndex))
  } else {
    await page.locator('nav[aria-label="Journey chapters"] button').nth(chapterIndex).click()
  }
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
  )
}

async function measureFallbackSvg(page) {
  const state = await page.evaluate(() => {
    const stage = document.querySelector(".xp-stage")
    const svg = stage?.querySelector("svg.xp-illustrated-svg")
    const fade = stage?.querySelector(".xp-fade")
    const topEl = stage?.querySelector('[data-reserve="top"]')
    const botEl = stage?.querySelector('[data-reserve="bottom"]')
    if (!stage || !svg || !topEl || !botEl) return null
    const sr = svg.getBoundingClientRect()
    const tr = topEl.getBoundingClientRect()
    const br = botEl.getBoundingClientRect()
    const fadeStyle = fade ? getComputedStyle(fade) : null
    const fadeCleared =
      !fade ||
      fadeStyle.display === "none" ||
      fadeStyle.visibility === "hidden" ||
      parseFloat(fadeStyle.opacity || "1") < 0.05
    const buttons = [...document.querySelectorAll("button")].map(
      (b) => b.getAttribute("aria-label") || b.textContent?.trim() || ""
    )
    const mrnaStroke =
      svg
        .querySelector('[data-role="mrna"], [data-role="exon1"], [data-role="mrna-strand"]')
        ?.getAttribute("stroke") ?? null
    const tRnaStroke = svg.querySelector('[data-role="trna"] path')?.getAttribute("stroke") ?? null
    return {
      chapter: svg.getAttribute("data-chapter"),
      phase: svg.getAttribute("data-phase"),
      palette: svg.getAttribute("data-palette"),
      svgBox: { x: sr.left, y: sr.top, width: sr.width, height: sr.height },
      clearsTop: sr.top >= tr.bottom - 1,
      clearsBottom: sr.bottom <= br.top + 1,
      fadeCleared,
      buttons,
      mrnaStroke,
      tRnaStroke,
    }
  })
  if (!state || state.svgBox.width <= 0 || state.svgBox.height <= 0) {
    return { ok: false, reason: "missing or empty SVG box", state, stddev: 0 }
  }
  const forbidden3d = assertNoFallback3dControls(state.buttons)
  const png = await page.screenshot({ clip: state.svgBox })
  const stddev = await canvasStdDev(page, png)
  const ok =
    state.fadeCleared &&
    stddev > 10 &&
    state.clearsTop &&
    state.clearsBottom &&
    forbidden3d.length === 0
  return { ok, stddev, state: { ...state, forbidden3d } }
}

async function readFallbackTopology(page) {
  return page.evaluate(() => {
    const svg = document.querySelector("svg.xp-illustrated-svg")
    if (!svg) return null
    const qAll = (sel) => [...svg.querySelectorAll(sel)]
    return {
      chapter: Number(svg.getAttribute("data-chapter")),
      phase: svg.getAttribute("data-phase"),
      palette: svg.getAttribute("data-palette"),
      ch0Packet: qAll('[data-role="mrna-packet"]').length,
      ch1Pol2: qAll('[data-role="pol2"]').length,
      ch1NascentAttached: (() => {
        const lines = qAll('[data-role="transcript"] line')
        const pol = svg.querySelector('[data-role="pol2"]')
        if (lines.length === 0 || !pol) return false
        const last = lines[lines.length - 1]
        const x2 = Number(last.getAttribute("x2") ?? NaN)
        const y2 = Number(last.getAttribute("y2") ?? NaN)
        const polX = Number(pol.getAttribute("data-x") ?? NaN)
        const polY = Number(pol.getAttribute("data-y") ?? NaN)
        if (![x2, y2, polX, polY].every(Number.isFinite)) return false
        return (
          Math.hypot(x2 - (polX - 4), y2 - 142) <= 1 &&
          ((x2 - polX) / 46) ** 2 + ((y2 - polY) / 32) ** 2 < 1
        )
      })(),
      ch1Clear: (() => {
        const tr = svg.querySelector('[data-role="transcript"]')
        const polEl = svg.querySelector('[data-role="pol2"] ellipse')
        if (!tr || !polEl) return false
        const trBox = tr.getBoundingClientRect()
        const polBox = polEl.getBoundingClientRect()
        return tr.getAttribute("data-released") === "true" && trBox.right < polBox.left
      })(),
      ch2Lariat: qAll('[data-role="intron-lariat"]').length,
      ch2LoopClosed: (() => {
        const lar = svg.querySelector('[data-role="intron-lariat"]')
        const loop = svg.querySelector('[data-role="intron-loop"]')
        const tail = svg.querySelector('[data-role="intron-tail"]')
        const bond = svg.querySelector('[data-role="lariat-bond"]')
        if (!lar || !loop || !tail || !bond) return false
        const bx = Number(bond.getAttribute("cx"))
        const by = Number(bond.getAttribute("cy"))
        const d = loop.getAttribute("d") || ""
        const x1 = Number(tail.getAttribute("x1"))
        const y1 = Number(tail.getAttribute("y1"))
        return (
          lar.getAttribute("data-loop-closed") === "true" &&
          d.startsWith(`M${bx} ${by}`) &&
          d.endsWith(`${bx} ${by} Z`) &&
          Math.abs(x1 - bx) <= 0.01 &&
          Math.abs(y1 - by) <= 0.01
        )
      })(),
      ch2BranchBond: qAll('[data-role="lariat-bond"]').length,
      ch2Ligated: qAll('[data-role="ligated-junction"]').length,
      ch2PolyABeads: qAll('[data-role="polya-tail"] circle').length,
      ch2Receptors: qAll('[data-role="export-receptor"]').length,
      ch3CytoFace: Number(svg.getAttribute("data-cyto-face") ?? 120),
      ch3NucFace: Number(svg.getAttribute("data-nuc-face") ?? 150),
      ch3CapY: Number(svg.querySelector('[data-role="cap"]')?.getAttribute("data-y") ?? NaN),
      ch3TailY: Number(
        svg.querySelector('[data-role="polya-tail"]')?.getAttribute("data-y") ?? NaN
      ),
      ch3CapSide: svg.querySelector('[data-role="cap"]')?.getAttribute("data-side") ?? null,
      ch3TailSide: svg.querySelector('[data-role="polya-tail"]')?.getAttribute("data-side") ?? null,
      ch3ReleasedReceptors: qAll('[data-role="export-receptor"][data-released="true"]').length,
      ch3BoundReceptors: qAll('[data-role="export-receptor"][data-released="false"]').length,
      ch3UnreleasedMaxDist: (() => {
        const strand = svg.querySelector('[data-role="mrna-strand"]')?.getAttribute("d") ?? ""
        const pts = [...strand.matchAll(/[ML](-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)/g)].map((m) => [
          Number(m[1]),
          Number(m[2]),
        ])
        const bound = qAll('[data-role="export-receptor"][data-released="false"]')
        if (bound.length === 0) return 0
        if (pts.length < 2) return Infinity
        let maxD = 0
        for (const el of bound) {
          const rx = Number(el.getAttribute("data-x") ?? NaN)
          const ry = Number(el.getAttribute("data-y") ?? NaN)
          if (!Number.isFinite(rx) || !Number.isFinite(ry)) return Infinity
          let best = Infinity
          for (let i = 1; i < pts.length; i++) {
            const [ax, ay] = pts[i - 1]
            const [bx, by] = pts[i]
            const dx = bx - ax
            const dy = by - ay
            const len2 = dx * dx + dy * dy
            const t =
              len2 > 0 ? Math.max(0, Math.min(1, ((rx - ax) * dx + (ry - ay) * dy) / len2)) : 0
            const px = ax + t * dx
            const py = ay + t * dy
            const dist = Math.hypot(rx - px, ry - py)
            if (dist < best) best = dist
          }
          if (best > maxD) maxD = best
        }
        return maxD
      })(),
      ch4Leader: (() => {
        const leader = svg.querySelector('line[data-role="utr5"]')
        const coding = svg.querySelector('line[data-role="mrna"]')
        const text = qAll("text")
        const label = text.find((el) => el.textContent === "5′ UTR")
        const cap = text.find((el) => el.textContent === "5′ cap")
        const start = text.find((el) => el.textContent === "AUG")
        return (
          !!leader &&
          !!coding &&
          !!label &&
          !!cap &&
          !!start &&
          label.getBoundingClientRect().width > 0 &&
          cap.getBoundingClientRect().right < label.getBoundingClientRect().left &&
          label.getBoundingClientRect().right < start.getBoundingClientRect().left &&
          leader.getAttribute("x2") === coding.getAttribute("x1") &&
          leader.getTotalLength() > 0 &&
          getComputedStyle(leader).stroke !== getComputedStyle(coding).stroke
        )
      })(),
      ch4Bases: qAll('[data-role="codon-base"]').map((el) => ({
        base: el.dataset.base,
        weight: parseFloat(el.dataset.weight),
        fill: getComputedStyle(el).fill,
      })),
      ch4ChainClear: (() => {
        const chain = svg.querySelector('[data-role="peptide-chain"]')?.getBoundingClientRect()
        const large = svg
          .querySelector('[data-role="ribosome-large"] ellipse')
          ?.getBoundingClientRect()
        return (
          chain?.width > 0 &&
          large?.width > 0 &&
          chain.right < large.left &&
          chain.left >= svg.getBoundingClientRect().left
        )
      })(),
      ch4Small: qAll('[data-role="ribosome-small"]').length,
      ch4SmallSeparated: qAll('[data-role="ribosome-small"][data-separated="true"]').length,
      ch4Large: qAll('[data-role="ribosome-large"]').length,
      ch4LargeSeparated: qAll('[data-role="ribosome-large"][data-separated="true"]').length,
      ch4Trna: qAll('[data-role="trna"]').length,
      ch4HolderCodon:
        svg.querySelector('[data-role="trna"][data-holder="true"]')?.getAttribute("data-codon") ??
        null,
      ch4HolderMatch: (() => {
        const trna = svg.querySelector('[data-role="trna"][data-holder="true"]')
        const slot = svg.querySelector('[data-role="codon-slot"][data-codon="GAA"]')
        if (!trna || !slot) return false
        const tx = Number(trna.getAttribute("data-x") ?? NaN)
        const sx = Number(slot.getAttribute("data-x") ?? NaN)
        return Number.isFinite(tx) && Number.isFinite(sx) && Math.abs(tx - sx) <= 1
      })(),
      ch4NewestAtTip: (() => {
        const trna = svg.querySelector('[data-role="trna"][data-holder="true"]')
        const res = qAll('[data-role="peptide-residue"]')
        if (!trna || res.length < 2) return false
        const tipX = Number(trna.getAttribute("data-x") ?? NaN) + 18
        const tipY = 120
        const first = res[0]
        const last = res[res.length - 1]
        const firstDist = Math.hypot(
          Number(first.getAttribute("cx") ?? NaN) - tipX,
          Number(first.getAttribute("cy") ?? NaN) - tipY
        )
        const lastX = Number(last.getAttribute("cx") ?? NaN)
        const lastDist = Math.hypot(lastX - tipX, Number(last.getAttribute("cy") ?? NaN) - tipY)
        return (
          Number.isFinite(firstDist) &&
          Number.isFinite(lastDist) &&
          lastDist < firstDist &&
          Math.abs(lastX - tipX) <= 1
        )
      })(),
      ch4Factor: qAll('[data-role="release-factor"]').length,
      ch4Residues: qAll('[data-role="peptide-residue"]').map((el) =>
        el.getAttribute("data-residue")
      ),
      ch4Bonds: qAll('[data-role="peptide-bond"]').length,
      ch4ChainReleased:
        svg.querySelector('[data-role="peptide-chain"]')?.getAttribute("data-released") ?? null,
    }
  })
}

// At 48% UUC and GAA are paired. The stop triplet never takes a tRNA.
function hasPairedBases(bases) {
  const colors = {
    A: "rgb(86, 180, 233)",
    U: "rgb(213, 94, 0)",
    C: "rgb(0, 158, 115)",
    G: "rgb(204, 121, 167)",
  }
  return (
    bases.length === 18 &&
    bases.map((b) => b.base).join("") === "AUGGCUUUCGAACUGUAA" &&
    bases.every(({ base, weight, fill }, i) =>
      i >= 6 && i < 12
        ? weight === 1 && fill === colors[base]
        : weight === 0 && fill === bases[0].fill
    )
  )
}

function isCh4FreeValid(topo) {
  return (
    topo !== null &&
    topo.phase === "free" &&
    topo.ch4Small === 0 &&
    topo.ch4Large === 0 &&
    topo.ch4Trna === 0 &&
    topo.ch4Factor === 0 &&
    topo.ch4Residues.length === 0
  )
}

async function waitFadeClear(page) {
  await page.waitForFunction(() => {
    const fade = document.querySelector(".xp-fade")
    if (!fade) return true
    const st = getComputedStyle(fade)
    return st.display === "none" || parseFloat(st.opacity || "1") < 0.05
  })
}

async function checkFallbackParity(browser, baseUrl, baseOrigin) {
  const configs = [
    {
      name: "desktop-still",
      width: 1440,
      height: 900,
      dpr: 1,
      mobile: false,
      still: true,
      palette: "task02",
    },
    {
      name: "desktop-normal",
      width: 1440,
      height: 900,
      dpr: 1,
      mobile: false,
      still: false,
      palette: "task02",
    },
    {
      name: "desktop-previous",
      width: 1440,
      height: 900,
      dpr: 1,
      mobile: false,
      still: true,
      palette: "previous",
    },
    {
      name: "mobile-normal-prev",
      width: 390,
      height: 844,
      dpr: 3,
      mobile: true,
      still: false,
      palette: "previous",
    },
  ]
  const strokeByPalette = {}

  for (const cfg of configs) {
    const ctx = await browser.newContext({
      viewport: { width: cfg.width, height: cfg.height },
      deviceScaleFactor: cfg.dpr,
    })
    const page = await ctx.newPage()
    watchErrors(page, `fallback-parity-${cfg.name}`, baseOrigin)
    try {
      const qs = new URLSearchParams({ "xp-fallback": "1" })
      if (cfg.still) qs.set("xp-still", "1")
      if (cfg.palette === "previous") qs.set("xp-palette", "previous")
      await page.goto(`${baseUrl}?${qs}`, { waitUntil: "load", timeout: STEP_TIMEOUT_MS })
      await appears(page.getByRole("img", { name: /^Illustrated view/ }).first())
      await waitFadeClear(page)

      const ch0 = await measureFallbackSvg(page)
      check(
        ch0.ok && ch0.state?.palette === cfg.palette,
        `fallback-parity-${cfg.name} Ch0: cleared fade, HUD clear, stddev ${ch0.stddev.toFixed(1)} > 10, no 3D controls`
      )
      if (cfg.name === "desktop-still" || cfg.name === "mobile-normal-prev") {
        await page.screenshot({ path: join(outDir, `fallback-${cfg.name}-ch0.png`) })
      }

      // Ch1 transcription: Pol II & nascent transcript
      await setFallbackChapter(page, 1, cfg.mobile)
      await waitFadeClear(page)
      await scrubFallbackProgress(page, 0.42)
      const ch1p42 = await readFallbackTopology(page)
      const ch1Measured = await measureFallbackSvg(page)
      check(
        ch1Measured.ok && ch1p42.ch1Pol2 === 1 && ch1p42.ch1NascentAttached,
        `fallback-parity-${cfg.name} Ch1 p=0.42: Pol II present, nascent 3' end inside Pol II, HUD clear`
      )
      if (cfg.name === "desktop-still" || cfg.name === "mobile-normal-prev") {
        await page.screenshot({ path: join(outDir, `fallback-${cfg.name}-ch1.png`) })
      }
      await scrubFallbackProgress(page, 0.92)
      const ch1p92 = await readFallbackTopology(page)
      check(
        ch1p92.ch1Clear,
        `fallback-parity-${cfg.name} Ch1 p=0.92: released transcript clears polymerase ellipse`
      )

      // Ch2 lariat -> ligation/tail -> backward seek
      await setFallbackChapter(page, 2, cfg.mobile)
      await waitFadeClear(page)
      await scrubFallbackProgress(page, 0.38)
      const ch2p38 = await readFallbackTopology(page)
      check(
        ch2p38.ch2Lariat === 1 && ch2p38.ch2Ligated === 0,
        `fallback-parity-${cfg.name} Ch2 p=0.38: lariat present, unligated`
      )
      if (cfg.name === "desktop-still" || cfg.name === "mobile-normal-prev") {
        await page.screenshot({ path: join(outDir, `fallback-${cfg.name}-ch2.png`) })
      }
      await scrubFallbackProgress(page, 0.55)
      const ch2p55 = await readFallbackTopology(page)
      check(
        ch2p55.ch2Ligated === 1 && ch2p55.ch2BranchBond === 1 && ch2p55.ch2LoopClosed,
        `fallback-parity-${cfg.name} Ch2 p=0.55: ligated junction, branch bond, closed lariat loop & 3' tail`
      )
      await scrubFallbackProgress(page, 0.92)
      const ch2p92 = await readFallbackTopology(page)
      check(
        ch2p92.ch2Lariat === 0 && ch2p92.ch2PolyABeads === 7 && ch2p92.ch2Receptors === 3,
        `fallback-parity-${cfg.name} Ch2 p=0.92: excised lariat gone, poly(A) & 3 export receptors present`
      )
      await scrubFallbackProgress(page, 0.1)
      const ch2Back = await readFallbackTopology(page)
      check(
        ch2Back.ch2Lariat === 1 && ch2Back.ch2Ligated === 0 && ch2Back.ch2PolyABeads === 0,
        `fallback-parity-${cfg.name} Ch2 0.92->0.10 backward seek: restores pre-lariat state`
      )

      // Ch3 nuclear export -> emergence -> free -> backward seek
      await setFallbackChapter(page, 3, cfg.mobile)
      await waitFadeClear(page)
      await scrubFallbackProgress(page, 0)
      const ch3p0 = await readFallbackTopology(page)
      check(
        ch3p0.ch3BoundReceptors === 3 && ch3p0.ch3UnreleasedMaxDist <= 2,
        `fallback-parity-${cfg.name} Ch3 p=0.00: 3 unreleased receptors lie on mrna-strand (maxDist=${ch3p0.ch3UnreleasedMaxDist.toFixed(2)})`
      )
      await scrubFallbackProgress(page, 0.38)
      const ch3p38 = await readFallbackTopology(page)
      check(
        ch3p38.ch3CapSide === "cytoplasm" &&
          ch3p38.ch3CapY <= ch3p38.ch3CytoFace &&
          ch3p38.ch3TailSide === "nucleus" &&
          ch3p38.ch3TailY >= ch3p38.ch3NucFace,
        `fallback-parity-${cfg.name} Ch3 p=0.38: cap above cyto face (${ch3p38.ch3CapY} <= ${ch3p38.ch3CytoFace}), tail below nuc face`
      )
      if (cfg.name === "desktop-still" || cfg.name === "mobile-normal-prev") {
        await page.screenshot({ path: join(outDir, `fallback-${cfg.name}-ch3.png`) })
      }
      await scrubFallbackProgress(page, 0.6)
      const ch3p60 = await readFallbackTopology(page)
      check(
        ch3p60.phase === "free" && ch3p60.ch3TailY < ch3p60.ch3CytoFace,
        `fallback-parity-${cfg.name} Ch3 p=0.60: free tail visually clears cyto face (${ch3p60.ch3TailY} < ${ch3p60.ch3CytoFace})`
      )
      await scrubFallbackProgress(page, 0.9)
      const ch3p90 = await readFallbackTopology(page)
      check(
        ch3p90.phase === "free" &&
          ch3p90.ch3TailSide === "cytoplasm" &&
          ch3p90.ch3TailY < ch3p90.ch3CytoFace &&
          ch3p90.ch3ReleasedReceptors === 3,
        `fallback-parity-${cfg.name} Ch3 p=0.90: free phase, tail cytoplasmic, 3 released receptors`
      )
      await scrubFallbackProgress(page, 0.1)
      const ch3Back = await readFallbackTopology(page)
      check(
        ch3Back.ch3TailSide === "nucleus" &&
          ch3Back.ch3BoundReceptors === 3 &&
          ch3Back.ch3UnreleasedMaxDist <= 2,
        `fallback-parity-${cfg.name} Ch3 0.90->0.10 backward seek: restores nuclear bound state on strand`
      )

      // Ch4 translation -> free start -> growing chain -> released 5-residue chain -> backward seek
      await setFallbackChapter(page, 4, cfg.mobile)
      await waitFadeClear(page)
      await scrubFallbackProgress(page, 0.02)
      const ch4Free = await readFallbackTopology(page)
      check(
        isCh4FreeValid(ch4Free),
        `fallback-parity-${cfg.name} Ch4 p=0.02: 0 bound ribosome/tRNA/factor/peptide elements`
      )
      await scrubFallbackProgress(page, 0.48)
      const ch4Mid = await readFallbackTopology(page)
      check(ch4Mid.ch4Leader, `${cfg.name}: distinct 5′ UTR joins AUG`)
      check(hasPairedBases(ch4Mid.ch4Bases), `${cfg.name}: only UUC and GAA show paired bases`)
      const ch4MidMeasured = await measureFallbackSvg(page)
      strokeByPalette[cfg.palette] = ch4MidMeasured.state?.mrnaStroke ?? null
      check(
        ch4MidMeasured.ok &&
          ch4Mid.ch4Small === 1 &&
          ch4Mid.ch4Large === 1 &&
          ch4Mid.ch4HolderCodon === "3" &&
          ch4Mid.ch4HolderMatch &&
          ch4Mid.ch4NewestAtTip &&
          ch4Mid.ch4Residues.join(",") === "Met,Ala,Phe" &&
          ch4Mid.ch4Bonds === 2,
        `fallback-parity-${cfg.name} Ch4 p=0.48: bound ribosome, holder tRNA on GAA (#3), newest Phe at tip, Met-Ala-Phe (2 bonds), HUD clear`
      )
      if (cfg.name === "desktop-still" || cfg.name === "mobile-normal-prev") {
        await page.screenshot({ path: join(outDir, `fallback-${cfg.name}-ch4.png`) })
      }
      await scrubFallbackProgress(page, 0.82)
      check(
        (await readFallbackTopology(page)).ch4ChainClear,
        `${cfg.name}: presented peptide clears 60S before splitting`
      )
      await scrubFallbackProgress(page, 0.92)
      const ch4Done = await readFallbackTopology(page)
      check(
        ch4Done.ch4Bases.length === 18 &&
          ch4Done.ch4Bases.every((b) => b.weight === 0 && b.fill === ch4Mid.ch4Bases[0]?.fill),
        `${cfg.name}: release clears all base cues`
      )
      check(
        ch4Done.ch4Residues.join(",") === "Met,Ala,Phe,Glu,Leu" &&
          ch4Done.ch4Bonds === 4 &&
          ch4Done.ch4ChainClear &&
          ch4Done.ch4ChainReleased === "true" &&
          ch4Done.ch4SmallSeparated === 1 &&
          ch4Done.ch4LargeSeparated === 1,
        `fallback-parity-${cfg.name} Ch4 p=0.92: 5 released residues (Met-Ala-Phe-Glu-Leu) & separated subunits`
      )
      await scrubFallbackProgress(page, 0.48)
      check(
        hasPairedBases((await readFallbackTopology(page)).ch4Bases),
        `${cfg.name}: backward seek restores base cues`
      )
      await scrubFallbackProgress(page, 0.02)
      const ch4Back = await readFallbackTopology(page)
      check(
        ch4Back.ch4Small === 0 && ch4Back.ch4Large === 0 && ch4Back.ch4Residues.length === 0,
        `fallback-parity-${cfg.name} Ch4 0.92->0.02 backward seek: restores 0 bound complexes`
      )
    } finally {
      await ctx.close()
    }
  }

  check(
    strokeByPalette.task02 &&
      strokeByPalette.previous &&
      strokeByPalette.task02 !== strokeByPalette.previous,
    `fallback-parity palette switch renders distinct mRNA hues (task02=${strokeByPalette.task02} vs previous=${strokeByPalette.previous})`
  )
}

async function checkFallbackNegativeControls(browser, baseUrl, baseOrigin) {
  const ctx = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 1,
  })
  const page = await ctx.newPage()
  watchErrors(page, "fallback-neg-controls", baseOrigin)
  try {
    await page.goto(`${baseUrl}?xp-fallback=1&xp-still=1`, {
      waitUntil: "load",
      timeout: STEP_TIMEOUT_MS,
    })
    await appears(page.getByRole("img", { name: /^Illustrated view/ }).first())

    // Neg 1: Hold fixed SVG box and force opaque .xp-fade overlay -> measureFallbackSvg MUST fail.
    await page.evaluate(() => {
      const fade = document.querySelector(".xp-fade")
      if (fade) {
        fade.setAttribute("data-neg-style", fade.getAttribute("style") || "")
        fade.style.setProperty("display", "block", "important")
        fade.style.setProperty("opacity", "1", "important")
        fade.style.setProperty("animation", "none", "important")
      }
    })
    const neg1 = await measureFallbackSvg(page)
    check(
      !neg1.ok && !neg1.state?.fadeCleared,
      "fallback neg control 1: opaque .xp-fade overlay fails fallback detector"
    )
    await page.evaluate(() => {
      const fade = document.querySelector(".xp-fade")
      if (fade) {
        fade.setAttribute("style", fade.getAttribute("data-neg-style") || "")
        fade.removeAttribute("data-neg-style")
      }
    })

    // Neg 2: Force bound ribosome at Ch4 p=0.02 -> free topology check MUST fail.
    await setFallbackChapter(page, 4, false)
    await scrubFallbackProgress(page, 0.02)
    await page.evaluate(() => {
      const svg = document.querySelector("svg.xp-illustrated-svg")
      const fake = document.createElementNS("http://www.w3.org/2000/svg", "g")
      fake.setAttribute("data-role", "ribosome-small")
      fake.setAttribute("id", "xp-neg-ribosome")
      svg?.appendChild(fake)
    })
    const neg2 = await readFallbackTopology(page)
    check(
      !isCh4FreeValid(neg2),
      "fallback neg control 2: injected bound ribosome at p=0.02 fails free topology check"
    )
    await page.evaluate(() => document.getElementById("xp-neg-ribosome")?.remove())

    // A frozen marker can keep its weight while losing the visible change.
    await scrubFallbackProgress(page, 0.48)
    const paired = (await readFallbackTopology(page)).ch4Bases
    check(
      hasPairedBases(paired) &&
        !hasPairedBases(paired.map((b) => ({ ...b, fill: paired[0].fill }))),
      "frozen base colours fail the pairing check"
    )

    // Neg 3: Strip semantic fill/stroke from SVG shapes -> measureFallbackSvg contrast check MUST fail.
    await page.evaluate(() => {
      const svg = document.querySelector("svg.xp-illustrated-svg")
      svg?.querySelectorAll("path, line, circle, ellipse, rect, text").forEach((el) => {
        el.setAttribute("stroke", "none")
        el.setAttribute("fill", "none")
      })
    })
    const neg3 = await measureFallbackSvg(page)
    check(
      !neg3.ok && neg3.stddev <= 10,
      `fallback neg control 3: stripped semantic SVG styles fail contrast check (stddev ${neg3.stddev.toFixed(2)})`
    )
  } finally {
    await ctx.close()
  }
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
      dpr: DESKTOP_WEBGL_DPR,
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
    await checkFallbackParity(browser, baseUrl, baseOrigin)
    await checkFallbackNegativeControls(browser, baseUrl, baseOrigin)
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
