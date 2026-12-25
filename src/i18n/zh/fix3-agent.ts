/**
 * 第三轮全量反转（口径：除品牌名外源码不留中文）——agent / ai / 组件侧域 的 zh 译文。
 *
 * 规则：键是英文原文；本分片只在 zh 档生效，由 `src/i18n/zh/index.ts` 末尾展开（后展开覆盖先展开）。
 * 只由该域 worker 维护，其他域不要写入本文件。
 */
const fix3Agent: Record<string, string> = {
  'Called {0} ({1} call(s), of which {2} did not take effect)': '已调用 {0}（{1} 次调用，其中 {2} 次未生效）',
  'Called {0} ({1} call(s))': '已调用 {0}（{1} 次调用）',
  '>>> Running migration step {0}: {1}': '>>> 正在执行迁移步骤 {0}：{1}',
  '>>> Starting chained data migration (step {0} → step {1})': '>>> 开始链式数据迁移（第 {0} 次 → 第 {1} 次）',
  '--- [Stage {0}/{1}] Migration step {2}: {3} ---': '--- [第 {0}/{1} 阶段] 迁移步骤 {2}：{3} ---',
  '{0} h {1} min': '{0} 小时 {1} 分',
  '{0} min {1} s': '{0} 分 {1} 秒',
  'DeepSeek API Key': 'DeepSeek API Key',
  '[Web demo mode] native terminal system-process execution requires the Electron desktop environment.': '[网页演示模式] 终端执行本机系统进程需要 Electron 桌面环境。',
  'No API key configured; add one in Settings - Models.': '未配置 API Key；请到「设置 - 模型」中填写。',
  'Event name must not be empty': '事件名不能为空',
  'No web page tab is open': '当前没有打开的网页标签页',
}

export default fix3Agent
