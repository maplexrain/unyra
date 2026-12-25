/**
 * 修正分片（leftovers）：反转时漏掉的硬编码中文——这些文案原本直接写成中文字面量、没走 t()，
 * 英文默认界面下会整句显示中文。源码已改成英文原文并走 t()，中文译文放这里。
 * 本分片在聚合入口最后展开，故其值优先。
 */
const fix: Record<string, string> = {
  // 赞助名单远程拉取失败时给的提示（生成名单仍用本地缓存）
  'Remote fetch failed; showing the local cache': '远程拉取失败，已使用本地缓存',
  // 打开提示词文件页签时找不到绝对路径
  'Cannot find the path of this prompt file': '找不到这份提示词文件的路径',
}

export default fix