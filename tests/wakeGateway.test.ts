import { afterEach, describe, expect, it } from 'vitest'
import type { ChannelMessage } from '../src/agent/types'
import {
  WAKE_SOURCES,
  appendWakeNote,
  setRoleWorkDispatcher,
  wakeInstruction,
  wakeMarkOf,
  type RoleInjectedTurnRequest,
  type RoleWorkDispatcher,
} from '../src/learn/roleWork/wake'
import { groupPeer } from '../src/learn/roleWork/channels'

function makeHost(overrides: Partial<RoleWorkDispatcher> & {
  running?: boolean
  onStart?: (req: RoleInjectedTurnRequest) => void
  onNote?: (req: Parameters<NonNullable<RoleWorkDispatcher['appendSilentInbound']>>[0], envelope: ChannelMessage) => void
} = {}): RoleWorkDispatcher {
  const { running = false, onStart, onNote, ...rest } = overrides
  return {
    isConversationRunning: () => running,
    resolveRoleConversation: () => 'c1',
    startRoleTurn: () => {},
    appendChannel: () => {},
    startInjectedRoleTurn: (req) => {
      onStart?.(req)
      return true
    },
    appendSilentInbound: (req, envelope) => {
      onNote?.(req, envelope)
    },
    ...rest,
  }
}

afterEach(() => setRoleWorkDispatcher(null))

describe('wake gateway: source table', () => {
  it('declares hidden/channel per source and derives divider marks', () => {
    expect(WAKE_SOURCES.user).toMatchObject({ hidden: false, channel: 'user' })
    expect(WAKE_SOURCES.group).toMatchObject({ hidden: false, channel: 'group' })
    expect(WAKE_SOURCES.workflow).toMatchObject({ hidden: true })
    expect(WAKE_SOURCES.schedule).toMatchObject({ hidden: true, mark: 'Scheduled start' })
    expect(WAKE_SOURCES['claim-watchdog']).toMatchObject({ hidden: true, mark: 'System wake-up' })
    expect(wakeMarkOf('schedule')).toBe('Scheduled start')
    expect(wakeMarkOf('interactive')).toBe('Interactive')
    expect(wakeMarkOf('browser-handoff')).toBe('Browser')
    expect(wakeMarkOf('claim-watchdog')).toBe('System wake-up')
    expect(wakeMarkOf('resume')).toBe('Resume')
    expect(wakeMarkOf('compact')).toBe('Compact context')
    // explicit mark wins over the source default
    expect(wakeMarkOf('schedule', 'Custom mark')).toBe('Custom mark')
  })
})

describe('wakeInstruction', () => {
  it('rejects when no host is registered', () => {
    setRoleWorkDispatcher(null)
    expect(wakeInstruction({ conversationId: 'c1', text: 'go', source: 'schedule' })).toEqual({ ok: false, mode: 'rejected' })
    expect(appendWakeNote({ conversationId: 'c1', text: 'note' })).toBe(false)
  })

  it('starts a hidden instruction with the source mark when idle', () => {
    const started: RoleInjectedTurnRequest[] = []
    setRoleWorkDispatcher(() => makeHost({ onStart: (req) => started.push(req) }))
    const res = wakeInstruction({ conversationId: 'c1', text: 'check plan', source: 'schedule' })
    expect(res).toEqual({ ok: true, mode: 'started' })
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({
      conversationId: 'c1',
      text: 'check plan',
      source: 'schedule',
      mark: 'Scheduled start',
    })
  })

  it('queues by default even while the conversation is running', () => {
    const started: RoleInjectedTurnRequest[] = []
    setRoleWorkDispatcher(() => makeHost({ running: true, onStart: (req) => started.push(req) }))
    const res = wakeInstruction({ conversationId: 'c1', text: 'queued', source: 'workflow' })
    expect(res).toEqual({ ok: true, mode: 'started' })
    expect(started).toHaveLength(1)
  })

  it('writes a group note when ifRunning=note and the target is running', () => {
    const notes: Array<{ req: Parameters<NonNullable<RoleWorkDispatcher['appendSilentInbound']>>[0]; envelope: ChannelMessage }> = []
    const started: RoleInjectedTurnRequest[] = []
    setRoleWorkDispatcher(() => makeHost({
      running: true,
      onStart: (req) => started.push(req),
      onNote: (req, envelope) => notes.push({ req, envelope }),
    }))
    const res = wakeInstruction({
      conversationId: 'c1',
      role: 'examiner',
      goalId: 'g1',
      text: 'interaction submitted',
      source: 'interactive',
      ifRunning: 'note',
      noteChannel: 'group',
    })
    expect(res).toEqual({ ok: true, mode: 'noted' })
    expect(started).toHaveLength(0)
    expect(notes).toHaveLength(1)
    const note = notes[0]!
    expect(note.req).toMatchObject({
      conversationId: 'c1',
      role: 'examiner',
      goalId: 'g1',
      hidden: true,
      mark: 'Interactive',
    })
    expect(note.req.stamp.channel).toBe('group')
    expect(note.envelope.kind).toBe('group')
    expect(note.envelope.to).toEqual(groupPeer())
  })

  it('falls back to a silent note when the host cannot start an injected turn', () => {
    const notes: ChannelMessage[] = []
    setRoleWorkDispatcher(() => makeHost({
      // simulate a legacy/minimal host without startInjectedRoleTurn
      startInjectedRoleTurn: undefined,
      onNote: (_req, envelope) => notes.push(envelope),
    }))
    const res = wakeInstruction({
      conversationId: 'c1',
      text: 'handoff',
      source: 'browser-handoff',
      ifRunning: 'note',
      fallbackNote: true,
    })
    expect(res).toEqual({ ok: true, mode: 'noted' })
    expect(notes).toHaveLength(1)
    expect(notes[0]!.kind).toBe('user')
    expect(notes[0]!.text).toBe('handoff')
  })

  it('returns rejected when the host refuses and fallbackNote is off', () => {
    setRoleWorkDispatcher(() => makeHost({ startInjectedRoleTurn: () => false }))
    expect(wakeInstruction({ conversationId: 'c1', text: 'x', source: 'workflow' })).toEqual({ ok: false, mode: 'rejected' })
  })
})