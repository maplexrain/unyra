/**
 * `component` 围栏内的内置视觉组件 → 原围栏渲染器。
 *
 * 函数图像、图表、AIQA、视频选集、原文引用、PISC 原来各自只认自己的围栏语言。
 * 迁移到设计资源后，它们同时获准在 `<Plot>`、`<Chart>` 等语义标签里使用：
 * 这里只做「标签 → 原渲染函数」的薄派发，**不复制任何解析/绘制逻辑**，
 * 因而 `<Plot>` 与 ```plot、`<Chart>` 与 ```mermaid 的产物与水合路径完全一致。
 *
 * 本文件不反向依赖文档围栏注册表（否则 componentBlock → documentFences → componentBlock
 * 会形成循环）；普通围栏由 lib/documentFences 直接调用同一批 render 函数。
 */
import { plotBlock } from '../plot'
import { mermaidBlock } from '../mermaid'
import { aiqaBlock } from '../aiqaBlock'
import { videosBlock } from '../videosBlock'
import { quoteBlock } from '../quoteBlock'
import { piscBlock } from '../pisc'
import type { FenceRenderContext } from '../fenceContext'

/** 设计资源里内置视觉组件的类型标识（同时也是原围栏语言） */
export type BuiltinVisualKind = 'plot' | 'mermaid' | 'aiqa' | 'videos' | 'quote' | 'pisc'

/**
 * 渲染一个内置视觉组件。
 * `source` 是组件正文：JSON、Mermaid、AIQA 的 `- system/- question`、
 * 视频的两行 UUID/范围、Quote 的模板文本，或 PISC 的一段 JS。
 */
export function renderBuiltinVisualComponent(
  kind: BuiltinVisualKind,
  source: string,
  ctx: FenceRenderContext,
  info = '',
): string {
  switch (kind) {
    case 'plot':
      return plotBlock(source, ctx)
    case 'mermaid':
      return mermaidBlock(source, ctx)
    case 'aiqa':
      return aiqaBlock(source, ctx)
    case 'videos':
      return videosBlock(source, ctx)
    case 'quote':
      return quoteBlock(source, ctx)
    case 'pisc':
      return piscBlock(source, ctx, info)
  }
}
