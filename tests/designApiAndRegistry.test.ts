// @vitest-environment happy-dom
import { describe, expect, it, beforeEach, vi } from 'vitest'

const memFiles = vi.hoisted(() => new Map<string, string>())
vi.mock('../src/lib/storage', () => ({
  userPath: (rel: string) => rel,
  userAbsPath: (rel: string) => `/mem/${rel}`,
  listUserDir: async (rel: string) =>
    rel === 'doc-design'
      ? [...memFiles.keys()]
          .filter((key) => key.startsWith('doc-design/'))
          .map((key) => ({ name: key.slice('doc-design/'.length), dir: false }))
      : [],
  readUserText: async (rel: string) => memFiles.get(rel) ?? null,
  writeUserText: async (rel: string, content: string) => {
    memFiles.set(rel, content)
    return true
  },
  removeUserPath: async (rel: string) => {
    const had = memFiles.delete(rel)
    return had
  },
  mkdirUserPath: async () => true,
  onUserTextWritten: () => () => {},
}))

import {
  createDocumentComponentFile,
  listDocumentComponents,
  getDocumentComponent,
  registerDocumentComponent,
  updateDocumentComponent,
  deleteDocumentComponent,
} from '../src/lib/componentBlock/registry'
import { renderComponentPreview } from '../src/lib/componentBlock'
import { buildApi } from '../src/agent/sandbox/api'
import { WORK_API_PLANES, CONTENT_VOICES } from '../src/agent/agentProfile'
import { TABS } from '../src/components/settings/tabs'
import { buildWorkSystem } from '../src/learn/ai/workSystem'
import { clearExternalModules } from '../src/lib/externalModules'
import type { SandboxCall, SandboxOptions } from '../src/agent/sandbox/types'

describe('Document Component Registry & Storage', () => {
  beforeEach(() => {
    localStorage.clear()
    memFiles.clear()
    clearExternalModules()
  })

  it('内置 12 个排版配方 + 6 个视觉组件完整在场', () => {
    const builtins = listDocumentComponents({ source: 'builtin' })
    expect(builtins.length).toBe(18)
    const tags = builtins.map((b) => b.tag)
    expect(tags).toContain('Notice')
    expect(tags).toContain('Compare')
    expect(tags).toContain('Formula')
    expect(tags).toContain('Steps')
    expect(tags).toContain('Pipeline')
    expect(tags).toContain('Stat')
    expect(tags).toContain('Concept')
    expect(tags).toContain('Breakdown')
    expect(tags).toContain('Quiz')
    expect(tags).toContain('Takeaway')
    expect(tags).toContain('Example')
    expect(tags).toContain('Terms')
    expect(tags).toContain('Plot')
    expect(tags).toContain('Chart')
    expect(tags).toContain('AIQA')
    expect(tags).toContain('Videos')
    expect(tags).toContain('Quote')
    expect(tags).toContain('Pisc')
  })

  it('视觉组件带着原围栏类型与正文格式说明，可由 get 动态查询', () => {
    const plot = getDocumentComponent('Plot')!
    expect(plot.builtinFence).toBe('plot')
    expect(plot.payload).toContain('#slots')
    expect(plot.payload).not.toContain('write a JSON block directly')
    expect(plot.example).toContain('<Plot title=')
    expect(plot.example).toContain('<div #fn')
    expect(renderComponentPreview(plot.example)).toContain('moji-plot')

    expect(getDocumentComponent('Chart')?.builtinFence).toBe('mermaid')
    expect(getDocumentComponent('AIQA')?.builtinFence).toBe('aiqa')
    expect(getDocumentComponent('Videos')?.builtinFence).toBe('videos')
    expect(getDocumentComponent('Quote')?.builtinFence).toBe('quote')
    expect(getDocumentComponent('Pisc')?.builtinFence).toBe('pisc')
  })

  it('getDocumentComponent 支持按 tag 或 id 检索', () => {
    const byTag = getDocumentComponent('Notice')
    expect(byTag).toBeDefined()
    expect(byTag?.id).toBe('notice')

    const byId = getDocumentComponent('compare')
    expect(byId).toBeDefined()
    expect(byId?.tag).toBe('Compare')

    expect(getDocumentComponent('NonExistent')).toBeUndefined()
  })

  it('支持注册、更新与删除外部自定义组件', async () => {
    const source = `export default {
  kind: 'doc-component',
  id: 'myalert',
  tag: 'MyAlert',
  name: '我的警示卡',
  description: '重要提示卡片',
  slots: [{ name: 'describe', description: '卡片内容' }],
  component: ({ slots = {} }) => <div className="alert">{slots.describe}</div>,
}`
    // 1. Register a new component (written to doc-design/doc-component--myalert.tsx)
    const regRes = await registerDocumentComponent({
      tag: 'MyAlert',
      name: '我的警示卡',
      description: '重要提示卡片',
      slots: [{ name: 'describe', description: '卡片内容' }],
      source,
    })
    expect(regRes.ok).toBe(true)
    expect(regRes.component?.id).toBe('myalert')
    expect(regRes.file).toContain('doc-design/doc-component--myalert.tsx')

    // 2. Check the external registry comes from the TSX file
    const customList = listDocumentComponents({ source: 'external' })
    expect(customList.length).toBe(1)
    expect(customList[0]!.tag).toBe('MyAlert')

    // 3. Update the component
    const updateRes = await updateDocumentComponent('myalert', {
      name: '更新后的警示卡',
      description: '更新说明',
      source: source.replace("name: '我的警示卡'", "name: '更新后的警示卡'"),
    })
    expect(updateRes.ok).toBe(true)
    expect(getDocumentComponent('MyAlert')?.name).toBe('更新后的警示卡')

    // 4. Delete the component
    const delRes = await deleteDocumentComponent('myalert')
    expect(delRes.ok).toBe(true)
    expect(getDocumentComponent('MyAlert')).toBeUndefined()
    expect(listDocumentComponents({ source: 'external' }).length).toBe(0)
  })

  it('直接新建外部 TSX 模板文件，不经过表单元数据', async () => {
    const res = await createDocumentComponentFile()
    expect(res.ok).toBe(true)
    expect(res.file).toMatch(/^doc-design\/doc-component--custom-.+\.tsx$/)
    const src = memFiles.get(res.file!)
    expect(src).toContain("kind: 'doc-component'")
    expect(src).toContain('export default')
    expect(src).toContain('component:')
    expect(res.component?.source).toBe('external')
    expect(res.component?.file).toBe(res.file)
  })

  it('保护内置组件不被覆盖、修改或删除', async () => {
    // Override
    const regBuiltin = await registerDocumentComponent({
      tag: 'Notice',
      name: '尝试顶替',
      description: 'test',
    })
    expect(regBuiltin.ok).toBe(false)
    expect(regBuiltin.error).toContain('不能覆盖内置组件')

    // Modify
    const updateBuiltin = await updateDocumentComponent('notice', { name: '新名字' })
    expect(updateBuiltin.ok).toBe(false)
    expect(updateBuiltin.error).toContain('内置组件不允许直接修改')

    // Delete
    const delBuiltin = await deleteDocumentComponent('notice')
    expect(delBuiltin.ok).toBe(false)
    expect(delBuiltin.error).toContain('内置组件不允许删除')
  })
})

describe('api.design.* Execute 沙箱集成与容错别名', () => {
  beforeEach(() => {
    localStorage.clear()
    memFiles.clear()
    clearExternalModules()
  })

  it('installDesign 挂载 design.component 与容错别名 design.componet', async () => {
    const log: SandboxCall[] = []
    const { api } = buildApi({} as unknown as SandboxOptions, log) as { api: any }

    expect(api.design).toBeDefined()
    expect(typeof api.design.component.list).toBe('function')
    expect(typeof api.design.component.get).toBe('function')
    expect(typeof api.design.component.register).toBe('function')
    expect(typeof api.design.component.update).toBe('function')
    expect(typeof api.design.component.delete).toBe('function')

    // Tolerant alias design.componet (missing an n)
    expect(api.design.componet).toBeDefined()
    expect(api.design.componet.list).toBe(api.design.component.list)
    expect(api.design.componet.get).toBe(api.design.component.get)

    // 1. api.design.component.list exposes only short descriptions to save tokens
    const listRes = await api.design.component.list()
    expect(listRes.ok).toBe(true)
    expect(listRes.components.length).toBeGreaterThanOrEqual(9)
    const first = listRes.components[0]
    expect(first.id).toBeDefined()
    expect(first.tag).toBeDefined()
    expect(first.name).toBeDefined()
    expect(first.description).toBeDefined()
    expect((first as any).template).toBeUndefined() // Template not exposed to control token usage
    expect((first as any).render).toBeUndefined() // No string render fallback anymore

    // 2. api.design.component.get fetches the full signature
    const getRes = await api.design.component.get('Notice')
    expect(getRes.ok).toBe(true)
    expect(getRes.component.tag).toBe('Notice')
    expect(getRes.component.slots.length).toBeGreaterThan(0)
    expect(getRes.component.example).toContain('<Notice')

    // 3. api.design.componet.register registers a new component (writes an external TSX file)
    const regRes = await api.design.componet.register({
      tag: 'CustomBadge',
      name: '自定义徽章',
      description: '动态徽章',
    })
    expect(regRes.ok).toBe(true)
    expect(regRes.file).toContain('doc-design/doc-component--custombadge.tsx')

    // 4. api.design.componet.delete
    const delRes = await api.design.componet.delete('custombadge')
    expect(delRes.ok).toBe(true)
  })
})

describe('内容生成声部（CONTENT_VOICES）排版指南与 API 持面一致性', () => {
  it('所有 CONTENT_VOICES (tutor, examiner, designer) 的 work 均持有 design API 组', () => {
    for (const voice of CONTENT_VOICES) {
      const groups = WORK_API_PLANES[voice].groups
      expect(groups, `${voice} 必须持有 design API 组`).toContain('design')
    }
  })

  it('所有 CONTENT_VOICES 的 work 共用排版指南与 component 围栏指引', () => {
    const tutor = buildWorkSystem('tutor')
    const examiner = buildWorkSystem('examiner')
    const designer = buildWorkSystem('designer')

    for (const prompt of [tutor, examiner, designer]) {
      expect(prompt).toContain('```component')
      expect(prompt).toContain('api.design.component.list')
      expect(prompt).toContain('Typography hierarchy and basic rules')
    }
  })

  it('设置中包含文档设计第一层页签 (doc-design)', () => {
    const docDesignTab = TABS.find((t) => t.key === 'doc-design')
    expect(docDesignTab).toBeDefined()
    // TABS holds the English source label; the panel renders t(label), so the raw constant is English
    expect(docDesignTab?.label).toBe('Design')

    // The appearance tab no longer contains a doc-design subtab
    const appearanceTab = TABS.find((t) => t.key === 'appearance')
    const docDesignSubTab = appearanceTab?.subTabs?.find((s) => s.key === 'doc-design')
    expect(docDesignSubTab).toBeUndefined()
  })

  it('renderComponentPreview 正常解析并渲染出组件出版级样式 HTML', () => {
    const noticeDef = getDocumentComponent('Notice')!
    const html = renderComponentPreview(noticeDef.example)
    expect(html).toContain('moji-component-notice')
    expect(html).not.toContain('border-l-warn')
    expect(html).toContain('Common pitfall · boundary condition')
  })
})
