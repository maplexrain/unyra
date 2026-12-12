/**
 * 正文并不是一次性全部进 DOM 的（见 MarkdownView 的分片挂载）。
 * 依赖 DOM 结构的旁路组件——大纲、便签层——靠这个事件知道该重新量了。
 *
 * 用 DOM 事件而不是把状态往上提：正文 DOM 由 MarkdownView 独占，两者之间
 * 没有 React 数据流可挂；事件只在本地下发，不跨组件传值。
 */
export const DOC_CONTENT_MOUNTED = 'moji:doc-content-mounted'
