/**
 * Generate the bitmaps needed at runtime and in the installer from public/logo.svg.
 *
 * Why this step exists: window icon, tray icon, favicon, and the installer icon can all use
 * bitmaps only (Electron's nativeImage and electron-builder do not accept SVG), so the vector
 * source must be rasterized into:
 *   public/logo.png       256×256   brand original: favicon, notifications, other spots in the installer
 *   public/logo-badge.png 256×256   rounded-plate variant: taskbar and tray (Windows / Linux; light paper color by default, follows the theme at runtime)
 *   build/icon.png       1024×1024  electron-builder builds the multi-size .ico for installer and exe from it
 *
 * Why a separate badge variant for taskbar / tray: on a dark taskbar the seal-red mark on a
 * transparent background blurs into a blob; a rounded plate makes the edges clear. But the
 * wordmark, favicon and notifications in the UI should not gain a plate, so the badge variant
 * is used only in those two shell spots.
 *
 * Why render with Electron itself instead of installing sharp / resvg: Electron is already a
 * dependency, and pulling a tens-of-MB native package just to convert one image is not worth
 * it; drawing the SVG to a canvas and exporting PNG, the browser kernel does it more accurately
 * than any library (alpha channel preserved as-is).
 *
 * Run: npm run icons (run once when the logo changes; generated files are committed together, the build does not depend on this script)
 */
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')

/** In Electron, __dirname is the directory of this file */
const ROOT = path.join(__dirname, '..')
const SOURCE = path.join(ROOT, 'public/logo.svg')

/**
 * Generation targets. size is the edge length.
 *
 * The plate / scale geometry matches the runtime drawing in src/lib/appIcon.ts:
 * corner radius 18%, the mark fills the original canvas, then is centered by the ink bounding
 * box (transparent whitespace in the source does not count toward centering; otherwise a
 * horizontal band would sit low and look off-balance on the plate).
 */
const TARGETS = [
  { out: 'public/logo.png', size: 256 },
  { out: 'public/logo-badge.png', size: 256, plate: '#f5f2eb', scale: 1, center: true },
  { out: 'build/icon.png', size: 1024 },
]

/**
 * Turn the SVG into a dataURL per target.
 * Recoloring works by replacing the fill color in the SVG source — more reliable than pixel
 * operations on the canvas — and the source (public/logo.svg) does not need a single character
 * changed for the second icon.
 */
function sourceFor(target, svg) {
  const colored = target.ink ? svg.replace(/#A23A24/gi, target.ink) : svg
  return 'data:image/svg+xml;base64,' + Buffer.from(colored, 'utf8').toString('base64')
}

/** Draw the SVG into a canvas at the given edge length and export a PNG dataURL; on error return a readable result instead of throwing */
function renderScript(dataUrl, target) {
  const size = target.size
  // One statement per line, separated by newlines: when joined into one long string, a missing
  // semicolon becomes a syntax error like "new Image() await …", and executeJavaScript only
  // replies with 'Script failed to execute', which is very hard to track down (hit this once)
  return [
    '(async () => {',
    '  try {',
    '    const img = new Image()',
    '    const loaded = await new Promise((res) => {',
    '      img.onload = () => res("ok")',
    '      img.onerror = () => res("load failed")',
    '      img.src = ' + JSON.stringify(dataUrl),
    '    })',
    '    if (loaded !== "ok") return { ok: false, error: loaded + " natural=" + img.naturalWidth }',
    '    const c = document.createElement("canvas")',
    '    c.width = ' + size,
    '    c.height = ' + size,
    '    const ctx = c.getContext("2d")',
    '    if (!ctx) return { ok: false, error: "no 2d context" }',
    // Plate: rounded square. Uses the canvas built-in rounded rect, so four arcs are not hand-drawn
    '    const plate = ' + JSON.stringify(target.plate || null),
    '    if (plate) {',
    '      ctx.beginPath()',
    '      ctx.roundRect(0, 0, ' + size + ', ' + size + ', Math.round(' + size + ' * 0.18))',
    '      ctx.fillStyle = plate',
    '      ctx.fill()',
    '    }',
    // Scale the mark into the canvas by scale; the badge variant further centers by visible ink bounding box, transparent whitespace does not count toward the center of mass
    '    const side = ' + size + ' * ' + (target.scale || 1),
    '    const off = (' + size + ' - side) / 2',
    '    const center = ' + (target.center === true),
    '    if (center) {',
    '      const art = document.createElement("canvas")',
    '      art.width = ' + size,
    '      art.height = ' + size,
    '      const actx = art.getContext("2d")',
    '      if (actx) {',
    '        actx.drawImage(img, off, off, side, side)',
    '        const px = actx.getImageData(0, 0, ' + size + ', ' + size + ').data',
    '        let minX = ' + size + ', minY = ' + size + ', maxX = -1, maxY = -1',
    '        for (let y = 0; y < ' + size + '; y++) {',
    '          for (let x = 0; x < ' + size + '; x++) {',
    '            if (px[(y * ' + size + ' + x) * 4 + 3] > 8) {',
    '              if (x < minX) minX = x',
    '              if (x > maxX) maxX = x',
    '              if (y < minY) minY = y',
    '              if (y > maxY) maxY = y',
    '            }',
    '          }',
    '        }',
    '        if (maxX >= 0) {',
    '          const dx = Math.round((' + size + ' - (maxX - minX + 1)) / 2 - minX)',
    '          const dy = Math.round((' + size + ' - (maxY - minY + 1)) / 2 - minY)',
    '          ctx.drawImage(art, dx, dy)',
    '        } else {',
    '          ctx.drawImage(img, off, off, side, side)',
    '        }',
    '      } else {',
    '        ctx.drawImage(img, off, off, side, side)',
    '      }',
    '    } else {',
    '      ctx.drawImage(img, off, off, side, side)',
    '    }',
    '    return { ok: true, data: c.toDataURL("image/png") }',
    '  } catch (e) {',
    '    return { ok: false, error: String(e && e.stack ? e.stack : e) }',
    '  }',
    '})()',
  ].join('\n')
}

app
  .whenReady()
  .then(async () => {
    const svg = fs.readFileSync(SOURCE, 'utf8')
    // Hidden window only to get a rendering environment: canvas pixel operations do not depend on window visibility
    const win = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { offscreen: true } })
    // Any renderer error must be visible; otherwise you only get one line 'Script failed to execute'
    win.webContents.on('console-message', (_e, _level, message) => console.log('[renderer] ' + message))
    await win.loadURL('data:text/html,<body></body>')
    // Regenerate only one image (e.g. only the badge plate changed): MOJI_ICONS_ONLY=public/logo-badge.png
    const only = (process.env.MOJI_ICONS_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean)
    const targets = only.length ? TARGETS.filter((t) => only.includes(t.out)) : TARGETS
    for (const t of targets) {
      const data = await win.webContents.executeJavaScript(renderScript(sourceFor(t, svg), t), true)
      if (data && data.ok === false) throw new Error('画不出来：' + data.error)
      const buf = Buffer.from(String(data.data).split(',')[1], 'base64')
      const out = path.join(ROOT, t.out)
      fs.mkdirSync(path.dirname(out), { recursive: true })
      fs.writeFileSync(out, buf)
      console.log('[icons] ' + t.out + '  ' + t.size + '×' + t.size + '  ' + Math.round(buf.length / 1024) + ' KB')
    }
    app.exit(0)
  })
  .catch((err) => {
    console.error('[icons] 失败：' + (err && err.message ? err.message : err))
    app.exit(1)
  })
