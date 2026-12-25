/**
 * 中文词典分片（locale-ai.ts）：键是 UI 的英文原文，值是中文译文。
 *
 * 由 scripts/i18n-flip.mjs 从原英文分片互换键值生成：英文是源码原文，zh 档查这张表。
 * 新增 UI 文案时先写英文原文，再来这里补中文；缺条目会原样显示英文。
 */
export default {
  'AI translated': 'AI 翻译',
  'Translating with AI…': 'AI 翻译中…',
  'Translation failed': '翻译失败',
  'Configure an AI model in settings before using this language': '请先在设置中配置 AI 模型后再使用该语言',
  'AI translation failed, please try again later': 'AI 翻译失败，请稍后重试',
  'Chinese and English are built in; other languages are translated in full by AI and cached locally': '中文、English 为内置语言；其他语言由 AI 全量翻译并缓存',
} as const