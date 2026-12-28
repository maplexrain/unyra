/**
 * 修正分片（work）：英文默认语言反转后，同一英文键在不同调用点需要不同中文时，
 * 在这里补更精确的键或覆盖旧分片里已不合适的译文。本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // Work 顶部执行链状态条：旧键 'Running' 在别处是「运行中」，这里需要「执行中」。
  'Executing': '执行中',
  // 行内 work 状态块的暂停 / 停止按钮：旧键 'Pause' 撞成播放器语义「暂停播放」、'Stop' 撞成「终止」，
  // 工作态改用精确键。
  'Pause this work': '暂停',
  'Stop the work': '停止',
}

export default fix
