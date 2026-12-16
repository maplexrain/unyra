// @vitest-environment happy-dom
/**
 * The "Format" entry in the source editor's bottom status bar: it appears only for
 * writable files whose suffix can be formatted. The actual Prettier transform is
 * verified in tests/formatSource.test.ts; this checks the UI entry only.
 */
import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import SourceEditor from '../src/components/learn/SourceEditor'

function renderEditor(props: { ext?: string; readOnly?: boolean; label?: string }): string {
  return renderToStaticMarkup(
    <SourceEditor
      value="export default {}"
      onChange={() => {}}
      state="saved"
      label={props.label ?? 'doc-design/example.tsx'}
      ext={props.ext}
      readOnly={props.readOnly}
    />,
  )
}

describe('SourceEditor 格式化入口', () => {
  it('可写 .tsx 文件显示格式化按钮', () => {
    const html = renderEditor({ ext: '.tsx' })
    expect(html).toContain('格式化源码')
    expect(html).toContain('>格式化<')
  })

  it('只读文件不显示格式化按钮', () => {
    const html = renderEditor({ ext: '.tsx', readOnly: true })
    expect(html).not.toContain('格式化源码')
  })

  it('未知文本后缀不显示按钮', () => {
    const html = renderEditor({ ext: '.txt' })
    expect(html).not.toContain('格式化源码')
  })
})
