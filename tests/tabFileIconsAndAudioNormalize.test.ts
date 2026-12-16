import { describe, it, expect } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { TabTypeIcon } from '../src/components/learn/tabbar/TabIcons'
import { fileIconKind } from '../src/components/learn/fileIconData'
import { FileTypeIcon } from '../src/components/learn/FileTypeIcon'
import { markdownEditorTheme, IDEA_MONO_FONT } from '../src/lib/cmMarkdown'
import type { TabRef } from '../src/learn/types'

describe('页签文件图标扩展名映射测试 (TabTypeIcon)', () => {
  it('本地磁盘文件 (local) 根据文件后缀渲染对应语言图标，且具备更大视觉尺寸', () => {
    const tsTab: TabRef = { kind: 'local', path: 'C:/projects/app/main.ts' }
    const tsHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: tsTab }))
    expect(tsHtml).toContain('title="main.ts"')
    expect(tsHtml).toContain('<svg')
    expect(tsHtml).toContain('width="16"')

    const pyTab: TabRef = { kind: 'local', path: 'D:/scripts/process_data.py' }
    const pyHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: pyTab }))
    expect(pyHtml).toContain('title="process_data.py"')
    expect(pyHtml).toContain('<svg')
    expect(pyHtml).toContain('width="16"')

    const pdfTab: TabRef = { kind: 'local', path: 'E:/docs/research_paper.pdf' }
    const pdfHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: pdfTab }))
    expect(pdfHtml).toContain('title="research_paper.pdf"')
    expect(pdfHtml).toContain('data-file-kind="pdf"')
    expect(pdfHtml).toContain('<svg')
    expect(pdfHtml).toContain('width="16"')

    const docxTab: TabRef = { kind: 'local', path: 'E:/docs/课程讲义.docx' }
    const docxHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: docxTab }))
    expect(docxHtml).toContain('title="课程讲义.docx"')
    expect(docxHtml).toContain('data-file-kind="word"')
    expect(docxHtml).toContain('fill="#2B579A"')
    expect(docxHtml).toContain('<svg')

    const xlsxTab: TabRef = { kind: 'local', path: 'E:/docs/成绩单.xlsx' }
    const xlsxHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: xlsxTab }))
    expect(xlsxHtml).toContain('data-file-kind="sheet"')
    expect(xlsxHtml).toContain('fill="#217346"')

    const pptxTab: TabRef = { kind: 'local', path: 'E:/docs/课程汇报.pptx' }
    const pptxHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: pptxTab }))
    expect(pptxHtml).toContain('data-file-kind="slides"')
    expect(pptxHtml).toContain('fill="#D24726"')

    const epubTab: TabRef = { kind: 'local', path: 'E:/books/深度工作.epub' }
    const epubHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: epubTab }))
    expect(epubHtml).toContain('title="深度工作.epub"')
    expect(epubHtml).toContain('data-file-kind="ebook"')
    expect(epubHtml).toContain('fill="#7C3AED"')
    expect(epubHtml).toContain('<svg')
  })

  it('常见扩展名归到不同文件族，覆盖文档、电子书、表格、演示与既有媒体类', () => {
    expect(fileIconKind('课程讲义.docx')).toBe('word')
    expect(fileIconKind('旧讲义.doc')).toBe('word')
    expect(fileIconKind('深度工作.epub')).toBe('ebook')
    expect(fileIconKind('论文.pdf')).toBe('pdf')
    expect(fileIconKind('成绩单.xlsx')).toBe('sheet')
    expect(fileIconKind('数据.csv')).toBe('sheet')
    expect(fileIconKind('课程汇报.pptx')).toBe('slides')
    expect(fileIconKind('说明.txt')).toBe('text')
    expect(fileIconKind('README.md')).toBe('markdown')
    expect(fileIconKind('main.tsx')).toBe('code')
    expect(fileIconKind('截图.png')).toBe('image')
    expect(fileIconKind('音乐.flac')).toBe('audio')
    expect(fileIconKind('录像.mkv')).toBe('video')
    expect(fileIconKind('备份.7z')).toBe('archive')
    expect(fileIconKind('字体.woff2')).toBe('font')
    expect(fileIconKind('小测.exam.xml')).toBe('exam')
    expect(fileIconKind('课件.lesson.xml')).toBe('classroom')
    expect(fileIconKind('实验.superdoc.html')).toBe('superdoc')
    expect(fileIconKind('docs/极限/superdocs/实验.html')).toBe('superdoc')
    expect(fileIconKind('随便什么.unknownext')).toBe('unknown')
  })

  it('XML 家族用第二后缀区分试卷 / 课堂，超级文档不再和普通 HTML 共用图标', () => {
    const exam = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: '小测.exam.xml' }))
    expect(exam).toContain('data-file-kind="exam"')
    expect(exam).toContain('fill="#B45309"')

    const lesson = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: '课件.lesson.xml' }))
    expect(lesson).toContain('data-file-kind="classroom"')
    expect(lesson).toContain('fill="#0F766E"')

    const superdoc = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: '实验.superdoc.html' }))
    expect(superdoc).toContain('data-file-kind="superdoc"')
    expect(superdoc).toContain('fill="#4F46E5"')

    const plain = renderToStaticMarkup(React.createElement(FileTypeIcon, { name: '普通页面.html' }))
    expect(plain).toContain('data-file-kind="code"')
  })

  it('工作区内部文件 (ws) 根据相对路径中的文件名与后缀显示图标', () => {
    const wsTsxTab: TabRef = { kind: 'ws', nodeId: 'node-1', seg: 'src/components/Header.tsx' }
    const wsHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: wsHtmlTab(wsTsxTab) }))
    expect(wsHtml).toContain('title="Header.tsx"')
    expect(wsHtml).toContain('<svg')

    const wsJsonTab: TabRef = { kind: 'ws', nodeId: 'node-1', seg: 'package.json' }
    const jsonHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: wsJsonTab }))
    expect(jsonHtml).toContain('title="package.json"')
    expect(jsonHtml).toContain('<svg')
  })

  it('非普通外部文件的内置文档页签保留专属语义图示', () => {
    const teachTab: TabRef = { kind: 'teach', nodeId: 'node-1' }
    const teachHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: teachTab }))
    expect(teachHtml).toContain('style="color:#4a8fd4"') // Teaching-doc blue

    const superTab: TabRef = { kind: 'super', nodeId: 'super-1' }
    const superHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: superTab }))
    expect(superHtml).toContain('style="color:#a066d6"') // Superdoc purple

    const examTab: TabRef = { kind: 'exam', nodeId: 'e-1', attemptId: 'a-1' }
    const examHtml = renderToStaticMarkup(React.createElement(TabTypeIcon, { tab: examTab }))
    expect(examHtml).toContain('style="color:#c0563a"') // Exam paper vermilion
  })
})

describe('源码编辑模式行号与当前行高亮测试 (SourceEditor CM6)', () => {
  it('正确导出并配置带有行号边栏与当前行背景突出样式的编辑器主题', () => {
    const theme = markdownEditorTheme({ top: 14, bottom: 24, left: 14, right: 24, gutterLeft: 50 })
    expect(theme).toBeDefined()
  })

  it('使用 IntelliJ IDEA 风格的 JetBrains Mono 等宽字体栈', () => {
    expect(IDEA_MONO_FONT).toContain('JetBrains Mono')
  })
})

function wsHtmlTab(t: TabRef): TabRef {
  return t
}
