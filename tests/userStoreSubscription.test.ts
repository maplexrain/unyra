import { describe, expect, it, vi } from 'vitest'

/*
 * The agent writes the avatar/profile from outside React (userInfo.setAvatar -> updateUser).
 * These cases pin the store's change notification, which is what lets App refresh the top bar,
 * the user list and the user-center draft without a reload.
 */
vi.mock('../src/lib/storage', () => ({
  listDir: vi.fn(async () => []),
  readYaml: vi.fn(async () => null),
  writeYaml: vi.fn(async () => undefined),
  removePath: vi.fn(async () => undefined),
  userRel: (...parts: string[]) => parts.join('/'),
}))

describe('user store subscription', () => {
  it('notifies subscribers after updateUser writes a new profile', async () => {
    const store = await import('../src/user/store')
    await store.bootstrapUsers()
    const user = store.listUsers()[0]
    const listener = vi.fn()
    const unsubscribe = store.subscribeUsers(listener)

    const updated = await store.updateUser(user.id, { avatar: 'asset:avatar-new.png' })

    expect(updated?.profile.avatar).toBe('asset:avatar-new.png')
    expect(store.getUser(user.id)?.profile.avatar).toBe('asset:avatar-new.png')
    expect(listener).toHaveBeenCalledTimes(1)

    unsubscribe()
    await store.updateUser(user.id, { avatar: 'asset:avatar-newer.png' })
    expect(listener).toHaveBeenCalledTimes(1)
  })
})