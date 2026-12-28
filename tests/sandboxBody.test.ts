/**
 * Shape fallback for execute orchestration code (agent/sandbox/body.ts) and node-object
 * folding in receipts (agent/sandbox/execute.ts):
 * - a statement written directly by the model (no function head) is no longer rejected by
 *   shape checks — wrap an anonymous async arrow and it runs;
 * - function shapes still go through the existing normalization, unchanged;
 * - node objects (the __node facade) are folded into plain data snapshots in the return
 *   value, instead of invalidating the whole batch of receipts.
 */
import { describe, expect, it } from 'vitest'
import { compileBody } from '../src/agent/sandbox/body'
import { foldNodes } from '../src/agent/sandbox/fold'

/** Same evaluation semantics as the real sandbox: if evaluation yields a function, call it with api */
async function runBody(body: string): Promise<unknown> {
  const evaluated = new Function('api', 'return (' + body + ')')()
  return typeof evaluated === 'function' ? await evaluated(undefined) : await evaluated
}

describe('语句体兜底', () => {
  it('直接写一段语句（自己 return）：编得过、跑得出结果', async () => {
    const compiled = compileBody('const r = 6 * 7\nreturn r')
    expect(compiled).toMatchObject({ ok: true })
    if (!compiled.ok) return
    expect(await runBody(compiled.body)).toBe(42)
  })

  it('语句体里的 await 也能用（外层补了 async）', async () => {
    const compiled = compileBody('const v = await Promise.resolve(7)\nreturn v')
    expect(compiled).toMatchObject({ ok: true })
    if (!compiled.ok) return
    expect(await runBody(compiled.body)).toBe(7)
  })

  it('函数形状照旧：((api)=>{…}) 不被二次包裹', () => {
    const compiled = compileBody('((api)=>{ return 1 })')
    expect(compiled).toMatchObject({ ok: true })
    if (!compiled.ok) return
    expect(compiled.body).not.toContain('(async (api) => {')
  })

  it('真语法错照旧拒绝（不是所有形状都该兜）', () => {
    expect(compileBody('const r = (').ok).toBe(false)
  })

  it('语法错带原 body 行列与片段，方便定点改', () => {
    const bad = compileBody('((api)=>{ const x = ; return x })')
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.content).toContain('body is invalid')
    expect(bad.content).toContain('Location: line 1, column')
    expect(bad.content).toContain('const x = ;')
    expect(bad.content).toContain('^')
  })

  it('整块 fence（偶数反引号）也点名 fence 修法，不再只靠奇偶性', () => {
    // Opening + closing fence = an even number of backticks: the old parity check stayed silent here
    const lines = [
      'const md = `# 标题',
      '```component',
      '<Notice type="seal">x</Notice>',
      '```',
      '`',
      'await api.files.write({ path: "a.md", content: md })',
      'return { ok: true }',
    ]
    const bad = compileBody(lines.join('\n'))
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.content).toContain('starting with a Markdown ``` fence')
    expect(bad.content).toContain('String.fromCharCode(96, 96, 96)')
    expect(bad.content).toContain('do not re-type the document')
    expect(bad.content).not.toContain('odd number of backticks')
  })

  it('长正文里漏转义的反引号：点名奇偶性和修法，不再误导成"没包匿名函数"', () => {
    // One unescaped backtick opens a template that swallows the rest of the code
    const bad = compileBody('const md = `第一段\nconst r = 1\nreturn r')
    expect(bad.ok).toBe(false)
    if (bad.ok) return
    expect(bad.content).toContain('odd number of backticks')
    expect(bad.content).toContain('api.relay')
    expect(bad.content).toContain('auto-wrapped')
    expect(bad.content).not.toContain('Write an anonymous function like')
  })
})

describe('回执折节点对象', () => {
  it('节点对象折成 uuid/kind/title/relations 的纯数据快照（getter/方法不外泄）', () => {
    const node = {
      uuid: 'doc-1',
      kind: 'doc',
      title: '极限',
      relations: [{ id: 'o:doc-1', type: 'down' }],
      __node: true,
    }
    Object.defineProperty(node, 'content', { get: () => Promise.resolve({}), enumerable: true })
    const folded = foldNodes({ note: 'x', n: node, list: [node] }) as Record<string, unknown>
    const foldedNode = folded.n as Record<string, unknown>
    expect(foldedNode).toEqual({
      __node: true,
      uuid: 'doc-1',
      kind: 'doc',
      title: '极限',
      relations: [{ id: 'o:doc-1', type: 'down' }],
    })
    expect('content' in foldedNode).toBe(false)
    // The same object in the list is folded too; plain data is kept as-is
    expect((folded.list as unknown[])[0]).toEqual(foldedNode)
    expect(folded.note).toBe('x')
  })

  it('循环引用换成一句说明，不再炸克隆', () => {
    const a: Record<string, unknown> = { name: 'a' }
    a.self = a
    expect(foldNodes(a)).toEqual({ name: 'a', self: '[circular reference]' })
  })
})
