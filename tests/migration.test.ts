import { describe, expect, it } from 'vitest'
import { compareVersions, stepOfLegacyVersion } from '../src/lib/migration/version'
import { planChain } from '../src/lib/migration/engine'
import {
  LATEST_SCHEMA_STEP,
  latestStep,
  MIGRATION_SCRIPTS,
  RELEASED_SCHEMA_STEP,
  registerMigrationScript,
} from '../src/lib/migration/scripts'
import type { MigrationContext, MigrationScript } from '../src/lib/migration/types'
import { flattenGoalNodes } from '../src/lib/migration/flattenGoalNodes'
import type { StorageEntry } from '../src/lib/native'

describe('Migration System', () => {
  describe('compareVersions', () => {
    it('correctly compares version numbers', () => {
      expect(compareVersions('0.6.3', '0.7.0')).toBe(-1)
      expect(compareVersions('0.7.0', '0.6.3')).toBe(1)
      expect(compareVersions('0.6.3', '0.6.3')).toBe(0)
      expect(compareVersions('0.7.0', '0.7.1')).toBe(-1)
      expect(compareVersions('1.0.0', '0.9.9')).toBe(1)
    })
  })

  /**
   * The migration system switched to a step-number scheme (see the file header in lib/migration/types.ts):
   * the step number follows "how many times the data shape changed", not the release version. What is
   * pinned here is the step number, not a version-range assertion like "0.6.3 will be planned to 0.7.0".
   */
  describe('序号制：脚本清单的不变量', () => {
    it('序号从 1 起、连续、唯一、升序', () => {
      const steps = MIGRATION_SCRIPTS.map((s) => s.step)
      expect(steps.length).toBeGreaterThan(0)
      expect(new Set(steps).size).toBe(steps.length)
      expect(steps).toEqual([...steps].sort((a, b) => a - b))
      expect(steps).toEqual(steps.map((_, i) => i + 1))
    })

    it('LATEST_SCHEMA_STEP 是从清单算出来的，不是手写常量', () => {
      const max = Math.max(...MIGRATION_SCRIPTS.map((s) => s.step))
      expect(LATEST_SCHEMA_STEP).toBe(max)
      expect(latestStep()).toBe(max)
    })

    it('RELEASED_SCHEMA_STEP 不超过最新序号（发版后要把它推到当时的最新）', () => {
      expect(RELEASED_SCHEMA_STEP).toBeLessThanOrEqual(LATEST_SCHEMA_STEP)
      expect(RELEASED_SCHEMA_STEP).toBeGreaterThanOrEqual(0)
    })

    it('真脚本在册：1 大纲树→结构图、2 拓扑重建、3 节点文件合并、4 目标节点同级平铺、5 V4 扁平全图、6 抹平大纲、7 笔记转文件、8 超级文档/课堂转文件、9 试卷转文件', () => {
      expect(MIGRATION_SCRIPTS.map((s) => s.id)).toEqual([
        'm1-outline-to-structure',
        'm2-structure-topology',
        'm3-node-single-file',
        'm4-flatten-goal-nodes',
        'm5-v4-flat-graph',
        'm6-flatten-outlines',
        'm7-notes-to-files',
        'm8-superdocs-classrooms-to-files',
        'm9-exams-to-files',
      ])
      expect(MIGRATION_SCRIPTS.map((s) => s.step)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9])
    })

    it('同一序号或同一 id 不能注册两次（否则执行顺序没有意义）', () => {
      const dup: MigrationScript = {
        step: 1,
        id: 'm-dup-step',
        title: '重复序号',
        summary: '',
        changes: [],
        migrate: async () => ({ ok: true, step: 1, modifiedFiles: [] }),
      }
      const before = MIGRATION_SCRIPTS.length
      registerMigrationScript(dup)
      expect(MIGRATION_SCRIPTS.length).toBe(before)
    })
  })

  describe('stepOfLegacyVersion：老 schema.json 的版本号折算', () => {
    it('0.7.0 之前算 0（一次迁移都没跑过）', () => {
      expect(stepOfLegacyVersion('0.6.3')).toBe(0)
      expect(stepOfLegacyVersion('')).toBe(0)
    })

    it('0.7.0 / 0.7.1 分别折算成第 1 / 第 2 次', () => {
      expect(stepOfLegacyVersion('0.7.0')).toBe(1)
      expect(stepOfLegacyVersion('0.7.1')).toBe(2)
    })

    it('比已知版本更新的一律算最新（不会因为版本号没登记就漏跑）', () => {
      expect(stepOfLegacyVersion('0.9.9')).toBe(2)
    })
  })

  describe('planChain', () => {
    it('已是最新时返回空链', () => {
      const plan = planChain(LATEST_SCHEMA_STEP, LATEST_SCHEMA_STEP)
      expect(plan.isUpToDate).toBe(true)
      expect(plan.scripts.length).toBe(0)
    })

    it('从 0 开始会把全部脚本按序排出来', () => {
      const plan = planChain(0, LATEST_SCHEMA_STEP)
      expect(plan.isUpToDate).toBe(false)
      expect(plan.scripts.map((s) => s.step)).toEqual(MIGRATION_SCRIPTS.map((s) => s.step))
      expect(plan.currentStep).toBe(0)
      expect(plan.targetStep).toBe(LATEST_SCHEMA_STEP)
    })

    it('只跑比当前序号大的（重跑不会把老脚本再跑一遍）', () => {
      const plan = planChain(1, LATEST_SCHEMA_STEP)
      expect(plan.scripts.map((s) => s.step)).toEqual(
        MIGRATION_SCRIPTS.filter((s) => s.step > 1).map((s) => s.step),
      )
    })

    it('目标序号是上限：给了 1 就只跑到第 1 次', () => {
      const plan = planChain(0, 1)
      expect(plan.scripts.map((s) => s.step)).toEqual([1])
      expect(plan.targetStep).toBe(1)
    })

    it('数据序号比代码还新时标记 dataAhead，不能静默当成「已是最新」', () => {
      // Scenario: the local machine ran the unreleased 5th migration, then before release it was merged into the 4th
      const plan = planChain(LATEST_SCHEMA_STEP + 1, LATEST_SCHEMA_STEP)
      expect(plan.scripts).toEqual([])
      expect(plan.dataAhead).toBe(true)

      const normal = planChain(0, LATEST_SCHEMA_STEP)
      expect(normal.dataAhead).toBe(false)
    })
  })

  describe('Script Execution', () => {
    it('executes a migration script and transforms data', async () => {
      const store: Record<string, unknown> = {
        'users/test/state.json': {
          dataVersion: 'old',
        },
      }

      const logs: string[] = []
      const ctx: MigrationContext = {
        uid: 'test',
        userDir: 'users/test',
        storage: {
          readJson: async <T>(rel: string) => (store[rel] as T) ?? null,
          writeJson: async (rel: string, data: unknown) => {
            store[rel] = data
            return true
          },
          readYaml: async () => null,
          writeYaml: async () => true,
          readText: async () => null,
          writeText: async () => true,
          listDir: async () => [],
          removePath: async () => true,
          mkdir: async () => true,
        },
        log: (msg) => logs.push(msg),
      }

      const testScript: MigrationScript = {
        step: 99,
        id: 'test-upgrade',
        title: 'Test Upgrade',
        summary: 'Test data migration',
        changes: ['Update dataVersion to new'],
        migrate: async (context) => {
          const state = await context.storage.readJson<Record<string, unknown>>('users/test/state.json')
          if (state) {
            state.dataVersion = 'new'
            await context.storage.writeJson('users/test/state.json', state)
          }
          return {
            ok: true,
            step: 99,
            modifiedFiles: ['users/test/state.json'],
          }
        },
      }

      const res = await testScript.migrate(ctx)
      expect(res.ok).toBe(true)
      expect(res.step).toBe(99)
      expect((store['users/test/state.json'] as { dataVersion?: string }).dataVersion).toBe('new')
    })
  })

  describe('flattenGoalNodes: 第 4 次迁移（目标节点同级平铺解耦）', () => {
    it('正确将多层嵌套节点平铺到目标直属的一级子目录，并安全搬迁工作区与清理旧路径', async () => {
      const files: Record<string, string> = {
        // Goal level and root node
        'users/u1/docs/微积分/goal.json': JSON.stringify({
          version: 1,
          id: 'g1',
          title: '微积分',
          question: '学懂微积分',
          rootNodeId: 'root',
          createdAt: 1000,
          updatedAt: 1000,
        }),
        'users/u1/docs/微积分/微积分.node.json': JSON.stringify({
          version: 1,
          id: 'root',
          title: '微积分',
          key: '微积分',
          description: '',
          parts: [{ kind: 'teaching', text: '# 微积分根节点' }],
          origin: 'user',
          status: 'learned',
          dependencies: [{ to: 'child1' }],
          createdAt: 1000,
          updatedAt: 1000,
        }),
        // First-level child node
        'users/u1/docs/微积分/极限/极限.node.json': JSON.stringify({
          version: 1,
          id: 'child1',
          title: '极限',
          key: '极限',
          description: '',
          parts: [{ kind: 'teaching', text: '# 极限内容' }],
          origin: 'user',
          status: 'learning',
          dependencies: [{ to: 'grandchild1' }],
          createdAt: 1001,
          updatedAt: 1001,
        }),
        // Legacy deeply nested child node (depth 5)
        'users/u1/docs/微积分/极限/导数/导数.node.json': JSON.stringify({
          version: 1,
          id: 'grandchild1',
          title: '导数',
          key: '导数',
          description: '',
          parts: [{ kind: 'teaching', text: '# 导数内容' }],
          origin: 'user',
          status: 'learning',
          dependencies: [],
          createdAt: 1002,
          updatedAt: 1002,
        }),
        // Workspace file inside the legacy nested node
        'users/u1/docs/微积分/极限/导数/workspace/calc.py': 'print("derivative")',
      }

      const logs: string[] = []
      const ctx: MigrationContext = {
        uid: 'u1',
        userDir: 'users/u1',
        storage: {
          readJson: async <T>(rel: string) => {
            const raw = files[rel]
            return raw ? (JSON.parse(raw) as T) : null
          },
          writeJson: async (rel: string, data: unknown) => {
            files[rel] = JSON.stringify(data)
            return true
          },
          readYaml: async () => null,
          writeYaml: async () => true,
          readText: async (rel: string) => files[rel] ?? null,
          writeText: async (rel: string, content: string) => {
            files[rel] = content
            return true
          },
          listDir: async (rel: string): Promise<StorageEntry[]> => {
            const prefix = rel.endsWith('/') ? rel : rel + '/'
            const entries = new Map<string, StorageEntry>()
            for (const path of Object.keys(files)) {
              if (path.startsWith(prefix)) {
                const sub = path.slice(prefix.length)
                const parts = sub.split('/')
                const name = parts[0]
                const isDir = parts.length > 1
                if (!entries.has(name)) {
                  entries.set(name, {
                    name,
                    dir: isDir,
                  })
                }
              }
            }
            return [...entries.values()]
          },
          removePath: async (rel: string) => {
            delete files[rel]
            // Also delete every entry prefixed with that directory
            const prefix = rel.endsWith('/') ? rel : rel + '/'
            for (const k of Object.keys(files)) {
              if (k.startsWith(prefix)) delete files[k]
            }
            return true
          },
          mkdir: async () => true,
          movePath: async (from: string, to: string) => {
            const fromPrefix = from.endsWith('/') ? from : from + '/'
            const toPrefix = to.endsWith('/') ? to : to + '/'
            for (const k of Object.keys(files)) {
              if (k.startsWith(fromPrefix)) {
                const rel = k.slice(fromPrefix.length)
                files[toPrefix + rel] = files[k]
                delete files[k]
              }
            }
            return true
          },
        },
        log: (msg) => logs.push(msg),
      }

      // Run the migration
      const res = await flattenGoalNodes.migrate(ctx)
      expect(res.ok).toBe(true)
      expect(res.step).toBe(4)

      // Verify the flattened structure: the derivative node should live under docs/微积分/导数/, not docs/微积分/极限/导数/
      expect(files['users/u1/docs/微积分/导数/导数.node.json']).toBeDefined()
      expect(files['users/u1/docs/微积分/导数/workspace/calc.py']).toBe('print("derivative")')

      // The old multi-level nested files should have been deleted
      expect(files['users/u1/docs/微积分/极限/导数/导数.node.json']).toBeUndefined()
      expect(files['users/u1/docs/微积分/极限/导数/workspace/calc.py']).toBeUndefined()

      // Verify the migrated node files are self-consistent
      const nodeFiles = Object.entries(files).filter(([k]) => k.startsWith('users/u1/docs/微积分/') && k.endsWith('.node.json'))
      const parsed = nodeFiles.map(([, v]) => JSON.parse(v) as { title: string })
      expect(parsed.length).toBe(3)
      expect(parsed.map((n) => n.title).sort()).toEqual(['导数', '微积分', '极限'])
      // Verify idempotency: running again skips outright
      const rerun = await flattenGoalNodes.migrate(ctx)
      expect(rerun.ok).toBe(true)
      expect(rerun.details).toContain('已在同一级存储（已迁移过）')
    })
  })
})

