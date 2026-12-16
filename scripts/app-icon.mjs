/**
 * Icon tinting probe: run the real lib/appIcon tinting chain end to end (SVG recolor → canvas →
 * rounded backdrop → ink centering → PNG data URL), then resize a tray icon by the main-process
 * path and compare alpha pixel-by-pixel against `public/logo-badge.png`.
 *
 * Why it exists: a silent failure once happened in this chain — after shrinking the canvas from
 * 256 to 64, drawImage still only gave the origin: the browser painted at the SVG intrinsic
 * size (256×256), leaving only the top-left block on the 64×64 canvas. Taskbar and tray sat on a
 * fragment for a long time. Unit tests cannot see canvas in Node, and a screenshot only says "seems
 * off". Now the taskbar/tray also have a rounded backdrop, and the probe reference is the generated
 * logo-badge.png; any skewed geometry on either side fails to match here.
 *
 * Usage:
 *   node scripts/app-icon.mjs [--color #3BA55D] [--paper #f5f2eb] [--png output dir]
 * Prerequisite: none (the probe bundles src/lib/appIcon.ts into a page-runnable package itself).
 */
import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Electron exposes only a CJS entry: ESM scripts must create their own require (same setup as topbar-align.mjs). */
const require = createRequire(import.meta.url)

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SIZE = 64
const TRAY = 16

const arg = (name, fallback) => {
  const i = process.argv.indexOf(name)
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}
const color = arg('--color', '#3BA55D')
const paper = arg('--paper', '#f5f2eb')
const outDir = arg('--png', '')

/* ---------- 1. Bundle the renderer tinting code into a page-runnable package ---------- */
const bundle = path.join(os.tmpdir(), 'moji-app-icon-bundle.js')
const built = spawnSync('node', [
  path.join(ROOT, 'node_modules', 'esbuild', 'bin', 'esbuild'),
  '--bundle',
  '--format=iife',
  '--loader=ts',
  '--log-level=warning',
  '--outfile=' + bundle,
], {
  // The stdin import resolves against cwd (the esbuild CLI has no --resolve-dir; that is an API concern).
  cwd: ROOT,
  input: "import { syncAppIcon } from './src/lib/appIcon'\nwindow.__sync = syncAppIcon\n",
  stdio: ['pipe', 'inherit', 'inherit'],
})
if (built.status !== 0) process.exit(built.status ?? 1)

/* ---------- 2. Fixture page: the bridge is fake, the tinting segment is real ---------- */
const svg = readFileSync(path.join(ROOT, 'public', 'logo.svg'), 'utf-8')
const badge = readFileSync(path.join(ROOT, 'public', 'logo-badge.png')).toString('base64')
const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"></head><body>
<script>
window.__svg = ${JSON.stringify(svg).replace(/<\//g, '<\\/')}
window.__badge = 'data:image/png;base64,${badge}'
window.__color = ${JSON.stringify(color)}
window.__paper = ${JSON.stringify(paper)}
window.__icon = ''
window.mojiNative = {
  window: {
    logoSource: () => Promise.resolve(window.__svg),
    setAppIcon: (url) => { window.__icon = url; return Promise.resolve(true) },
  },
}
</script>
<script src="${pathToFileURL(bundle).href}"></script>
</body></html>`
const fixture = path.join(os.tmpdir(), 'moji-app-icon.html')
writeFileSync(fixture, html, 'utf8')

/* ---------- 3. Measure in the page: tinted result vs the full-canvas reference ---------- */
const measure = `(async () => {
  const load = (src) => new Promise((res, rej) => {
    const img = new Image()
    img.onload = () => res(img)
    img.onerror = () => rej(new Error('读不到图：' + String(src).slice(0, 40)))
    img.src = src
  })
  const mask = (img) => {
    const c = document.createElement('canvas')
    c.width = c.height = ${SIZE}
    const ctx = c.getContext('2d')
    ctx.drawImage(img, 0, 0, ${SIZE}, ${SIZE})
    const d = ctx.getImageData(0, 0, ${SIZE}, ${SIZE}).data
    const a = new Array(${SIZE} * ${SIZE})
    let minX = ${SIZE}, minY = ${SIZE}, maxX = -1, maxY = -1, count = 0
    for (let i = 0; i < a.length; i++) {
      const v = d[i * 4 + 3]
      a[i] = v
      if (v <= 8) continue
      count++
      const x = i % ${SIZE}, y = (i - x) / ${SIZE}
      if (x < minX) minX = x
      if (y < minY) minY = y
      if (x > maxX) maxX = x
      if (y > maxY) maxY = y
    }
    return { bbox: [minX, minY, maxX, maxY], count, alpha: a }
  }
  await window.__sync(window.__color, window.__paper)
  const app = mask(await load(window.__icon))
  // 参照：生成器产出的圆角底板图（npm run icons），与运行时画布同一套几何
  const ref = mask(await load(window.__badge))
  let diff = 0
  for (let i = 0; i < ref.alpha.length; i++) if (Math.abs(app.alpha[i] - ref.alpha[i]) > 8) diff++
  return { app: { bbox: app.bbox, count: app.count }, ref: { bbox: ref.bbox, count: ref.count }, diff, url: window.__icon }
})()`

/* ---------- 4. The main-process half: data URL → nativeImage → the 16px tray copy ---------- */
const mainCode = `
const { app, BrowserWindow, nativeImage } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
app.disableHardwareAcceleration()

/** BGRA 位图里 alpha 的墨迹范围与覆盖数（与页面里那把尺子同一口径：alpha > 8 算墨） */
function inkRange(bitmap, w, h) {
  let minX = w, minY = h, maxX = -1, maxY = -1, count = 0
  for (let i = 0; i < w * h; i++) {
    if (bitmap[i * 4 + 3] <= 8) continue
    count++
    const x = i % w, y = (i - x) / w
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  return { bbox: [minX, minY, maxX, maxY], count }
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 320, height: 240 })
  await win.loadFile(process.env.MOJI_FIXTURE)
  const data = await win.webContents.executeJavaScript(process.env.MOJI_MEASURE)
  const image = nativeImage.createFromDataURL(data.url)
  const tray = image.resize({ width: ${TRAY}, height: ${TRAY} })
  // 参照：生成器产出的圆角底板图走同一条 resize（托盘在染色回来之前用的就是它）
  const logo = nativeImage.createFromPath(path.join(process.env.MOJI_ROOT, 'public', 'logo-badge.png')).resize({ width: ${TRAY}, height: ${TRAY} })
  if (process.env.MOJI_PNG) {
    fs.writeFileSync(path.join(process.env.MOJI_PNG, 'app-icon-${SIZE}.png'), image.toPNG())
    fs.writeFileSync(path.join(process.env.MOJI_PNG, 'tray-${TRAY}.png'), tray.toPNG())
    fs.writeFileSync(path.join(process.env.MOJI_PNG, 'tray-logo-${TRAY}.png'), logo.toPNG())
  }
  console.log('@@JSON@@' + JSON.stringify({
    app: data.app, ref: data.ref, diff: data.diff,
    size: image.getSize(), empty: image.isEmpty(),
    tray: inkRange(tray.toBitmap(), ${TRAY}, ${TRAY}),
    logo: inkRange(logo.toBitmap(), ${TRAY}, ${TRAY}),
  }))
  app.exit(0)
})
`
const mainFile = path.join(os.tmpdir(), 'moji-app-icon-main.cjs')
writeFileSync(mainFile, mainCode, 'utf8')

if (outDir) mkdirSync(outDir, { recursive: true })

const child = spawn(require('electron'), [mainFile], {
  cwd: ROOT,
  env: {
    ...process.env,
    MOJI_ROOT: ROOT,
    MOJI_FIXTURE: fixture,
    MOJI_MEASURE: measure,
    MOJI_PNG: outDir,
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let buf = ''
child.stdout.on('data', (d) => { buf += String(d) })
child.on('exit', () => {
  const line = buf.split('@@JSON@@')[1]
  if (!line) {
    console.error('[icon] 探针没拿到读数：\n' + buf.slice(-800))
    process.exit(1)
  }
  process.exit(report(JSON.parse(line.split('\n')[0])))
})

/** Print the readings and conclude: 0 pass / 1 fail. */
function report(r) {
  const box = (b) => '(' + b[0] + ',' + b[1] + ')-(' + b[2] + ',' + b[3] + ')'
  console.log('[icon] 染色图 ' + r.size.width + '×' + r.size.height + '：墨迹 ' + box(r.app.bbox) + '，覆盖 ' + r.app.count + '/' + SIZE * SIZE + ' px')
  console.log('[icon] 参照（logo-badge.png）：墨迹 ' + box(r.ref.bbox) + '，覆盖 ' + r.ref.count + '/' + SIZE * SIZE + ' px')
  const sameBox = r.app.bbox.every((v, i) => v === r.ref.bbox[i])
  // Drawing the rounded corners directly at 64² and downscaling the 256² generated image to 64² do not share pixel-identical edge antialiasing; the 2% tolerance only checks shape.
  const diffLimit = Math.round(SIZE * SIZE * 0.02)
  const shapeOk = sameBox && r.diff <= diffLimit
  console.log('[icon] 与参照的 alpha 差异 ' + r.diff + ' px（容差 ' + diffLimit + '）：' + (shapeOk ? '一致' : '不一致'))
  console.log('[icon] 托盘 ' + TRAY + '×' + TRAY + '：墨迹 ' + box(r.tray.bbox) + '，覆盖 ' + r.tray.count + '/' + TRAY * TRAY + ' px' +
    '；logo-badge.png 那份 ' + box(r.logo.bbox) + '，覆盖 ' + r.logo.count)
  const near = (a, b, slack) => Math.abs(a - b) <= slack
  const trayOk = r.tray.count > 0 &&
    r.tray.bbox.every((v, i) => near(v, r.logo.bbox[i], 1)) &&
    r.tray.count >= r.logo.count * 0.6
  console.log('[icon] 托盘与 logo-badge.png 同形：' + (trayOk ? '是' : '否'))
  if (outDir) console.log('[icon] 出图：' + outDir)
  const ok = shapeOk && trayOk
  console.log('[icon] 结论：' + (ok ? '通过' : '不过——染出来的不是完整那枚图标'))
  return ok ? 0 : 1
}
