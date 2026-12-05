/**
 * 单词本 —— 插件开发完整案例（unyra API v4）。
 *
 * 它只用了四组泛化能力，没有一条被「单词本」特化的接口：
 *   1. `page.selection` / 事件 `page:selection`：知道用户在网页上划了哪个词；
 *   2. `ui.surface.selectionAction`：把「加入单词本」放进了宿主的划词菜单；
 *   3. `page.marks`：把词条标回正文，悬停卡片里带「朗读 / 标为已学」两个按钮；
 *   4. `ui.surface.toolButton` + `ui.surface.panel({ trigger: 'hover' })`：左侧栏入口，
 *      鼠标经过就贴着按钮弹出词本（与内置「注解统计」同一个手感）；
 *   5. 朗读走系统自带的 `speechSynthesis`（内核/系统音色，不花钱、没有网络往返）。
 *
 * 数据落在 storage.kv（词表），释义走有道词典的免费词条接口（中文），
 * 查不到留空、面板可手填；划词时就开始预取，点「加入单词本」通常已经拿到了。
 */
import { commands, events, onDispose, page, ui } from 'unyra'
import WordbookPanel from './src/WordbookPanel'
import { addFromSelection, handleMarkAction, restorePageMarks, upgradeLegacyMeanings } from './src/actions'
import { prefetch } from './src/dict'

// 词表在磁盘上，标记层在宿主内存里：启动先把当前页的词条画回去
void restorePageMarks()
// 旧版存下来的英文释义静默换成中文（只认旧词典那几种词性前缀）
void upgradeLegacyMeanings()

/* 1. 悬停面板：鼠标经过左侧同 id 的工具条按钮时贴着弹出 */
const panel = ui.surface.panel({
  id: 'wordbook',
  trigger: 'hover',
  width: 360,
  component: () => <WordbookPanel onClose={() => panel.close()} />,
})

/* 2. 左侧 40px 工具条入口：悬停由宿主负责，点击只是把面板留在打开状态 */
const tool = ui.surface.toolButton({
  id: 'wordbook',
  title: '单词本（鼠标停留查看）',
  icon: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v18H6.5A1.5 1.5 0 0 1 5 19.5z"/><path d="M9 3v18"/><path d="M12.5 8h3.5M12.5 12h3.5"/></svg>',
  onClick: () => {
    void restorePageMarks()
    panel.open()
  },
})

/* 3. 划词菜单项：只在短词条上出现（整段话不弹） */
const offPick = ui.surface.selectionAction({
  id: 'add',
  title: '加入单词本',
  shortOnly: true,
  icon: '<svg width="14" height="14" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 3.5h7.5A2.5 2.5 0 0 1 14 6v8.5H6.5A2.5 2.5 0 0 1 4 12z"/><path d="M9 6.5v5M6.5 9h5"/></svg>',
  onPick: (sel) => {
    void addFromSelection(sel)
  },
})

/* 4. 页内标记卡片上的按钮：朗读 / 标为已学（回传 owner+markId+actionId） */
const offAction = page.marks.onAction(handleMarkAction)

/* 5. 选中即预查：菜单还开着的时候释义已经在路上，点「加入单词本」通常不用等 */
const offSelection = events.on('page:selection', (raw) => {
  const p = raw as { term?: unknown; text?: unknown }
  const term = typeof p.term === 'string' ? p.term : typeof p.text === 'string' ? p.text : ''
  if (term.trim()) prefetch(term)
})

/* 6. 页面 DOM 就绪 / 页签被激活：按词表把这一页的标记补回来 */
const offReady = events.on('page:ready', (raw) => {
  const p = raw as { tabId?: unknown; url?: unknown }
  void restorePageMarks({
    tabId: typeof p.tabId === 'string' ? p.tabId : undefined,
    url: typeof p.url === 'string' ? p.url : undefined,
  })
})

/* 7. 换地址时也一样：旧页签的标记已经被宿主清掉，新页要从词表重建 */
const offNavigate = events.on('page:navigate', (raw) => {
  const p = raw as { tabId?: unknown; url?: unknown }
  void restorePageMarks({
    tabId: typeof p.tabId === 'string' ? p.tabId : undefined,
    url: typeof p.url === 'string' ? p.url : undefined,
  })
})

/* 8. 命令面板也能开 */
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
