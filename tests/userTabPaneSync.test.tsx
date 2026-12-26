// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { User, UserProfile } from '../src/user/types'
import { emptyProfile } from '../src/user/types'

vi.mock('../src/components/user/UserAvatar', () => ({
  default: ({ profile }: { profile: UserProfile }) =>
    React.createElement('span', { 'data-testid': 'avatar' }, profile.avatar || 'text'),
}))

import UserTabPane from '../src/components/user/UserTabPane'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const userWithAvatar = (avatar: string): User => ({
  id: 'u1',
  profile: { ...emptyProfile(), nickname: 'Maxwell', avatar },
  createdAt: 1,
  updatedAt: 1,
})

const props = {
  activeUserId: 'u1',
  onSelect: () => undefined,
  onCreate: () => undefined,
  onUpdate: () => undefined,
  onDelete: () => undefined,
  onSignOut: () => undefined,
  onToast: () => undefined,
}

let root: ReturnType<typeof createRoot> | null = null
let host: HTMLDivElement | null = null

afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = null
  host = null
})

describe('UserTabPane external profile sync', () => {
  it('adopts an avatar written by the agent', () => {
    host = document.createElement('div')
    document.body.appendChild(host)
    root = createRoot(host)

    act(() => {
      root!.render(<UserTabPane {...props} users={[userWithAvatar('asset:old.png')]} />)
    })
    expect(host.querySelector('[data-testid="avatar"]')?.textContent).toBe('asset:old.png')

    act(() => {
      root!.render(<UserTabPane {...props} users={[userWithAvatar('asset:new.png')]} />)
    })
    expect(host.querySelector('[data-testid="avatar"]')?.textContent).toBe('asset:new.png')
  })
})