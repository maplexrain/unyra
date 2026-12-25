/**
 * 第三轮全量反转（口径：除品牌名外源码不留中文）——components 域 的 zh 译文。
 *
 * 规则：键是英文原文；本分片只在 zh 档生效，由 `src/i18n/zh/index.ts` 末尾展开（后展开覆盖先展开）。
 * 只由该域 worker 维护，其他域不要写入本文件。
 */
const fix3Components: Record<string, string> = {
  'Note document': '笔记文档',
  'Formatted · {0}': '已格式化 · {0}',
  'Remove {0} from summary card': '从归纳卡移除 {0}',
  'Host document does not exist': '宿主文档不存在',
}

export default fix3Components