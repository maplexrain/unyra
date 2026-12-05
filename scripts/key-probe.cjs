/**
 * 键盘通道的无界面探针（不是产品代码，跑一次看结论用）。
 *
 * 它把「网页页签里按键 → 宿主」这条链在 Electron 里真跑一遍，不点鼠标、不弹窗：
 *  1. 主进程把宿主认领的组合推给 guest（unyra:host-keys）；
 *  2. 往 guest 里送一枚 Ctrl+S，看 preload 在页面捕获阶段有没有拦住它、有没有报回来；
 *  3. 顺便看页面自己还收不收得到这枚键（不该收到）与 preload 是否存活。
 *
 * 跑法：npx electron scripts/key-probe.cjs
 *（改完 electron/guestPreload.ts 后要先重建：node -e "import('./scripts/electron-compile.mjs').then(m=>m.buildElectron())"）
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
  // 只用来诊断：这枚键到底有没有到渲染进程（到了就会在这里出现）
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
  await wait(1500) // 等 guest 的 preload 与页面都跑起来、host-keys 也推到了

  let preloadAlive = 'unknown'
  try {
    preloadAlive = await guest.executeJavaScript('typeof window.__unyraPointer')
  } catch (e) {
    preloadAlive = 'executeJavaScript 失败：' + e.message
  }
  console.log('[probe] typeof window.__unyraPointer = ' + preloadAlive)

  // 页面自己的监听器：这枚键被宿主认领之后，页面不该再收到
  await guest.executeJavaScript(`
    window.__pageKeys = [];
    window.addEventListener('keydown', (e) => { window.__pageKeys.push(e.key) }, true);
  `)

  /*
   * 裸修饰键双击：guest 里数好之后报 unyra:guest-double-mod（不是组合，走语义消息）。
   * 两个坑（实测）：① 纯修饰键要用 'Shift' / 'Control' 送，'ShiftLeft' 到页面会变成空 key；
   * ② 要**先**送裸修饰键——先送过带 modifiers 的组合键之后，再送裸 Shift 就不产生 DOM 事件了。
   * 窗口也得是显示状态的，隐藏窗口里只走输入管线、不产生页面事件。
   */
  win.show()
  win.focus()
  await wait(300)

  // 先乱打一个普通字母：双击判定应当「作废」这一次，但**不能就此永远失效**（乱按后失效的根因）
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
   * 组合键最阴的一种按法：按住 Ctrl → S → **先松 Ctrl** → 再松 S。
   * S 的 keyup 到页面时 ctrlKey 已经没了，算出来的组合是 `S`；不查按下台账的话这条 keyup
   * 根本不会发出去，宿主那边 Ctrl+S 就永远停在「按住」，之后按不动。
   */
  guest.sendInputEvent({ type: 'keyDown', keyCode: 'Control', modifiers: ['control'] })
  await wait(60)
  guest.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['control'] })
  await wait(80)
  guest.sendInputEvent({ type: 'keyUp', keyCode: 'Control', modifiers: ['control'] })
  await wait(60)
  guest.sendInputEvent({ type: 'keyUp', keyCode: 'S' }) // 注意：不再带 control
  await wait(200)

  // 再完整按一次 Ctrl+S：如果上一轮把宿主卡住了，这里就不会有第二条 keydown
  guest.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['control'] })
  guest.sendInputEvent({ type: 'keyUp', keyCode: 'S', modifiers: ['control'] })
  await wait(200)

  for (const [keyCode, mods] of [
    ['W', ['control']],
    ['F2', []],
    ['A', []], // 不在表里：页面应当照常收到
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

