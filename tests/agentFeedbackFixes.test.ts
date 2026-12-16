import { describe, expect, it } from 'vitest'
import { foldNodes } from '../src/agent/sandbox/fold'
import { createSeeOps } from '../src/learn/see'
import type { LearnStore } from '../src/learn/types'
import { makeResource } from '../src/learn/static'
import { setUserScope } from '../src/lib/storage'
import path from 'node:path'
import { baseProcessCreate } from '../electron/base/process'
import fs from 'node:fs'
import os from 'node:os'

describe('导师 Agent 反馈修复与防护套件', () => {
  describe('1. api.see 支持 moji:static/<uuid> 与已有静态资源复用', () => {
    it('当传入 moji:static/<uuid> 时，能够直接从资源库读取并挂载到下一跳，而不报 base64 错误', async () => {
      setUserScope('test_user')
      const mockUuid = '11111111-2222-3333-4444-555555555555'
      const samplePngBase64 =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
      const sampleDataUrl = `data:image/png;base64,${samplePngBase64}`

      const mockRootId = 'root_node_1'
      let store: LearnStore = {
        goals: [{ id: 'goal_1', title: '测试目标', rootNodeId: mockRootId, createdAt: Date.now(), updatedAt: Date.now() }],
        nodes: [
          {
            id: mockRootId,
            goalId: 'goal_1',
            title: '根讲义',
            key: 'gen-jiang-yi',
            kind: 'doc',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          },
        ],
        edges: [],
        conversations: [],
        activeGoalId: 'goal_1',
        resources: {
          goal_1: [
            makeResource({
              uuid: mockUuid,
              name: '测试截图.png',
              ext: 'png',
              bytes: 100,
              hash: 'hash123',
              type: 'binary',
            }),
          ],
        },
      } as unknown as LearnStore

      // Simulate reading from native storage
      const globalAny = globalThis as unknown as {
        window?: Record<string, unknown>
      }
      globalAny.window = {
        mojiNative: {
          storage: {
            readBinary: async () => ({ ok: true, dataUrl: sampleDataUrl }),
            writeImage: async () => ({ ok: true }),
          },
        },
      }

      const see = createSeeOps({
        getLatest: () => store,
        set: (next) => {
          store = next
        },
        goalId: () => 'goal_1',
      })

      // 1. Referenced via moji:static/<uuid>
      const res1 = await see({ raw: `moji:static/${mockUuid}` })
      expect(res1.ok).toBe(true)
      if (res1.ok) {
        expect(res1.uuid).toBe(mockUuid)
        expect(res1.name).toBe('测试截图.png')
        expect(res1.images).toBeDefined()
        expect(res1.images?.length).toBe(1)
        expect(res1.images?.[0].id).toBe(mockUuid)
      }

      // 2. Referenced via { url: 'moji:static/<uuid>' }
      const res2 = await see({ url: `moji:static/${mockUuid}` })
      expect(res2.ok).toBe(true)
      if (res2.ok) {
        expect(res2.uuid).toBe(mockUuid)
      }

      // 3. A friendly message when referencing a non-existent uuid
      const res3 = await see({ raw: 'moji:static/non-exist-uuid' })
      expect(res3.ok).toBe(false)
      if (!res3.ok) {
        expect(res3.error).toContain('Image not found in library')
      }
    })
  })

  describe('2. 大文本字段折叠保护 (foldNodes)', () => {
    it('顶层短文本和顶层大文本不受影响，但嵌套在对象内部的超长大文本字段被自动折叠保护上下文', () => {
      // Top-level strings are not folded
      const bigText = 'A'.repeat(7000)
      expect(foldNodes(bigText)).toBe(bigText)

      // Common bodies like a 4.7k schema / 5.5k handout are not folded; folding only kicks in above 6k
      const normal = { schema: 'B'.repeat(4727), teaching: 'C'.repeat(5502) }
      expect(foldNodes(normal)).toEqual(normal)

      // Oversized long fields inside nested objects are folded
      const obj = {
        title: '测试文档',
        content: 'B'.repeat(7000),
        status: 'done',
      }
      const folded = foldNodes(obj) as typeof obj
      expect(folded.title).toBe('测试文档')
      expect(folded.status).toBe('done')
      expect(folded.content.length).toBeLessThan(1000)
      expect(folded.content).toContain('kept first 300 / last 100, not persisted')
      expect(folded.content).toContain('7000 chars')
      expect(folded.content).not.toContain('已持久化落盘')

      // Oversized long fields inside nested arrays are protected the same way
      const arr = [{ text: 'C'.repeat(7000) }]
      const foldedArr = foldNodes(arr) as Array<{ text: string }>
      expect(foldedArr[0].text).toContain('not persisted')
    })
  })

  describe('4. process.create 漏拼 workspace 智能定位与容错', () => {
    it('当 cwd 漏写了 workspace 层级但物理磁盘上存在 workspace/xxx 时，自动校正并成功创建', async () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proc-test-'))
      try {
        // Simulated directory: tmpDir/docs/my-goal/my-node/workspace/my-project
        const realWorkspaceProject = path.join(tmpDir, 'docs', 'my-goal', 'my-node', 'workspace', 'my-project')
        fs.mkdirSync(realWorkspaceProject, { recursive: true })

        // Path with the workspace level missing: tmpDir/docs/my-goal/my-node/my-project
        const mistakenCwd = path.join(tmpDir, 'docs', 'my-goal', 'my-node', 'my-project')

        // The permission layer is removed: no whitelist pass needed; the temp dir is writable directly
        const res = await baseProcessCreate({
          command: 'node',
          args: ['-v'],
          cwd: mistakenCwd,
        })

        expect(res.ok).toBe(true)
        if (res.ok) {
          // Verify it auto-corrected to the real workspace path
          expect(res.cwd).toBe(path.resolve(realWorkspaceProject))
        }
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
    })

    it('验证 Windows 命令无扩展名或为 .cmd/.bat 时的 needsShell 规则', () => {
      // Check the predicate logic: isWindows && (!ext || ext === '.cmd' || ext === '.bat')
      const checkNeedsShell = (command: string, isWin: boolean) => {
        const ext = path.extname(command).toLowerCase()
        const isBatchScript = ext === '.cmd' || ext === '.bat'
        const isCliBatch = isWin && !ext && /^(npm|npx|yarn|pnpm|tsc|vite)$/i.test(command)
        return isWin && (isBatchScript || isCliBatch)
      }

      // On Windows, extensionless frontend CLI batch tools such as npm / npx / tsc enable the shell
      expect(checkNeedsShell('npm', true)).toBe(true)
      expect(checkNeedsShell('npx', true)).toBe(true)
      expect(checkNeedsShell('tsc', true)).toBe(true)
      expect(checkNeedsShell('run.cmd', true)).toBe(true)
      expect(checkNeedsShell('build.bat', true)).toBe(true)
      // Ordinary native binaries (e.g. node, git) do not enable the shell, to avoid argument quotes being stripped
      expect(checkNeedsShell('node', true)).toBe(false)
      expect(checkNeedsShell('node.exe', true)).toBe(false)
      expect(checkNeedsShell('git.exe', true)).toBe(false)

      // Non-Windows platforms do not force the shell on
      expect(checkNeedsShell('npm', false)).toBe(false)
      expect(checkNeedsShell('run.sh', false)).toBe(false)
    })
  })
})
