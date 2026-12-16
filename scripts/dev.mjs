/**
 * Dev run: start the Vite dev server → compile the main process/preload → launch Electron pointed at it.
 *
 * Pinned to 127.0.0.1 instead of localhost: on some environments localhost resolves to ::1,
 * leading to "Vite binds IPv6 only, Electron connects over IPv4" → ERR_CONNECTION_REFUSED →
 * blank screen. The same literal address on both sides avoids the mismatch.
 *
 * Main-process/watch changes restart automatically: the electron/ directory is watched,
 * "rebuild first, restart only on success". With this, a syntax error leaves the current window
 * usable and only shows the compile error in the terminal.
 *
 * Restart pitfalls (all hit):
 * 1. The old process exits asynchronously; "killed" does not mean "exited". Launching a new
 *    process before it exits makes it kill itself immediately for lack of the single-instance lock
 *    (see requestSingleInstanceLock in electron/main.ts), and the dev script then treats this
 *    suicide as "user closed the window" → closes the dev server and exits entirely. So the old
 *    process exit event must be awaited.
 * 2. The old process close callback fires late; using a shared boolean flag to ignore it
 *    inevitably races. Here each launch gets a number, and the close callback only recognizes
 *    its own generation.
 * 3. Watch errors (the temp directory left by an editor atomic save triggers EBUSY) can take the
 *    whole dev process down; see the uncaughtException fallback below and server.watch.ignored
 *    in vite.config.ts.
 * 4. A hard kill leaves Chromium in a dirty state: on Windows child.kill()/taskkill /F is a hard
 *    termination, before-quit and disk-cache flushing never run, and the next first start flashes
 *    net\disk_cache Critical error / No file for … (dirty index, looks like "the runtime cannot
 *    start the first time"). So shutdown goes through the IPC sentinel first
 *    (child.send(dev:quit), main process app.quit(), see electron/app/devQuit.ts — the Electron
 *    main process stdin hits EOF on open, so nothing can be received there); if the script dies
 *    the channel breaks and the main process exits too, with a 3-second hard-kill fallback.
 */

import { spawn } from 'node:child_process'
import { watch } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { createServer } from 'vite'
import { buildElectron } from './electron-compile.mjs'

const require = createRequire(import.meta.url)
const ROOT = fileURLToPath(new URL('..', import.meta.url))

const HOST = '127.0.0.1'

/* ---------- Fallback: file watch errors must not take the dev process down ---------- */

/**
 * An editor atomic save briefly creates a temp dir like `.settings.ts.19720.<uuid>.tmpdir/settings.ts.tmp`
 * beside the source, then renames it into place. The dir lives for a few milliseconds; if chokidar
 * watches at that moment, Windows returns EBUSY. Vite surfaces it as the FSWatcher error event;
 * with no listener it becomes an uncaughtException — the whole dev process and Vite vanish together,
 * unrelated to "the run".
 *
 * Such an error only means "one file was not watched this time": ignore it with a note; other
 * exceptions still exit with the error and do not mask real problems. (There are ignore rules at the
 * source too; see server.watch.ignored in vite.config.ts.)
 */
const WATCH_ERROR_CODES = new Set(['EBUSY', 'EPERM', 'ENOENT', 'EACCES', 'EINVAL', 'UNKNOWN'])

const isWatchError = (err) =>
  Boolean(err) && typeof err === 'object' && err.syscall === 'watch' && WATCH_ERROR_CODES.has(err.code)

process.on('uncaughtException', (err) => {
  if (isWatchError(err)) {
    console.warn(`[dev] 忽略一次文件监听错误（${err.code}）：${err.path ?? ''}`)
    return
  }
  console.error('[dev] 未捕获异常：', err)
  process.exit(1)
})

let server = null
let electronProcess = null
/** Increments per launch; the close callback uses it to tell whether its own generation was superseded. */
let generation = 0
/** Serialized restarts: two restarts must not cross during consecutive saves. */
let queue = Promise.resolve()
let debounce = null
let quitting = false

async function startElectron(devServerUrl) {
  // Give an actionable hint when the binary is missing, not an opaque require error.
  let electronPath
  try {
    electronPath = require('electron')
  } catch (err) {
    console.error('\n[dev] 找不到 Electron 可执行文件。')
    console.error('[dev] 若刚执行过 npm install，请补跑一次二进制下载：')
    console.error('[dev]   node node_modules/electron/install.js')
    console.error('[dev] 国内网络可先设置镜像：')
    console.error('[dev]   $env:ELECTRON_MIRROR="https://cdn.npmmirror.com/binaries/electron/"')
    console.error(`[dev] 原始错误：${err.message}\n`)
    process.exit(1)
  }

  const gen = ++generation
  const child = spawn(electronPath, ['.'], {
    cwd: ROOT,
    // The 4th stdio channel 'ipc' is the graceful shutdown path: child.send('dev:quit') reaches the main process
    // (the main process stdin hits EOF on open, so stdin cannot be used; see electron/app/devQuit.ts)
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    // On Windows, detached from the parent process console: the terminal Ctrl+C only lands in this script
    // (which does the graceful shutdown), instead of being fed to Electron as a hard kill too. GUI subsystem processes
    // get no extra console window this way; on macOS/Linux staying in the same group is enough, their signal path works.
    detached: process.platform === 'win32',
    env: { ...process.env, VITE_DEV_SERVER_URL: devServerUrl, ELECTRON_DISABLE_SECURITY_WARNINGS: '1' },
  })
  electronProcess = child

  child.on('close', (code) => {
    // This generation was superseded by the next launch: its exit is part of the restart, not a "run interruption".
    if (gen !== generation || quitting) return
    console.log(`[dev] Electron 退出（code ${code}），关闭开发服务器`)
    void server?.close().then(() => process.exit(code ?? 0))
  })

  return child
}

/**
 * Stop the current Electron and wait until it really exits: the single-instance lock is released
 * only at process exit.
 *
 * Order: send the graceful shutdown sentinel first (IPC channel child.send(dev:quit), main
 * process app.quit() exits cleanly, see electron/app/devQuit.ts — a hard kill flushes the disk
 * cache with dirty pages and the next first start reports disk_cache errors); after 3 seconds
 * without exit, hard-kill the whole process tree as fallback.
 */
async function stopElectron() {
  const child = electronProcess
  electronProcess = null
  // Mark this generation obsolete first, so its close callback does not treat "we killed it" as the user closing the window.
  generation++
  if (!child || child.exitCode !== null || child.signalCode !== null) return

  await new Promise((resolve) => {
    let timer = null
    const done = () => {
      if (timer) clearTimeout(timer)
      resolve()
    }
    // Fallback: if the graceful path fails (main process hangs / sentinel not delivered), hard-kill the whole process tree.
    // (On Windows Electron has a bunch of child processes; /T is required.)
    timer = setTimeout(() => {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('close', done)
      } else {
        try {
          child.kill('SIGKILL')
        } catch {
          // Already exited.
        }
        done()
      }
    }, 3000)
    child.once('exit', done)
    try {
      child.send('dev:quit')
    } catch {
      // Channel already broken (child just died etc.): wait for the exit event or hard-kill on timeout.
    }
  })
}

async function restartElectron(devServerUrl) {
  try {
    await buildElectron()
  } catch (err) {
    // On compile failure keep the current state: the running window stays usable, errors stay in the terminal.
    console.error('[dev] 主进程编译失败，保留当前实例：', err?.message ?? err)
    return
  }
  await stopElectron()
  console.log('[dev] 主进程已重建，重启 Electron')
  await startElectron(devServerUrl)
}

async function main() {
  console.log('[dev] 编译主进程…')
  await buildElectron()

  console.log('[dev] 启动 Vite…')
  server = await createServer({ server: { host: HOST } })
  await server.listen()
  const address = server.httpServer?.address()
  const port = typeof address === 'object' && address ? address.port : 5174
  const devServerUrl = `http://${HOST}:${port}`
  console.log(`[dev] Vite 就绪：${devServerUrl}`)

  await startElectron(devServerUrl)

  // Rebuild and restart on main-process/preload changes; the renderer is handled by Vite HMR, Electron is untouched.
  watch(new URL('../electron', import.meta.url), { recursive: true }, () => {
    if (debounce) clearTimeout(debounce)
    debounce = setTimeout(() => {
      queue = queue.then(() => restartElectron(devServerUrl)).catch((err) => {
        console.error('[dev] 重启失败：', err)
      })
    }, 200)
  })
  console.log('[dev] 监听 electron/ 变更（改动主进程会自动重启）')

  // Take Electron down with Ctrl+C; otherwise the window stays there connected to a Vite that is already gone.
  const shutdown = () => {
    if (quitting) return
    quitting = true
    void stopElectron().finally(() => {
      void server?.close().then(() => process.exit(0))
    })
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch((err) => {
  console.error('[dev] 启动失败：', err)
  process.exit(1)
})
