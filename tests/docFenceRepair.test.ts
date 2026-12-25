/**
 * Repair of hand-escaped component fences on doc writes.
 *
 * A real process-feedback run wrote the whole handout with String.raw and escaped every inner
 * backtick, so the body stored a literal backslash before each ``` marker: node.update returned
 * ok:true plus six "bare <Notice>/<Plot>/… tag" warnings, and the model needed another turn to
 * rewrite the body with node.edit. The write path now repairs the marker itself.
 */
import { describe, expect, it } from 'vitest'
import { docKind } from '../src/learn/v4/kinds/doc'

const fence = '```'
const damaged = '\\' + fence + 'component\n<Notice type="info">\n  <div #title>note</div>\n</Notice>\n\\' + fence

describe('doc 写入修复手写转义围栏', () => {
  it('create 落库的是正常围栏，并在 diagnostics 说明修复条数', () => {
    const res = docKind.createData({ teaching: damaged })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    const data = res.data!
    expect(data.teaching).toBe('```component\n<Notice type="info">\n  <div #title>note</div>\n</Notice>\n```')
    expect(data.teaching).not.toContain('\\`')
    expect(res.diagnostics?.join('\n')).toContain('Repaired 2 hand-escaped fence marker(s)')
  })

  it('update 同样修复，且不再把裸标签当成正文问题', () => {
    const prev = { data: { teaching: '', description: '', status: 'learning' as const, origin: 'ai' as const } }
    const validate = docKind.validateUpdate!
    const res = validate(
      prev as never,
      { data: { teaching: damaged } },
      {} as never,
      undefined,
    )
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect(res.data?.teaching).toContain('```component')
    const diag = (res.diagnostics ?? []).join('\n')
    expect(diag).toContain('Repaired 2 hand-escaped fence marker(s)')
    expect(diag).not.toContain('is not wrapped in a ```component fence')
  })

  it('正常正文不产生修复提示', () => {
    const res = docKind.createData({ teaching: '正文 $x^2$' })
    expect(res.ok).toBe(true)
    if (!res.ok) return
    expect((res.diagnostics ?? []).join('\n')).not.toContain('Repaired')
  })
})