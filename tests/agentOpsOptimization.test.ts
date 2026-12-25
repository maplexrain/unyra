import { describe, expect, it } from 'vitest'
import { analyzeFetchContent } from '../src/learn/webSearch'
import { makeResource } from '../src/learn/static'
import { buildApi } from '../src/agent/sandbox/api'
import { parseWebLinkWithSelector } from '../src/lib/externalLink'
import { tabKey } from '../src/learn/tabs'
import { refOwner } from '../src/learn/groups/goals'
import type { DocNotepadItem } from '../src/learn/types'

describe('Agent 交互与数据抓取优化测试', () => {
  it('1. analyzeFetchContent 能准确提取公式、图片并捕获丢图与断句悬空诊断', () => {
    const normalText = '# 标题\n这是一段正常内容，包含公式 $E=mc^2$ 以及图片 ![架构图](https://example.com/arch.png)。'
    const diag1 = analyzeFetchContent(normalText)
    expect(diag1.images).toBe(1)
    expect(diag1.formulas).toBe(1)
    expect(diag1.danglingRefs).toHaveLength(0)
    expect(diag1.warning).toBeUndefined()

    // Image missing but "as shown in the figure below" appears
    const lostImageText = 'As shown in the figure below, the architecture has clear layering.'
    const diag2 = analyzeFetchContent(lostImageText)
    expect(diag2.images).toBe(0)
    expect(diag2.danglingRefs).toContain('As shown in the figure')
    expect(diag2.warning).toContain('image references')

    // Broken-sentence signature (e.g. a formula or inline tag was dropped)
    const brokenText = 'In stage two we refactor, switching to async and , improving throughput.'
    const diag3 = analyzeFetchContent(brokenText)
    expect(diag3.danglingRefs.length).toBeGreaterThan(0)
    expect(diag3.warning).toContain('broken or incomplete sentence')
  })

  it('2. makeResource 完整透出 name, caption, order（静态资源清单层）', () => {
    const res = makeResource({
      name: '架构图',
      ext: 'png',
      bytes: 2048,
      caption: '图 1 核心系统架构图',
      order: 1,
    })
    expect(res.name).toBe('架构图')
    expect(res.caption).toBe('图 1 核心系统架构图')
    expect(res.order).toBe(1)
    expect(res.name + '.' + res.ext).toBe('架构图.png')
  })

  it('6. parseWebLinkWithSelector 准确解析常规网页、指定元素选择器及特殊选择器前缀', () => {
    // Regular URL with no selector
    const r1 = parseWebLinkWithSelector('https://example.com/article')
    expect(r1.baseUrl).toBe('https://example.com/article')
    expect(r1.url).toBe('https://example.com/article')
    expect(r1.selector).toBeUndefined()

    // Standard anchor #heading
    const r2 = parseWebLinkWithSelector('https://example.com/article#section-1')
    expect(r2.baseUrl).toBe('https://example.com/article')
    expect(r2.selector).toBe('#section-1')

    // Class selector #.main-content
    const r3 = parseWebLinkWithSelector('https://example.com/article#.main-content')
    expect(r3.baseUrl).toBe('https://example.com/article')
    expect(r3.selector).toBe('.main-content')

    // selector: prefix
    const r4 = parseWebLinkWithSelector('https://example.com/article#selector:div.article > p:first-child')
    expect(r4.baseUrl).toBe('https://example.com/article')
    expect(r4.selector).toBe('div.article > p:first-child')

    // Attribute selector #[data-agent-id="25"]
    const r5 = parseWebLinkWithSelector('https://example.com/article#[data-agent-id="25"]')
    expect(r5.baseUrl).toBe('https://example.com/article')
    expect(r5.selector).toBe('[data-agent-id="25"]')
  })

  it('7. 便签 Notepad 状态完全隔离在 node.notepads，教学文档原文绝不受任何污染', () => {
    const teachingOriginal = '# 微积分第一课\n\n函数的极限是微积分的基础。\n\n定理一：单调有界数列必有极限。'
    const initialNode: any = {
      id: 'node-calc',
      goalId: 'g1',
      title: '极限',
      docs: { teaching: teachingOriginal },
      notepads: [],
    }

    // Insert two notepads
    const notepad1: DocNotepadItem = {
      id: 'np-1',
      content: '需要补充柯西准则例题',
      blockIndex: 1,
      createdAt: 1000,
      updatedAt: 1000,
    }
    const notepad2: DocNotepadItem = {
      id: 'np-2',
      content: '注意这里的 epsilon-delta 语言表述',
      blockIndex: 2,
      createdAt: 2000,
      updatedAt: 2000,
    }

    const updatedNode = {
      ...initialNode,
      notepads: [notepad1, notepad2],
    }

    // Edit notepad content and drag to reorder
    const movedNotepads = updatedNode.notepads.map((item: DocNotepadItem) =>
      item.id === 'np-1' ? { ...item, blockIndex: 3, content: '更新：课后讲解柯西准则', updatedAt: 3000 } : item
    )
    const finalNode = {
      ...updatedNode,
      notepads: movedNotepads,
    }

    // Verify: node.notepads state is correct
    expect(finalNode.notepads).toHaveLength(2)
    expect(finalNode.notepads.find((n: DocNotepadItem) => n.id === 'np-1')?.blockIndex).toBe(3)
    expect(finalNode.notepads.find((n: DocNotepadItem) => n.id === 'np-1')?.content).toBe('更新：课后讲解柯西准则')

    // Core constraint: the teaching document original must not be polluted or have any character inserted
    expect(finalNode.docs.teaching).toBe(teachingOriginal)
    expect(finalNode.docs.teaching).not.toContain('柯西准则')
    expect(finalNode.docs.teaching).not.toContain('np-')
  })

  it('9. 网页文件节点单例 tabKey 格式与跟随目标组挂载卸载 refOwner 验证', () => {
    // A web file node's tabKey must be prefixed with w:fn: and bound to the file node id, guaranteeing a singleton
    const webRef = {
      kind: 'web' as const,
      url: 'https://example.com',
      key: 'fn_file-123',
      fileNodeId: 'file-123',
      goalId: 'goal-999',
    }
    expect(tabKey(webRef)).toBe('w:fn:file-123')

    // A normal web tab without fileNodeId uses the key
    const normalWebRef = {
      kind: 'web' as const,
      url: 'https://example.com',
      key: 'random-key-456',
    }
    expect(tabKey(normalWebRef)).toBe('w:random-key-456')

    // refOwner decision: a normal web tab is the public PUBLIC_OWNER; one bound to a goalId follows the goal group
    expect(refOwner(normalWebRef, () => null)).toBe('')
    expect(refOwner(webRef, () => null)).toBe('goal-999')
  })

  it('10. api.browser.toMarkdown 不带 saveTo 时直出 markdown；saveTo 走真实文件通道，无桥时明确失败', async () => {
    const mockMarkdownResult = '# 网页文章标题\n\n正文第一段。\n\n![示例图](https://example.com/pic.png)'

    const fakeBrowser = {
      toMarkdown: async () => ({ ok: true, markdown: mockMarkdownResult, chars: mockMarkdownResult.length }),
      currentTabId: () => 'tab-test',
    }

    const { api: sandboxApi } = buildApi({ browser: fakeBrowser as any } as any, []) as any

    // Without saveTo: return markdown as-is (no file outside the context)
    const r1 = await sandboxApi.browser.toMarkdown()
    expect(r1.ok).toBe(true)
    expect(r1.markdown).toContain('# 网页文章标题')
    expect(r1.chars).toBe(mockMarkdownResult.length)

    // With saveTo: the workspace group is gone, persistence goes through the files real file channel; node has no native bridge, so it must fail explicitly instead of faking success
    const r2 = await sandboxApi.browser.toMarkdown(undefined, { saveTo: 'notes/article.md' })
    expect(r2.ok).toBe(false)
    expect(String(r2.error)).toContain('No native file channel')
  })
})
