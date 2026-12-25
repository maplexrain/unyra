/**
 * 修正分片（collisions）：英文默认语言反转后，一批中文原文撞到同一个英文键（例如「上一题 / 上一页 / 上一步」
 * 都成了 'Previous'），反转后只能保留先到的那份中文。凡是调用点语义不同的，就在源码里换成更精确的英文键，
 * 中文补在这里；本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // 题面导航（考卷窗口、对话里的答题表单）：逐题翻页，不是翻页签
  'Previous question': '上一题',
  'Next question': '下一题',
  // 结构导读的分步前进
  'Next step': '下一步',
}

export default fix