/** `DocumentChange` 中我们关心的那一点：来源标记 */
export interface DocxChangeLike {
  readonly source?: 'load' | 'refresh' | 'recovery'
}

/**
 * `change` 事件里带 source 的是加载 / 刷新 / 恢复，不是用户编辑。
 * 初次打开文档时库也会发一条 load 事件；以前把它当成编辑，页签就会一打开就脏。
 */
export function isUserDocxChange(change: DocxChangeLike): boolean {
  return change.source === undefined
}
