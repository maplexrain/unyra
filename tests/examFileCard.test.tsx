// @vitest-environment happy-dom
/** Exam file card: empty paper + registered gloss library give "content generation"; questions present give "exam"; "generate paper" no longer appears. */
import { act, type ReactElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ExamBody } from '../src/components/learn/structure/cards/ExamBody'
import type { LearnStore } from '../src/learn/types'
import type { CardView } from '../src/components/learn/structure/structureView'
import type { ExamActions, NodeDocActions } from '../src/components/learn/explorer/types'

function card(empty: boolean, viewer: 'exam' | undefined = 'exam', spec: string | null = 'exam'): CardView {
  return {
    uuid: 'f1',
    kind: 'file',
    title: '小测',
    subtitle: empty ? '还没有题' : '3 题',
    x: 0,
    y: 0,
    file: {
      fileKind: 'local',
      url: '@files/a.exam.xml',
      ...(viewer ? { viewer } : {}),
      ...(spec ? { spec } : {}),
      empty,
    },
  } as unknown as CardView
}

let root: Root | null = null
let host: HTMLDivElement | null = null
function mount(ui: ReactElement) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(ui))
}
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

const store = { nodes: {}, edges: [], goals: [] } as unknown as LearnStore
const docs = {} as NodeDocActions
const exams = {} as ExamActions

describe('ExamBody 试卷文件', () => {
  it('空卷显示内容生成，点击派给 agent', () => {
    const onGenerate = vi.fn()
    mount(
      <ExamBody
        card={card(true)}
        store={store}
        docs={docs}
        exams={exams}
        leafOwnerNodeId="doc1"
        onGenerateFileContent={onGenerate}
      />,
    )
    const btn = [...host!.querySelectorAll('button')].find((b) => b.textContent?.includes('内容生成'))
    expect(btn).toBeTruthy()
    expect(host!.textContent).not.toContain('生成试卷')
    act(() => btn!.click())
    expect(onGenerate).toHaveBeenCalledWith('f1')
  })

  it('有题显示考试按钮', () => {
    mount(<ExamBody card={card(false)} store={store} docs={docs} exams={exams} leafOwnerNodeId="doc1" />)
    expect(host!.textContent).toContain('开始考试')
    expect(host!.textContent).not.toContain('内容生成')
  })

  it('没有 viewer 标记、只靠 .exam.xml 后缀也按试卷卡处理', () => {
    mount(
      <ExamBody
        card={card(true, undefined)}
        store={store}
        docs={docs}
        exams={exams}
        leafOwnerNodeId="doc1"
        onGenerateFileContent={() => {}}
      />,
    )
    expect(host!.textContent).toContain('内容生成')
  })

  it('文件类型没在说明库登记就不给「内容生成」', () => {
    mount(
      <ExamBody
        card={card(true, 'exam', null)}
        store={store}
        docs={docs}
        exams={exams}
        leafOwnerNodeId="doc1"
        onGenerateFileContent={() => {}}
      />,
    )
    expect(host!.textContent).not.toContain('内容生成')
  })
})
