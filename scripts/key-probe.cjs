/**
 * Headless probe for the keyboard channel (not product code; run once and read the conclusion).
 *
 * It exercises the "key press in web tab → host" chain in Electron for real, with no mouse
 * clicks or dialogs:
 *  1. The main process pushes the host-claimed combos to the guest (unyra:host-keys);
 *  2. It sends a Ctrl+S into the guest to see whether the preload intercepts it at the page
 *     capture phase and reports it back;
 *  3. It also checks whether the page itself still receives the key (it should not) and whether
 *     the preload is alive.
 *
 * Run: npx electron scripts/key-probe.cjs
 * (After editing electron/guestPreload.ts, rebuild first: node -e "import('./scripts/electron-compile.mjs').then(m=>m.buildElectron())")
 */
const path = require('node:path')
const { app, BrowserWindow, ipcMain, webContents } = require('electron')

const GUEST_PRELOAD = path.join(__dirname, '..', 'dist-electron', 'guestPreload.cjs')

const HOST_KEYS = ['Ctrl+S', 'Ctrl+W', 'F2']
const seen = []
const taps = []
let guestId = null

app.disableHardwareAcceleration()

ipcMain.on('unyra:guest-ready', (e) => {
  console.log('[probe] guest preload 报到 wc=' + e.sender.id)
  e.sender.send('unyra:host-keys', HOST_KEYS)
})

ipcMain.on('unyra:guest-key', (e, p) => {
  seen.push(p)
  console.log(`[probe] 收到 unyra:guest-key ${JSON.stringify(p)} from wc=${e.sender.id}`)
})

ipcMain.on('unyra:guest-double-mod', (e, kind) => {
  taps.push(kind)
  console.log(`[probe] 收到 unyra:guest-double-mod ${kind} from wc=${e.sender.id}`)
})

app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() !== 'webview') return
  guestId = contents.id
  console.log('[probe] guest 创建 wc=' + contents.id)
  // diagnostics only: whether this key actually reached the renderer (it shows up here if so)
  contents.on('before-input-event', (_e2, i) => {
    if (/^(Shift|Control)$/.test(i.key)) console.log(`[probe] before-input-event ${i.type} key=${i.key}`)
  })
})

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false,
    width: 900,
    height: 640,
    webPreferences: {
      webviewTag: true,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, '..', 'dist-electron', 'preload.cjs'),
    },
  })
  win.webContents.on('will-attach-webview', (_e, prefs) => {
    prefs.preload = GUEST_PRELOAD
    prefs.nodeIntegration = false
    console.log('[probe] will-attach-webview 已改写 preload → ' + prefs.preload)
  })
  await win.loadURL(
    'data:text/html;charset=utf-8,' +
      encodeURIComponent('<webview src="data:text/html,<h1>probe</h1>" style="width:800px;height:500px"></webview>'),
  )

  for (let i = 0; i < 40 && !guestId; i++) await wait(100)
  if (!guestId) {
    console.log('[probe] 结论：webview 没有挂上（webviewTag 没生效？）')
    app.exit(2)
    return
  }

  const guest = webContents.fromId(guestId)
  await wait(1500) // wait for the guest preload and page to start, and for host-keys to be pushed

  let preloadAlive = 'unknown'
  try {
    preloadAlive = await guest.executeJavaScript('typeof window.__unyraPointer')
  } catch (e) {
    preloadAlive = 'executeJavaScript 失败：' + e.message
  }
  console.log('[probe] typeof window.__unyraPointer = ' + preloadAlive)

  // The page's own listener: after the host claims this key, the page should not receive it again
  await guest.executeJavaScript(`
    window.__pageKeys = [];
    window.addEventListener('keydown', (e) => { window.__pageKeys.push(e.key) }, true);
  `)

  /*
   * Double tap of a bare modifier: counted in the guest, reported via unyra:guest-double-mod
   * (not a combo; goes through the semantic message).
   * Two pitfalls (measured): ① a plain modifier must be sent as 'Shift' / 'Control'; 'ShiftLeft'
   *   arrives at the page as an empty key; ② send bare modifiers first — after sending combos with
   *   modifiers, a bare Shift no longer produces DOM events.
   * The window must also be visible: a hidden window only goes through the input pipeline and
   * produces no page events.
   */
  win.show()
  win.focus()
  await wait(300)

  // First mash a plain letter: the double-tap detection should invalidate this round, but must not become permanently dead (root cause of the earlier dead-after-mashing bug)
  guest.sendInputEvent({ type: 'keyDown', keyCode: 'A' })
  guest.sendInputEvent({ type: 'keyUp', keyCode: 'A' })
  await wait(120)

  for (const keyCode of ['Shift', 'Control']) {
    for (let i = 0; i < 2; i++) {
      guest.sendInputEvent({ type: 'keyDown', keyCode })
      guest.sendInputEvent({ type: 'keyUp', keyCode })
      await wait(100)
    }
    await wait(300)
  }

  /*
   * The nastiest combo press: hold Ctrl → S → release Ctrl first → then release S.
   * By the time S's keyup reaches the page, ctrlKey is gone, so the combo computed is `S`; without
   * checking the press ledger this keyup would never be sent out, and the host's Ctrl+S would stay
   * stuck "pressed" forever, after which nothing responds.
   */
  guest.sendInputEvent({ type: 'keyDown', keyCode: 'Control', modifiers: ['control'] })
  await wait(60)
  guest.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['control'] })
  await wait(80)
  guest.sendInputEvent({ type: 'keyUp', keyCode: 'Control', modifiers: ['control'] })
  await wait(60)
  guest.sendInputEvent({ type: 'keyUp', keyCode: 'S' }) // note: no control modifier this time
  await wait(200)

  // Press Ctrl+S fully once more: if the previous round wedged the host, there will be no second keydown here
  guest.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['control'] })
  guest.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers: ['control'] })
  await wait(200)

  for (const [keyCode, mods] of [
    ['W', ['control']],
    ['F2', []],
    ['A', []], // not in the table: the page should still receive it normally
  ]) {
    guest.sendInputEvent({ type: 'keyDown', keyCode, modifiers: mods })
    guest.sendInputEvent({ type: 'keyUp', keyCode, modifiers: mods })
    await wait(200)
  }
  await wait(400)

  const pageKeys = await guest.executeJavaScript('window.__pageKeys')

  const keyDowns = seen.filter((p) => p.type === 'keydown' && p.key === 'S').length
  const keyUps = seen.filter((p) => p.type === 'keyup' && p.key === 'S').length
  console.log('[probe] 页面自己收到的键：' + JSON.stringify(pageKeys))
  console.log('[probe] 页内拦截报回宿主的键：' + JSON.stringify(seen.map((p) => `${p.type}:${p.key}`)))
  console.log('[probe] 双击修饰键报回：' + JSON.stringify(taps))
  console.log(`[probe] Ctrl+S 的上行计数：down=${keyDowns} up=${keyUps}（两次并按 + 松手要成对）`)
  const ok =
    keyDowns >= 2 &&
    keyUps >= 2 &&
    taps.includes('Shift') &&
    taps.includes('Control') &&
    pageKeys.includes('a')
  console.log(
    '[probe] 结论：' +
      (ok
        ? '链路可用：表内键被拦下并成对报回（先松修饰键也不丢 keyup、乱按之后双击仍触发）、表外键照常给页面'
        : '链路有问题，看上面四行'),
  )
  app.exit(ok ? 0 : 3)
})

