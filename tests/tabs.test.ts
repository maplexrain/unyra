/**
 * 自由页签的单元用例。
 *
 * 钉的是「页签的身份、开关之后剩下什么、默认用哪种视图」这三件事。
 * 它们错了界面不会报错：右键「关闭右侧文件」把左边那个也关掉、或者点开一个 txt 没有直接进编辑
 * 却被丢在只读原文里，用户只会觉得「这软件怪怪的」，说不出哪里错了。
 */
import { describe, expect, it } from 'vitest'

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

/** 造一个页签（时间戳固定，用例不依赖当前时间） */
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
    // 前缀把三个命名空间分开：节点 id 与磁盘路径都不可能偶然变成对方
    expect(tabKey(teach('n1'))).toBe('t:n1')
    expect(tabKey(note('n1', '错题本'))).toBe('n:n1')
    expect(tabKey(local('C:/a/b.md'))).toBe('l:C:/a/b.md')
  })

  it('同一个东西再打开一次不会多出一个页签', () => {
    const list = openTab(openTab([], teach('n1'), 1), teach('n1'), 2)
    expect(list).toHaveLength(1)
    // 顺序也不能变：页签的位置是用户认路的一部分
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
    // 笔记名里可能有冒号：只切第一个，剩下的原样是名字
    expect(tabIdNodeId('n:n1:错题本:二')).toBe('n1')
    expect(tabIdNodeId('l:C:/a/b.md')).toBeNull()
    expect(tabIdNodeId('t:')).toBe('')
  })

  it('路径后缀：节点类给节点路径，本地文件给所在目录，试卷副本不给', () => {
    const path = (id: string) => '极限/' + id
    expect(tabTrail(teach('夹逼定理'), path)).toBe('极限/夹逼定理')
    expect(tabTrail(note('夹逼定理', '错题本'), path)).toBe('极限/夹逼定理')
    // 正反两种分隔符都认：本地文件的路径来自 Windows
    expect(tabTrail(local('C:\\a\\b\\notes.md'), path)).toBe('C:\\a\\b')
    expect(tabTrail(local('/home/me/notes.md'), path)).toBe('/home/me')
    // 文件名在盘根上：没有目录可说，给空串（上层据此不显示后缀）
    expect(tabTrail(local('notes.md'), path)).toBe('')
    // 试卷副本的名字里已经带着考试时间，再加路径只是噪声
    expect(tabTrail({ kind: 'exam', nodeId: 'e1', attemptId: 'a1' }, path)).toBe('')
  })

  it('本地文件页签标题优先使用自定义 title，缺省退回文件名', () => {
    expect(tabTitle({ kind: 'local', path: 'C:/docs/static/uuid-123.png', title: '示例图片.png' }, () => undefined)).toBe('示例图片.png')
    expect(tabTitle({ kind: 'local', path: 'C:/docs/static/uuid-123.png' }, () => undefined)).toBe('uuid-123.png')
    // 即使外部误传入了完整 Windows 或 Unix 磁盘路径作为 title，也必须严格提取文件名，绝不污染页签标题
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
    // 恒定的 key 意味着从哪个入口打开都是同一枚页签（openTab 按 key 去重）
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
    // 单智能体设置：**按 agent 一枚**，标题带这位的显示名——与设置页的「全局智能体」分页
    // （那枚是 `set:settings`）一眼分得开（2026-12-02 用户报过两者接串）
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
  })
})

describe('默认视图', () => {
  it('教学文档与笔记默认都看预览；要编辑再手动切', () => {
    expect(viewOf(tab(teach('n1')))).toBe('preview')
    expect(viewOf(tab(note('n1', '笔记')))).toBe('preview')
  })

  it('有渲染器的文本默认预览；不能预览的文本默认直接进编辑；媒体进媒体预览', () => {
    // markdown 打开是读，不是写；用户手动切过编辑后由 tab.view 记住
    expect(viewOf(tab(local('C:/a/x.md')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.markdown')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.MD')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.html')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.HTML')))).toBe('preview')
    // txt 没有渲染器：直接编辑，想只读时再手动切预览
    expect(viewOf(tab(local('C:/a/x.txt')))).toBe('source')
    // 其它纯文本（json / py / xml / csv）同理，不能先丢进一块没有渲染意义的原文
    expect(viewOf(tab(local('C:/a/x.json')))).toBe('source')
    expect(viewOf(tab(local('C:/a/x.py')))).toBe('source')
    expect(viewOf(tab(local('C:/a/x.csv')))).toBe('source')
    // 二进制不因为「不是媒体 / 专用文档」就被误当成文本丢进编辑器
    expect(viewOf(tab(local('C:/a/x.zip')))).toBe('preview')
    expect(viewOf(tab(local('C:/a/x.exe')))).toBe('preview')
    // 图片 / 音频 / 视频：没有「源码」可言，直接进媒体预览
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
    // 教学文档不受影响：它空了多半是导师正要写，预览里的「待写」提示更有用
    expect(viewOf(tab(teach('n1')), false)).toBe('preview')
    // 用户自己点过视图就听他的（他刚在空笔记里点过预览，那是他的选择）
    expect(viewOf(tab(note('n1', '笔记'), { view: 'preview' }), true)).toBe('preview')
  })

  it('扩展名与可预览性', () => {
    expect(extOf('C:/a/x.MD')).toBe('.md')
    expect(extOf('C:/a/没有扩展名')).toBe('')
    // 点开头的文件（.gitignore）不算扩展名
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
    // 专用页签的默认 view 仍是 preview：LocalDoc 不会被调用，由 FileTabLayer 分流
    expect(viewOf(tab(local('C:/a/课程讲义.docx')))).toBe('preview')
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
    // 藏着的页签本体没有被删：切到它所属目标时还在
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
    // 关掉的是当前那个：落到右边最近的一个（节点 b）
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
    // 把 c 拖到最前
    expect(reorderTabs(list, [c.id, a.id, b.id]).map((t) => t.id)).toEqual([c.id, a.id, b.id])
    // 多出来的 id（刚被关掉的那个）忽略；没提到的按原顺序接在后面
    expect(reorderTabs(list, [c.id, 't:不存在']).map((t) => t.id)).toEqual([c.id, a.id, b.id])
    // 同一个 id 出现两次也只算一次
    expect(reorderTabs(list, [b.id, b.id, a.id]).map((t) => t.id)).toEqual([b.id, a.id, c.id])
    // 空列表：原样返回
    expect(reorderTabs(list, []).map((t) => t.id)).toEqual([a.id, b.id, c.id])
  })

  it('智能体团队固定页签始终排在结构（大纲）固定页签之前', () => {
    const doc = tab({ kind: 'teach', nodeId: 'a' })
    const oTab = tab({ kind: 'outline', nodeId: 'n1' })
    const teamTab = tab({ kind: 'agentTeam', goalId: 'g1' })
    // 物理顺序里团队在结构之后：重排时被提到结构之前
    expect(reorderTabs([doc, oTab, teamTab], [doc.id, oTab.id, teamTab.id]).map((t) => t.id)).toEqual([
      teamTab.id,
      oTab.id,
      doc.id,
    ])
    // 拖拽 / 落盘状态里排成什么样，读回来也钉回这个相对顺序
    expect(reorderTabs([oTab, teamTab, doc], [oTab.id, teamTab.id, doc.id]).map((t) => t.id)).toEqual([
      teamTab.id,
      oTab.id,
      doc.id,
    ])
    // 没有团队页签时其余固定页签的相对位置不动
    const pinnedDoc = { ...tab({ kind: 'teach', nodeId: 'b' }), pinned: true }
    expect(reorderTabs([oTab, pinnedDoc], [oTab.id, pinnedDoc.id]).map((t) => t.id)).toEqual([oTab.id, pinnedDoc.id])
  })

  it('循环切换：到头绕回另一端', () => {
    const list = three()
    const [a, b, c] = list
    expect(stepTab(list, a.id, 1)).toBe(b.id)
    expect(stepTab(list, b.id, 1)).toBe(c.id)
    // 最后一个再往右 → 回到第一个（不卡住）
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
   * 落点位移：松手那一帧把「手指底下的位置」换算到新落点上用的那个数。
   * 它算错了不会报错，只是每次拖完页签都要横着抽一下——上一版就是这么抽的。
   */
  it('往左挪一格是负的一份「宽度 + 间距」，往右是正的', () => {
    const widths = [100, 100, 100, 100, 100]
    expect(dragSlotDelta(widths, 2, 1, 3)).toBe(-103)
    expect(dragSlotDelta(widths, 1, 2, 3)).toBe(103)
  })

  it('跨几格就算几格，页签宽度不一时各算各的', () => {
    // 拖的是第 3 个（宽 60），前面两个分别是 40 与 190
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




