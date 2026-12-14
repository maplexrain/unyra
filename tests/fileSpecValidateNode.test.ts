// @vitest-environment happy-dom
/**
 * fileSpec.validate 的两种取文件方式：url 与 node。
 *
 * 真实故障：agent 写完 .exam.xml，画布按卷名把文件改了名，它再拿写入时的 path 校验，
 * 两次 ENOENT，最后误以为自己没写成功。这里钉住：
 * 1. 传 node 时校验器自己读节点当前 data.url（不必再 node.get 一次）；
 * 2. 拿失效的旧 path 校验时，错误里必须给出「可能已自动改名」的可行动提示。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { installFileSpec } from '../src/agent/sandbox/api/fileSpec'
import type { SandboxOptions } from '../src/agent/sandbox/types'

/** getNativeFiles 直接读 window.mojiNative：这里挂一个最小的文件通道 */
function mountNative(): void {
  ;(window as unknown as { mojiNative?: unknown }).mojiNative = {
    files: {
      stat: async () => ({ ok: true, exists: true, stat: { size: 12 } }),
      read: async (path: string) =>
        path.includes('gone')
          ? { ok: false, error: '文件不存在' }
          : { ok: true, content: '# 标题\n\n正文一段\n', size: 16 },
    },
  }
}

beforeEach(() => {
  mountNative()
})

function apiWith(url: string): Record<string, unknown> {
  const opts = {
    nodeId: () => 'f1',
    resolveNode: (path: string) =>
      path === '当前' || path === 'f1'
        ? { ok: true as const, ref: { id: 'f1', title: '函数讲义', label: '函数讲义' } }
        : { ok: false as const, message: '没有这个节点：' + path },
    resolveDoc: () => ({ ok: false as const, message: '没有文档' }),
    nodes: { getNode: (id: string) => (id === 'f1' ? { id, data: { url } } : undefined) },
  } as unknown as SandboxOptions
  const api: Record<string, unknown> = {}
  installFileSpec(api, opts, [])
  return api
}

type Validate = (input: unknown) => Promise<{ ok: boolean; error?: string; url?: string; urlFrom?: string }>

describe('fileSpec.validate', () => {
  it('传 node 时用节点当前 data.url 读文件，并回显 url 来源', async () => {
    const api = apiWith('C:/tmp/函数讲义.md')
    const res = await (api.fileSpec as Record<string, Validate>).validate({ id: 'markdown', node: '当前' })
    expect(res.ok, res.error).toBe(true)
    expect(res.url).toBe('C:/tmp/函数讲义.md')
    expect(res.urlFrom).toBe('node')
  })

  it('节点没绑定路径时明确拒绝，而不是回一个空校验', async () => {
    const api = apiWith('')
    const res = await (api.fileSpec as Record<string, Validate>).validate({ id: 'markdown', node: 'f1' })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('没有绑定本地文件路径')
  })

  it('拿失效的旧路径校验时，错误里给「可能已自动改名」的下一步', async () => {
    const api = apiWith('')
    const res = await (api.fileSpec as Record<string, Validate>).validate({ id: 'exam', url: 'C:/tmp/gone.exam.xml' })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('自动改名')
    expect(res.error).toContain('node')
  })
})