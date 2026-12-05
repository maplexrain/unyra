/**
 * 建卡那一刻问页面要「这一页是谁」：标题 + 站点图标地址。
 *
 * 为什么需要单独问一次：标题与 favicon 平时靠页面事件回来（`page-title-updated` /
 * `page-favicon-updated`，见 components/learn/web/WebPage），而「右键 → 生成节点」发生在
 * 页面早就加载完之后——那两枚事件不会再发一次。只靠事件，卡上就只剩建卡时兜底的域名。
 *
 * 只读、不改页面：查询 link[rel~=icon] 与 document.title，取相对地址转绝对。
 * 图标优先有 sizes 的那一枚（通常是高清），否则用最后一个（HTML 里靠后写的覆盖前面的），
 * 都没有就退回站点根下的 /favicon.ico——那是最常见的位置，抓不到也没关系（grabIcon 会放弃）。
 */

export interface PageIdentity {
  title?: string
  icon?: string
}

/** 注入 guest 的表达式；返回 `{ title, icon }`（拿不到就是空串） */
export function buildPageIdentityScript(): string {
  return `(() => {
    try {
      const abs = (href) => {
        try { return href ? new URL(href, location.href).href : '' } catch (e) { return '' }
      }
      const links = Array.prototype.slice
        .call(document.querySelectorAll('link[rel]'))
        .filter((l) => /(^|\\s)icon(\\s|$)/i.test(l.getAttribute('rel') || ''))
        .map((l) => ({ href: abs(l.getAttribute('href')), sizes: l.getAttribute('sizes') || '' }))
        .filter((l) => !!l.href)
      const sized = links.find((l) => /\\d/.test(l.sizes))
      const icon = (sized || links[links.length - 1] || {}).href || abs('/favicon.ico')
      return { title: (document.title || '').trim(), icon }
    } catch (e) {
      return { title: '', icon: '' }
    }
  })()`
}
