import { useState, useMemo, Fragment } from 'react'
import { Search } from 'lucide-react'
import { VIM_CATEGORIES, VIM_COMMANDS_DATA, type VimCommandItem, type VimCategory } from './vimCheatSheetData'
import { t } from '../../../i18n'

/**
 * Vim learning and command reference — **one dense cheat sheet**, not a pile of cards:
 * key | name and description | example, one entry per line, categories as thin section
 * headers, all square corners, no card borders. Space efficiency first: one line is one
 * command; scanning relies on layout, not decoration.
 */
export default function VimCheatSheetView() {
  const [selectedCat, setSelectedCat] = useState<VimCategory['id']>('all')
  const [searchQuery, setSearchQuery] = useState('')

  const filteredCommands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return VIM_COMMANDS_DATA.filter((cmd) => {
      if (selectedCat !== 'all' && cmd.category !== selectedCat) return false
      if (!q) return true
      return (
        cmd.name.toLowerCase().includes(q) ||
        cmd.desc.toLowerCase().includes(q) ||
        cmd.keys.some((k) => k.toLowerCase().includes(q)) ||
        (cmd.example && cmd.example.toLowerCase().includes(q)) ||
        (cmd.tag && cmd.tag.toLowerCase().includes(q))
      )
    })
  }, [selectedCat, searchQuery])

  /** Section by category (when a single category is selected there is one section; section headers are not repeated) */
  const sections = useMemo(() => {
    const order = VIM_CATEGORIES.filter((c) => c.id !== 'all').map((c) => c.id)
    const byCat = new Map<string, VimCommandItem[]>()
    for (const cmd of filteredCommands) {
      const list = byCat.get(cmd.category) ?? []
      list.push(cmd)
      byCat.set(cmd.category, list)
    }
    return order
      .filter((id) => byCat.has(id))
      .map((id) => ({ cat: id, items: byCat.get(id)! }))
  }, [filteredCommands])

  const showSectionHeads = selectedCat === 'all' && !searchQuery.trim()
  const catLabel = (id: string) => VIM_CATEGORIES.find((c) => c.id === id)?.label ?? id

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-card/10">
      {/* Search and category: one row of search box + one row of category text buttons, all square corners */}
      <div className="flex flex-col gap-2 border-b border-line/70 px-6 py-3 bg-card/40">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[240px] max-w-[420px]">
            <Search size={14} className="absolute left-2 top-1/2 -translate-y-1/2 text-ink-faint" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('Search keys, commands, or descriptions (e.g. ci, agent, zz, replace, move)...')}
              className="w-full rounded-none border border-line bg-transparent py-1 pl-8 pr-3 text-[12.5px] text-ink placeholder:text-ink-faint outline-none transition focus:border-seal"
            />
          </div>
          <div className="text-[12px] text-ink-faint">
            {t('Indexed')} <strong className="font-mono text-ink-strong">{VIM_COMMANDS_DATA.length}</strong> {t('commands')}
            {searchQuery.trim() && (
              <>
                {' · '}
                {t('matches')} <strong className="font-mono text-seal">{filteredCommands.length}</strong> {t('items')}
              </>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {VIM_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              onClick={() => setSelectedCat(cat.id)}
              className={
                'rounded-none border-0 bg-transparent px-0 pb-0.5 text-[12px] transition cursor-pointer ' +
                (selectedCat === cat.id
                  ? 'font-semibold text-seal border-b border-seal'
                  : 'text-ink-soft border-b border-transparent hover:text-ink')
              }
            >
              {t(cat.label)}
            </button>
          ))}
        </div>
      </div>

      {/* Cheat sheet: one command per row */}
      <div className="flex-1 overflow-y-auto px-6 pb-6">
        {filteredCommands.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16 text-center">
            <p className="text-[13px] font-medium text-ink-soft">{t('No matching Vim commands')}</p>
            <button
              type="button"
              onClick={() => {
                setSearchQuery('')
                setSelectedCat('all')
              }}
              className="mt-3 rounded-none border border-line bg-transparent px-3 py-1 text-[12px] text-ink-soft hover:border-seal hover:text-ink cursor-pointer"
            >
              {t('Reset filters')}
            </button>
          </div>
        ) : (
          <div>
            {/* Table header: one thin divider line, enough to tell the columns apart */}
            <div className="flex items-baseline gap-4 border-b border-line py-1.5 text-[11px] text-ink-faint">
              <span className="w-44 shrink-0">{t('Keys')}</span>
              <span className="min-w-0 flex-1">{t('Name and description')}</span>
              <span className="hidden w-52 shrink-0 lg:block">{t('Example')}</span>
            </div>
            {sections.map(({ cat, items }) => (
              <Fragment key={cat}>
                {showSectionHeads && (
                  <div className="mt-3 mb-0.5 flex items-baseline gap-2 border-b border-line/40 pb-1">
                    <span className="text-[11.5px] font-semibold text-ink-strong">{t(catLabel(cat))}</span>
                    <span className="font-mono text-[10.5px] text-ink-faint">{items.length}</span>
                  </div>
                )}
                {items.map((cmd) => (
                  <CommandRow key={cmd.id} item={cmd} />
                ))}
              </Fragment>
            ))}

            {/* Combination pattern: a prose paragraph, no longer a card */}
            <div className="mt-6 border-t border-line pt-3 text-[12px] leading-relaxed text-ink-soft">
              <span className="font-semibold text-ink-strong">
                {t('Vim composition: Verb + Range + Object')}
              </span>
              {' — '}
              {t('Examples')} <Key>c</Key> {t('(change)')} + <Key>i</Key> {t('(inner)')} + <Key>w</Key> {t('(word)')} =
              {t('Change current word')}; {t('replace the last with')} <Key>&quot;</Key> {t('edits inside double quotes')}.
              {t('with dot repeat')} <Key>.</Key> {t('repeats the whole sequence at the next cursor position')}.
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

/** Inline key label: plain mono, no key cap */
function Key({ children }: { children: string }) {
  return (
    <code className="rounded-none border border-line bg-line/30 px-1 py-0.5 font-mono text-[11px] font-bold text-seal">
      {children}
    </code>
  )
}

/** A cheat-sheet row: keys | name & description | example. Thin divider + hover highlight, no box, no corners */
function CommandRow({ item }: { item: VimCommandItem }) {
  return (
    <div className="group flex items-baseline gap-4 border-b border-line/40 py-1.5 transition-colors hover:bg-line/30">
      <div className="flex w-44 shrink-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[12px] font-semibold text-seal">
        {item.keys.map((k, i) => (
          <span key={i}>{k}</span>
        ))}
      </div>
      <div className="min-w-0 flex-1 text-[12.5px] leading-relaxed">
        <span className="font-semibold text-ink-strong">{t(item.name)}</span>
        <span className="text-ink-soft">{item.desc ? ' — ' + t(item.desc) : ''}</span>
        {item.tag && (
          <span className="ml-2 shrink-0 font-mono text-[10px] text-ink-faint">{t(item.tag)}</span>
        )}
      </div>
      {item.example && (
        <div className="hidden w-52 shrink-0 truncate text-right font-mono text-[11px] text-ink-faint lg:block" title={t(item.example)}>
          {t(item.example)}
        </div>
      )}
    </div>
  )
}
