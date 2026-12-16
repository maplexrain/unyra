/**
 * Plugin-specific web partition: uuid validation and bidirectional conversion with
 * persist:plugin-{uuid}.
 *
 * This rule is used both by the render layer's unyra.WebView and the main process's will-attach /
 * Cookie IPC; both sides must agree on the same string set, otherwise the plugin web page gets
 * bounced back to persist:web by the guard logic.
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
