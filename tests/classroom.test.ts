// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import { sanitizeScene, sanitizeTtsText } from '../src/learn/classroom/sanitizer'
import { buildTimelineBeats, findBeatIndex } from '../src/learn/classroom/timeline'
import { ActionCompiler } from '../src/learn/classroom/ActionCompiler'
import { LessonScheduler } from '../src/learn/classroom/LessonScheduler'
import type { StageViewport } from '../src/learn/classroom/StageViewport'
import type { ITTSAdapter, LessonCourse, LessonScene } from '../src/learn/classroom/types'

describe('互动课堂 (Interactive Classroom) 核心逻辑与编译器测试', () => {
  describe('1. 编译器级校验与自愈层 (Sanitizer)', () => {
    it('清理口语文本：过滤 Markdown 符号、括号停顿提示等非朗读内容并保留句末标点', () => {
      const raw = '大家好！**欢迎**来到本节课（停顿2秒）。请看公式 $E=mc^2$ [点击查看] 详解。'
      const cleaned = sanitizeTtsText(raw)
      expect(cleaned).toBe('大家好！欢迎来到本节课。请看公式 E=mc^2 详解。')
    })

    it('安全过滤：剥离 <script> 标签与 on* 事件监听器', () => {
      const scene: LessonScene = {
        id: 's1',
        title: '测试安全',
        html: `
          <div id="c1" onclick="alert(1)">正常内容</div>
          <script>console.log('malicious');</script>
          <img id="img1" src="x" onerror="evil()" />
        `,
        actions: [
          { type: 'visual', verb: 'appear', target: 'c1' },
          { type: 'speak', text: '你好世界' },
        ],
      }
      const sanitized = sanitizeScene(scene)
      expect(sanitized.html).not.toContain('<script>')
      expect(sanitized.html).not.toContain('onclick')
      expect(sanitized.html).not.toContain('onerror')
      expect(sanitized.html).toContain('id="c1"')
    })

    it('悬空 Target 过滤：移除操控不存在 DOM 元素的非法视觉动作', () => {
      const scene: LessonScene = {
        id: 's1',
        title: '测试悬空 ID',
        html: '<div id="real_target">内容</div>',
        actions: [
          { type: 'visual', verb: 'appear', target: 'real_target' },
          { type: 'visual', verb: 'pulse', target: 'ghost_target' }, // dangling
          { type: 'speak', text: '讲解' },
        ],
      }
      const sanitized = sanitizeScene(scene)
      expect(sanitized.actions).toHaveLength(2)
      expect(sanitized.actions[0]).toEqual({ type: 'visual', verb: 'appear', target: 'real_target' })
      expect(sanitized.actions[1]).toEqual({ type: 'speak', text: '讲解', subtitle: '讲解' })
    })

    it('死隐藏元素自愈：初始带有 data-hidden 但无任何动作唤醒时自动移除', () => {
      const scene: LessonScene = {
        id: 's1',
        title: '测试死隐藏自愈',
        html: `
          <div id="item_revealed" data-hidden>会被唤醒</div>
          <div id="item_dead" data-hidden>永远没人唤醒</div>
        `,
        actions: [
          { type: 'visual', verb: 'appear', target: 'item_revealed' },
        ],
      }
      const sanitized = sanitizeScene(scene)
      // item_revealed keeps data-hidden until the action wakes it
      expect(sanitized.html).toMatch(/id="item_revealed"[^>]*data-hidden/)
      // item_dead should have data-hidden stripped by self-healing, so it is never stuck invisible as a ghost
      expect(sanitized.html).not.toMatch(/id="item_dead"[^>]*data-hidden/)
    })
  })

  describe('2. 无刻度节拍时间轴计算 (Timeline Beats)', () => {
    it('节拍聚合：连续非阻塞视觉动作 + 随后的阻塞动作聚合为一个节拍', () => {
      const course: LessonCourse = {
        courseId: 'c1',
        title: '测试课程',
        scenes: [
          {
            id: 'sc1',
            title: '画面一',
            html: '<div id="box1"></div><div id="box2"></div>',
            actions: [
              { type: 'visual', verb: 'appear', target: 'box1', blocking: false },
              { type: 'visual', verb: 'highlight', target: 'box2', blocking: false },
              { type: 'speak', text: '这是第一段讲解', blocking: true },
              { type: 'wait', duration: 500, blocking: true },
            ],
          },
        ],
      }

      const beats = buildTimelineBeats(course)
      expect(beats).toHaveLength(2)
      // The first beat aggregates 2 visual actions plus speak
      expect(beats[0].sceneIndex).toBe(0)
      expect(beats[0].startActionIndex).toBe(0)
      expect(beats[0].endActionIndex).toBe(2)
      expect(beats[0].visualActionCount).toBe(2)
      expect(beats[0].label).toContain('这是第一段讲解')

      // The second beat is the wait
      expect(beats[1].startActionIndex).toBe(3)
      expect(beats[1].visualActionCount).toBe(0)
      expect(beats[1].label).toContain('Pause beat (500ms)')
    })

    it('根据 (sceneIndex, actionIndex) 游标准确查找当前激活节拍索引', () => {
      const course: LessonCourse = {
        courseId: 'c1',
        title: '测试',
        scenes: [
          {
            id: 's1',
            title: 'S1',
            html: '<div></div>',
            actions: [
              { type: 'visual', verb: 'appear', target: 'a', blocking: false },
              { type: 'speak', text: 'Beat 1' },
              { type: 'speak', text: 'Beat 2' },
            ],
          },
        ],
      }
      const beats = buildTimelineBeats(course)
      expect(findBeatIndex(beats, 0, 0)).toBe(0)
      expect(findBeatIndex(beats, 0, 1)).toBe(0)
      expect(findBeatIndex(beats, 0, 2)).toBe(1)
    })
  })

  describe('3. 动作调度器与确定性快进 (LessonScheduler & Deterministic Seek)', () => {    it('支持播放、暂停与瞬时快进 (Instant Finish)', async () => {
      const mockElement = document.createElement('div')
      mockElement.id = 'target1'
      mockElement.setAttribute('data-hidden', '')

      // Mock StageViewport
      const mockViewport = {
        mountScene: vi.fn(),
        getElement: vi.fn((id: string) => (id === 'target1' ? mockElement : null)),
        queryAll: vi.fn(() => []),
      } as unknown as StageViewport

      const mockTTS: ITTSAdapter = {
        speak: vi.fn(() => ({
          pause: vi.fn(),
          resume: vi.fn(),
          stop: vi.fn(),
          finished: Promise.resolve(),
        })),
      }

      const compiler = new ActionCompiler(mockViewport, mockTTS)

      const course: LessonCourse = {
        courseId: 'c1',
        title: '测试快进',
        scenes: [
          {
            id: 'scene1',
            title: '画面 1',
            html: '<div id="target1" data-hidden></div>',
            actions: [
              { type: 'visual', verb: 'appear', target: 'target1', blocking: false },
              { type: 'speak', text: '欢迎', blocking: true },
              { type: 'speak', text: '第二句', blocking: true },
            ],
          },
        ],
      }

      let lastSnapshot: any = null
      const scheduler = new LessonScheduler(course, mockViewport, compiler, (s) => {
        lastSnapshot = s
      })

      // Instantly seek to action 2 (second utterance)
      scheduler.seekTo(0, 2)
      expect(mockViewport.mountScene).toHaveBeenCalledWith(course.scenes[0].html)
      // The appear action is replayed by instantFinish: data-hidden is removed
      expect(mockElement.hasAttribute('data-hidden')).toBe(false)
      expect(lastSnapshot.sceneIndex).toBe(0)
      expect(lastSnapshot.actionIndex).toBe(2)

      scheduler.destroy()
    })

    it('旧课件的 checkpoint 直接跳过，不会卡住播放', async () => {
      const mockViewport = {
        mountScene: vi.fn(),
        getElement: vi.fn(() => null),
        queryAll: vi.fn(() => []),
      } as unknown as StageViewport
      const speak = vi.fn(() => ({
        pause: vi.fn(),
        resume: vi.fn(),
        stop: vi.fn(),
        finished: Promise.resolve(),
      }))
      const compiler = new ActionCompiler(mockViewport, { speak } as unknown as ITTSAdapter)
      let last: any = null
      const course: LessonCourse = {
        courseId: 'legacy-checkpoint',
        title: '旧课',
        scenes: [
          {
            id: 's1',
            title: '旧画面',
            html: '<div></div>',
            actions: [
              { type: 'checkpoint', title: '旧检查点', blocking: true },
              { type: 'speak', text: '继续讲' },
            ],
          },
        ],
      }
      const scheduler = new LessonScheduler(course, mockViewport, compiler, (s) => {
        last = s
      })
      await scheduler.play()
      expect(speak).toHaveBeenCalledWith('继续讲', 1)
      expect(last.status).toBe('ended')
      scheduler.destroy()
    })
  })


  describe('4. 字幕配置、空课件与三句 TTS 预加载滑动窗口', () => {
    it('互动课堂初始为空课件，不占用默认演示模板', async () => {
      const { createDefaultLessonCourse } = await import('../src/learn/classroom/defaults')
      const course = createDefaultLessonCourse('微积分基础')
      expect(course.title).toBe('微积分基础')
      expect(course.scenes).toEqual([])
    })

    it('默认字幕配置：开启字幕，白字黑色描边', async () => {
      const { DEFAULT_SUBTITLE_SETTINGS } = await import('../src/learn/classroom/types')
      expect(DEFAULT_SUBTITLE_SETTINGS.showSubtitle).toBe(true)
      expect(DEFAULT_SUBTITLE_SETTINGS.style.color).toBe('#ffffff')
      expect(DEFAULT_SUBTITLE_SETTINGS.style.strokeColor).toBe('#000000')
      expect(DEFAULT_SUBTITLE_SETTINGS.style.strokeWidth).toBeGreaterThan(0)
    })

    it('节拍时间轴计算自动提取片段概要 Tooltip 预览与视觉动词详情', () => {
      const course: LessonCourse = {
        courseId: 'c1',
        title: '测试时间轴',
        scenes: [
          {
            id: 's1',
            title: '第 1 幕：引言',
            html: '<div id="box">内容</div>',
            actions: [
              { type: 'visual', verb: 'appear', target: 'box' },
              { type: 'visual', verb: 'highlight', target: 'box' },
              { type: 'speak', text: '大家好，欢迎来到互动课堂！', subtitle: '大家好，欢迎来到互动课堂！' },
            ],
          },
        ],
      }

      const beats = buildTimelineBeats(course)
      expect(beats).toHaveLength(1)
      expect(beats[0].sceneTitle).toBe('第 1 幕：引言')
      expect(beats[0].snippet).toBe('大家好，欢迎来到互动课堂！')
      expect(beats[0].visualActionCount).toBe(2)
      expect(beats[0].visualDetails).toEqual(['Fade in #box', 'Highlight element #box'])
    })

    it('调度器维护 3 句话 TTS 预加载缓冲区', () => {
      const preloadedTexts: string[] = []
      const mockTts: ITTSAdapter = {
        speak: vi.fn().mockReturnValue({
          pause: vi.fn(),
          resume: vi.fn(),
          stop: vi.fn(),
          finished: Promise.resolve(),
          ready: Promise.resolve(),
        }),
        preload: vi.fn().mockImplementation((text: string) => {
          preloadedTexts.push(text)
          return Promise.resolve()
        }),
      }

      const course: LessonCourse = {
        courseId: 'c2',
        title: '长课件预加载测试',
        scenes: [
          {
            id: 's1',
            title: '第一幕',
            html: '<div></div>',
            actions: [
              { type: 'speak', text: '第一句' },
              { type: 'speak', text: '第二句' },
            ],
          },
          {
            id: 's2',
            title: '第二幕',
            html: '<div></div>',
            actions: [
              { type: 'speak', text: '第三句' },
              { type: 'speak', text: '第四句' },
            ],
          },
        ],
      }

      const mockViewport = {
        mountScene: vi.fn(),
        destroy: vi.fn(),
      } as unknown as StageViewport

      const compiler = new ActionCompiler(mockViewport, mockTts)
      const scheduler = new LessonScheduler(course, mockViewport, compiler, () => {})

      // On instantiation it probes ahead and preloads the next 3 utterances
      expect(mockTts.preload).toHaveBeenCalled()
      expect(preloadedTexts).toEqual(['第一句', '第二句', '第三句'])
      scheduler.destroy()
    })

    it('内置工作流中注册了「生成课堂」工作流', async () => {
      const { builtinWorkflowRows } = await import('../src/learn/workflows')
      const rows = builtinWorkflowRows()
      const classroomWf = rows.find((w) => w.id === 'classroom')
      expect(classroomWf).toBeDefined()
      expect(classroomWf?.name).toBe('Generate classroom')
      expect(classroomWf?.params).toContain('target')
      expect(classroomWf?.runnable).toBe(true)
    })
  })
})

