/**
 * 修正分片（exam）：英文默认语言反转后，同一英文键在不同调用点需要不同中文时，
 * 在这里补更精确的键或覆盖旧分片里已不合适的译文。本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // 开考按钮：旧键 'Start' 撞成「启动」，这里换精确键「开考」
  'Start exam': '开考',
  // 学习目标右键菜单：旧键 'Rename' 在他处译为「改名」，这里需要「重命名」
  'Rename goal': '重命名',
  // 引用条图片占位：旧键 '[image]' 撞成「［图］」，这里需要「［图片］」
  '[Image attachment]': '［图片］',
}

export default fix
