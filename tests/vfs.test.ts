/**
 * 响应式 VFS 与声明式文件实体测试套件。
 */
import { describe, expect, it, beforeEach } from 'vitest'
import {
  FILE_ENTITIES,
  ReactiveVfsBus,
  generateDataManifestPrompt,
  matchEntity,
  normalizeRelativePath,
  quickHash,
  resolveEntityPath,
  syncVfsEventToStore,
} from '../src/vfs'
import type { LearnStore } from '../src/learn/types'
import { emptyLearnStore } from '../src/learn/store/empty'
import { normalizeKey } from '../src/learn/v4/view'
import { getAllNodes } from '../src/learn/v4/selectors'
import { findNodeByPathOrDir } from '../src/vfs/storeSync'
import { docNode, goalRecord, makeV4Store } from './v4/storeFixture'

describe('VFS 声明式实体注册与路由匹配', () => {
  it('注册表实体定义自洽且非空', () => {
    expect(FILE_ENTITIES.length).toBeGreaterThan(0)
    for (const e of FILE_ENTITIES) {
      expect(e.id).toBeTruthy()
      expect(e.pattern).toBeTruthy()
    }
  })

  it('规范化相对路径：去除反斜杠与前导斜杠', () => {
    expect(normalizeRelativePath('docs\\math\\linear.md')).toBe('docs/math/linear.md')
    expect(normalizeRelativePath('/docs/math/linear.md/')).toBe('docs/math/linear.md')
    expect(normalizeRelativePath('///user//profile.json')).toBe('user/profile.json')
  })

  it('匹配教学文档正文 (node-doc)', () => {
    const match = matchEntity('docs/高等数学/极限/极限.md')
    expect(match).not.toBeNull()
    expect(match?.entity.id).toBe('node-doc')
    expect(match?.entity.category).toBe('document')
    expect(match?.entity.format).toBe('markdown')
    expect(match?.params.path).toBe('高等数学/极限')
    expect(match?.params.title).toBe('极限')
  })

  it('匹配个人笔记文档 (node-note)', () => {
    const match = matchEntity('docs/高等数学/微积分/导数.notes/错题本.md')
    expect(match).not.toBeNull()
    expect(match?.entity.id).toBe('node-note')
    expect(match?.entity.category).toBe('document')
    expect(match?.params.path).toBe('高等数学/微积分')
    expect(match?.params.title).toBe('导数')
    expect(match?.params.name).toBe('错题本')
  })

  it('匹配节点元数据与状态 (node-meta)', () => {
    const match = matchEntity('docs/微积分/极限/极限.meta.json')
    expect(match).not.toBeNull()
    expect(match?.entity.id).toBe('node-meta')
    expect(match?.entity.category).toBe('data')
    expect(match?.entity.format).toBe('json')
    expect(match?.params.title).toBe('极限')
  })

  it('匹配结构化大纲 (node-outline)', () => {
    const match = matchEntity('docs/线性代数/矩阵/outline.json')
    expect(match).not.toBeNull()
    expect(match?.entity.id).toBe('node-outline')
    expect(match?.entity.category).toBe('data')
    expect(match?.entity.itemShape).toContain('key')
    expect(match?.params.path).toBe('线性代数/矩阵')
  })

  it('匹配长期记忆与用户画像 (mind-memory & user-profile)', () => {
    const mMind = matchEntity('mind/exam-preference.json')
    expect(mMind?.entity.id).toBe('mind-memory')
    expect(mMind?.params.key).toBe('exam-preference')

    const mUser = matchEntity('user/profile.json')
    expect(mUser?.entity.id).toBe('user-profile')
    expect(mUser?.entity.category).toBe('data')
  })

  it('反向路径解析 (resolveEntityPath)', () => {
    const path = resolveEntityPath('node-outline', { path: '计算机网络/传输层' })
    expect(path).toBe('docs/计算机网络/传输层/outline.json')

    const notePath = resolveEntityPath('node-note', {
      path: '物理/力学',
      title: '牛顿定律',
      name: '错题摘录',
    })
    expect(notePath).toBe('docs/物理/力学/牛顿定律.notes/错题摘录.md')
  })

  it('自动派生给 Agent 的 Data Manifest 契约提示词完整有效', () => {
    const manifest = generateDataManifestPrompt()
    expect(manifest).toContain('数据资产契约与文件存储规范')
    expect(manifest).toContain('node-doc')
    expect(manifest).toContain('node-meta')
    expect(manifest).toContain('node-outline')
    expect(manifest).toContain('JSON.parse')
    expect(manifest).toContain('反序列化数据结构')
  })
})

describe('VFS 响应式总线与防回环过滤 (ReactiveVfsBus)', () => {
  let bus: ReactiveVfsBus

  beforeEach(() => {
    bus = new ReactiveVfsBus()
  })

  it('quickHash 输出确定性哈希', () => {
    const h1 = quickHash('hello world')
    const h2 = quickHash('hello world')
    const h3 = quickHash('different text')
    expect(h1).toBe(h2)
    expect(h1).not.toBe(h3)
  })

  it('自发写入自动被判定为 Echo 回声并被拦截', async () => {
    const filePath = 'docs/高数/outline.json'
    const content = JSON.stringify({ intro: '导论', children: [] })

    // 尚未写入时不是 echo
    expect(bus.isEcho(filePath, content)).toBe(false)

    // 执行写入
    await bus.write(filePath, content, { source: 'ui' })

    // 刚刚写入同一内容时，判定为自发 echo
    expect(bus.isEcho(filePath, content)).toBe(true)

    // 如果外部改动了内容（hash 变了），不是 echo，必须放行
    const modifiedContent = JSON.stringify({ intro: '由外部VSCode改动的导论', children: [] })
    expect(bus.isEcho(filePath, modifiedContent)).toBe(false)
  })

  it('实体级与精确路径级订阅收到写入变更通知', async () => {
    const filePath = 'docs/高数/outline.json'
    const payload = { intro: '极限入门', children: [{ key: '1', title: '定义', summary: '描述' }] }

    let entityFired = false
    let pathFired = false
    let receivedData: unknown = null

    // 订阅实体
    const unsubEntity = bus.subscribeEntity('node-outline', (ev) => {
      entityFired = true
      receivedData = ev.data
    })

    // 订阅路径
    const unsubPath = bus.subscribePath(filePath, (ev) => {
      pathFired = true
      expect(ev.relativePath).toBe('docs/高数/outline.json')
    })

    await bus.write(filePath, payload, { source: 'vfs' })

    expect(entityFired).toBe(true)
    expect(pathFired).toBe(true)
    expect(receivedData).toEqual(payload)

    // 取消订阅后再写，不再触发
    unsubEntity()
    unsubPath()
    entityFired = false
    pathFired = false

    await bus.write(filePath, { intro: '新导论', children: [] }, { source: 'vfs' })
    expect(entityFired).toBe(false)
    expect(pathFired).toBe(false)
  })

  it('外部通知变更 (notifyExternalChange) 自动同步缓存并派发事件', () => {
    const filePath = 'user/profile.json'
    const rawContent = JSON.stringify({ nickname: '张三', masteredSkills: ['TS'] })

    let fired = false
    bus.subscribeEntity('user-profile', (ev) => {
      fired = true
      expect(ev.source).toBe('watcher')
      expect((ev.data as { nickname: string })?.nickname).toBe('张三')
    })

    bus.notifyExternalChange({
      path: filePath,
      content: rawContent,
      source: 'watcher',
    })

    expect(fired).toBe(true)
    expect(bus.getCached<{ nickname: string }>(filePath)?.nickname).toBe('张三')
  })

  it('文件删除事件正确清理缓存并通知订阅者', () => {
    const filePath = 'docs/物理/temp.json'
    bus.notifyExternalChange({
      path: filePath,
      action: 'delete',
      source: 'agent',
    })

    expect(bus.getCached(filePath)).toBeUndefined()
  })
})

describe('VFS 到 LearnStore 的响应式双向同步 (storeSync)', () => {
  const createMockStore = (): LearnStore => ({
    ...emptyLearnStore(),
    activeGoalId: 'goal_1',
    activeNodeId: 'node_1',
    nodes: {
      node_1: { id: 'node_1', goalId: 'goal_1', kind: 'doc', title: '导数', createdAt: 1000, updatedAt: 1000, legacyKey: '导数', data: { teaching: '旧教学内容', description: '导数基础', status: 'learning', annotationIds: [], origin: 'ai' } },
    },
    edges: [],
    goals: [{ id: 'goal_1', title: '微积分', rootNodeId: 'node_1', question: '微积分', createdAt: 1000, updatedAt: 1000 }],
  })

  const nodesOf = (s: LearnStore) => getAllNodes(s)
  it('超级文档写入实时同步到 node.superdocs', () => {
    const store = createMockStore()
    const htmlContent = '<h1>极限动态演化</h1><p>演示</p>'
    const next = syncVfsEventToStore(
      {
        path: 'docs/微积分/导数/superdocs/极限动态演化.html',
        relativePath: 'docs/微积分/导数/superdocs/极限动态演化.html',
        content: htmlContent,
        action: 'write',
        source: 'vfs',
      },
      store,
    )

    const node = nodesOf(next).filter((n) => n.kind === 'superdoc')
    expect(node).toHaveLength(1)
    expect(node[0]?.title).toBe('极限动态演化')
    expect((node[0]?.data as { html?: string })?.html).toBe(htmlContent)
  })

  it('试卷写入实时同步到 store.exams', () => {
    const store = createMockStore()
    const examJson = JSON.stringify({
      id: 'ex_123',
      nodeId: 'node_1',
      goalId: 'goal_1',
      title: '导数随堂测试',
      kind: 'quiz',
      level: 'easy',
      minutes: 10,
      questions: [{ id: 'q1', type: 'single', stem: '导数定义', points: 1 }],
      attempts: [],
    })

    const next = syncVfsEventToStore(
      {
        path: 'docs/微积分/导数/exams/ex_123.json',
        relativePath: 'docs/微积分/导数/exams/ex_123.json',
        content: examJson,
        action: 'write',
        source: 'vfs',
      },
      store,
    )

    expect(nodesOf(next).filter((n) => n.kind === 'exam')).toHaveLength(1)
    expect(nodesOf(next).find((n) => n.kind === 'exam')?.id).toBe('ex_123')
    expect((nodesOf(next).find((n) => n.kind === 'exam')?.data as { exam?: unknown; title?: string })?.title ?? nodesOf(next).find((n) => n.kind === 'exam')?.title).toBe('导数随堂测试')
    expect((nodesOf(next).find((n) => n.kind === 'exam')?.data as { minutes?: number })?.minutes).toBe(10)
  })

  it('教学文档与笔记写入实时同步', () => {
    const store = createMockStore()
    const nextDoc = syncVfsEventToStore(
      {
        path: 'docs/微积分/导数/导数.md',
        relativePath: 'docs/微积分/导数/导数.md',
        content: '# 新教学正文',
        action: 'write',
        source: 'vfs',
      },
      store,
    )
    expect((nextDoc.nodes.node_1?.data as { teaching?: string }).teaching).toBe('# 新教学正文')

    const nextNote = syncVfsEventToStore(
      {
        path: 'docs/微积分/导数.notes/错题.md',
        relativePath: 'docs/微积分/导数.notes/错题.md',
        content: '错题记录',
        action: 'write',
        source: 'vfs',
      },
      store,
    )
    expect(getAllNodes(nextNote).filter((n) => n.kind === 'note')).toHaveLength(1)
    expect(getAllNodes(nextNote).find((n) => n.kind === 'note')?.title).toBe('错题')
    expect((getAllNodes(nextNote).find((n) => n.kind === 'note')?.data as { content?: string })?.content).toBe('错题记录')
  })

  it('元数据 .meta.json 实时同步描述与掌握状态', () => {
    const store = createMockStore()
    const next = syncVfsEventToStore(
      {
        path: 'docs/微积分/导数.meta.json',
        relativePath: 'docs/微积分/导数.meta.json',
        content: JSON.stringify({ description: '新描述', status: 'mastered' }),
        action: 'write',
        source: 'vfs',
      },
      store,
    )
    expect((next.nodes.node_1?.data as { description?: string }).description).toBe('新描述')
    expect((next.nodes.node_1?.data as { status?: string }).status).toBe('mastered')
  })

  /**
   * 大纲这条路要格外当心：磁盘那份是 Agent 自己落的 `{节点}.outline.json`，
   * 条目只有 { title, summary }（工作流里就是这么教的——key 由标题生成）。
   * 同步时必须补齐 key，否则 store 里的条目全是 undefined key：
   * 大纲页永远认不出「已经建出来的子目标」，思维导图的占位节点还会塌成同一个 id。
   */
  it('大纲文件同步回 store 时按标题补齐 key，并去掉重名条目', () => {
    const store = createMockStore()
    const next = syncVfsEventToStore(
      {
        path: 'docs/微积分/导数.outline.json',
        relativePath: 'docs/微积分/导数.outline.json',
        content: JSON.stringify({
          intro: '导数这一层怎么走',
          children: [
            { title: '导数的定义', summary: '从极限看' },
            { title: '四则运算法则', summary: '加减乘除' },
            { title: '导数的定义', summary: '写重了的一条' },
            { title: '   ', summary: '空标题的这一条会被丢掉' },
          ],
        }),
        action: 'write',
        source: 'vfs',
      },
      store,
    )

    const outline = (next.nodes[Object.keys(next.nodes).find((id) => next.nodes[id].kind === 'outline') ?? '']?.data as { intro?: string; children?: { title: string; key: string }[] })
    expect(outline?.intro).toBe('导数这一层怎么走')
    expect((outline?.children ?? []).map((c) => c.title)).toEqual(['导数的定义', '四则运算法则'])
    // 关键：每条都得有 key
    for (const c of outline?.children ?? []) {
      expect(typeof c.key).toBe('string')
      expect(c.key.length).toBeGreaterThan(0)
    }
    expect((outline?.children ?? [])[0].key).toBe(normalizeKey('导数的定义'))
  })

  it('只写了 intro 的大纲文件也照样同步进去（children 缺失时按空清单处理）', () => {
    const store = createMockStore()
    const next = syncVfsEventToStore(
      {
        path: 'docs/微积分/导数.outline.json',
        relativePath: 'docs/微积分/导数.outline.json',
        content: JSON.stringify({ intro: '只写了导语' }),
        action: 'write',
        source: 'vfs',
      },
      store,
    )
    const rec = next.nodes[Object.keys(next.nodes).find((id) => next.nodes[id].kind === 'outline') ?? '']
    expect((rec?.data as { intro?: string }).intro).toBe('只写了导语')
    expect((rec?.data as { children?: unknown[] }).children ?? []).toEqual([])
  })
})

describe('VFS 事件反查节点：旧 o: 节点 id 也必须按落盘编码匹配', () => {
  it('nodes / workspaces 路径都能认回原节点', () => {
    const store = makeV4Store([docNode('o:d1', '旧大纲', 'g1')], [goalRecord('g1', '目标')])
    expect(findNodeByPathOrDir(store, 'goals/g1/nodes/o%3ad1.json')?.id).toBe('o:d1')
    expect(findNodeByPathOrDir(store, 'goals/g1/workspaces/o%3ad1/report.md')?.id).toBe('o:d1')
    // 不存在的编码不能误伤
    expect(findNodeByPathOrDir(store, 'goals/g1/nodes/o%3ad2.json')).toBeUndefined()
  })
})







