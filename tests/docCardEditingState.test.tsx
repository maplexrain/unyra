// @vitest-environment happy-dom
/**
 * A claimed blank node is not "waiting for you to generate"; an agent is writing it. The card
 * shows a live editing state (with motion) and does not offer the manual generate action.
 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DocBody } from '../src/components/learn/structure/cards/DocBody'
import type { CardView } from '../src/components/learn/structure/structureView'

const blankDoc = {
  uuid: 'doc-1',
  kind: 'doc',
  blank: true,
  subtitle: '',
  excerpt: '',
} as unknown as CardView

describe('被认领的空文档卡片', () => {
  it('显示正在编辑状态与动画，不再显示生成入口', () => {
    const html = renderToStaticMarkup(
      <DocBody card={blankDoc} claimed onGenerateDoc={() => {}} />,
    )
    expect(html).toContain('topo-editing-label')
    expect(html).toContain('topo-editing-spin')
    expect(html).toContain('role="status"')
    expect(html).not.toContain('topo-btn')
  })

  it('未被认领时仍保留生成入口', () => {
    const html = renderToStaticMarkup(
      <DocBody card={blankDoc} onGenerateDoc={() => {}} />,
    )
    expect(html).toContain('topo-btn')
    expect(html).not.toContain('topo-editing-label')
  })
})