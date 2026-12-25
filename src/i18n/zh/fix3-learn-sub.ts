/**
 * 第三轮全量反转（口径：除品牌名外源码不留中文）——learn 子目录域 的 zh 译文。
 *
 * 规则：键是英文原文；本分片只在 zh 档生效，由 `src/i18n/zh/index.ts` 末尾展开（后展开覆盖先展开）。
 * 只由该域 worker 维护，其他域不要写入本文件。
 */
const fix3LearnSub: Record<string, string> = {
  'This reply was interrupted when the app exited; the above is the progress saved before the interruption.':
    '这一轮回复在应用退出时被中断，以上是中断前保存的进度。',
}

export default fix3LearnSub
