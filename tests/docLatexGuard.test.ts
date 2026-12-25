import { describe, expect, it } from 'vitest'
import { findLatexDamage, latexDamageError } from '../src/learn/latexGuard'

/* ---------- Fingerprint detection ---------- */

describe('findLatexDamage：认出 JS 转义吃反斜杠留下的指纹', () => {
  it('issue #198 的原样损坏：\\text/\\times 的 TAB、\\frac 的 FF、裸 approx', () => {
    const damaged = ['$$', '\u0009ext{扇出比 } F approx ', '\u000crac{数据页净可用空间}{主键长度 + 指针长度}', '$$'].join('')
    const findings = findLatexDamage(damaged)
    const reasons = findings.map((f) => f.reason).join('\n')
    expect(findings.length).toBeGreaterThanOrEqual(3)
    expect(reasons).toContain('[TAB]')
    expect(reasons).toContain('[FF]')
    expect(reasons).toContain('approx')
    // The control character must be rendered in the error message so the Agent can locate it
    expect(findings[0].snippet).toContain('[TAB]')
  })

  it('\\beta 的退格与 \\rho 的孤立回车也能认出来，行号按原文数', () => {
    const beta = findLatexDamage('# 标题\n\n公式 $\u0008eta$ 坏了')
    expect(beta).toHaveLength(1)
    expect(beta[0].line).toBe(3)
    expect(beta[0].reason).toContain('[BS]')

    const rho = findLatexDamage('第一行\n公式 ' + String.raw`$\rho$` + ' 正常，但 $\u000dho$ 坏了')
    expect(rho).toHaveLength(1)
    expect(rho[0].reason).toContain('[CR]')
  })

  it('公式内的制表符算损坏，代码块与行内代码里的不算', () => {
    expect(findLatexDamage('$a\u0009b$')).toHaveLength(1)
    expect(findLatexDamage(['```text', '$a\u0009b approx$', '```'].join('\n'))).toEqual([])
    expect(findLatexDamage('正文 `$a\u0009b approx$` 结束')).toEqual([])
  })

  it('回执给出列号与码位，并把事实和推测分开', () => {
    const damaged = '第一行\n12345\u000crac{净可用空间}{主键长度}'
    const finding = findLatexDamage(damaged)[0]
    expect(finding.line).toBe(2)
    expect(finding.column).toBe(6)
    expect(finding.codePoint).toBe(0x0c)
    expect(finding.fact).toContain('Form feed character [FF] (U+000C)')
    expect(finding.guess).toContain('\\frac')
    expect(finding.reason).not.toContain('多半')

    const error = latexDamageError(damaged) ?? ''
    expect(error).toContain('Line 2, column 6')
    expect(error).toContain('Likely:')
    expect(error).toContain('locate by the fact')
  })

  it('正常公式不误伤：修好的扇出比、\\text 里的英文散文、\\alpha、货币 $', () => {
    const ok = [
      String.raw`$$\text{扇出比 } F \approx \frac{\text{数据页净可用空间}}{\text{主键长度} + \text{指针长度（约 6 字节）}}$$`,
      String.raw`$1170 \times 1170 \approx \mathbf{1{,}368{,}900}$`,
      String.raw`$\text{left and right, sum and int are English words}$`,
      String.raw`正文提到 $x \in A$ 与 $\alpha + \beta$。`,
      '价格 $5 到 $10。',
    ].join('\n')
    expect(findLatexDamage(ok)).toEqual([])
  })
})

/* ---------- Write gate ---------- */

describe('latexDamageError：没问题时返回 null，免得给正常写入添噪音', () => {
  it('正常正文不误报', () => {
    expect(latexDamageError('# 标题\n\n正文没有公式')).toBeNull()
  })
})
