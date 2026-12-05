/**
 * 网页正文快照脚本：把一个已经加载好的页面抽成一段**纯文本**，存进文件节点的
 * `data.cachedContent`（见 learn/v4/model 的 FileData）。
 *
 * 为什么要有它：网页节点一旦建出来，就应该是**自足**的——拓扑图连同节点数据一起
 * 分享给别人之后，对方那边没有网 / 资源已经失效 / 站点要登录，这张卡也不该变成
 * 一张打不开的空壳。所以正文快照跟节点走，而不是另存一份本地缓存文件。
 *
 * 取的是「读者真正在看的那一段」：能认出 article / main / [role=main] 就用它，
 * 认不出才退回 body（导航栏与页脚会一起进来，但总比空着好）。
 * 长度封顶见 WEB_SNAPSHOT_LIMIT：节点数据要进 state.json 跟着落盘，
 * 一份网页快照不该把整份存档拖重。
 */

/** 一份网页快照最多存多少字符（与本条链路的两端共用，改这里就够） */
export const WEB_SNAPSHOT_LIMIT = 60_000

/** 在 guest 里跑：返回当前页面可读正文的纯文本（取不到就是空串） */
export function buildWebSnapshotScript(limit: number = WEB_SNAPSHOT_LIMIT): string {
  return `(() => {
  const root = document.querySelector('article') || document.querySelector('main') || document.querySelector('[role="main"]') || document.body;
  return root ? (root.innerText || '').slice(0, ${limit}) : '';
})()`
}
