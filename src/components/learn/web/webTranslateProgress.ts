/** 整页翻译在前端可展示的实时进度（按页签保存，工具栏按钮与地址栏共用一套口径） */
import type { TranslationEngine } from '../../../learn/web/translator'

export type PageTranslatePhase = 'extracting' | 'translating' | 'done' | 'error'

export interface PageTranslateProgress {
  tabId: string
  engine: TranslationEngine
  phase: PageTranslatePhase
  /** 已处理段数（AI 引擎按一个 chunk 一次回调，会跳着涨） */
  done: number
  /** 本次要翻译的段数；提取阶段还是 0 */
  total: number
  error?: string
}

/** 左侧 40px 工具栏里那枚翻译按钮需要的全部上下文 */
export interface WebTranslateRail {
  progress: PageTranslateProgress | null
  /** 页面正在动态监听新内容（有增量翻译） */
  isObserving: boolean
  /** 打开网页时自动整页翻译（默认开；只影响自动触发，不影响手动） */
  autoEnabled?: boolean
  onToggleAuto?: () => void
  onTranslate: (engine: TranslationEngine) => void
  onClear: () => void
}
