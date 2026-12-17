// @vitest-environment happy-dom
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { createElement, act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const state = { phase: 'idle' as 'idle' | 'recording' | 'working' | 'error' }
  return {
    state,
    startRecording: vi.fn(async () => {
      state.phase = 'recording'
    }),
    stopRecording: vi.fn(async () => {
      state.phase = 'idle'
    }),
    cancelRecording: vi.fn(() => {
      state.phase = 'idle'
    }),
    clearVoiceMessage: vi.fn(),
  }
})

vi.mock('../src/lib/capabilities', () => ({ capsSttOn: () => true }))
vi.mock('../src/lib/voice/session', () => ({
  startRecording: mocks.startRecording,
  stopRecording: mocks.stopRecording,
  cancelRecording: mocks.cancelRecording,
  clearVoiceMessage: mocks.clearVoiceMessage,
  voiceState: () => ({ phase: mocks.state.phase, seconds: 0, level: 0, message: '' }),
}))

import { usePushToTalk } from '../src/lib/voice/usePushToTalk'

function TestInput() {
  const [value, setValue] = useState('')
  const handlers = usePushToTalk({
    enabled: true,
    onInsertSpace: () => setValue((v) => v + ' '),
  })
  return createElement('textarea', {
    value,
    onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => handlers.onKeyDown(e),
    onKeyUp: (e: React.KeyboardEvent<HTMLTextAreaElement>) => handlers.onKeyUp(e),
    onBlur: handlers.onBlur,
    onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => setValue(e.target.value),
  })
}

function mount() {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => {
    root.render(createElement(TestInput))
  })
  const textarea = host.querySelector('textarea') as HTMLTextAreaElement
  return { host, root, textarea }
}

function key(type: 'keydown' | 'keyup', opts: Partial<KeyboardEventInit> = {}) {
  return new KeyboardEvent(type, { key: ' ', code: 'Space', bubbles: true, cancelable: true, ...opts })
}

describe('push-to-talk Space shortcut', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.state.phase = 'idle'
    mocks.startRecording.mockClear()
    mocks.stopRecording.mockClear()
    mocks.cancelRecording.mockClear()
  })
  afterEach(() => {
    vi.useRealTimers()
    document.body.innerHTML = ''
  })

  it('a quick Space tap inserts one space and does not start recording', async () => {
    const { root, textarea } = mount()
    const down = key('keydown')
    act(() => {
      textarea.dispatchEvent(down)
    })
    expect(down.defaultPrevented).toBe(true)
    expect(mocks.startRecording).not.toHaveBeenCalled()

    const up = key('keyup')
    act(() => {
      textarea.dispatchEvent(up)
    })
    expect(textarea.value).toBe(' ')
    expect(mocks.startRecording).not.toHaveBeenCalled()
    expect(mocks.stopRecording).not.toHaveBeenCalled()
    act(() => root.unmount())
  })

  it('holding Space starts recording and releasing stops it without inserting a space', async () => {
    const { root, textarea } = mount()
    act(() => {
      textarea.dispatchEvent(key('keydown'))
    })
    await act(async () => {
      vi.advanceTimersByTime(349)
    })
    expect(mocks.startRecording).not.toHaveBeenCalled()
    await act(async () => {
      vi.advanceTimersByTime(1)
      await Promise.resolve()
    })
    expect(mocks.startRecording).toHaveBeenCalledTimes(1)
    expect(mocks.state.phase).toBe('recording')

    // Auto-repeat keydown while held must not insert spaces or stop recording
    const repeat = key('keydown', { repeat: true })
    act(() => {
      textarea.dispatchEvent(repeat)
    })
    expect(repeat.defaultPrevented).toBe(true)

    act(() => {
      textarea.dispatchEvent(key('keyup'))
    })
    expect(mocks.stopRecording).toHaveBeenCalledTimes(1)
    expect(textarea.value).toBe('')
    act(() => root.unmount())
  })

  it('cancels a still-opening microphone if Space is released before recording begins', async () => {
    mocks.startRecording.mockImplementationOnce(async () => {
      // Stay idle while the microphone is still opening
    })
    const { root, textarea } = mount()
    act(() => {
      textarea.dispatchEvent(key('keydown'))
    })
    await act(async () => {
      vi.advanceTimersByTime(350)
      await Promise.resolve()
    })
    expect(mocks.startRecording).toHaveBeenCalledTimes(1)
    act(() => {
      textarea.dispatchEvent(key('keyup'))
    })
    expect(mocks.cancelRecording).toHaveBeenCalledTimes(1)
    expect(mocks.stopRecording).not.toHaveBeenCalled()
    expect(textarea.value).toBe('')
    act(() => root.unmount())
  })
})