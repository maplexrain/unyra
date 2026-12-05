// @vitest-environment happy-dom
/**
 * `buildPageIdentityScript` 是注入 guest 的一段表达式：这里在 DOM 里真跑一遍，
 * 钉住「标题 + 图标地址」两件事——网页卡上那行标题与标题前的小图标全靠它补。
 */
import { describe, expect, it, beforeEach } from 'vitest'
import { buildPageIdentityScript } from '../src/learn/web/webIdentity'

type Identity = { title: string; icon: string }

/** 在 jsdom 的全局里求值（注入 guest 时也是同一个页面环境） */
function run(): Identity {
  // eslint-disable-next-line no-new-func
  return new Function(`return ${buildPageIdentityScript()}`)() as Identity
}

describe('网页身份采集脚本', () => {
  beforeEach(() => {
    document.head.innerHTML = ''
    document.title = ''
    document.body.innerHTML = ''
  })

  it('取 document.title 与带 sizes 的 icon（转成绝对地址）', () => {
    // 先摆 link 再写 title：document.title 会生成一个 <title> 元素，写在 innerHTML 之前会被冲掉
    document.head.innerHTML =
      '<link rel="icon" sizes="32x32" href="/favicon-32.png"><link rel="shortcut icon" href="legacy.ico">'
    document.title = '  Coinbase - Buy and sell crypto  '
    const id = run()
    expect(id.title).toBe('Coinbase - Buy and sell crypto')
    expect(id.icon).toBe('http://localhost:3000/favicon-32.png')
  })

  it('没有 sizes 时用最后一个（HTML 里靠后的覆盖前面的）', () => {
    document.head.innerHTML = '<link rel="icon" href="/a.png"><link rel="icon" href="/b.ico">'
    document.title = 'A'
    expect(run().icon).toBe('http://localhost:3000/b.ico')
  })

  it('页面一个图标都没声明时退回站点根下的 /favicon.ico', () => {
    document.title = ''
    expect(run()).toEqual({ title: '', icon: 'http://localhost:3000/favicon.ico' })
  })
})
