// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import ClassroomStage from '../src/components/learn/classroom/ClassroomStage'
import ClassroomView from '../src/components/learn/classroom/ClassroomView'
import ClassroomControls from '../src/components/learn/classroom/ClassroomControls'
import { StageViewport } from '../src/learn/classroom/StageViewport'
import type { LearnStore } from '../src/learn/types'
import type { LessonCourse, SubtitleStyleConfig } from '../src/learn/classroom/types'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const roots: Array<{ root: ReturnType<typeof createRoot>; host: HTMLElement }> = []

function mount(element: ReturnType<typeof createElement>): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  act(() => root.render(element))
  roots.push({ root, host })
  return host
}

function hover(el: Element): void {
  act(() => {
    el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
  })
}

afterEach(() => {
  for (const { root, host } of roots.splice(0)) {
    act(() => root.unmount())
    host.remove()
  }
})

const subtitleStyle: SubtitleStyleConfig = {
  fontSize: 22,
  color: '#ffffff',
  strokeWidth: 1.2,
  strokeColor: '#000000',
  bgMode: 'translucent',
}

describe('Classroom UI polish', () => {
  it('clicking the classroom canvas toggles play/pause', () => {
    const onTogglePlay = vi.fn()
    const host = mount(
      createElement(ClassroomStage, {
        onViewportReady: () => {},
        onTogglePlay,
        status: 'idle',
      }),
    )
    const stage = host.querySelector<HTMLElement>('[data-classroom-stage]')!
    expect(stage).toBeTruthy()
    expect(stage.className).toContain('classroom-stage')
    act(() => stage.click())
    expect(onTogglePlay).toHaveBeenCalledOnce()
  })

  it('classroom canvas scales to cover the host edge-to-edge', () => {
    const host = document.createElement('div')
    document.body.appendChild(host)
    const viewport = new StageViewport(host)
    const wrapper = host.querySelector<HTMLElement>('.lesson-stage-wrapper')!
    Object.defineProperty(wrapper, 'clientWidth', { configurable: true, value: 1000 })
    Object.defineProperty(wrapper, 'clientHeight', { configurable: true, value: 1080 })
    viewport.recalculateScale()
    const canvas = host.querySelector<HTMLElement>('.lesson-stage-canvas')!
    const scale = Number(/scale\(([^)]+)\)/.exec(canvas.style.transform)?.[1])
    expect(scale).toBeCloseTo(1, 5)
    viewport.destroy()
    host.remove()
  })

  it('removes the boxed scene/source header actions, bottom timeline and right-side tool cluster', () => {
    const course: LessonCourse = {
      courseId: 'c1',
      title: '测试课堂',
      scenes: [
        {
          id: 's1',
          title: '开场',
          html: '<div id="box">画面内容</div>',
          actions: [],
        },
      ],
    }
    const store = { nodes: {}, edges: [] } as unknown as LearnStore
    const host = mount(
      createElement(ClassroomView, {
        classroomId: 'classroom-1',
        store,
        courseOverride: course,
      }),
    )
    expect(host.querySelector('[data-classroom-stage]')).toBeTruthy()
    expect(host.querySelector('header button')).toBeNull()
    expect(host.textContent).not.toContain('编辑源码')
    expect(host.textContent).not.toContain('关联资源')
    expect(host.textContent).not.toMatch(/画面\s*1\s*\/\s*1/)
    expect(host.textContent).not.toContain('暂无演播动作轴')
    expect(host.querySelector('[title]')).toBeTruthy()
    const titles = [...host.querySelectorAll('[title]')].map((el) => el.getAttribute('title'))
    expect(titles).not.toContain('查看/编辑课件 DSL (JSON)')
    expect(titles).not.toContain('导出视频')
  })

  it('subtitle button toggles on click and shows settings on hover without a standalone settings button', () => {
    const onToggleSubtitle = vi.fn()
    const host = mount(
      createElement(ClassroomControls, {
        status: 'idle',
        playbackRate: 1,
        onTogglePlay: () => {},
        onPrevBeat: () => {},
        onNextBeat: () => {},
        onSetRate: () => {},
        onReplay: () => {},
        isFullscreen: false,
        onToggleFullscreen: () => {},
        showSubtitle: true,
        onToggleSubtitle,
        subtitleStyle,
        onChangeSubtitleStyle: () => {},
      }),
    )
    const subtitleButton = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('字幕'),
    )!
    expect(subtitleButton).toBeTruthy()
    act(() => subtitleButton.click())
    expect(onToggleSubtitle).toHaveBeenCalledOnce()
    expect(subtitleButton.parentElement?.querySelector('[title="字幕样式配置"]')).toBeNull()

    expect(host.textContent).not.toContain('字号大小')
    hover(subtitleButton)
    expect(host.textContent).toContain('字幕显示与样式')
    expect(host.textContent).toContain('字号大小')
  })

  it('sound button toggles mute on click and shows volume settings on hover', () => {
    const host = mount(
      createElement(ClassroomControls, {
        status: 'idle',
        playbackRate: 1,
        onTogglePlay: () => {},
        onPrevBeat: () => {},
        onNextBeat: () => {},
        onSetRate: () => {},
        onReplay: () => {},
        isFullscreen: false,
        onToggleFullscreen: () => {},
        showSubtitle: true,
        onToggleSubtitle: () => {},
        subtitleStyle,
        onChangeSubtitleStyle: () => {},
      }),
    )
    const soundButton = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('音效'),
    )!
    expect(soundButton).toBeTruthy()
    expect(soundButton.parentElement?.querySelector('[title="音效音量设置"]')).toBeNull()
    expect(host.textContent).not.toContain('主音量')
    hover(soundButton)
    expect(host.textContent).toContain('课堂伴音与音效')
    expect(host.textContent).toContain('主音量')
    act(() => soundButton.click())
    expect(soundButton.getAttribute('title')).toMatch(/关闭|开启/)
  })

  it('playback speed is a hover button instead of an inline strip', () => {
    const onSetRate = vi.fn()
    const host = mount(
      createElement(ClassroomControls, {
        status: 'idle',
        playbackRate: 1,
        onTogglePlay: () => {},
        onPrevBeat: () => {},
        onNextBeat: () => {},
        onSetRate,
        onReplay: () => {},
        isFullscreen: false,
        onToggleFullscreen: () => {},
        showSubtitle: true,
        onToggleSubtitle: () => {},
        subtitleStyle,
        onChangeSubtitleStyle: () => {},
      }),
    )
    const speedButton = host.querySelector<HTMLButtonElement>('button[title="播放速度"]')!
    expect(speedButton.textContent).toContain('1x')
    expect(host.textContent).not.toContain('0.75x')
    hover(speedButton)
    expect(host.textContent).toContain('0.75x')
    const option = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('1.5x'),
    )!
    act(() => option.click())
    expect(onSetRate).toHaveBeenCalledWith(1.5)
  })
})