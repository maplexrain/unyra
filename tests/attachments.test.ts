/**
 * Unit tests for file attachments.
 *
 * The critical part here is the fileBlock **delimiter**: attachment body text may already
 * contain ``` code blocks; if the fence is shorter, it closes early and everything after runs
 * outside the fence — the model sees a fragment mixed with the body, while the UI shows no
 * anomaly at all. The other two rules, "binary reports name only" and "truncation must be
 * stated clearly", are also information for the model; getting them wrong does not report an
 * error.
 */
import { describe, expect, it } from 'vitest'

import type { MessageFile } from '../src/agent/types'
import { ATTACH_MAX_CHARS, MAX_FILES, attachHead, fileBlock, isTextName } from '../src/learn/attachments'
import { transferPendingFiles, transferFreePendingFiles, transferFreePendingImages } from '../src/learn/agent/transfer'
import { updateNodeInStore } from '../src/learn/v4/storeOps'
import { docNode, goalRecord, makeV4Store } from './v4/storeFixture'
import { normalizeLearnStore } from '../src/learn/store/normalize'
import { emptyLearnStore } from '../src/learn/store/empty'
import type { LearnStore } from '../src/learn/types'

const file = (extra: Partial<MessageFile> = {}): MessageFile => ({
  name: 'a.ts',
  bytes: 120,
  uuid: 'u1',
  rel: 'docs/g/static/u1.ts',
  chars: 40,
  ...extra,
})

describe('附件怎么进上下文', () => {
  it('文本附件带围栏与语言提示，正文原样在里面', () => {
    const texts = new Map([['u1', 'const a = 1']])
    const block = fileBlock([file()], texts)
    expect(block).toContain('Attachment 1: a.ts · 40 chars · Path: docs/g/static/u1.ts')
    expect(block).toContain('\n```ts\nconst a = 1\n```')
  })

  it('正文里有代码块时，围栏比最长的那一串反引号还长', () => {
    const inner = '说明\n```js\nlet x = 1\n```\n结束'
    const block = fileBlock([file()], new Map([['u1', inner]]))
    // The outer fence uses four backticks: distinct from the three-backtick group in the body, so it isn't closed early
    expect(block).toContain('````ts')
    expect(block).toContain(inner)
  })

  it('读不到正文时只留一行说明（资源被删了也不该让整轮请求变形）', () => {
    const block = fileBlock([file()], new Map())
    expect(block).toBe('Attachment 1: a.ts · 40 chars · Path: docs/g/static/u1.ts')
  })

  it('二进制附件只说名字与体积，且不带正文', () => {
    const block = fileBlock([file({ uuid: undefined, rel: undefined, chars: undefined, binary: true, bytes: 2048 })], new Map())
    expect(block).toBe('Attachment 1: a.ts · 2 KB binary file, no text content')
  })

  it('截断过的附件在说明里写清楚「只附上了开头一部分」', () => {
    expect(attachHead(file({ truncated: true }))).toContain('(only the leading part is attached)')
  })

  it('多个附件各自成段并包含数量序号', () => {
    const block = fileBlock(
      [file(), file({ name: 'b.csv', uuid: 'u2', rel: 'docs/g/static/u2.csv' })],
      new Map([
        ['u1', 'one'],
        ['u2', 'two'],
      ]),
    )
    expect(block).toContain('Attachment 1 of 2: a.ts')
    expect(block).toContain('Attachment 2 of 2: b.csv')
    expect(block).toContain('one')
    expect(block).toContain('two')
    expect(block.indexOf('a.ts')).toBeLessThan(block.indexOf('b.csv'))
  })
})

describe('哪些文件按文本处理', () => {
  it('常见的文本类扩展名', () => {
    expect(isTextName('a.ts')).toBe(true)
    expect(isTextName('notes.md')).toBe(true)
    expect(isTextName('data.csv')).toBe(true)
    expect(isTextName('a.json')).toBe(true)
  })

  it('图片与二进制扩展名不算文本（它们另有出路）', () => {
    expect(isTextName('shot.png')).toBe(false)
    expect(isTextName('app.exe')).toBe(false)
  })

  it('上限是常量，界面与这里说的是同一个数', () => {
    expect(ATTACH_MAX_CHARS).toBe(60_000)
    expect(MAX_FILES).toBe(6)
  })
})

describe('transferPendingFiles 附件转存与目录解析', () => {
  it('当目标在 store 中时，文本附件正常转存到 files 并生成带 uuid 和 rel 的 MessageFile', async () => {
    const origWindow = (globalThis as unknown as { window?: unknown }).window
    ;(globalThis as unknown as { window: unknown }).window = {
      mojiNative: {
        storage: {
          readText: async () => null,
          write: async () => ({ ok: true }),
          writeBinary: async () => ({ ok: true }),
          info: async () => ({ root: '', defaultRoot: '', isDefault: true }),
        },
      },
    }
    const { setUserScope } = await import('../src/lib/storage')
    setUserScope('u1')

    try {
      let store = makeV4Store([docNode('n1', '微积分')], [goalRecord('g1', '微积分', 'n1')])
      store = { ...store, activeGoalId: 'g1', activeNodeId: 'n1', activeConversationId: null }
      const res = await transferPendingFiles(
        () => store,
        (next) => {
          store = next
        },
        'g1',
        [{ id: 'p1', name: 'guide.md', text: '# 指南', bytes: 100 }],
      )
      expect(res.error).toBeUndefined()
      expect(res.files.length).toBe(1)
      expect(res.files[0].name).toBe('guide.md')
      expect(res.files[0].uuid).toBeDefined()
      expect(res.files[0].rel).toContain('goals/g1/files/')
      // Text attachments live in the goal files area now; the file manifest is the record,
      // not the legacy static resource array.
      expect(store.resources?.['g1']?.length ?? 0).toBe(0)
    } finally {
      setUserScope(null)
      ;(globalThis as unknown as { window?: unknown }).window = origWindow
    }
  })

  it('当目标不在 store 中时，因找不到目标目录而转存失败', async () => {
    let store: LearnStore = {
      ...emptyLearnStore(),
    }
    const res = await transferPendingFiles(
      () => store,
      (next) => {
        store = next
      },
      'g1',
      [{ id: 'p1', name: 'guide.md', text: '# 指南', bytes: 100 }],
    )
    expect(res.error).toContain('Target directory does not exist')
    expect(res.files.length).toBe(0)
  })

  it('transferPendingFiles 自动跳过图片附件，不将其错误当做无内容的二进制文件', async () => {
    let store: LearnStore = {
      ...emptyLearnStore(),
    }
    const fakeImageFile = new File(['fake-bytes'], 'test.png', { type: 'image/png' })
    const res = await transferPendingFiles(
      () => store,
      (next) => {
        store = next
      },
      'g1',
      [{ id: 'p_img', name: 'test.png', bytes: 1000, image: fakeImageFile }],
    )
    expect(res.files.length).toBe(0)
  })
})

describe('附件与图片在目标改名/重载时的持久化与自愈', () => {
  it('updateNode 修改根节点标题时，自动将会话中图片与附件的 rel 自愈为新目标目录', () => {
    const rootNode = docNode('root-1', '如何学习微积分')
    const goal = goalRecord('g1', '如何学习微积分', 'root-1')
    const initialStore: LearnStore = {
      ...makeV4Store([rootNode], [goal]),
      conversations: [
        {
          id: 'c1',
          goalId: 'g1',
          createdAt: 1000,
          updatedAt: 1000,
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [{ type: 'text', text: '你好' }],
              images: [
                {
                  id: 'img1',
                  rel: 'docs/如何学习微积分/static/img-uuid.png',
                  name: '截图.png',
                  mime: 'image/png',
                  bytes: 1000,
                },
              ],
              files: [
                {
                  name: 'notes.txt',
                  bytes: 50,
                  uuid: 'f1',
                  rel: 'docs/如何学习微积分/static/notes.txt',
                  chars: 20,
                  path: 'D:/source/notes.txt',
                },
              ],
              ts: 1000,
            },
            {
              id: 'm2',
              role: 'assistant',
              parts: [
                {
                  type: 'tool',
                  id: 'call1',
                  name: 'read',
                  args: '{}',
                  result: '',
                  ok: true,
                  status: 'done',
                  images: [
                    {
                      id: 'img2',
                      rel: 'docs/如何学习微积分/static/tool-img.png',
                      name: 'tool.png',
                      mime: 'image/png',
                      bytes: 2000,
                    },
                  ],
                },
              ],
              ts: 1001,
            },
          ],
        },
      ],
      activeGoalId: 'g1',
      activeNodeId: 'root-1',
      activeConversationId: 'c1',
    }

    const updated = updateNodeInStore(initialStore, 'root-1', { title: '微积分核心概念' })
    expect(updated.ok).toBe(true)
    if (!updated.ok) return
    const nextStore = updated.store
    const msg = nextStore.conversations[0].messages[0]
    expect(msg.images?.[0].rel).toBe('goals/g1/static/img-uuid.png')
    expect(msg.files?.[0].rel).toBe('goals/g1/static/notes.txt')
    expect(msg.files?.[0].path).toBe('D:/source/notes.txt')

    const toolMsg = nextStore.conversations[0].messages[1]
    const toolPart = toolMsg.parts[0]
    if (toolPart.type === 'tool') {
      expect(toolPart.images?.[0].rel).toBe('goals/g1/static/tool-img.png')
    }
  })

  it('normalizeLearnStore 反序列化时自动保留 file.path 并自愈旧路径', () => {
    const raw = {
      version: 2,
      nodes: {
        'root-1': {
          id: 'root-1', goalId: 'g2', kind: 'doc', title: '量子力学', createdAt: 1000, updatedAt: 1000,
          data: { teaching: '', description: '', status: 'learning', annotationIds: [], origin: 'user' },
        },
      },
      goals: [
        {
          id: 'g2',
          title: '量子力学',
          rootNodeId: 'root-1',
          question: '量子力学入门',
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
      edges: [],
      conversations: [
        {
          id: 'c2',
          goalId: 'g2',
          messages: [
            {
              id: 'm1',
              role: 'user',
              parts: [{ type: 'text', text: '问题' }],
              images: [
                {
                  id: 'img1',
                  rel: 'docs/量子力学入门/static/diagram.png',
                  name: '图.png',
                },
              ],
              files: [
                {
                  name: 'sample.pdf',
                  bytes: 4096,
                  binary: true,
                  path: 'C:/Users/test/Desktop/sample.pdf',
                },
              ],
              ts: 1000,
            },
          ],
        },
      ],
    }

    const normalized = normalizeLearnStore(raw)
    expect(normalized).not.toBeNull()
    const msg = normalized!.conversations[0].messages[0]
    // The root node title matches; the old docs/<title>-intro/static/... path heals to docs/<title>/static/...
    expect(msg.images?.[0].rel).toBe('goals/g2/static/diagram.png')
    // file.path must be preserved
    expect(msg.files?.[0].path).toBe('C:/Users/test/Desktop/sample.pdf')
  })
})

describe('固定聊天（自由会话）附件转存 (transferFreePendingFiles & transferFreePendingImages)', () => {
  it('文本附件与二进制文件正常转存至 free/files', async () => {
    const written: Record<string, string> = {}
    const origWindow = (globalThis as unknown as { window?: unknown }).window
    ;(globalThis as unknown as { window: unknown }).window = {
      mojiNative: {
        storage: {
          write: async (rel: string, data: string) => {
            written[rel] = data
            return { ok: true }
          },
          read: async (rel: string) => ({ ok: true, content: written[rel] ?? '' }),
          info: async () => ({ root: '', defaultRoot: '', isDefault: true }),
        },
      },
    }
    const { setUserScope } = await import('../src/lib/storage')
    setUserScope('u_free_test')

    try {
      const res = await transferFreePendingFiles([
        { id: 'f1', name: 'main.py', text: 'print("hello")', bytes: 14, path: '/local/main.py' },
        { id: 'f2', name: 'archive.zip', bytes: 2048, binary: true },
      ])

      expect(res.error).toBeUndefined()
      expect(res.files.length).toBe(2)

      const textFile = res.files[0]
      expect(textFile.name).toBe('main.py')
      expect(textFile.uuid).toBeDefined()
      expect(textFile.rel).toContain('free/files/')
      expect(textFile.chars).toBe(14)
      expect(textFile.path).toBe('/local/main.py')

      const binFile = res.files[1]
      expect(binFile.name).toBe('archive.zip')
      expect(binFile.binary).toBe(true)
      expect(binFile.rel).toBeUndefined()

      // Verify the content written to disk
      const { userPath } = await import('../src/lib/storage'); expect(written[userPath(textFile.rel!)!]).toBe('print("hello")')
    } finally {
      setUserScope(null)
      ;(globalThis as unknown as { window?: unknown }).window = origWindow
    }
  })

  it('transferFreePendingFiles 自动跳过图片附件', async () => {
    const fakeImageFile = new File(['fake-bytes'], 'test.png', { type: 'image/png' })
    const res = await transferFreePendingFiles([
      { id: 'img1', name: 'test.png', bytes: 10, image: fakeImageFile },
    ])
    expect(res.files.length).toBe(0)
  })

  it('transferFreePendingImages 正常转存图片至 free/static 并记录缓存', async () => {
    const writtenImages: Record<string, string> = {}
    const origWindow = (globalThis as unknown as { window?: unknown }).window
    ;(globalThis as unknown as { window: unknown }).window = {
      mojiNative: {
        storage: {
          writeImage: async (rel: string, dataUrl: string) => {
            writtenImages[rel] = dataUrl
            return { ok: true }
          },
          readImage: async (rel: string) => ({ ok: true, dataUrl: writtenImages[rel] ?? '' }),
          info: async () => ({ root: '', defaultRoot: '', isDefault: true }),
        },
      },
    }
    const { setUserScope, userPath } = await import('../src/lib/storage')
    setUserScope('u_free_test')

    const origCreateImageBitmap = globalThis.createImageBitmap
    globalThis.createImageBitmap = async () => ({
      width: 100,
      height: 100,
      close: () => {},
    } as unknown as ImageBitmap)

    class MockFileReader {
      result = 'data:image/png;base64,aW1hZ2UtZGF0YS1tb2Nr'
      onload: ((ev: unknown) => void) | null = null
      onerror: ((ev: unknown) => void) | null = null
      readAsDataURL() {
        queueMicrotask(() => {
          this.onload?.({ target: this })
        })
      }
    }
    const origFileReader = globalThis.FileReader
    globalThis.FileReader = MockFileReader as unknown as typeof FileReader

    try {
      const fakeImage = new File(['image-data-mock'], 'photo.png', { type: 'image/png' })
      const res = await transferFreePendingImages([
        { id: 'img1', name: 'photo.png', bytes: 15, file: fakeImage, previewUrl: '' },
      ])

      expect(res.error).toBeUndefined()
      expect(res.images.length).toBe(1)
      expect(res.images[0].name).toBe('photo.png')
      expect(res.images[0].rel).toContain('free/files/')
      expect(writtenImages[userPath(res.images[0].rel)!]).toBeDefined()
    } finally {
      setUserScope(null)
      globalThis.createImageBitmap = origCreateImageBitmap
      globalThis.FileReader = origFileReader
      ;(globalThis as unknown as { window?: unknown }).window = origWindow
    }
  })
})


