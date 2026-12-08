import type { AnnotationAnchor } from '../../../learn/types'

export interface WebAnnotSaveInput {
  term: string
  body: string
  occurrence?: number
  anchor: AnnotationAnchor
  /** 新建时由宿主生成；编辑既有记录时用 existingId 指定那一条 */
  id?: string
  existingId?: string
}

/**
 * 网页页内标注的宿主能力（AI 释义 / 存删注解）。
 *
 * 为什么用「注册进来」而不是逐层传 props：WebPage 挂在 WebTabLayer → GroupBody 下面好几层，
 * 而这几个动作需要 agent、store、toast 与「有没有配 Key」，全在上层工作区里。文档页那边
 * 同一个问题用的是 `setNoteOpener` 这条全局接线（见 note/useAnnotationLayer），这里照它的办法：
 * 工作区启动时注册一次，页面侧按 nodeId 取用。
 */
export interface WebAnnotProvider {
  /** 「了解」：带工具解析选段并写成 kind:'understand' 注解（网页页签上下文由宿主注入） */
  understand: (nodeId: string, term: string, occurrence: number, snippet: string, anchor: AnnotationAnchor) => void
  /** 「注解」/「标记」：写一条 kind:'note' 的注解（body 为空即标记） */
  save: (nodeId: string, input: WebAnnotSaveInput) => void
  /** 删掉指定 id 的注解 / 标记；silent = 不要自己弹提示（调用方会说明白发生了什么） */
  remove: (nodeId: string, id: string, silent?: boolean) => void
  /** 提示一句话（「已标记」「已取消标记」这类） */
  warn: (text: string) => void
}

let provider: WebAnnotProvider | null = null

export function setWebAnnotProvider(next: WebAnnotProvider | null): void {
  provider = next
}

export function webAnnotProvider(): WebAnnotProvider | null {
  return provider
}
