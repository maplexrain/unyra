/**
 * Electron side of the production build: compiles the main process and preload into dist-electron/.
 *
 * Order is enforced by the build script in package.json:
 *   tsc -b (type check) → vite build (renderer → dist/) → this script (main process → dist-electron/)
 * The main process loads dist/index.html in production, so both must be in place first.
 */

import { buildElectron } from './electron-compile.mjs'

const release = process.env.MOJI_RELEASE === '1'
console.log('[build] 编译主进程与 preload → dist-electron/' + (release ? '（发布构建：压缩、不带 sourcemap）' : ''))
await buildElectron()
console.log('[build] 完成。用 npm start 运行生产构建。')
