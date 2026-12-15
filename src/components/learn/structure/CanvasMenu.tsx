/**
 * Right-click menu / node overlay form for the structure canvas: the actions menu (delete / set as
 * entry / annotate / rename / generate outline / open video / open file / set path), the project
 * path declaration form, annotate and rename inputs, and the manual file-card settings form. Wheel
 * isolation uses WheelStop (the overlay DOM lives in the canvas container). Pure presentational:
 * state (menu / text input) is held by the host, passed in as props + inline callbacks.
 */

import type { Dispatch, SetStateAction } from 'react'
import type { FileNodeKind } from '../../../learn/types'
import { inferPathKind } from '../../../learn/v4/projectView'
import { native } from '../../../lib/native'
import { t } from '../../../i18n'
import type { ChannelResult, MenuState } from './canvasTypes'
import { WheelStop } from './CanvasCardRows'
import type { CardView } from './structureView'

export interface CanvasMenuProps {
  menu: MenuState
  menuCard: CardView
  menuText: string
  setMenuText: Dispatch<SetStateAction<string>>
  menuTitleText: string
  setMenuTitleText: Dispatch<SetStateAction<string>>
  menuFileKind: FileNodeKind
  setMenuFileKind: Dispatch<SetStateAction<FileNodeKind>>
  setMenu: Dispatch<SetStateAction<MenuState | null>>
  removeNode: (uuid: string) => void
  /** Unified-channel receipt → toast (a rejection always gets human words). */
  report: (r: ChannelResult) => boolean
  onOpenVideoNode?: (nodeUuid: string) => void
  onOpenVideo?: (videoId: string) => void
  onOpenFileNode?: (nodeUuid: string) => void
  onBindFile?: (nodeUuid: string, patch: { fileKind?: FileNodeKind; url?: string; title?: string; titleCustomized?: boolean; pathBound?: boolean; manualPath?: boolean }) => ChannelResult
  onSetProjectPath?: (nodeUuid: string, path: string) => ChannelResult | Promise<ChannelResult>
  /** Changing the path invalidates the old directory-tree cache wholesale (see useProjectTrees). */
  clearProjCache: (uuid: string) => void
  saveNote: (uuid: string, card: CardView, text: string) => void
  saveRename: (card: CardView, to: string) => void
  onToast?: (msg: string) => void
}

export function CanvasMenu({
  menu,
  menuCard,
  menuText,
  setMenuText,
  menuTitleText,
  setMenuTitleText,
  menuFileKind,
  setMenuFileKind,
  setMenu,
  removeNode,
  report,
  onOpenVideoNode,
  onOpenVideo,
  onOpenFileNode,
  onBindFile,
  onSetProjectPath,
  clearProjCache,
  saveNote,
  saveRename,
  onToast,
}: CanvasMenuProps) {
  /*
   * Placement: `menu.x/y` are already **coordinates inside the canvas container** (the caller
   * converted via canvasCoords: stripped the container origin's translation and ancestor zoom).
   * So this is a single `absolute` here; do not use clientX/clientY directly as fixed left/top —
   * that coordinate system is shifted by ancestor transform/zoom, and the menu ends up offset
   * down and sideways from the cursor.
   *
   * The canvas root is overflow-hidden; absolute children get clipped by the container: pull back
   * from the right (8px margin), and for the bottom hand available height to max-height + scroll —
   * prefer scrolling inside the menu over sticking out and getting cut off.
   */
  const width = menu.mode === 'projectPath' ? 280 : 168
  const left = menu.w ? Math.max(0, Math.min(menu.x, menu.w - width - 8)) : menu.x
  const maxHeight = menu.h ? Math.max(160, menu.h - menu.y - 8) : undefined
  return (
    <WheelStop
      data-menu
      className={`topo-menu absolute z-50 ${menu.mode === 'projectPath' ? 'w-[280px]' : 'w-[168px]'} p-1 text-[12px] text-ink`}
      style={{ left, top: menu.y, maxHeight, overflowY: maxHeight ? 'auto' : undefined }}
    >
      {menu.mode === 'actions' ? (
        <>
          <button
            type="button"
            className="topo-menu-item is-danger"
            onClick={() => {
              // Delete's teardown (closing the menu) is handled uniformly by removeNode.
              removeNode(menuCard.uuid)
            }}
          >
            {t('删除')}
          </button>
          <button
            type="button"
            className="topo-menu-item"
            onClick={() => {
              setMenuText(menuCard.note ?? '')
              setMenu({ ...menu, mode: 'note' })
            }}
          >
            {t('注释')}
          </button>
          {menuCard.kind === 'video' && (
            <>
              <button
                type="button"
                className="topo-menu-item"
                onClick={() => {
                  setMenu(null)
                  if (onOpenVideoNode) onOpenVideoNode(menuCard.uuid)
                  else if (onOpenVideo && menuCard.video?.videoId) onOpenVideo(menuCard.video.videoId)
                }}
              >
                {t('打开视频')}
              </button>
              <button
                type="button"
                className="topo-menu-item"
                onClick={() => {
                  setMenuText(menuCard.title)
                  setMenu({ ...menu, mode: 'rename' })
                }}
              >
                {t('重命名')}
              </button>
            </>
          )}
          {menuCard.kind === 'file' && (
            <button
              type="button"
              className="topo-menu-item"
              onClick={() => {
                setMenu(null)
                if (onOpenFileNode) onOpenFileNode(menuCard.uuid)
              }}
            >
              {(menuCard.file?.fileKind === 'web' || /^(https?:\/\/|\/\/)/i.test(menuCard.file?.url ?? '') || (menuCard.file?.url ?? '').includes('://'))
                ? t('打开网页')
                : t('打开文件')}
            </button>
          )}
          {menuCard.kind === 'web' && (
            <button
              type="button"
              className="topo-menu-item"
              onClick={() => {
                setMenu(null)
                if (onOpenFileNode) onOpenFileNode(menuCard.uuid)
              }}
            >
              {t('打开网页')}
            </button>
          )}
          {menuCard.kind === 'directory' && (!menuCard.project?.path || menuCard.project.pathBound === false || !menuCard.project.resolved) && (
            <button
              type="button"
              className="topo-menu-item"
              onClick={() => {
                setMenuText(menuCard.project?.path ?? '')
                setMenu({ ...menu, mode: 'projectPath' })
              }}
            >
              {menuCard.project?.path ? t('修改路径') : t('设置路径')}
            </button>
          )}
        </>
      ) : menu.mode === 'fileEdit' ? (
        <div className="flex flex-col gap-2 p-2">
          <div className="text-[12px] font-medium text-ink">{t('设置文件或网址')}</div>
          <div className="flex gap-2">
            <button
              type="button"
              className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                menuFileKind === 'local'
                  ? 'bg-blue-500/20 text-blue-700 dark:text-blue-300'
                  : 'bg-line/40 text-ink-soft hover:bg-line/70'
              }`}
              onClick={() => setMenuFileKind('local')}
            >
              {t('本地文件')}
            </button>
            <button
              type="button"
              className={`flex-1 rounded px-2 py-1 text-[11px] font-medium transition cursor-pointer ${
                menuFileKind === 'web'
                  ? 'bg-indigo-500/20 text-indigo-700 dark:text-indigo-300'
                  : 'bg-line/40 text-ink-soft hover:bg-line/70'
              }`}
              onClick={() => setMenuFileKind('web')}
            >
              {t('网页文件')}
            </button>
          </div>
          <div>
            <label className="text-[10px] text-ink-faint">{t('标题')}</label>
            <input
              type="text"
              placeholder={t('节点标题...')}
              value={menuTitleText}
              onChange={(e) => setMenuTitleText(e.target.value.replace(/[\r\n]/g, ''))}
              className="w-full rounded border border-line bg-paper px-2 py-1 text-[11px] text-ink outline-none focus:border-seal dark:bg-card"
            />
          </div>
          <div>
            <label className="text-[10px] text-ink-faint">
              {menuFileKind === 'local' ? t('文件路径（@files/… / @workspace/… / 绝对路径）') : t('网页链接（URL）')}
            </label>
            <input
              type="text"
              placeholder={menuFileKind === 'local' ? '@files/example.pdf' : 'https://...'}
              value={menuText}
              onChange={(e) => setMenuText(e.target.value.replace(/[\r\n]/g, ''))}
              className="w-full rounded border border-line bg-paper px-2 py-1 text-[11px] text-ink outline-none focus:border-seal dark:bg-card"
            />
          </div>
          <div className="flex justify-end gap-1.5 pt-1">
            <button
              type="button"
              className="rounded px-2.5 py-1 text-[11px] text-ink-soft hover:bg-line/60 cursor-pointer"
              onClick={() => setMenu(null)}
            >
              {t('取消')}
            </button>
            <button
              type="button"
              className="rounded bg-seal px-2.5 py-1 text-[11px] font-medium text-white hover:bg-seal-deep cursor-pointer"
              onClick={() => {
                if (onBindFile) {
                  const res = onBindFile(menu.uuid, {
                    fileKind: menuFileKind,
                    url: menuText.trim(),
                    title: menuTitleText.trim() || undefined,
                  })
                  report(res)
                }
                setMenu(null)
              }}
            >
              {t('确定')}
            </button>
          </div>
        </div>
      ) : menu.mode === 'projectPath' ? (
        /*
          Project card's path-input state: how the path is assembled **is declared by the entered path itself**
          (drive letter / leading `/` = absolute; otherwise relative to the target root); the badge follows in
          real time. 'Browse…' opens the system directory picker, and what it selects is an absolute path. Saving
          goes through the unified channel (onSetProjectPath → the node object's editContent), the same path as the
          agent's editContent({ path }); after the host side saves successfully, it creates any missing directory and
          clears this card's directory-tree cache (switching the path takes effect immediately).
        */
        <div className="flex flex-col gap-1.5 p-1">
          <div className="text-[10px] text-ink-faint">
            {menuCard.project?.path ? t('修改这条目录声明（声明的路径及其子树对 agent 开放）') : t('声明一条真实路径：@files/… / @workspace/… / @goal/…，或电脑上的绝对路径')}
          </div>
          <div className="flex items-center gap-1.5">
            <span
              className="shrink-0 rounded bg-teal-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700 dark:text-teal-300"
              title={
                inferPathKind(menuText) === 'absolute'
                  ? t('电脑上的绝对路径（如 D:\\projects\\demo 或 /home/me/demo）')
                  : t('相对别名：@files/… 目标文件区、@workspace/… 本目标自己的工作区；裸相对路径仍按旧 docs 布局解析')
              }
            >
              {inferPathKind(menuText) === 'absolute' ? t('绝对') : t('相对')}
            </span>
            <input
              autoFocus
              value={menuText}
              onChange={(e) => setMenuText(e.target.value)}
              placeholder={inferPathKind(menuText) === 'absolute' ? t('如：D:\\projects\\demo') : t('如：@files/资料 或 @workspace/练习')}
              className="min-w-0 flex-1 rounded border border-line bg-paper/80 px-1.5 py-1 text-[12px] text-ink outline-none focus:border-teal-500/50"
            />
            <button
              type="button"
              title={t('从系统目录选择器里挑一条真实路径')}
              className="shrink-0 rounded bg-line/60 px-2 py-1 text-[11px] text-ink-soft hover:bg-line/90 transition cursor-pointer"
              onClick={async () => {
                try {
                  const r = await native().pickProjectDirectory()
                  if (!r.canceled && r.path) setMenuText(r.path)
                } catch {
                  onToast?.(t('这个环境打不开目录选择器：直接输入路径即可'))
                }
              }}
            >
              {t('浏览…')}
            </button>
          </div>
          <div className="flex justify-end gap-1">
            <button
              type="button"
              className="rounded px-2 py-1 text-[11px] text-ink-soft hover:bg-line/60"
              onClick={() => setMenu(null)}
            >
              {t('取消')}
            </button>
            <button
              type="button"
              className="rounded bg-teal-500/15 px-2 py-1 text-[11px] text-teal-700 hover:bg-teal-500/25 dark:text-teal-300"
              onClick={async () => {
                const path = menuText.trim()
                setMenu(null)
                if (!path || !onSetProjectPath) return
                const r = await onSetProjectPath(menu.uuid, path)
                // Changing the path invalidates the whole old directory-tree cache: after clearing, re-expanding shows the new path's content
                clearProjCache(menu.uuid)
                report(r)
              }}
            >
              {t('保存')}
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5 p-1">
          <div className="text-[10px] text-ink-faint">
            {menu.mode === 'note'
              ? t('写一句注释，贴在卡片底部')
              : t('改标题（节点名与文件名一起改）')}
          </div>
          <textarea
            autoFocus
            value={menuText}
            onChange={(e) => setMenuText(e.target.value)}
            rows={menu.mode === 'note' ? 3 : 1}
            className="w-full resize-none rounded border border-line bg-paper/80 px-1.5 py-1 text-[12px] text-ink outline-none focus:border-seal/50"
          />
          <div className="flex justify-end gap-1">
            <button
              type="button"
              className="rounded px-2 py-1 text-[11px] text-ink-soft hover:bg-line/60"
              onClick={() => setMenu(null)}
            >
              {t('取消')}
            </button>
            <button
              type="button"
              className="rounded bg-seal/15 px-2 py-1 text-[11px] text-seal-deep hover:bg-seal/25"
              onClick={() => {
                if (menu.mode === 'note') saveNote(menuCard.uuid, menuCard, menuText)
                else if (menu.mode === 'rename') saveRename(menuCard, menuText)
              }}
            >
              {t('保存')}
            </button>
          </div>
        </div>
      )}
    </WheelStop>
  )
}
