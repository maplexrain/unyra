/**
 * Built-in visual components inside a `component` fence → native fence renderers.
 *
 * Plots, charts, AIQA, video selection, original quotes, and PISC each used to recognize
 * only their own fence language. After moving to design resources, they are also allowed
 * inside semantic tags such as `<Plot>` and `<Chart>`; this file only does a thin dispatch
 * of 'tag → original render function' and copies no parsing/drawing logic, so `<Plot>` and
 * ```plot, `<Chart>` and ```mermaid produce identical output and hydration paths.
 *
 * This file does not depend back on the document fence registry (otherwise
 * componentBlock → documentFences → componentBlock would form a cycle); ordinary fences
 * call the same render functions directly from lib/documentFences.
 */
import { plotBlock } from '../plot'
import { mermaidBlock } from '../mermaid'
import { aiqaBlock } from '../aiqaBlock'
import { videosBlock } from '../videosBlock'
import { quoteBlock } from '../quoteBlock'
import { piscBlock } from '../pisc'
import type { FenceRenderContext } from '../fenceContext'

/** Type identifiers for built-in visual components in design resources (also the original fence language) */
export type BuiltinVisualKind = 'plot' | 'mermaid' | 'aiqa' | 'videos' | 'quote' | 'pisc'

/**
 * Render one built-in visual component.
 * `source` is the component body: JSON, Mermaid, AIQA `- system/- question`, a video's
 * two-line UUID/range, Quote template text, or a PISC snippet of JS.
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
