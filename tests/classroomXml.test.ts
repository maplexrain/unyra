import { describe, expect, it } from 'vitest'
import type { LessonCourse } from '../src/learn/classroom/types'
import { auditCourse } from '../src/learn/classroom/audit'
import {
  emptyLessonXml,
  LESSON_XML_EXT,
  parseLessonXml,
  serializeLessonXml,
} from '../src/learn/classroom/xml'
import {
  emptySuperdocHtml,
  isSuperdocHtml,
  withSuperdocMarker,
} from '../src/learn/superdocFile'

const course: LessonCourse = {
  courseId: 'course_limits',
  title: '极限的定义',
  description: '用 ε-δ 语言重新看趋近',
  scenes: [
    {
      id: 's1',
      title: '开场',
      sfx: 'whoosh',
      html: '<div id="stage" class="scene"><h1 id="title">极限</h1></div>',
      actions: [
        { type: 'speak', text: '今天看一个反直觉的极限', blocking: true },
        { type: 'visual', verb: 'appear', target: 'stage' },
        {
          type: 'visual',
          verb: 'updateText',
          target: 'title',
          params: { text: 'ε 与 δ\n谁先谁后', duration: 450, color: '#fff' },
        },
        { type: 'wait', duration: 600, blocking: true },
      ],
    },
    {
      id: 's2',
      title: '收束',
      html: '<div id="end">结束</div>',
      actions: [{ type: 'speak', text: '记住这个顺序' }],
    },
  ],
}

describe('课堂 XML 标签语法', () => {
  it('序列化后是可手改的 lesson / scene / board / actions 结构', () => {
    const xml = serializeLessonXml(course)
    expect(xml).toContain('<lesson version="1"')
    expect(xml).toContain('<scene id="s1" title="开场" sfx="whoosh">')
    expect(xml).toContain('<board><![CDATA[<div id="stage"')
    expect(xml).toContain('<speak blocking="true"><![CDATA[今天看一个反直觉的极限]]></speak>')
    expect(xml).toContain('<visual verb="appear" target="stage"/>')
    expect(xml).toContain('<param name="text"><![CDATA[ε 与 δ')
    expect(xml).toContain('<wait duration="600"/>')
  })

  it('解析回来与 course 等价，且能过课堂结构体检', () => {
    const xml = serializeLessonXml(course)
    const parsed = parseLessonXml(xml)
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (!parsed.ok) return
    expect(parsed.course).toEqual(course)
    expect(auditCourse(parsed.course).errors).toEqual([])
  })

  it('支持手写的 <unyra-lesson>、actions 直接挂在 scene 下、param 文本', () => {
    const xml = `<?xml version="1.0"?>
      <unyra-lesson version="1" id="c1" title="手写课">
        <scene id="a" title="第一幕">
          <html><![CDATA[<div id="t">x</div>]]></html>
          <speak>第一句</speak>
          <visual verb="highlight" target="t"><param name="color">#ff0</param></visual>
        </scene>
      </unyra-lesson>`
    const parsed = parseLessonXml(xml)
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (!parsed.ok) return
    expect(parsed.course.title).toBe('手写课')
    expect(parsed.course.scenes[0].html).toContain('<div id="t">')
    expect(parsed.course.scenes[0].actions[1]).toMatchObject({
      type: 'visual',
      params: { color: '#ff0' },
    })
  })

  it('XML 残缺时明确报错，不把坏文件当空课堂', () => {
    const parsed = parseLessonXml('<lesson><scene></lesson>')
    expect(parsed.ok).toBe(false)
    if (!parsed.ok) expect(parsed.error).toContain('XML')
  })

  it('空课堂壳也能解析，扩展名固定为 .lesson.xml', () => {
    expect(LESSON_XML_EXT).toBe('.lesson.xml')
    const parsed = parseLessonXml(emptyLessonXml('空课堂'))
    expect(parsed.ok, parsed.ok ? '' : parsed.error).toBe(true)
    if (parsed.ok) expect(parsed.course.scenes).toEqual([])
  })
})

describe('超级文档 HTML 标记', () => {
  it('已有 head 时只插 meta，不重排正文', () => {
    const html = '<!doctype html><html><head><title>x</title></head><body><p>正文</p></body></html>'
    const out = withSuperdocMarker(html)
    expect(out).toContain('<head><meta name="unyra-viewer" content="superdoc"><title>x</title></head>')
    expect(out).toContain('<body><p>正文</p></body>')
    expect(isSuperdocHtml(out)).toBe(true)
  })

  it('给没有 html 壳的片段补完整文档，不丢正文', () => {
    const out = withSuperdocMarker('<div id="app">正文</div>')
    expect(out).toContain('<!doctype html>')
    expect(out).toContain('<div id="app">正文</div>')
    expect(isSuperdocHtml(out)).toBe(true)
  })

  it('普通 html 不会被误认成超级文档', () => {
    expect(isSuperdocHtml('<html><head><title>x</title></head></html>')).toBe(false)
    expect(isSuperdocHtml(emptySuperdocHtml('空'))).toBe(true)
  })
})
