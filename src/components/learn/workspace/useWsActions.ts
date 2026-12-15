import { useCallback, useState } from 'react'
import type { DocView, LearnStore, TabRef } from '../../../learn/types'
import { revealUserPath, listUserDir, mkdirUserPath, moveUserPath, copyUserPath, writeUserText } from '../../../lib/storage'
import { wsAllocateName, wsNameOk, wsRefOfRel, wsRelOf } from '../../../learn/workspace'
import { fileNameOf as localFileNameOf } from '../../../learn/tabs'
import { goalSubtreeIds } from '../../../learn/v4/view'
import { notifyWsChanged } from '../explorer/wsChanges'
import type { useLearnStore } from '../../../learn/useLearnStore'
import { t } from '../../../i18n'

type StoreApi = ReturnType<typeof useLearnStore>

/** Host capabilities needed by the workspace file domain. */
export interface WsActionsDeps {
  getLatest: () => LearnStore
  flush: StoreApi['flush']
  openTab: (ref: TabRef, preferredView?: DocView) => void
  onToast: (msg: string) => void
}

/* ---------- Workspace files (the 'workspace' directory tree under a node: locate / open / create-rename / project) ---------- */
export function useWsActions({ getLatest, flush, openTab, onToast }: WsActionsDeps) {
  /**
   * Locate a real file / subdirectory in the workspace directory (click and context menu in the
   * 'workspace' directory tree under a node).
   *
   * Same reasoning as revealNodeFile: flush first, then locate, so the file manager shows the
   * just-written copy.
   */
  const revealWsFile = async (rel: string) => {
    await flush()
    if (!(await revealUserPath(rel))) onToast(t('未能在资源管理器中定位该文件'))
  }

  /**
   * Open a workspace file in a tab: the rel (relative to the current user) is mapped back to an
   * **internal file tab** (`{kind:'ws'}`, see wsRefOfRel in learn/workspace). It is an internal file,
   * not an external one — openTab first brings up the group belonging to its target before entering
   * (see openGroupedDoc in groups/tabs), so 'opening any file in the project opens the associated tab
   * group'. Whether it previews depends on the extension (md/html preview, otherwise source, see
   * viewOf in learn/tabs).
   */
  const openWsFile = useCallback(
    (rel: string) => {
      const ref = wsRefOfRel(getLatest(), rel)
      if (!ref) {
        onToast(t('现在打不开这个工作区文件（它不属于任何节点的工作区）'))
        return
      }
      openTab(ref)
    },
    [getLatest, openTab, onToast],
  )

  /** The path currently being renamed in place in the workspace (null = no rename in progress). */
  const [renamingWs, setRenamingWs] = useState<string | null>(null)

  /**
   * Workspace create and rename: really persisted to disk (mkdir / write file / move, see
   * learn/workspace).
   *
   * After the change, notifyWsChanged() re-lists each expanded directory in the side bar. Create
   * follows the explorer habit: first land a real name avoiding collisions ('new directory /
   * new file.md'), then open the input box for the user to name it. Rename goes through move (never
   * overwrites an existing target); on failure a toast explains the reason.
   */
  const wsActions = {
    renaming: renamingWs,
    endRename: () => setRenamingWs(null),
    startRename: (rel: string) => setRenamingWs(rel),
    create: (dirRel: string, kind: 'dir' | 'file') => {
      void (async () => {
        const taken = new Set((await listUserDir(dirRel)).map((e) => e.name))
        const name = wsAllocateName(kind === 'dir' ? t('新建目录') : t('新建文件.md'), taken)
        const rel = dirRel + '/' + name
        const done = kind === 'dir' ? await mkdirUserPath(rel) : await writeUserText(rel, '')
        if (!done) {
          onToast(t('未能创建（那里已经有同名文件或目录）'))
          return
        }
        notifyWsChanged()
        setRenamingWs(rel)
      })()
    },
    rename: (fromRel: string, toRel: string) => {
      void (async () => {
        if (!wsNameOk(localFileNameOf(toRel))) {
          onToast(t('名字不合法：不能是空的、「.」「..」或带斜杠'))
          return
        }
        if (!(await moveUserPath(fromRel, toRel))) {
          onToast(t('未能改名（那里已经有同名文件或目录）'))
          return
        }
        notifyWsChanged()
      })()
    },
    /** Drag move / copy (Ctrl): drop onto a directory row to move (copy) the file or whole directory over.
            Collisions are auto-avoided (the 'new file 2.md' habit); a directory cannot be moved into itself. */
    transfer: (fromRel: string, toDirRel: string, copy: boolean) => {
      if (fromRel === toDirRel || toDirRel.startsWith(fromRel + '/')) {
        onToast(t('不能把目录移进它自己里面'))
        return
      }
      void (async () => {
        const name = localFileNameOf(fromRel)
        const taken = new Set((await listUserDir(toDirRel)).map((e) => e.name))
        const toRel = toDirRel + '/' + wsAllocateName(name, taken)
        const done = copy ? await copyUserPath(fromRel, toRel) : await moveUserPath(fromRel, toRel)
        if (!done) {
          onToast(t(copy ? '复制失败' : '移动失败'))
          return
        }
        notifyWsChanged()
        onToast(copy ? t('已复制到 {0}', toDirRel.split('/').pop() ?? '') : t('已移动到 {0}', toDirRel.split('/').pop() ?? ''))
      })()
    },
  }

  /**
   * New project: open a **project directory** under the target's workspace directory (really
   * persisted), and immediately enter in-place rename.
   *
   * A 'project' is one layer of directory in the workspace (original requirement: 'a new project
   * adds a project directory in the workspace dir … projects are mounted under the target node') —
   * those directory rows shown after expanding the target node in the explorer are it; files in a
   * project are **internal files** (tab kind ws, opening carries the target's tab group).
   *
   * Same habit as wsActions.create('dir'): first land a real name avoiding collisions ('new
   * project'), then let the user rename (the name is the on-disk directory name; the renamed entry
   * is a real directory).
   */
  const newProject = useCallback(
    (nodeId: string) => {
      const base = wsRelOf(getLatest(), nodeId)
      if (!base) {
        onToast(t('这个节点还没有工作区目录'))
        return
      }
      void (async () => {
        const taken = new Set((await listUserDir(base)).map((e) => e.name))
        const name = wsAllocateName(t('新建项目'), taken)
        const rel = base + '/' + name
        if (!(await mkdirUserPath(rel))) {
          onToast(t('未能创建项目（那里已经有同名目录）'))
          return
        }
        notifyWsChanged()
        setRenamingWs(rel)
      })()
    },
    [getLatest, onToast],
  )

  /** Total node count under one target (or its root node id) — used by the delete-target confirmation. */
  const goalSubtreeSize = useCallback(
    (rootOrGoalId: string): number => {
      const s = getLatest()
      const goal = s.goals.find((g) => g.id === rootOrGoalId || g.rootNodeId === rootOrGoalId)
      return goal ? goalSubtreeIds(s, goal.id).size : 1
    },
    [getLatest],
  )

  return { revealWsFile, openWsFile, renamingWs, wsActions, newProject, goalSubtreeSize }
}
