/**
 * 插件专属网页分区：uuid 校验与 persist:plugin-{uuid} 的互转。
 *
 * 这条规则同时被渲染层的 unyra.WebView 和主进程的 will-attach / Cookie IPC 使用，
 * 两边必须认同一组字符串，否则插件网页会被守门逻辑打回 persist:web。
 */
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import {
  isPluginWebPartition,
  pluginIdFromPartition,
  pluginWebPartition,
} from '../shared/pluginWebview'
import { createPluginWebView } from '../src/lib/pluginWebView'

const UUID = 'bb10f1d5-6fe3-4432-b36d-b9c4930c1148'

describe('插件网页分区', () => {
  it('按插件 uuid 生成专属分区', () => {
    expect(pluginWebPartition(UUID)).toBe('persist:plugin-' + UUID)
    expect(isPluginWebPartition('persist:plugin-' + UUID)).toBe(true)
    expect(pluginIdFromPartition('persist:plugin-' + UUID)).toBe(UUID)
  })

  it('拒绝非 uuid、非插件前缀与其他分区', () => {
    expect(() => pluginWebPartition('not-a-uuid')).toThrow()
    expect(isPluginWebPartition('persist:plugin-not-a-uuid')).toBe(false)
    expect(isPluginWebPartition('persist:web')).toBe(false)
    expect(isPluginWebPartition('persist:plugin-bb10f1d5-6fe3-4432-b36d')).toBe(false)
    expect(pluginIdFromPartition('persist:web')).toBeNull()
  })

  it('WebView 渲染时固定使用插件分区，不暴露 partition prop', () => {
    const WebView = createPluginWebView(UUID)
    const html = renderToStaticMarkup(
      createElement(WebView, {
        src: 'https://www.bilibili.com',
        style: { height: 420 },
      }),
    )
    expect(html).toContain('partition="persist:plugin-' + UUID + '"')
    expect(html).toContain('src="https://www.bilibili.com"')
    expect(html).toContain('height:420px')
  })
})
