import { describe, expect, it } from 'vitest'
import { parseYoudao } from '../docs/examples/wordbook/src/youdao'

/** Regression: Youdao puts `l.i` in the `tr[].l.i` array; parsing must take the Chinese and drop the English dictionary. */
describe('有道词条解析', () => {
  it('取两条中文释义与音标', () => {
    const body = JSON.stringify({
      ec: {
        word: [
          {
            ukphone: 'tuːl',
            usphone: 'tuːl',
            trs: [
              { tr: [{ l: { i: ['n. 工具；手段'] } }] },
              { tr: [{ l: { i: ['v. 用工具制作'] } }] },
            ],
          },
        ],
      },
    })
    expect(parseYoudao(body)).toEqual({
      meaning: 'n. 工具；手段\nv. 用工具制作',
      phonetic: '/tuːl/',
    })
  })

  it('也接受没有 tr 包一层的形状，并去重', () => {
    const body = JSON.stringify({
      ec: { word: [{ trs: [{ l: { i: 'adj. 普遍的' } }, { l: { i: 'adj. 普遍的' } }] }] },
    })
    expect(parseYoudao(body)).toEqual({ meaning: 'adj. 普遍的' })
  })

  it('没有词条 / JSON 坏了都返回 null', () => {
    expect(parseYoudao('{}')).toBeNull()
    expect(parseYoudao('not json')).toBeNull()
    expect(parseYoudao(JSON.stringify({ ec: { word: [] } }))).toBeNull()
  })
})
