/**
 * Floating panel in the top-right: two columns (learning / learned) plus manual add.
 * The component touches no globals outside unyra; every action goes through ./actions
 * (same pipeline as the selection and marker buttons).
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { ensureLoaded, snapshot, subscribe, type WordEntry } from './store'
import { addManual, deleteEntry, editMeaning, speakTerm, toggleEntryLearned } from './actions'

const C = {
  ink: 'var(--color-ink)',
  soft: 'var(--color-ink-soft)',
  faint: 'var(--color-ink-faint)',
  line: 'var(--color-line)',
  card: 'var(--color-card)',
  accent: 'var(--color-accent, #A23A24)',
}

function IconButton({
  title,
  onClick,
  children,
}: {
  title: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      style={{
        border: '1px solid ' + C.line,
        background: 'transparent',
        color: C.soft,
        borderRadius: 6,
        width: 24,
        height: 22,
        fontSize: 12,
        lineHeight: '20px',
        cursor: 'pointer',
      }}
    >
      {children}
    </button>
  )
}

function Row({ entry, looking }: { entry: WordEntry; looking: boolean }) {
  return (
    <li
      data-word-id={entry.id}
      style={{ borderTop: '1px solid ' + C.line, padding: '8px 12px', display: 'flex', gap: 8, alignItems: 'flex-start' }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
          <span style={{ fontWeight: 600, color: C.ink }}>{entry.term}</span>
          {entry.phonetic ? <span style={{ fontSize: 11, color: C.faint }}>{entry.phonetic}</span> : null}
          {entry.learned ? <span style={{ fontSize: 10, color: C.accent }}>已学</span> : null}
        </div>
        <div
          style={{
            fontSize: 12,
            color: entry.meaning ? C.soft : C.faint,
            marginTop: 2,
            whiteSpace: 'pre-wrap',
            overflow: 'hidden',
            display: '-webkit-box',
            WebkitLineClamp: 3,
            WebkitBoxOrient: 'vertical',
          }}
        >
          {looking ? '正在查中文释义…' : entry.meaning || '（暂未查到中文释义，可点「释义」补）'}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
        <IconButton title="朗读" onClick={() => void speakTerm(entry.term)}>
          ▶
        </IconButton>
        <IconButton title={entry.learned ? '标为未学' : '标为已学'} onClick={() => toggleEntryLearned(entry.id)}>
          {entry.learned ? '↺' : '✓'}
        </IconButton>
        <IconButton title="释义" onClick={() => void editMeaning(entry.id)}>
          ✎
        </IconButton>
        <IconButton title="删除" onClick={() => void deleteEntry(entry.id)}>
          ✕
        </IconButton>
      </div>
    </li>
  )
}

export default function WordbookPanel({ onClose }: { onClose?: () => void }) {
  const st = useSyncExternalStore(subscribe, snapshot, snapshot)
  const [tab, setTab] = useState<'learning' | 'learned'>('learning')
  const [draft, setDraft] = useState('')

  useEffect(() => {
    void ensureLoaded()
  }, [])

  const lists = useMemo(() => {
    const learning: WordEntry[] = []
    const learned: WordEntry[] = []
    for (const w of st.words) (w.learned ? learned : learning).push(w)
    return { learning, learned }
  }, [st.words])
  const list = tab === 'learning' ? lists.learning : lists.learned
  const looking = new Set(st.looking)

  const tabBtn = (key: 'learning' | 'learned', label: string): ReactNode => {
    const on = tab === key
    return (
      <button
        type="button"
        onClick={() => setTab(key)}
        style={{
          flex: 1,
          border: 'none',
          background: 'transparent',
          borderBottom: '2px solid ' + (on ? C.accent : 'transparent'),
          color: on ? C.ink : C.soft,
          fontWeight: on ? 600 : 400,
          fontSize: 13,
          padding: '8px 0',
          cursor: 'pointer',
        }}
      >
        {label}
      </button>
    )
  }

  return (
    <div data-wordbook-panel="" style={{ background: C.card, color: C.ink, font: '13px/1.5 system-ui, sans-serif' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px 8px' }}>
        <strong style={{ fontSize: 14 }}>单词本</strong>
        <span style={{ fontSize: 11, color: C.faint }}>
          未学 {lists.learning.length} · 已学 {lists.learned.length}
        </span>
        <div style={{ flex: 1 }} />
        {onClose ? (
          <button
            type="button"
            title="收起"
            aria-label="收起"
            onClick={onClose}
            style={{ border: 'none', background: 'transparent', color: C.soft, cursor: 'pointer', fontSize: 14 }}
          >
            ✕
          </button>
        ) : null}
      </div>

      <div style={{ display: 'flex', borderBottom: '1px solid ' + C.line }}>
        {tabBtn('learning', `未学习 ${lists.learning.length}`)}
        {tabBtn('learned', `已学习 ${lists.learned.length}`)}
      </div>

      <ul style={{ listStyle: 'none', margin: 0, padding: 0, maxHeight: 'min(52vh, 380px)', overflowY: 'auto' }}>
        {list.length ? (
          list.map((w) => <Row key={w.id} entry={w} looking={looking.has(w.id)} />)
        ) : (
          <li style={{ padding: '26px 12px', textAlign: 'center', color: C.faint, fontSize: 12 }}>
            {tab === 'learning' ? '还没有未学习的词。在网页里划一个词，选「加入单词本」。' : '还没有已学完的词。'}
          </li>
        )}
      </ul>

      <form
        onSubmit={(e) => {
          e.preventDefault()
          const term = draft.trim()
          if (!term) return
          setDraft('')
          void addManual(term)
        }}
        style={{ display: 'flex', gap: 6, borderTop: '1px solid ' + C.line, padding: 8 }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="手动加一个词…"
          style={{
            flex: 1,
            minWidth: 0,
            border: '1px solid ' + C.line,
            background: 'transparent',
            color: C.ink,
            borderRadius: 6,
            padding: '5px 8px',
            fontSize: 12,
            outline: 'none',
          }}
        />
        <button
          type="submit"
          style={{
            border: '1px solid ' + C.line,
            background: 'transparent',
            color: C.ink,
            borderRadius: 6,
            padding: '4px 10px',
            fontSize: 12,
            cursor: 'pointer',
          }}
        >
          添加
        </button>
      </form>
    </div>
  )
}
