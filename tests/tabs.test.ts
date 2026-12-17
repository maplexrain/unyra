/**
 * Unit cases for free tabs.
 *
 * These pin down three things: a tab's identity, what remains after open/close,
 * and which view it defaults to. If they break, the UI raises no error: right-clicking
 * "close files to the right" also closes the tab on the left, or opening a txt that does not
 * go straight into editing but lands in read-only source — the user just feels "this app
 * is odd" without being able to say what went wrong.
 */
import { describe, expect, it } from 'vitest'
import { setLocale } from '../src/i18n'

import type { LearnTab, TabRef } from '../src/learn/types'
import {
  closeTabs,
  closeTabsByIds,
  canTabSwitchToEdit,
  dragSlotDelta,
  extOf,
  fileNameOf,
  hasDedicatedFileView,
  isDocxFile,
  isEpubFile,
  isPptxFile,
  isPreviewable,
  isTextFile,
  openTab,
  reorderTabs,
  replaceTabRef,
  stepTab,
  tabIdNodeId,
  tabIndex,
  tabKey,
  tabNodeId,
  tabTitle,
  tabTrail,
  tabIdsOfNode,
  viewOf,
} from '../src/learn/tabs'

/** Build a tab (fixed timestamp; cases do not depend on the current time) */
const tab = (ref: TabRef, extra: Partial<LearnTab> = {}): LearnTab => ({
  id: tabKey(ref),
  ref,
  createdAt: 1700000000000,
  ...extra,
})

const teach = (nodeId: string): TabRef => ({ kind: 'teach', nodeId })
const note = (nodeId: string, _name?: string): TabRef => ({ kind: 'note', nodeId })
const local = (path: string): TabRef => ({ kind: 'local', path })

describe('页签的身份', () => {
  it('三种来源各有一个前缀，互不撞车', () => {
    // Prefixes keep the three namespaces apart: node ids and disk paths can never accidentally become each other
    expect(tabKey(teach('n1'))).toBe('t:n1')
    expect(tabKey(note('n1', '错题本'))).toBe('n:n1')
    expect(tabKey(local('C:/a/b.md'))).toBe('l:C:/a/b.md')
  })

  it('同一个东西再打开一次不会多出一个页签', () => {
    const list = openTab(openTab([], teach('n1'), 1), teach('n1'), 2)
    expect(list).toHaveLength(1)
    // Order must not change either: a tab's position is part of how the user navigates
    expect(list[0].createdAt).toBe(1)
  })

  it('终端控制台页签：拥有独立身份，不挂在任何节点，标题为终端且不可切换为源码编辑', () => {
    const termRef: TabRef = { kind: 'terminal' }
    expect(tabKey(termRef)).toBe('term:terminal')
    expect(tabTitle(termRef, () => undefined)).toBe('终端')
    expect(tabNodeId(termRef)).toBeNull()
    expect(tabTrail(termRef, () => '')).toBe('')
  })

  it('页签挂在哪个节点上：本地文件不属于任何节点', () => {
    expect(tabNodeId(teach('n1'))).toBe('n1')
    expect(tabNodeId(note('n1', '笔记'))).toBe('n1')
    expect(tabNodeId(local('C:/a/b.md'))).toBeNull()
  })

  it('从 id 反解节点：与 tabKey 是一对（暂存区读回来时按它校验）', () => {
    expect(tabIdNodeId('t:n1')).toBe('n1')
    // Note names may contain colons: split only on the first one; the rest stays as the name
    expect(tabIdNodeId('n:n1:错题本:二')).toBe('n1')
    expect(tabIdNodeId('l:C:/a/b.md')).toBeNull()
    expect(tabIdNodeId('t:')).toBe('')
  })

  it('路径后缀：节点类给节点路径，本地文件给所在目录，试卷副本不给', () => {
    const path = (id: string) => '极限/' + id
    expect(tabTrail(teach('夹逼定理'), path)).toBe('极限/夹逼定理')
    expect(tabTrail(note('夹逼定理', '错题本'), path)).toBe('极限/夹逼定理')
    // Both separator styles are accepted: local file paths come from Windows
    expect(tabTrail(local('C:\\a\\b\\notes.md'), path)).toBe('C:\\a\\b')
    expect(tabTrail(local('/home/me/notes.md'), path)).toBe('/home/me')
    // File name at drive root: there is no directory to show, so give an empty string (the UI hides the suffix based on this)
    expect(tabTrail(local('notes.md'), path)).toBe('')
    // An exam copy's name already carries the attempt time; adding a path on top is just noise
    expect(tabTrail({ kind: 'exam', nodeId: 'e1', attemptId: 'a1' }, path)).toBe('')
  })

  it('本地文件页签标题优先使用自定义 title，缺省退回文件名', () => {
    expect(tabTitle({ kind: 'local', path: 'C:/docs/static/uuid-123.png', title: '示例图片.png' }, () => undefined)).toBe('示例图片.png')
    expect(tabTitle({ kind: 'local', path: 'C:/docs/static/uuid-123.png' }, () => undefined)).toBe('uuid-123.png')
    // Even if a full Windows or Unix disk path is mistakenly passed in as title, strictly extract the file name and never pollute the tab title
    expect(
      tabTitle(
        { kind: 'local', path: 'C:\\Users\\maxwell\\AppData\\Local\\Temp\\rider.ts', title: 'C:\\Users\\maxwell\\AppData\\Local\\Temp\\rider.ts' },
        () => undefined,
      ),
    ).toBe('rider.ts')
    expect(
      tabTitle(
        { kind: 'local', path: 'C:/Users/maxwell/AppData/Local/Temp/a.ts', title: 'C:/Users/maxwell/AppData/Local/Temp/a.ts' },
        () => undefined,
      ),
    ).toBe('a.ts')
  })

  it('系统页全局各只有一份：key 恒定、不挂节点、没有路径后缀', () => {
    const settings: TabRef = { kind: 'settings' }
    // A constant key means every entry point opens the same tab (openTab dedupes by key)
    expect(tabKey(settings)).toBe('set:settings')
    expect(tabNodeId(settings)).toBeNull()
    expect(tabTrail(settings, () => '极限')).toBe('')
    expect(tabTitle(settings, () => '随便')).toBe('设置')
    const usage: TabRef = { kind: 'usage' }
    expect(tabKey(usage)).toBe('u:usage')
    expect(tabNodeId(usage)).toBeNull()
    expect(tabTitle(usage, () => '随便')).toBe('用量统计')
    const mind: TabRef = { kind: 'mind', goalId: 'g1' }
    expect(tabKey(mind)).toBe('m:g1')
    expect(tabNodeId(mind)).toBeNull()
    expect(tabTrail(mind, () => '极限', (gid) => '目标' + gid)).toBe('目标g1')
    expect(tabTitle(mind, () => '随便')).toBe('记忆管理')
    // Per-agent settings: one tab per agent, titled with this agent's display name — clearly
    // distinct from the "global agent" settings tab (that one is `set:settings`); on 2026-12-02
    // the user reported the two being mixed up
    const agentProfile: TabRef = { kind: 'agentProfile', agentId: 'tutor' }
    expect(tabKey(agentProfile)).toBe('ap:tutor')
    expect(tabNodeId(agentProfile)).toBeNull()
    expect(tabTrail(agentProfile, () => '极限')).toBe('')
    expect(tabTitle(agentProfile, () => '随便')).toBe('导师龟 · 智能体设置')
    const outlineGoal: TabRef = { kind: 'outline', nodeId: 'g1', goalId: 'g1' }
    expect(tabKey(outlineGoal)).toBe('o:g1')
    expect(tabNodeId(outlineGoal)).toBe('g1')
    expect(tabTrail(outlineGoal, () => '极限', (gid) => '目标' + gid)).toBe('极限')
    expect(tabTitle(outlineGoal, () => undefined, undefined, undefined, (gid) => '目标' + gid)).toBe('目标g1 · 结构')

    // Built-in prompt tab keeps the raw prompt name in ref.title, but its strip label follows the active UI language
    const prompt: TabRef = { kind: 'prompt', agentId: 'tutor', layer: 'role', fileId: 'role-base', title: '执行基座' }
    expect(tabTitle(prompt, () => undefined)).toBe('执行基座')
    setLocale('en')
    try {
      expect(tabTitle(prompt, () => undefined)).toBe('Execution base')
    } finally {
      setLocale('zh')
    }
  })
})

describe('默认视图', () => {
  it('教学文档与笔记默认都看预览；要编辑再手动切', () => {
    expect(viewOf(tab(teach('n1')))).toBe('preview')
    expect(viewOf(tab(note('n1', '笔记')))).toBe('preview')
  })

  it('超级文档与课堂页签始终停留预览，历史 source 状态不再触发空编辑器', () => {
    expect(viewOf(tab({ kind: 'super', nodeId: 's1' }, { view: 'source' }))).toBe('preview')
    expect(viewOf(tab({ kind: 'classroom', nodeId: 'c1', goalId: 'g1' }, { view: 'source' }))).toBe('preview')
  })

  it('有渲染器的文本与普通源码文本都默认进入浏览层；媒体进媒体预览', () => {
    // Opening markdown is reading, not writing; after the user manually switches to edit, tab.view remembers it
    expect(viewOf(tab(local('C:/a/x.md')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.markdown')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.MD')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.html')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.HTML')))).toBe('preview')
    // txt has no renderer, but the browse layer renders its source text so it can be selected and annotated
    expect(viewOf(tab(local('C:/a/x.txt')))).toBe('preview')
    // Other plain text (json / py / xml / csv) follows the same browse-layer default
    expect(viewOf(tab(local('C:/a/x.json')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.py')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.csv')))).toBe('preview')
    // Binaries are not mistaken for text and dumped into the editor just because they are "not media / a dedicated document"
    expect(viewOf(tab(local('C:/a/x.zip')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.exe')))).toBe('preview')
    // Images / audio / video: there is no "source code" to speak of; go straight to media preview
    expect(viewOf(tab(local('C:/a/x.png')))).toBe('media')
    expect(viewOf(tab(local('C:/a/x.mp4')))).toBe('media')
  })

  it('教学文档默认阅读；用户手动选过的模式优先，且只作用于那一个页签', () => {
    expect(viewOf(tab(teach('n1')))).toBe('preview')
    const a = tab(local('C:/a/x.md'), { view: 'source' })
    const b = tab(local('C:/a/y.md'), { view: 'preview' })
    expect(viewOf(a)).toBe('source')
    expect(viewOf(b)).toBe('preview')
  })

  it('空的笔记默认落在源码（编辑）视图：预览是一片空白，打开它就是要往里写', () => {
    expect(viewOf(tab(note('n1', '笔记')), true)).toBe('source')
    // Teach documents are unaffected: when empty the tutor is most likely about to write, so the "to be written" hint in preview is more useful
    expect(viewOf(tab(teach('n1')), false)).toBe('preview')
    // If the user picked a view themselves, respect it (they just clicked preview in an empty note; that was their choice)
    expect(viewOf(tab(note('n1', '笔记'), { view: 'preview' }), true)).toBe('preview')
  })

  it('扩展名与可预览性', () => {
    expect(extOf('C:/a/x.MD')).toBe('.md')
    expect(extOf('C:/a/没有扩展名')).toBe('')
    // Dotfiles (.gitignore) do not count as having an extension
    expect(extOf('C:/a/.gitignore')).toBe('')
    expect(isPreviewable('x.htm')).toBe(true)
    expect(isPreviewable('x.pdf')).toBe(false)
    expect(isTextFile('x.txt')).toBe(true)
    expect(isTextFile('x.json')).toBe(true)
    expect(isTextFile('x.py')).toBe(true)
    expect(isTextFile('x.zip')).toBe(false)
    expect(isTextFile('x.docx')).toBe(false)
  })

  it('DOCX / EPUB / PPTX 是有专用视图的页签：不进源码编辑器，也不给阅读/编辑切换', () => {
    expect(isDocxFile('C:/a/课程讲义.docx')).toBe(true)
    expect(isDocxFile('C:/a/课程讲义.DOCX')).toBe(true)
    expect(isDocxFile('C:/a/课程讲义.doc')).toBe(false)
    expect(isEpubFile('C:/a/深度工作.epub')).toBe(true)
    expect(isEpubFile('C:/a/深度工作.EPUB')).toBe(true)
    expect(isEpubFile('C:/a/深度工作.pdf')).toBe(false)
    expect(isPptxFile('C:/a/演示.pptx')).toBe(true)
    expect(isPptxFile('C:/a/演示.PPTX')).toBe(true)
    expect(isPptxFile('C:/a/演示.ppt')).toBe(false)
    expect(hasDedicatedFileView('C:/a/课程讲义.docx')).toBe(true)
    expect(hasDedicatedFileView('C:/a/深度工作.epub')).toBe(true)
    expect(hasDedicatedFileView('C:/a/演示.pptx')).toBe(true)
    // DOCX opens straight in edit (user feedback 2026-12-15: opened read-only and could not exit); epub / pptx still use read-only preview
    expect(viewOf(tab(local('C:/a/课程讲义.docx')))).toBe('source')
    expect(viewOf(tab(local('C:/a/深度工作.epub')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/演示.pptx')))).toBe('preview')
    expect(canTabSwitchToEdit(tab(local('C:/a/课程讲义.docx')))).toBe(false)
    expect(canTabSwitchToEdit(tab(local('C:/a/深度工作.epub')))).toBe(false)
    expect(canTabSwitchToEdit(tab(local('C:/a/演示.pptx')))).toBe(false)
  })
})

describe('关闭页签', () => {
  const tabs = [tab(teach('a')), tab(teach('b')), tab(teach('c'))]
  const ids = tabs.map((t) => t.id)

  it('关掉当前这一个：往右找最近的一个', () => {
    const r = closeTabs(tabs, ids[1], 'self', ids[1])
    expect(r.tabs.map((t) => t.id)).toEqual([ids[0], ids[2]])
    expect(r.active).toBe(ids[2])
  })

  it('关掉最右边那一个：右边没有了就往左落', () => {
    const r = closeTabs(tabs, ids[2], 'self', ids[2])
    expect(r.active).toBe(ids[1])
  })

  it('落点只认可见页签：整格都藏起来时补空白，不激活原本看不见的页签', () => {
    const two = [tab(teach('a')), tab(teach('b'))]
    const r = closeTabs(two, tabKey(teach('a')), 'self', tabKey(teach('a')), undefined, (t) => t.id !== tabKey(teach('b')))
    expect(r.active).not.toBe(tabKey(teach('b')))
    expect(r.tabs.some((t) => t.id === r.active && t.ref.kind === 'blank')).toBe(true)
    // The hidden tab itself was not deleted: it is still there when switching back to its target
    expect(r.tabs.map((t) => t.id)).toContain(tabKey(teach('b')))
  })

  it('关别人不该把我正在看的这个换掉', () => {
    const r = closeTabs(tabs, ids[0], 'self', ids[2])
    expect(r.active).toBe(ids[2])
  })

  it('关闭左侧 / 右侧 / 其他 / 全部', () => {
    expect(closeTabs(tabs, ids[2], 'left', ids[0]).tabs.map((t) => t.id)).toEqual([ids[2]])
    expect(closeTabs(tabs, ids[0], 'right', ids[2]).tabs.map((t) => t.id)).toEqual([ids[0]])
    expect(closeTabs(tabs, ids[1], 'others', ids[0]).tabs.map((t) => t.id)).toEqual([ids[1]])
    const all = closeTabs(tabs, ids[1], 'all', ids[1])
    expect(all.tabs).toEqual([])
    expect(all.active).toBeNull()
  })

  it('关闭右侧时，当前页签在右侧就跟着被关掉，落点不越界', () => {
    const r = closeTabs(tabs, ids[0], 'right', ids[2])
    expect(r.tabs.map((t) => t.id)).toEqual([ids[0]])
    expect(r.active).toBe(ids[0])
  })

  it('按 id 关掉一批（节点被删除）：指向它的页签全没了', () => {
    const mixed = [tab(teach('a')), tab(note('a', '笔记')), tab(teach('b')), tab(local('C:/x.md'))]
    expect(tabIdsOfNode(mixed, 'a')).toEqual([tabKey(teach('a')), tabKey(note('a', '笔记'))])
    const r = closeTabsByIds(mixed, tabIdsOfNode(mixed, 'a'), tabKey(teach('a')))
    expect(r.tabs.map((t) => t.id)).toEqual([tabKey(teach('b')), tabKey(local('C:/x.md'))])
    // The closed one was the active tab: land on the nearest one to its right (node b)
    expect(r.active).toBe(tabKey(teach('b')))
  })

  it('删节点不会动本地文件页签', () => {
    const mixed = [tab(local('C:/x.md')), tab(teach('a'))]
    const r = closeTabsByIds(mixed, tabIdsOfNode(mixed, 'a'), tabKey(local('C:/x.md')))
    expect(r.tabs.map((t) => t.id)).toEqual([tabKey(local('C:/x.md'))])
    expect(r.active).toBe(tabKey(local('C:/x.md')))
  })
})

describe('页签换形（真正换一种 ref）', () => {
  it('身份换成新形状，视图与创建时间留着', () => {
    const before = [tab({ kind: 'draft', key: 'k1' }, { view: 'source' })]
    const after = replaceTabRef(before, { kind: 'draft', key: 'k1' }, local('C:/x.md'))
    expect(after[0].id).toBe(tabKey(local('C:/x.md')))
    expect(after[0].view).toBe('source')
    expect(after[0].createdAt).toBe(before[0].createdAt)
  })

  it('没开过那枚页签时原样返回（不凭空造一个页签）', () => {
    const before = [tab(teach('n1'))]
    expect(replaceTabRef(before, note('note1'), local('C:/x.md'))).toBe(before)
  })
})

describe('页签标题', () => {
  it('教学文档用节点名（不再是「教学文档」四个字）', () => {
    const title = tabTitle(teach('n1'), (id) => (id === 'n1' ? '夹逼定理' : undefined))
    expect(title).toBe('夹逼定理')
  })

  it('节点已经不在时给一句能读懂的话', () => {
    expect(tabTitle(teach('没了'), () => undefined)).toBe('已删除的节点')
  })

  it('笔记用笔记节点的名字，本地文件用文件名', () => {
    expect(tabTitle(note('note1'), (id) => (id === 'note1' ? '错题本' : undefined))).toBe('错题本')
    expect(tabTitle(local('C:/a/b/笔记.md'), () => undefined)).toBe('笔记.md')
    expect(fileNameOf('C:\\a\\b\\笔记.md')).toBe('笔记.md')
  })

  it('网页卡点开的那一页用节点名，普通网页页签照旧兜底域名', () => {
    const bound = tabTitle({ kind: 'web', url: 'https://a.com/x', key: 'k', fileNodeId: 'w1' }, (id) => (id === 'w1' ? '示例文章' : undefined))
    expect(bound).toBe('示例文章')
    expect(tabTitle({ kind: 'web', url: 'https://a.com/x', key: 'k' }, () => undefined)).toBe('a.com')
  })
})

describe('拖动排序与左右切换', () => {
  const three = () => [
    tab({ kind: 'teach', nodeId: 'a' }),
    tab({ kind: 'teach', nodeId: 'b' }),
    tab({ kind: 'teach', nodeId: 'c' }),
  ]

  it('按给定顺序重排，并且不认得、没提到的 id 都不会让页签消失', () => {
    const list = three()
    const [a, b, c] = list
    // Drag c to the front
    expect(reorderTabs(list, [c.id, a.id, b.id]).map((t) => t.id)).toEqual([c.id, a.id, b.id])
    // Extra ids (the one just closed) are ignored; unmentioned ones are appended in original order
    expect(reorderTabs(list, [c.id, 't:不存在']).map((t) => t.id)).toEqual([c.id, a.id, b.id])
    // The same id appearing twice still counts once
    expect(reorderTabs(list, [b.id, b.id, a.id]).map((t) => t.id)).toEqual([b.id, a.id, c.id])
    // Empty list: return as-is
    expect(reorderTabs(list, []).map((t) => t.id)).toEqual([a.id, b.id, c.id])
  })

  it('智能体团队固定页签始终排在结构（大纲）固定页签之前', () => {
    const doc = tab({ kind: 'teach', nodeId: 'a' })
    const oTab = tab({ kind: 'outline', nodeId: 'n1' })
    const teamTab = tab({ kind: 'agentTeam', goalId: 'g1' })
    // In physical order the team tab comes after the outline tab: on reorder it is moved ahead of outline
    expect(reorderTabs([doc, oTab, teamTab], [doc.id, oTab.id, teamTab.id]).map((t) => t.id)).toEqual([
      teamTab.id,
      oTab.id,
      doc.id,
    ])
    // Whatever order the drag / persisted state settles on, it is pinned back to this relative order when read back
    expect(reorderTabs([oTab, teamTab, doc], [oTab.id, teamTab.id, doc.id]).map((t) => t.id)).toEqual([
      teamTab.id,
      oTab.id,
      doc.id,
    ])
    // Without a team tab, the relative positions of the remaining pinned tabs stay put
    const pinnedDoc = { ...tab({ kind: 'teach', nodeId: 'b' }), pinned: true }
    expect(reorderTabs([oTab, pinnedDoc], [oTab.id, pinnedDoc.id]).map((t) => t.id)).toEqual([oTab.id, pinnedDoc.id])
  })

  it('循环切换：到头绕回另一端', () => {
    const list = three()
    const [a, b, c] = list
    expect(stepTab(list, a.id, 1)).toBe(b.id)
    expect(stepTab(list, b.id, 1)).toBe(c.id)
    // Moving right from the last one → wraps to the first (no dead end)
    expect(stepTab(list, c.id, 1)).toBe(a.id)
    expect(stepTab(list, a.id, -1)).toBe(c.id)
    expect(stepTab(list, b.id, -1)).toBe(a.id)
  })

  it('当前页签不在列表里、或一个页签都没有时也有确定的结果', () => {
    const list = three()
    expect(stepTab([], null, 1)).toBeNull()
    expect(stepTab(list, null, 1)).toBe(list[0].id)
    expect(stepTab(list, null, -1)).toBe(list[2].id)
    expect(stepTab(list, 't:没了', 1)).toBe(list[0].id)
    expect(stepTab(list, list[1].id, 0)).toBe(list[1].id)
  })

  it('序号用来判断切换方向；找不到给 -1', () => {
    const list = three()
    expect(tabIndex(list, list[2].id)).toBe(2)
    expect(tabIndex(list, null)).toBe(-1)
    expect(tabIndex(list, 't:没了')).toBe(-1)
  })

  /*
   * Landing offset: the number used on the release frame to map "the spot under the finger"
   * onto the new landing slot. If it is computed wrong there is no error — every tab just
   * lurches sideways after a drag; that is exactly what the previous version did.
   */
  it('往左挪一格是负的一份「宽度 + 间距」，往右是正的', () => {
    const widths = [100, 100, 100, 100, 100]
    expect(dragSlotDelta(widths, 2, 1, 3)).toBe(-103)
    expect(dragSlotDelta(widths, 1, 2, 3)).toBe(103)
  })

  it('跨几格就算几格，页签宽度不一时各算各的', () => {
    // The dragged one is the 3rd (width 60); the two before it are 40 and 190
    const widths = [40, 190, 60, 190, 40]
    expect(dragSlotDelta(widths, 2, 0, 3)).toBe(-((40 + 3) + (190 + 3)))
    expect(dragSlotDelta(widths, 0, 3, 3)).toBe((190 + 3) + (60 + 3) + (190 + 3))
  })

  it('原地不动是 0', () => {
    expect(dragSlotDelta([100, 100, 100], 1, 1, 3)).toBe(0)
  })

  it('宽度数量对不上（拖动中别处关了一个页签）时只算间距，不抛异常', () => {
    expect(dragSlotDelta([100], 0, 2, 3)).toBe(6)
  })
})




