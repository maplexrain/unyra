/**
 * 第四轮：主题短码导出/导入相关文案的 zh 译文。
 *
 * 键是英文原文；本分片只在 zh 档生效，由 `src/i18n/zh/index.ts` 末尾展开（后展开覆盖先展开）。
 */
const fix4Theme: Record<string, string> = {
  'Theme code copied to clipboard': '主题短码已复制到剪贴板',
  'Copy theme code': '复制主题短码',
  'Import theme': '导入主题',
  'Paste a theme code': '粘贴主题短码',
  'Imported theme "{0}"': '已导入主题「{0}」',
  'Paste a theme code first': '请先粘贴一段主题短码',
  'This theme code is from a newer or older version; unsupported':
    '该主题短码来自更新或更旧的版本，暂不支持',
  'Invalid theme code: unexpected characters or wrong format':
    '主题短码无效：包含非法字符或格式不正确',
  'Theme code is corrupted: checksum mismatch': '主题短码已损坏：校验位不匹配',
  'Theme code is incomplete: it looks truncated': '主题短码不完整：可能被截断',
}

export default fix4Theme
