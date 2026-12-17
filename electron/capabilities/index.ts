/**
 * IPC channels for model capabilities (window.mojiNative.caps).
 *
 * Shared validation / dispatch / cache / Files API handlers live in backend/rpc/capabilities and
 * run unchanged in the Web server. This module only adds desktop-only local Paddle model management.
 */

import { rpcMain } from '../rpc/main'
import { registerElectronRpc } from '../rpc/bridge'
import {
  cancelPaddleDownload,
  downloadPaddleModel,
  paddleModelStatus,
  pickPaddleModelDir,
} from './paddle'
import { ensurePaddleServer, startPaddleServer, stopPaddleServer } from './paddleRuntime'
import { registerCapabilitiesRpc } from '../../backend/rpc/capabilities'

export function registerCapabilitiesIpc(): void {
  registerCapabilitiesRpc(registerElectronRpc, {
    ensurePaddle: (modelDir) => ensurePaddleServer(modelDir),
  })

  /* ---------- PaddleOCR-VL local model: choose directory / status / one-click install / start-stop service ---------- */
  rpcMain.handle('caps:paddle:pickDir', async () => pickPaddleModelDir())
  rpcMain.handle('caps:paddle:status', async (_e, dir: unknown) => paddleModelStatus(dir))
  rpcMain.handle('caps:paddle:download', async (_e, dir: unknown) => downloadPaddleModel(dir))
  rpcMain.handle('caps:paddle:start', async (_e, dir: unknown) => startPaddleServer(dir))
  rpcMain.handle('caps:paddle:stop', async () => stopPaddleServer())
  rpcMain.handle('caps:paddle:cancel', async () => cancelPaddleDownload())
}