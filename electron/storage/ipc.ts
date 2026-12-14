/**
 * 这个文件负责把 storage 各子模块的处理函数注册到同名 IPC 通道上（通道名一个都没改）。
 * 注册顺序与原来一致；通道名与 preload 暴露的形状是一对（见 electron/preload.ts）。
 */
import { ipcMain } from 'electron'
import os from 'node:os'
import { pickAttach, readAttach } from './attach'
import { readBinary, readImage, writeBinary, writeImage } from './binary'
import {
  copyPath,
  listDir,
  mkdirPath,
  movePath,
  readSession,
  readText,
  readYaml,
  removePath,
  revealPath,
  writeSession,
  writeText,
  writeYaml,
} from './files'
import { flushSync } from './flush'
import { pickLocal, readLocal, readLocalBytes, readLocalMedia, revealLocal, setLocalWatchList, writeLocal, writeLocalBytes, ensureVimConfig } from './local'
import { setWsWatchList } from './ws'
import { clearNoticeImageCache, getCachedNoticeImage, saveCachedNoticeImage } from './noticeCache'
import { closeBehavior, currentRoot, dataRootRiskOf, defaultRoot, loadGlobal, noticeSettings, pickRoot, setCloseBehavior, setNoticeSettings, setRoot } from './settings'
import type { NoticeSettings } from '../../shared/ipc'

/* ---------- IPC 注册 ---------- */

export function registerStorageIpc(): void {
  ipcMain.handle('storage:info', () => ({
    root: currentRoot(),
    defaultRoot: defaultRoot(),
    isDefault: !loadGlobal().root,
    rootRisk: dataRootRiskOf(currentRoot()),
    cwd: process.cwd(),
    homedir: os.homedir(),
  }))

  ipcMain.handle('storage:setRoot', (_e, dir: unknown) => setRoot(dir))

  // 关窗行为：主进程拦关窗时读它（见 main.ts 的 attachCloseGuard），
  // 渲染层的设置面板与关窗询问对话框读写它
  ipcMain.handle('shell:getCloseBehavior', () => closeBehavior())
  ipcMain.handle('shell:setCloseBehavior', (_e, value: unknown) => setCloseBehavior(value))

  ipcMain.handle('storage:pickRoot', () => pickRoot())

  // 远程公告在本机的状态（要不要自动弹、上次弹时的版本号、读过哪些 id）。
  // 与关窗行为同属「跟机器走」的全局设置，落在同一份 global.yaml（见 settings.ts）
  ipcMain.handle('notice:get', () => noticeSettings())
  ipcMain.handle('notice:set', (_e, patch: unknown) => setNoticeSettings((patch ?? {}) as Partial<NoticeSettings>))
  ipcMain.handle('notice:getCachedImage', (_e, url: unknown) => getCachedNoticeImage(url))
  ipcMain.handle('notice:cacheImage', (_e, url: unknown, dataUrl: unknown) => saveCachedNoticeImage(url, dataUrl))
  ipcMain.handle('notice:clearImageCache', () => clearNoticeImageCache())

  ipcMain.handle('storage:list', (_e, rel: unknown) => listDir(rel))
  ipcMain.handle('storage:read', (_e, rel: unknown) => readText(rel))
  ipcMain.handle('storage:write', (_e, rel: unknown, content: unknown) => writeText(rel, content))
  // 图片走单独的通道：文本通道是 utf-8 的，二进制过不去（见 writeImage 的说明）
  ipcMain.handle('storage:writeImage', (_e, rel: unknown, dataUrl: unknown) => writeImage(rel, dataUrl))
  ipcMain.handle('storage:readImage', (_e, rel: unknown) => readImage(rel))
  // 资源库：任意扩展名的二进制，与图片通道分开（见 writeBinary 的说明）
  ipcMain.handle('storage:writeBinary', (_e, rel: unknown, dataUrl: unknown) => writeBinary(rel, dataUrl))
  ipcMain.handle('storage:readBinary', (_e, rel: unknown) => readBinary(rel))
  // 改名时把整个目录挪走，避免旧目录的递归删除带走资源库里的二进制（见 movePath）
  ipcMain.handle('storage:move', (_e, from: unknown, to: unknown) => movePath(from, to))
  ipcMain.handle('storage:copy', (_e, from: unknown, to: unknown) => copyPath(from, to))
  ipcMain.handle('storage:remove', (_e, rel: unknown) => removePath(rel))
  // 工作区的新建目录（真实 mkdir，见 mkdirPath）
  ipcMain.handle('storage:mkdir', (_e, rel: unknown) => mkdirPath(rel))
  ipcMain.handle('storage:reveal', (_e, rel: unknown) => revealPath(rel))
  ipcMain.handle('storage:readYaml', (_e, rel: unknown) => readYaml(rel))
  ipcMain.handle('storage:writeYaml', (_e, rel: unknown, data: unknown) => writeYaml(rel, data))

  // 外部文件：拖进来浏览的那些（绝对路径，见上面的说明）
  ipcMain.handle('local:read', (_e, p: unknown) => readLocal(p))
  ipcMain.handle('local:readMedia', (_e, p: unknown) => readLocalMedia(p))
  /** 任意扩展名的原始字节（生成节点时复制文件）：仍只收绝对路径 + 真实文件 */
  ipcMain.handle('local:readBytes', (_e, p: unknown) => readLocalBytes(p))
  ipcMain.handle('local:write', (_e, p: unknown, content: unknown) => writeLocal(p, content))
  // DOCX 保存：原始 ZIP 字节，不能走上面的 utf-8 文本通道
  ipcMain.handle('local:writeBytes', (_e, p: unknown, bytes: unknown) => writeLocalBytes(p, bytes))
  ipcMain.handle('local:reveal', (_e, p: unknown) => revealLocal(p))
  ipcMain.handle('local:ensureVimConfig', () => ensureVimConfig())
  ipcMain.handle('local:pick', () => pickLocal())
  // 外部文件的改动监听：渲染层把「开着页签的路径清单」推过来，变化经 local:changed 推回
  ipcMain.handle('local:watch', (_e, list: unknown) => setLocalWatchList(list))
  // 工作区目录的改动监听：渲染层把「展开着的目录清单」推过来，变化经 ws:changed 推回
  //（与 local:watch 同一套差量规矩；见 electron/storage/ws 的说明）
  ipcMain.handle('ws:watch', (_e, list: unknown) => setWsWatchList(list))
  // 附件：任意扩展名，读了内容直接交给渲染层（见 readAttach 的说明）
  ipcMain.handle('local:pickAttach', () => pickAttach())
  ipcMain.handle('local:readAttach', (_e, p: unknown) => readAttach(p))

  ipcMain.handle('storage:readSession', () => readSession())
  ipcMain.handle('storage:writeSession', (_e, data: unknown) => writeSession(data))

  // 同步版本：页面卸载前的最后一批写（见 flushSync 的说明）
  ipcMain.on('storage:flush', (event, items: unknown) => {
    event.returnValue = flushSync(items)
  })
}
