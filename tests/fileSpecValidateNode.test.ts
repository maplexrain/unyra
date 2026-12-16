// @vitest-environment happy-dom
/**
 * The two file-acquisition modes of fileSpec.validate: url and node.
 *
 * Real failure: after the agent wrote .exam.xml, the canvas renamed the file by paper name; then it
 * validated with the path from writing time, hit ENOENT twice, and finally mistook itself for a
 * failed write. Pinned here:
 * 1. When a node is passed, the validator reads the node's current data.url itself (no need for
 *    another node.get);
 * 2. When validating with a stale old path, the error must carry an actionable hint "may have been
 *    renamed automatically".
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { installFileSpec } from '../src/agent/sandbox/api/fileSpec'
import type { SandboxOptions } from '../src/agent/sandbox/types'

/** Minimal legal content of a super doc: complete HTML + unyra-viewer marker */
const VALID_SUPERDOC =
  '<!doctype html><html><head><title>实验</title><meta name="unyra-viewer" content="superdoc"></head><body><h1>正文</h1></body></html>\n'

/** getNativeFiles reads window.mojiNative directly: a minimal file channel is mounted here */
function mountNative(): void {
  ;(window as unknown as { mojiNative?: unknown }).mojiNative = {
    files: {
      stat: async () => ({ ok: true, exists: true, stat: { size: 12 } }),
      read: async (path: string) =>
        path.includes('gone')
          ? { ok: false, error: '文件不存在' }
          : { ok: true, content: VALID_SUPERDOC, size: VALID_SUPERDOC.length },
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
    const api = apiWith('C:/tmp/函数讲义.sdoc.html')
    const res = await (api.fileSpec as Record<string, Validate>).validate({ id: 'superdoc', node: '当前' })
    expect(res.ok, res.error).toBe(true)
    expect(res.url).toBe('C:/tmp/函数讲义.sdoc.html')
    expect(res.urlFrom).toBe('node')
  })

  it('节点没绑定路径时明确拒绝，而不是回一个空校验', async () => {
    const api = apiWith('')
    const res = await (api.fileSpec as Record<string, Validate>).validate({ id: 'superdoc', node: 'f1' })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('no bound local file path')
  })

  it('拿失效的旧路径校验时，错误里给「可能已自动改名」的下一步', async () => {
    const api = apiWith('')
    const res = await (api.fileSpec as Record<string, Validate>).validate({ id: 'exam', url: 'C:/tmp/gone.exam.xml' })
    expect(res.ok).toBe(false)
    expect(res.error).toContain('auto-renamed')
    expect(res.error).toContain('node')
  })
})