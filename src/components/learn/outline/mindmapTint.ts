/**
 * 兼容出口：调色板与色名校验已经下沉到领域层 `learn/tint`。
 *
 * 组件继续从这里 import，拿到的仍是同一份 `TINT_PALETTE` / `normalizeTint`；
 * 数据层不再反向依赖组件。
 */
export * from '../../../learn/tint'
