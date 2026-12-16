/**
 * electron-builder afterPack: remove unused large files from win-unpacked before the NSIS
 * packaging step.
 *
 * - dxcompiler.dll (25MB) / dxil.dll (2MB) / vk_swiftshader.dll (6MB): the WebGPU DirectX
 *   compiler and software Vulkan fallback. The app has no navigator.gpu reference; Chromium
 *   loads them on demand only when WebGPU is actually initialized, and ordinary rendering
 *   (ANGLE/D3D) never touches them.
 * - LICENSES.chromium.html (20MB): aggregated Chromium third-party licenses; an alternative
 *   way to obtain it (release page / repo) is provided by the release flow, so the package
 *   no longer carries these 20MB.
 *
 * Cost and rollback: removals happen by filename in the afterPack stage; if WebGPU is ever
 * needed, delete the corresponding line from this script and rebuild.
 */

const fs = require('node:fs')
const path = require('node:path')

const REMOVALS = [
  'dxcompiler.dll',
  'dxil.dll',
  'vk_swiftshader.dll',
  'LICENSES.chromium.html',
]

module.exports = async function afterPack(context) {
  let saved = 0
  for (const f of REMOVALS) {
    const p = path.join(context.appOutDir, f)
    if (fs.existsSync(p)) {
      saved += fs.statSync(p).size
      fs.unlinkSync(p)
    }
  }
  if (saved > 0) {
    console.log(`  [afterPack] 移除未使用的分发大件：${(saved / 1024 / 1024).toFixed(1)} MB`)
  }
}
