// @vitest-environment happy-dom
/**
 * `buildPageIdentityScript` is an expression injected into the guest: here it runs for
 * real in the DOM, pinning "title + icon URL" — the title line and the small icon before
 * it on the web card are filled by it.
 */
import { describe, expect, it, beforeEach } from 'vitest'
import { buildPageIdentityScript } from '../src/learn/web/webIdentity'

type Identity = { title: string; icon: string }

/** Evaluate in jsdom's global (the same page environment when injected into the guest) */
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
    // Set the link first, then the title: document.title creates a <title> element; writing it before innerHTML would be wiped out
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
