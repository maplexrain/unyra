/**
 * This file owns the sidebar rows unrelated to the knowledge tree and context menus: local
 * file row (LocalRow), favorites area (FavoriteSection / FavRow / context menu), focus-report
 * area, and the **recently opened row** (RecentRow). Collapsible folder parts (Section /
 * FolderRow / Collapse / Indent) live in explorer/Folder, and tab-locate broadcast in
 * explorer/reveal — this file only renders what each row shows and what a click does.
 *
 * The 'recently opened' **section** (RecentSection) is no longer here (user decision): the
 * whole section moved to the empty document tab (see EmptyDoc in workspace/chrome). RecentRow
 * stays in this file for it to reuse — the row's icon, label, and relative time are shared in
 * four places, so no second copy is kept.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink, Folder, FolderInput, FolderMinus, FolderPlus, MonitorPlay, Pencil, X } from 'lucide-react'
import type { FavoriteItem, FavoriteRef, LocalFile, VideoResource } from '../../../learn/types'
import { chipPayloadOfFavorite, favoriteKey } from '../../../learn/favorites'
import { useClampToViewport, useDismissOn } from '../../../lib/useDismiss'
import type { RecentOpen } from '../../../learn/recents'
import { relativeTime } from '../../../lib/time'
import { STATUS_META } from '../mastery'
import StatusBranch from '../StatusBranch'
import { DocTypeIcon, WebTabTypeIcon } from '../docTypes'
import { FileTypeIcon } from './FileTypeIcon'
import { chipJson } from '../../../lib/chipSyntax'
import { t } from '../../../i18n'
import { Collapse, FolderRow, Indent, Section, SectionAction } from './Folder'
import { subscribeReveal } from './reveal'

/**
 * Recently opened row: status dot (node, same style as the node tree) / file icon, title, what
 * it lives in, and relative time. The full path goes in title — 'which notes.md did I open'
 * matters here too. The current consumer is the 'recently opened' list on the empty tab (see
 * EmptyDoc in workspace/chrome).
 */
export function RecentRow({
  item,
  now,
  onOpen,
  onRemove,
}: {
  item: RecentOpen
  now: number
  onOpen: () => void
  /** Remove from 'recently opened'; deletes only this record, not the node or on-disk file */
  onRemove?: () => void
}) {
  return (
    <div className="group flex items-center gap-1 rounded-md pl-1.5 pr-1 transition hover:bg-line/40">
      <button
        type="button"
        data-recent-open=""
        onClick={onOpen}
        title={item.tip}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 py-1 text-left focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-seal/40"
      >
        {item.kind === 'node' ? (
          <span className="flex h-4 w-4 shrink-0 items-center justify-center">
            <StatusBranch size={11} className={STATUS_META[item.status ?? 'learning'].mark} />
          </span>
        ) : (
          /* Recently opened local files: same icon scheme as the tab bar and workspace file rows (type recognized by extension) */
          <FileTypeIcon name={item.title} />
        )}
        {/*
          Title and 'where it lives' are truncated together on one line: the title comes first, and the
          hint is dropped first when space runs out. Splitting into two columns would leave both at half
          width, and the most important thing on this row is always 'what this is' — same-name items like
          `derivative` are told apart by the faint hint; the full path lives in title.
        */}
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">
          {item.title}
          {item.hint && <span className="text-[11px] text-ink-faint"> · {item.hint}</span>}
        </span>
        <span className="shrink-0 text-[10.5px] text-ink-faint">{relativeTime(item.at, now)}</span>
      </button>
      {onRemove && (
        <button
          type="button"
          data-recent-remove=""
          aria-label={t('Remove from recently opened')}
          title={t('Remove from recently opened')}
          onClick={onRemove}
          className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-faint opacity-50 transition hover:bg-line/70 hover:text-ink group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-seal/40"
        >
          <X size={11} />
        </button>
      )}
    </div>
  )
}

/** A full-row item in the group (used by the context menu) */
const MENU_ROW =
  'flex w-full items-center gap-2 rounded-md py-1.5 pl-2 pr-2.5 text-left text-[12px] text-ink transition hover:bg-line/60 disabled:opacity-40 disabled:hover:bg-transparent'

/** Extra identity carried when a favorite row is dragged out as a reference (drop-into-group classification recognizes only this; see FavRow's onDragStart) */
const FAV_KEY_MIME = 'application/x-moji-fav'

/**
 * Favorites: the bookmark collection for docs and web pages (see learn/favorites).
 *
 * Favorites come in from elsewhere: the tab context menu, the web address-bar star. This area
 * owns **viewing, opening, and organizing** — click a row to open it; all organizing actions live
 * in the **context menu** (move to group / rename / delete). Buttons are not placed on the row:
 * a hover-sprung row of buttons would reflow the flex-1 title, reading as a flicker.
 *
 * **Group folders**: group names are registered in store.favGroups (the 'new group' button
 * creates exactly that), and members carry their own group name (FavoriteItem.group). Favorite
 * rows can be **dragged**: onto the doc area to open a tab, into the chat input to become a
 * reference chip, or onto a group row to file it quickly. Group rows and tree directory rows are
 * the same row kind (FolderRow); member indentation and expand animation are shared too.
 */
export function FavoriteSection({
  items,
  groups,
  open,
  onToggle,
  titleOf,
  onOpen,
  onRemove,
  onSetGroup,
  onRenameGroup,
  onRemoveGroup,
  onRenameTitle,
  onCreateGroup,
}: {
  items: FavoriteItem[]
  /** Group registry (store.favGroups): empty groups live here too */
  groups: string[]
  open: boolean
  onToggle: () => void
  titleOf: (ref: FavoriteRef) => string
  onOpen: (ref: FavoriteRef) => void
  onRemove: (ref: FavoriteRef) => void
  /** Move a favorite into a group (null = back to top level); register the group name if it is not in the registry yet */
  onSetGroup: (ref: FavoriteRef, group: string | null) => void
  /** Rename a group: registry and members update together */
  onRenameGroup: (from: string, to: string) => void
  /** Delete a group: members return to the top level */
  onRemoveGroup: (group: string) => void
  /** Rename a web favorite's display name (the page title saved at favorite time) */
  onRenameTitle: (ref: FavoriteRef, title: string) => void
  /** New group (appended to the registry; same name stays put) */
  onCreateGroup: (name: string) => void
}) {
  if (!items.length && !groups.length) return null
  return (
    <Section
      title={t('Favorites')}
      count={items.length}
      open={open}
      onToggle={onToggle}
      action={
        <SectionAction title={t('New group')} onClick={() => onCreateGroupClick()}>
          <FolderPlus size={13} />
        </SectionAction>
      }
    >
      <FavoriteGroups
        items={items}
        groups={groups}
        titleOf={titleOf}
        onOpen={onOpen}
        onRemove={onRemove}
        onSetGroup={onSetGroup}
        onRenameGroup={onRenameGroup}
        onRemoveGroup={onRemoveGroup}
        onRenameTitle={onRenameTitle}
        onCreateGroup={onCreateGroup}
      />
    </Section>
  )

  /** The new-group entry sits on the title row, but the inline input's state lives in FavoriteGroups:
      a custom event passes the 'show the input' signal across (the two sides are separated by Section; props would not be worth it) */
  function onCreateGroupClick(): void {
    window.dispatchEvent(new CustomEvent('moji-fav-new-group'))
  }
}

/** Renders both top-level and grouped layers; state lives only in this block (group expand, rename, context menu, drag highlight) */
function FavoriteGroups({
  items,
  groups,
  titleOf,
  onOpen,
  onRemove,
  onSetGroup,
  onRenameGroup,
  onRemoveGroup,
  onRenameTitle,
  onCreateGroup,
}: {
  items: FavoriteItem[]
  groups: string[]
  titleOf: (ref: FavoriteRef) => string
  onOpen: (ref: FavoriteRef) => void
  onRemove: (ref: FavoriteRef) => void
  onSetGroup: (ref: FavoriteRef, group: string | null) => void
  onRenameGroup: (from: string, to: string) => void
  onRemoveGroup: (group: string) => void
  onRenameTitle: (ref: FavoriteRef, title: string) => void
  onCreateGroup: (name: string) => void
}) {
  /** Collapsed groups (all expanded by default: the point of a folder is to show its contents at a glance) */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  /** Context menu: targets a favorite (key) or a group (name) */
  const [menu, setMenu] = useState<
    { kind: 'fav'; key: string; x: number; y: number } | { kind: 'group'; name: string; x: number; y: number } | null
  >(null)
  /** Group / web favorite currently being renamed (inline input, triggered by the menu's 'rename') */
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null)
  const [renamingKey, setRenamingKey] = useState<string | null>(null)
  /** Whether the 'new group' inline input is open (entry on the title row, opened via the moji-fav-new-group event) */
  const [creating, setCreating] = useState(false)
  /** Group row the dragged favorite hovers over (the highlighted row) */
  const [dropGroup, setDropGroup] = useState<string | null>(null)

  // The 'new group' button lives on the Section title row (in FavoriteSection); it opens the input via an event
  useEffect(() => {
    const open = (): void => setCreating(true)
    window.addEventListener('moji-fav-new-group', open)
    return () => window.removeEventListener('moji-fav-new-group', open)
  }, [])

  // Tab navigation must land on a favorite inside a group: collapsed groups are broadcast open here (open only, never collapse)
  useEffect(
    () =>
      subscribeReveal((req) => {
        const group = req.favGroup
        if (!group) return
        setCollapsed((prev) => {
          if (!prev.has(group)) return prev
          const next = new Set(prev)
          next.delete(group)
          return next
        })
      }),
    [],
  )

  // Top-level (ungrouped) and per-group: registered groups first (including empty ones), then
  // stray groups carried by members; members keep their favorite order
  const { top, groupsAll } = useMemo(() => {
    const top: FavoriteItem[] = []
    const byGroup = new Map<string, FavoriteItem[]>()
    for (const f of items) {
      if (!f.group) {
        top.push(f)
        continue
      }
      let list = byGroup.get(f.group)
      if (!list) {
        list = []
        byGroup.set(f.group, list)
      }
      list.push(f)
    }
    const order: string[] = []
    for (const name of groups) if (byGroup.has(name) || !order.includes(name)) order.push(name)
    for (const name of byGroup.keys()) if (!order.includes(name)) order.push(name)
    return {
      top,
      groupsAll: order.map((name) => ({ name, items: byGroup.get(name) ?? [] })),
    }
  }, [items, groups])

  const toggleGroup = (name: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })

  /** Favorite row context menu (open / move to group / rename / delete all live here) */
  const openFavMenu = (f: FavoriteItem) => (x: number, y: number) =>
    setMenu({ kind: 'fav', key: favoriteKey(f), x, y })

  const menuFav = menu?.kind === 'fav' ? (items.find((f) => favoriteKey(f) === menu.key) ?? null) : null

  /** Drop a favorite onto a group row: file it by the favorite identity carried during the drag */
  const onGroupDrop = (group: string) => (e: React.DragEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setDropGroup(null)
    const key = e.dataTransfer.getData(FAV_KEY_MIME)
    if (!key) return
    const item = items.find((f) => favoriteKey(f) === key)
    if (item && item.group !== group) onSetGroup(item, group)
  }

  /** Hover highlight for drop-into-group: only drags carrying the favorite identity count; other drags (tabs, files) are ignored */
  const onGroupDragOver = (group: string) => (e: React.DragEvent) => {
    if (!e.dataTransfer.types.includes(FAV_KEY_MIME)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'move'
    setDropGroup(group)
  }

  const favRow = (f: FavoriteItem) => (
    <FavRow
      key={favoriteKey(f)}
      item={f}
      title={titleOf(f)}
      renaming={renamingKey === favoriteKey(f)}
      onRenameCommit={(name) => {
        setRenamingKey(null)
        if (name.trim()) onRenameTitle(f, name)
      }}
      onRenameCancel={() => setRenamingKey(null)}
      onOpen={() => onOpen(f)}
      onMenu={openFavMenu(f)}
    />
  )

  return (
    <div className="px-2" onDragLeave={() => setDropGroup(null)}>
      {creating && (
        <InlineName
          initial=""
          placeholder={t('New group name, Enter to confirm')}
          onCommit={(name) => {
            setCreating(false)
            if (name.trim()) onCreateGroup(name)
          }}
          onCancel={() => setCreating(false)}
        />
      )}
      {top.map((f) => favRow(f))}
      {groupsAll.map((g) => (
        <div key={g.name}>
          {renamingGroup === g.name ? (
            <InlineName
              initial={g.name}
              placeholder={t('Group name, Enter to confirm')}
              onCommit={(name) => {
                setRenamingGroup(null)
                if (name.trim() && name.trim() !== g.name) onRenameGroup(g.name, name)
              }}
              onCancel={() => setRenamingGroup(null)}
            />
          ) : (
            /*
              The three drop-handlers (drag-over lights up, leave extinguishes, drop files it) hang on the
              wrapping row's layer; the highlight (dropActive) draws on the row itself — rows are rounded, so
              the ring must be rounded too.
            */
            <div
              onDragOver={onGroupDragOver(g.name)}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropGroup(null)
              }}
              onDrop={onGroupDrop(g.name)}
            >
              <FolderRow
                label={g.name}
                open={!collapsed.has(g.name)}
                count={g.items.length}
                dropActive={dropGroup === g.name}
                onClick={() => toggleGroup(g.name)}
                onMenu={(x, y) => setMenu({ kind: 'group', name: g.name, x, y })}
              />
            </div>
          )}
          {/* Members share one indent and one left border with same-level tree rows; expand/collapse animation is in sync */}
          <Collapse open={!collapsed.has(g.name)}>
            <Indent>{g.items.map((f) => favRow(f))}</Indent>
          </Collapse>
        </div>
      ))}

      {menu?.kind === 'fav' && menuFav && (
        <FavMenu
          menu={menu}
          item={menuFav}
          groupNames={groupsAll.map((g) => g.name)}
          onOpen={() => {
            onOpen(menuFav)
            setMenu(null)
          }}
          onSetGroup={(group) => {
            onSetGroup(menuFav, group)
            setMenu(null)
          }}
          onRename={() => {
            setRenamingKey(menu.key)
            setMenu(null)
          }}
          onRemove={() => {
            onRemove(menuFav)
            setMenu(null)
          }}
          onClose={() => setMenu(null)}
        />
      )}
      {menu?.kind === 'group' && (
        <GroupMenu
          menu={menu}
          onRename={() => {
            setRenamingGroup(menu.name)
            setMenu(null)
          }}
          onRemove={() => {
            onRemoveGroup(menu.name)
            setMenu(null)
          }}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  )
}

/**
 * One favorite row: type icon + title, **no buttons on the row** — open by click, organize via
 * the context menu, drag out as a reference. Full URL / path lives in title for hover confirmation.
 */
function FavRow({
  item,
  title,
  renaming,
  onRenameCommit,
  onRenameCancel,
  onOpen,
  onMenu,
}: {
  item: FavoriteItem
  title: string
  /** Renaming inline: the whole row yields to the input */
  renaming?: boolean
  onRenameCommit: (name: string) => void
  onRenameCancel: () => void
  onOpen: () => void
  onMenu: (x: number, y: number) => void
}) {
  if (renaming) {
    return (
      <InlineName
        initial={item.kind === 'web' ? (item.title ?? title) : title}
        placeholder={t('Favorite name, Enter to confirm')}
        onCommit={onRenameCommit}
        onCancel={onRenameCancel}
      />
    )
  }
  const payload = chipPayloadOfFavorite(item)
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(e.clientX, e.clientY)
      }}
      title={item.kind === 'web' ? item.url : item.kind === 'local' ? item.path : title}
      draggable={!!payload}
      onDragStart={(e) => {
        if (!payload) return
        // Both are carried: CHIP_MIME for the doc area / input (open tab / become reference),
        // FAV_KEY_MIME for group rows (they need to know which favorite is being filed)
        e.dataTransfer.setData('application/x-moji-chip', chipJson(payload))
        e.dataTransfer.setData(FAV_KEY_MIME, favoriteKey(item))
        e.dataTransfer.effectAllowed = 'copyMove'
      }}
      data-reveal={'row:fav:' + favoriteKey(item)}
      className="flex cursor-pointer items-center gap-1.5 rounded-md py-1 pl-1.5 pr-1.5 transition hover:bg-line/40"
    >
      {/* Web rows show the **site icon** (favicon saved at favorite time, same component as the tab
          bar; falls back to a globe when none was saved); other kinds use the type icon — the same
          thing looks the same in the tab bar and the favorites list. */}
      {item.kind === 'web' ? (
        <span className="flex h-4 w-4 shrink-0 items-center justify-center">
          <WebTabTypeIcon favicon={item.icon} size={13} />
        </span>
      ) : (
        <DocTypeIcon kind={item.kind} size={13} />
      )}
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{title}</span>
    </div>
  )
}

/** Inline rename input (shared by favorite rows / group rows; Enter commits, Esc cancels, blur commits) */
function InlineName({
  initial,
  placeholder,
  onCommit,
  onCancel,
}: {
  initial: string
  placeholder: string
  onCommit: (name: string) => void
  onCancel: () => void
}) {
  return (
    <div className="py-0.5 pl-1.5">
      <input
        autoFocus
        defaultValue={initial}
        placeholder={placeholder}
        spellCheck={false}
        onKeyDown={(e) => {
          if (e.key === 'Enter') onCommit(e.currentTarget.value)
          else if (e.key === 'Escape') onCancel()
        }}
        onBlur={(e) => onCommit(e.currentTarget.value)}
        onFocus={(e) => e.target.select()}
        className="h-6 w-full rounded border border-seal/50 bg-card px-1.5 text-[12.5px] text-ink outline-none"
      />
    </div>
  )
}

/**
 * Favorite context menu: open / move to group (existing groups listed + new group) / rename /
 * delete. Layout shares the same skeleton as the explorer row menu (one icon column + left-aligned label).
 */
function FavMenu({
  menu,
  item,
  groupNames,
  onOpen,
  onSetGroup,
  onRename,
  onRemove,
  onClose,
}: {
  menu: { x: number; y: number }
  item: FavoriteItem
  groupNames: string[]
  onOpen: () => void
  onSetGroup: (group: string | null) => void
  onRename: () => void
  onRemove: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [picking, setPicking] = useState(false)
  const [creating, setCreating] = useState(false)
  useDismissOn({ onClose })
  useClampToViewport(ref, menu)
  return createPortal(
    <div
      ref={ref}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      className="moji-in-soft fixed z-[9999] min-w-[190px] max-w-[240px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
    >
      {picking || creating ? (
        creating ? (
          <InlineName
            initial=""
            placeholder={t('New group name, Enter to confirm')}
            onCommit={(name) => {
              if (name.trim()) onSetGroup(name)
              else onClose()
            }}
            onCancel={onClose}
          />
        ) : (
          <>
            {item.group && (
              <button type="button" role="menuitem" onClick={() => onSetGroup(null)} className={MENU_ROW}>
                <span className="flex w-[14px] shrink-0 items-center justify-center">
                  <FolderMinus size={13} className="text-ink-soft" />
                </span>
                {t('Remove from group')}
              </button>
            )}
            {groupNames
              .filter((name) => name !== item.group)
              .map((name) => (
                <button key={name} type="button" role="menuitem" onClick={() => onSetGroup(name)} className={MENU_ROW}>
                  <span className="flex w-[14px] shrink-0 items-center justify-center">
                    <Folder size={13} className="text-ink-soft" />
                  </span>
                  <span className="min-w-0 flex-1 truncate">{name}</span>
                </button>
              ))}
            <span aria-hidden="true" className="my-1 block h-px bg-line" />
            <button type="button" role="menuitem" onClick={() => setCreating(true)} className={MENU_ROW}>
              <span className="flex w-[14px] shrink-0 items-center justify-center">
                <FolderInput size={13} className="text-ink-soft" />
              </span>
              {t('New group…')}
            </button>
          </>
        )
      ) : (
        <>
          <button type="button" role="menuitem" onClick={onOpen} className={MENU_ROW}>
            <span className="flex w-[14px] shrink-0 items-center justify-center">
              <ExternalLink size={13} className="text-ink-soft" />
            </span>
            {t('Open')}
          </button>
          <button type="button" role="menuitem" onClick={() => setPicking(true)} className={MENU_ROW}>
            <span className="flex w-[14px] shrink-0 items-center justify-center">
              <FolderInput size={13} className="text-ink-soft" />
            </span>
            <span className="min-w-0 flex-1 truncate">
              {t('Move to group')}
              {item.group && <span className="text-ink-faint">（{t('Currently in: {0}', item.group)}）</span>}
            </span>
          </button>
          {item.kind === 'web' && (
            <button type="button" role="menuitem" onClick={onRename} className={MENU_ROW}>
              <span className="flex w-[14px] shrink-0 items-center justify-center">
                <Pencil size={13} className="text-ink-soft" />
              </span>
              {t('Rename')}
            </button>
          )}
          <span aria-hidden="true" className="my-1 block h-px bg-line" />
          <button
            type="button"
            role="menuitem"
            onClick={onRemove}
            className={MENU_ROW + ' text-seal-deep hover:bg-seal/10'}
          >
            <span className="flex w-[14px] shrink-0 items-center justify-center">
              <X size={13} />
            </span>
            {t('Remove from favorites')}
          </button>
        </>
      )}
    </div>,
    document.body
  )
}

/** Group row context menu: rename / delete (members return to the top level) */
function GroupMenu({
  menu,
  onRename,
  onRemove,
  onClose,
}: {
  menu: { x: number; y: number }
  onRename: () => void
  onRemove: () => void
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  useDismissOn({ onClose })
  useClampToViewport(ref, menu)
  return createPortal(
    <div
      ref={ref}
      role="menu"
      onMouseDown={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      className="moji-in-soft fixed z-[9999] min-w-[190px] max-w-[240px] rounded-lg border border-line-strong bg-card p-1 shadow-[0_12px_36px_rgba(31,27,23,0.24)]"
    >
      <button type="button" role="menuitem" onClick={onRename} className={MENU_ROW}>
        <span className="flex w-[14px] shrink-0 items-center justify-center">
          <Pencil size={13} className="text-ink-soft" />
        </span>
        {t('Rename group')}
      </button>
      <button
        type="button"
        role="menuitem"
        title={t('Favorites return to the top level; the group itself is removed')}
        onClick={onRemove}
        className={MENU_ROW + ' text-seal-deep hover:bg-seal/10'}
      >
        <span className="flex w-[14px] shrink-0 items-center justify-center">
          <FolderMinus size={13} />
        </span>
        {t('Delete group')}
      </button>
    </div>,
    document.body
  )
}

/**
 * One row in the local file list.
 *
 * Shows the file name, not the full path (the path is too long; the sidebar is only 288px wide);
 * the full path lives in title, visible on hover — 'which notes.md did I actually open' is the
 * most important info on this row.
 */
export function LocalRow({
  file,
  onOpen,
  onMenu,
}: {
  file: LocalFile
  onOpen: () => void
  onMenu: (x: number, y: number) => void
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        onMenu(e.clientX, e.clientY)
      }}
      title={file.path}
      data-reveal={'row:local:' + file.path}
      // Drag out = a reference to an external file: drag onto the tab bar to open an l: tab, into the input to become a reference chip
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData('application/x-moji-chip', chipJson({ type: 'local', path: file.path, title: file.name }))
        e.dataTransfer.effectAllowed = 'copy'
      }}
      className="flex cursor-pointer items-center gap-1.5 rounded-md py-1 pl-1.5 pr-1.5 transition hover:bg-line/40"
    >
      <FileTypeIcon name={file.name} />
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{file.name}</span>
    </div>
  )
}

/**
 * One row in the 'video' section: a bound video resource.
 *
 * Clicking opens its bound tab directly (tabs are reused by video.id; clicking again does not
 * open a second one). Deletion is **two-step**: the row switches to 'delete / cancel' inline first,
 * so a slip does not delete the resource — it stores the plugin and the data entered at creation,
 * and would have to be filled in again after deletion.
 */
export function VideoRow({
  video,
  onOpen,
  onDelete,
}: {
  video: VideoResource
  onOpen: () => void
  onDelete: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  return (
    <div className="group flex items-center gap-1.5 rounded-md py-1 pl-1.5 pr-1 transition hover:bg-line/40">
      <button
        type="button"
        onClick={() => {
          setConfirming(false)
          onOpen()
        }}
        title={video.input}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
      >
        <MonitorPlay size={12} className="shrink-0 text-seal/80" />
        <span className="min-w-0 flex-1 truncate text-[12.5px] text-ink">{video.title}</span>
        {video.pluginName && <span className="shrink-0 text-[10.5px] text-ink-faint">{video.pluginName}</span>}
      </button>
      {confirming ? (
        <span className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onDelete}
            className="rounded px-1 py-0.5 text-[10.5px] font-medium text-seal-deep transition hover:bg-seal/10"
          >
            {t('Delete')}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="rounded px-1 py-0.5 text-[10.5px] text-ink-faint transition hover:bg-line/60"
          >
            {t('Cancel')}
          </button>
        </span>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          title={t('Delete video')}
          className="shrink-0 rounded p-0.5 text-ink-faint opacity-0 transition group-hover:opacity-100 hover:text-ink"
        >
          <X size={12} />
        </button>
      )}
    </div>
  )
}
