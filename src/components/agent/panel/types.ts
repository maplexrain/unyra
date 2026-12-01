/**
 * 消息定位条共用的类型。
 *
 * 只有类型，没有值：拆出来是为了让 MsgRail / AgentPanel 都能引用它，
 * 而不必互相 import（那会绕成环）。
 */

/**
 * 消息定位条上的一个点：一条用户消息。
 *
 * 两个位置各管各的：top 是它在对话内容里的像素位置（判断「现在读到哪一条」用，
 * 与滚动位置同一套坐标）；y 是它在定位条里的像素位置（只管好不好看、好不好点）。
 * 两者刻意不绑在一起——为什么见 measureAnchors 里的那段说明。
 */
export interface MsgAnchor {
  id: string
  /** 浮层里的预览文字 */
  text: string
  top: number
  y: number
  /** 命中区高度：等于相邻两点的间距，于是上下相接、中间没有缝 */
  h: number
}
