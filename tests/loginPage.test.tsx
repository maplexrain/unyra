// @vitest-environment happy-dom
/**
 * Login gate redesign: the behaviour contract is unchanged, the presentation is new.
 *
 * Covered here:
 * 1. No local explorers yet → the page opens straight into the create form;
 * 2. Explorer cards: clicking one stamps the seal, locks the deck, and fires onSignIn after
 *    LOGIN_STAMP_MS (not before);
 * 3. Switching between "choose existing" and "new explorer", and "back" clears the form;
 * 4. Hint is surfaced as an alert;
 * 5. API Key field reveals/hides and is forwarded (trimmed or undefined) to onCreate;
 * 6. The compact language menu opens and applies a locale through changeUiLocale.
 */
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { setLocale } from '../src/i18n'
import LoginPage, { LOGIN_STAMP_MS } from '../src/components/user/LoginPage'
import { changeUiLocale } from '../src/lib/uiLocale'
import type { User, UserProfile } from '../src/user/types'

vi.mock('../src/lib/uiLocale', () => ({
  changeUiLocale: vi.fn(() => Promise.resolve()),
}))

;((globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true)

let root: ReturnType<typeof createRoot> | null = null

afterEach(() => {
  act(() => root?.unmount())
  root = null
  vi.useRealTimers()
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

beforeAll(() => setLocale('zh'))

const profile = (nickname: string, extra: Partial<UserProfile> = {}): UserProfile => ({
  avatar: '',
  nickname,
  age: null,
  gender: 'undisclosed',
  language: 'zh',
  education: '',
  major: '',
  role: '',
  experience: '',
  skills: '',
  ...extra,
})

const user = (id: string, nickname: string, extra?: Partial<UserProfile>): User => ({
  id,
  profile: profile(nickname, extra),
  createdAt: 1,
  updatedAt: 1,
})

const USERS: User[] = [
  user('u1', '小明', { role: 'student', major: '计算机' }),
  user('u2', '阿远'),
]

function render(ui: React.ReactElement): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root!.render(ui))
  return host
}

function click(el: Element) {
  act(() => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

/** For clicks whose handler awaits onCreate — flush the promise inside act to avoid warnings */
async function clickAsync(el: Element) {
  await act(async () => {
    el.dispatchEvent(new MouseEvent('click', { bubbles: true }))
  })
}

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function findButton(host: HTMLElement, text: string): HTMLButtonElement {
  const btn = Array.from(host.querySelectorAll('button')).find((b) => (b.textContent ?? '').includes(text))
  if (!btn) throw new Error(`button not found: ${text}`)
  return btn as HTMLButtonElement
}

const noop = () => {}

describe('LoginPage：布局重做后的交互契约', () => {
  it('没有本地用户时直接进入新建表单，昵称为空时不能提交', async () => {
    const onCreate = vi.fn()
    const host = render(createElement(LoginPage, { users: [], onSignIn: noop, onCreate }))
    expect(host.querySelector('[role="tablist"]')).toBeNull()
    expect(host.textContent).toContain('创建初始探索者')

    const submit = findButton(host, '进入 Unyra')
    expect(submit.disabled).toBe(true)

    const nickname = host.querySelector('#moji-login-nickname') as HTMLInputElement
    setInputValue(nickname, '  小远  ')
    expect(submit.disabled).toBe(false)

    await clickAsync(submit)
    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(onCreate).toHaveBeenCalledWith({ nickname: '小远' }, undefined)
  })

  it('有用户时展示探索者卡牌；点击后先盖印并锁定，延时结束后才 onSignIn', () => {
    vi.useFakeTimers()
    const onSignIn = vi.fn()
    const host = render(createElement(LoginPage, { users: USERS, onSignIn, onCreate: noop }))

    expect(host.querySelector('.login-deck__grid')).not.toBeNull()
    expect(host.querySelectorAll('[role="tab"]').length).toBe(2)
    const cards = host.querySelectorAll<HTMLButtonElement>('.login-user:not(.login-user--new)')
    expect(cards.length).toBe(2)
    expect(cards[0].textContent).toContain('小明')
    expect(cards[1].textContent).toContain('阿远')

    click(cards[1])
    expect(onSignIn).not.toHaveBeenCalled()
    expect(cards[1].className).toContain('is-stamping')
    expect(cards[1].querySelector('.login-user__stamp')).not.toBeNull()
    expect(cards[0].disabled).toBe(true)

    act(() => {
      vi.advanceTimersByTime(LOGIN_STAMP_MS - 1)
    })
    expect(onSignIn).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(onSignIn).toHaveBeenCalledTimes(1)
    expect(onSignIn).toHaveBeenCalledWith('u2')
  })

  it('卡牌上的「新建用户」与分段切换都能进入新建表单，「返回」回到卡牌并清空输入', () => {
    const host = render(createElement(LoginPage, { users: USERS, onSignIn: noop, onCreate: noop }))

    click(host.querySelector('.login-user--new')!)
    expect(host.querySelector('.login-form')).not.toBeNull()
    expect(host.textContent).toContain('开启新的探索旅程')

    const nickname = host.querySelector('#moji-login-nickname') as HTMLInputElement
    setInputValue(nickname, '临时')
    click(findButton(host, '返回'))
    expect(host.querySelector('.login-deck__grid')).not.toBeNull()

    click(findButton(host, '新建探索者'))
    const again = host.querySelector('#moji-login-nickname') as HTMLInputElement
    expect(again.value).toBe('')
  })

  it('hint 以 alert 展示', () => {
    const host = render(
      createElement(LoginPage, { users: USERS, onSignIn: noop, onCreate: noop, hint: '登录失败：用户不存在' }),
    )
    const alert = host.querySelector('[role="alert"]')
    expect(alert).not.toBeNull()
    expect(alert!.textContent).toContain('登录失败：用户不存在')
  })

  it('API Key 可切换显隐，提交时去除首尾空白后传给 onCreate', async () => {
    const onCreate = vi.fn()
    const host = render(createElement(LoginPage, { users: USERS, onSignIn: noop, onCreate }))
    click(findButton(host, '新建探索者'))

    const key = host.querySelector('#moji-login-key') as HTMLInputElement
    expect(key.type).toBe('password')

    const reveal = host.querySelector('.login-field__reveal') as HTMLButtonElement
    click(reveal)
    expect(key.type).toBe('text')
    click(reveal)
    expect(key.type).toBe('password')

    setInputValue(host.querySelector('#moji-login-nickname') as HTMLInputElement, '新同学')
    setInputValue(key, '  sk-test-123  ')
    await clickAsync(findButton(host, '进入 Unyra'))

    expect(onCreate).toHaveBeenCalledTimes(1)
    expect(onCreate).toHaveBeenCalledWith({ nickname: '新同学' }, 'sk-test-123')
  })

  it('语言菜单可展开并调用 changeUiLocale', () => {
    const host = render(createElement(LoginPage, { users: USERS, onSignIn: noop, onCreate: noop }))
    const trigger = host.querySelector('button[aria-label="切换语言"]') as HTMLButtonElement
    expect(trigger).not.toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('[role="menu"]')).toBeNull()

    click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const menu = host.querySelector('[role="menu"]')
    expect(menu).not.toBeNull()

    const items = menu!.querySelectorAll('button[role="menuitemradio"]')
    expect(items.length).toBeGreaterThan(1)
    const en = menu!.querySelector('button[lang="en"]') as HTMLButtonElement
    expect(en).not.toBeNull()
    click(en)
    expect(vi.mocked(changeUiLocale)).toHaveBeenCalledWith('en')
    expect(host.querySelector('[role="menu"]')).toBeNull()
  })

  it('新建表单不再展示说明文案，API Key 下方只保留 DeepSeek 官方链接', () => {
    const host = render(createElement(LoginPage, { users: [], onSignIn: noop, onCreate: noop }))
    expect(host.textContent).not.toContain('选择一个探索者继续')
    expect(host.textContent).not.toContain('登录后可在「用户」里补全画像')
    expect(host.textContent).not.toContain('选填。填了会为你创建')
    expect(host.textContent).not.toContain('目前是本地账号')

    const linksBox = host.querySelector('.login-field__links') as HTMLElement
    expect(linksBox).not.toBeNull()
    expect(linksBox.textContent).toContain('充值：')
    expect(linksBox.textContent).toContain('生成 key：')
    const links = Array.from(linksBox.querySelectorAll<HTMLAnchorElement>('a'))
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      'https://platform.deepseek.com/top_up',
      'https://platform.deepseek.com/api_keys',
    ])
  })

  it('首屏不再出现「归一」，展示无边框、放大的 UNY 动画标志与 Unyra 品牌行', () => {
    const host = render(createElement(LoginPage, { users: USERS, onSignIn: noop, onCreate: noop }))
    expect(host.textContent).not.toContain('归一')
    expect(host.querySelector('.login-headline')).toBeNull()

    // The mark sits directly in the lockup (no framed plate / square baseplate around it)
    const lockup = host.querySelector('.login-lockup') as HTMLElement
    expect(lockup).not.toBeNull()
    const logo = lockup.querySelector('svg.login-logo') as SVGSVGElement
    expect(logo).not.toBeNull()
    expect(logo.getAttribute('aria-label')).toBe('Unyra 标志')
    expect(logo.querySelector('.login-logo__ribbon')).not.toBeNull()
    expect(logo.querySelector('.login-logo__head')).not.toBeNull()
    expect(lockup.querySelector('.login-brand__name')?.textContent).toBe('Unyra')
    // No legacy boxed mark wrapper remains
    expect(host.querySelector('.login-brand__mark')).toBeNull()
  })
})