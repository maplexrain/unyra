/**
 * The project card face: a path row (type badge + path + expand button) plus a lazy-loaded
 * directory tree.
 *
 * Tree state (expanded / loaded data) lives in the component itself, not in derivation — height
 * stacks inside the host's height wrapper. The tree container is a WheelStop: the content scrolls
 * itself, and wheel events must not bubble to the canvas camera.
 */

import type { Dispatch, SetStateAction } from 'react'
import { ChevronDown, ChevronRight, ExternalLink, Folder, FolderOpen, Lock } from 'lucide-react'
import { FileTypeIcon } from '../../FileTypeIcon'
import { t } from '../../../../i18n'
import type { MenuState } from '../canvasTypes'
import { clientToLocal } from '../canvasCoords'
import { WheelStop } from '../CanvasCardRows'
import {
  PROJ_PATH_ROW,
  PROJ_TREE_MAX_ROWS,
  PROJ_TREE_ROW,
  type ProjDirState,
  type ProjRow,
} from '../canvasProjectTrees'
import type { CardView } from '../structureView'

export interface ProjectBodyProps {
  card: CardView
  projExpanded: Record<string, Set<string>>
  projTrees: Record<string, Record<string, ProjDirState>>
  projTreeRows: (uuid: string) => ProjRow[]
  toggleProjRoot: (uuid: string) => void
  toggleProjDir: (uuid: string, dirPath: string) => void
  onOpenProjectFile?: (absPath: string) => void
  setMenu: Dispatch<SetStateAction<MenuState | null>>
  setMenuText: Dispatch<SetStateAction<string>>
}

export function ProjectBody({
  card,
  projExpanded,
  projTrees,
  projTreeRows,
  toggleProjRoot,
  toggleProjDir,
  onOpenProjectFile,
  setMenu,
  setMenuText,
}: ProjectBodyProps) {
  /** The path row is absolute inside the canvas container: coordinates must be converted to inner-container coordinates (see canvasCoords). */
  const openPathForm = (e: React.MouseEvent<HTMLButtonElement>, current: string) => {
    const r = e.currentTarget.getBoundingClientRect()
    const root = e.currentTarget.closest<HTMLElement>('[data-structure-canvas]')
    const at = root ? clientToLocal(root, r.right, r.bottom + 6) : { x: r.right, y: r.bottom + 6 }
    setMenuText(current)
    setMenu({
      x: at.x,
      y: at.y,
      w: root?.clientWidth,
      h: root?.clientHeight,
      uuid: card.uuid,
      mode: 'projectPath',
    })
  }

  if (!card.project?.path) {
    return (
      <div className="flex min-h-0 flex-1 flex-col pb-2">
        <div className="flex items-center justify-between gap-2 px-3 pb-2">
          <span className="min-w-0 flex-1 truncate text-[11px] text-ink-faint">{card.subtitle}</span>
          <button
            type="button"
            title={t('Declare this path (@files/… / @goal/…, or absolute path)')}
            className="topo-btn shrink-0"
            onClick={(e) => openPathForm(e, '')}
          >
            {t('Set path')}
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col pb-2">
      <div className="flex items-center gap-1.5 px-3" style={{ height: PROJ_PATH_ROW }}>
        <button
          type="button"
          title={t('Expand / collapse this directory')}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-teal-700 transition-colors hover:bg-teal-500/15 dark:text-teal-300"
          onClick={() => toggleProjRoot(card.uuid)}
        >
          {projExpanded[card.uuid]?.has('') ? (
            <ChevronDown size={13} className="shrink-0" />
          ) : (
            <ChevronRight size={13} className="shrink-0" />
          )}
        </button>
        <span
          className="shrink-0 rounded bg-teal-500/15 px-1 py-[1px] text-[9px] font-semibold text-teal-700 dark:text-teal-300"
          title={
            card.project.resolved
              ? t('Resolved real path') + '\n' + card.project.resolved
              : t('Path cannot be resolved (relative path leaves user directory or data root is not ready)')
          }
        >
          {card.project.pathKind === 'relative' ? t('Relative') : t('Absolute')}
        </span>
        <span
          className="min-w-0 flex-1 truncate text-[11px] text-ink-soft"
          title={card.project.resolved ? card.project.resolved : card.project.path}
        >
          {card.project.path}
        </span>
        {card.project.pathBound !== false && card.project.resolved && (
          <Lock
            size={10}
            className="shrink-0 text-ink-faint/50"
            aria-label={t('Path is bound: it can only be changed when invalid')}
          />
        )}
        {(card.project.pathBound === false || !card.project.resolved) && (
          <button
            type="button"
            title={t('Edit this declaration (path or kind)')}
            className="topo-btn shrink-0"
            onClick={(e) => openPathForm(e, card.project?.path ?? '')}
          >
            {t('Edit')}
          </button>
        )}
      </div>
      {projExpanded[card.uuid]?.has('') && (
        <WheelStop
          className="mx-2 overflow-y-auto rounded-md border border-line/70 bg-paper/40"
          style={{ maxHeight: PROJ_TREE_MAX_ROWS * PROJ_TREE_ROW }}
        >
          {(() => {
            const tree = projTrees[card.uuid]?.['']
            if (tree?.loading) return <div className="px-3 py-1.5 text-[11px] text-ink-faint">{t('Reading...')}</div>
            if (tree?.error)
              return (
                <div className="px-3 py-1.5 text-[11px] text-seal-deep" title={tree.error}>
                  {tree.error}
                </div>
              )
            const rows = projTreeRows(card.uuid)
            if (!rows.length) return <div className="px-3 py-1.5 text-[11px] text-ink-faint">{t('(empty directory)')}</div>
            return (
              <div className="flex flex-col py-0.5">
                {rows.map((row) => (
                  <button
                    key={row.path}
                    type="button"
                    title={row.isDirectory ? row.path : t('Open this file in a new tab')}
                    className={
                      'flex w-full cursor-pointer items-center gap-1 text-left text-[11px] transition-colors hover:bg-teal-500/10 ' +
                      (row.isDirectory ? 'text-ink' : 'text-ink-soft hover:text-seal')
                    }
                    style={{ height: PROJ_TREE_ROW, paddingLeft: 10 + row.depth * 12 }}
                    onClick={() => {
                      if (row.isDirectory) toggleProjDir(card.uuid, row.path)
                      else if (card.project?.resolved && onOpenProjectFile) {
                        onOpenProjectFile(card.project.resolved.replace(/[\\/]+$/, '') + '/' + row.path)
                      }
                    }}
                  >
                    {row.isDirectory ? (
                      projExpanded[card.uuid]?.has(row.path) ? (
                        <FolderOpen size={11} className="shrink-0 text-teal-600 dark:text-teal-400" />
                      ) : (
                        <Folder size={11} className="shrink-0 text-teal-600 dark:text-teal-400" />
                      )
                    ) : (
                      /* File rows also match the icon by extension (same set as explorer / tab bar), no longer a plain page icon for all */
                      <FileTypeIcon name={row.name} size={12} />
                    )}
                    <span className="min-w-0 flex-1 truncate">{row.name}</span>
                    {!row.isDirectory && <ExternalLink size={9} className="shrink-0 text-ink-faint/60" />}
                  </button>
                ))}
              </div>
            )
          })()}
        </WheelStop>
      )}
    </div>
  )
}
