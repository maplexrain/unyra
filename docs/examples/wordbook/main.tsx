/**
 * Wordbook — a complete plugin development sample (unyra API v4).
 *
 * It uses only four generic capabilities, with no interface specialized for the wordbook itself:
 *   1. `page.selection` / event `page:selection`: learn which word the user selected on the page;
 *   2. `ui.surface.selectionAction`: puts "Add to wordbook" into the host's selection menu;
 *   3. `page.marks`: annotate entries back into the text, with a hover card carrying two buttons, "Read aloud" / "Mark as learned";
 *   4. `ui.surface.toolButton` + `ui.surface.panel({ trigger: 'hover' })`: a left-bar entry that
 *      pops the wordbook attached to the button on hover (same feel as the built-in annotation stats);
 *   5. Speech uses the system-built-in `speechSynthesis` (engine/system voice, free, no network round-trip).
 *
 * Data lives in storage.kv (the word list); definitions come from the free Youdao dictionary entry API (Chinese),
 * missing entries are left blank and the panel allows manual fill; prefetch starts on selection, so clicking "Add to wordbook" usually already has the result.
 */
import { commands, events, onDispose, page, ui } from 'unyra'
import WordbookPanel from './src/WordbookPanel'
import { addFromSelection, handleMarkAction, restorePageMarks, upgradeLegacyMeanings } from './src/actions'
import { prefetch } from './src/dict'

// The word list lives on disk; the annotation layer lives in the host's memory: redraw the current page's entries on startup
void restorePageMarks()
// Silently replace English meanings saved by the old version with Chinese (only the old dictionary's part-of-speech prefixes are recognized)
void upgradeLegacyMeanings()

/* 1. Hover panel: pops attached to the left toolbar button with the same id on mouse hover */
const panel = ui.surface.panel({
  id: 'wordbook',
  trigger: 'hover',
  width: 360,
  component: () => <WordbookPanel onClose={() => panel.close()} />,
})

/* 2. Left 40px toolbar entry: hover is handled by the host; click just keeps the panel open */
const tool = ui.surface.toolButton({
  id: 'wordbook',
  title: '单词本（鼠标停留查看）',
  icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v18H6.5A1.5 1.5 0 0 1 5 19.5z"/><path d="M9 3v18"/><path d="M12.5 8h3.5M12.5 12h3.5"/></svg>',
  onClick: () => {
    void restorePageMarks()
    panel.open()
  },
})

/* 3. Selection menu item: appears only on short terms (not on whole sentences) */
const offPick = ui.surface.selectionAction({
  id: 'add',
  title: '加入单词本',
  shortOnly: true,
  icon: '<svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 3.5h7.5A2.5 2.5 0 0 1 14 6v8.5H6.5A2.5 2.5 0 0 1 4 12z"/><path d="M9 6.5v5M6.5 9h5"/></svg>',
  onPick: (sel) => {
    void addFromSelection(sel)
  },
})

/* 4. Buttons on the in-page mark card: read aloud / mark as learned (sends back owner+markId+actionId) */
const offAction = page.marks.onAction(handleMarkAction)

/* 5. Pre-lookup on selection: the definition is already on the way while the menu is open, so clicking "Add to wordbook" usually needs no wait */
const offSelection = events.on('page:selection', (raw) => {
  const p = raw as { term?: unknown; text?: unknown }
  const term = typeof p.term === 'string' ? p.term : typeof p.text === 'string' ? p.text : ''
  if (term.trim()) prefetch(term)
})

/* 6. Page DOM ready / tab activated: restore this page's marks from the word list */
const offReady = events.on('page:ready', (raw) => {
  const p = raw as { tabId?: unknown; url?: unknown }
  void restorePageMarks({
    tabId: typeof p.tabId === 'string' ? p.tabId : undefined,
    url: typeof p.url === 'string' ? p.url : undefined,
  })
})

/* 7. Same on navigation: the old tab's marks are already cleared by the host, the new page must rebuild from the word list */
const offNavigate = events.on('page:navigate', (raw) => {
  const p = raw as { tabId?: unknown; url?: unknown }
  void restorePageMarks({
    tabId: typeof p.tabId === 'string' ? p.tabId : undefined,
    url: typeof p.url === 'string' ? p.url : undefined,
  })
})

/* 8. Openable from the command palette too */
commands.register({
  id: 'open',
  title: '单词本：打开面板',
  run: () => {
    panel.open()
  },
})

onDispose(() => {
  offPick()
  offAction()
  offSelection()
  offReady()
  offNavigate()
  panel.dispose()
  tool.dispose()
})
