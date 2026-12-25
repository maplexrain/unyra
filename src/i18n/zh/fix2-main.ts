/**
 * 修正分片（audit-main）：第二轮全量审计（scripts/i18n-audit.mjs）补翻的界面文案。
 * 键是英文原文，值是中文；本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // [A0] 窗口标题 / 页面标题（index.html 静态标题的英文原文；切到中文时由 setLocale 同步）
  'Unyra · Exploratory learning': '归一 · 探索式学习',
}

export default fix
