// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClassroomTTSAdapter } from '../src/learn/classroom/ttsAdapter'

class FakeAudio {
  static instances: FakeAudio[] = []
  src = ''
  preload = ''
  playbackRate = 1
  currentTime = 0
  playCalls = 0
  pauseCalls = 0
  loadCalls = 0
  listeners = new Map<string, Set<() => void>>()

  constructor() {
    FakeAudio.instances.push(this)
  }

  play(): Promise<void> {
    this.playCalls += 1
    return Promise.resolve()
  }

  pause(): void {
    this.pauseCalls += 1
  }

  load(): void {
    this.loadCalls += 1
  }

  addEventListener(type: string, fn: () => void): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set())
    this.listeners.get(type)!.add(fn)
  }

  removeEventListener(type: string, fn: () => void): void {
    this.listeners.get(type)?.delete(fn)
  }

  emit(type: string): void {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn()
  }
}

function seedPreloaded(adapter: ClassroomTTSAdapter, text: string, audioUrl: string): void {
  const cache = (adapter as unknown as {
    preloadCache: Map<string, { text: string; audioUrl?: string; readyPromise: Promise<void> }>
  }).preloadCache
  cache.set(text, { text, audioUrl, readyPromise: Promise.resolve() })
}

describe('ClassroomTTSAdapter singleton narration lane', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    FakeAudio.instances = []
  })

  it('reuses one audio element and stops the previous narration before starting a new one', async () => {
    vi.stubGlobal('Audio', FakeAudio)
    const adapter = new ClassroomTTSAdapter()
    seedPreloaded(adapter, '第一句讲解', 'data:audio/wav;base64,RklSU1Q=')
    seedPreloaded(adapter, '第二句讲解', 'data:audio/wav;base64,U0VDT05E')

    const first = adapter.speak('第一句讲解')
    const firstAudio = FakeAudio.instances[0]!
    expect(firstAudio.playCalls).toBe(1)
    expect(firstAudio.src).toBe('data:audio/wav;base64,RklSU1Q=')

    const second = adapter.speak('第二句讲解')
    expect(FakeAudio.instances).toHaveLength(1)
    expect(firstAudio.pauseCalls).toBe(1)
    expect(firstAudio.playCalls).toBe(2)
    expect(firstAudio.src).toBe('data:audio/wav;base64,U0VDT05E')
    expect((adapter as unknown as { audioEl: unknown }).audioEl).toBe(firstAudio)

    await expect(first.finished).resolves.toBeUndefined()
    second.stop()
    await expect(second.finished).resolves.toBeUndefined()
  })

  it('natural end releases the lane without pausing on the next narration', async () => {
    vi.stubGlobal('Audio', FakeAudio)
    const adapter = new ClassroomTTSAdapter()
    seedPreloaded(adapter, '第一句讲解', 'data:audio/wav;base64,RklSU1Q=')
    seedPreloaded(adapter, '第二句讲解', 'data:audio/wav;base64,U0VDT05E')

    const first = adapter.speak('第一句讲解')
    const audio = FakeAudio.instances[0]!
    audio.emit('ended')
    await expect(first.finished).resolves.toBeUndefined()
    const pausesAfterEnd = audio.pauseCalls

    adapter.speak('第二句讲解')
    expect(audio.pauseCalls).toBe(pausesAfterEnd)
    expect(audio.src).toBe('data:audio/wav;base64,U0VDT05E')
  })
})