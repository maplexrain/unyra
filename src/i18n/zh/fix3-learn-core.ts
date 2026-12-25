/**
 * 第三轮全量反转（口径：除品牌名外源码不留中文）——learn 顶层 / vfs / shared / 解析关键字域 的 zh 译文。
 *
 * 规则：键是英文原文；本分片只在 zh 档生效，由 `src/i18n/zh/index.ts` 末尾展开（后展开覆盖先展开）。
 * 只由该域 worker 维护，其他域不要写入本文件。
 */
const fix3LearnCore: Record<string, string> = {
  'This is not a PDF (header is not %PDF-)': '这不是 PDF（文件头不是 %PDF-）',
}

export default fix3LearnCore