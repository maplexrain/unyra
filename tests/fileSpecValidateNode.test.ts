// @vitest-environment happy-dom
/**
 * Regression for post-write content validation on files.write / files.edit receipts.
 *
 * Real failure: after the agent wrote .exam.xml, the canvas renamed the file by paper name; then it
 * validated with the path from writing time, hit ENOENT twice, and finally mistook itself for a
 * failed write. Now validation is computed in-process from the written content and returned on the
 * write receipt, so there is no separate fileSpec.validate API or stale-path read.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { buildApi } from '../src/agent/sandbox/api'
import type { SandboxOptions } from '../src/agent/sandbox/types'

/** Minimal legal content of a super doc: complete HTML + unyra-viewer marker */
const VALID_SUPERDOC =
  '<!doctype html><html><head><title>实验</title><meta name="unyra-viewer" content="superdoc"></head><body><h1>正文</h1></body></html>\n'

/** getNativeFiles reads window.mojiNative directly: a minimal file channel is mounted here */
function mountNative(): void {
  ;(window as unknown as { mojiNative?: unknown }).mojiNative = {
    files: {
      stat: async () => ({ ok: true, exists: true, stat: { size: 12 } }),
      read: async () => ({ ok: true, content: VALID_SUPERDOC, size: VALID_SUPERDOC.length }),
      write: async (path: string) => ({ ok: true, path }),
      edit: async (path: string) => ({ ok: true, path }),
    },
  }
}

beforeEach(() => {
  mountNative()
})

function filesApi(options: Record<string, unknown> = {}): { write: Function; edit: Function } {
  const opts = {
    nodeId: () => null,
    resolveNode: () => ({ ok: false as const, message: '没有节点' }),
    resolveDoc: () => ({ ok: false as const, message: '没有文档' }),
    ...options,
  } as unknown as SandboxOptions
  const { api } = buildApi(opts)
  return api.files as unknown as { write: Function; edit: Function }
}

describe('files.write / files.edit 回执自带 validation', () => {
  it('.sdoc.html 写入回执带 validation.ok', async () => {
    const res = await filesApi().write('C:/tmp/实验.sdoc.html', VALID_SUPERDOC)
    expect(res.ok, res.error).toBe(true)
    expect(res.validation).toMatchObject({ specId: 'superdoc', ok: true })
  })

  it('.exam.xml 空卷在写入回执里直接报错，不需要再调用校验 API', async () => {
    const res = await filesApi().write('C:/tmp/小测.exam.xml', '<exam version="1" kind="quiz" level="easy"></exam>')
    expect(res.ok).toBe(true)
    expect(res.validation?.ok).toBe(false)
    expect(res.validation.errors.join('\n')).toContain('No questions parsed')
  })

  it('普通文件不附带 validation', async () => {
    const res = await filesApi().write('C:/tmp/notes.md', '# hi')
    expect(res.ok).toBe(true)
    expect(res.validation).toBeUndefined()
  })
})