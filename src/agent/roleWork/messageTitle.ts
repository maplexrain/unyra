/**
 * 消息标题：给一串连续发言里的一张卡片起名，不是正文摘要。
 *
 * 硬限制 10 个字符：模型很容易顺手写一整句，界面上的卡头只能放下一小段。
 * 这里按 Unicode 码点截断（Array.from），中文、emoji 都按一个字符计；换行 / 连续空格
 * 先压成单个空格，避免把卡头撑成两行。空标题返回 ''，调用方直接省略字段。
 */
export const MESSAGE_TITLE_MAX = 10

export function normalizeMessageTitle(value: unknown): string {
  if (typeof value !== 'string') return ''
  const oneLine = value.replace(/\s+/g, ' ').trim()
  return Array.from(oneLine).slice(0, MESSAGE_TITLE_MAX).join('')
}
