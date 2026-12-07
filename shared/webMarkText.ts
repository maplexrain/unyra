// 取选区 / 定位 / 绘制三处共用的页面小工具（纯字符串，注入 guest 页面执行）。
//
/**
 * 把整页文本按 DOM 顺序摊平，并记住每个 text node 落在哪个区间。
 */
/**
 * 页面里的公用小工具：把整页文本按 DOM 顺序摊平，并记住每个 text node 落在哪个区间。
 * 取选区、定位标注、绘制三处共用同一份源码（三处口径必须一致，否则就会「标到别处」）。
 */
export const TEXT_MAP_UTIL = `
  const unyraTextMap = () => {
    const nodes = [];
    let full = "";
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        const tag = p.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEXTAREA") return NodeFilter.FILTER_REJECT;
        if (p.closest && p.closest("#unyra-marks-layer,[data-unyra-card]")) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    while (walker.nextNode()) {
      const n = walker.currentNode;
      const s = n.nodeValue || "";
      if (!s) continue;
      nodes.push({ node: n, start: full.length, end: full.length + s.length });
      full += s;
    }
    return { nodes, full };
  };
`

export const FIND_UTIL = `
  const unyraFindAll = (full, text) => {
    const out = [];
    if (!text) return out;
    let i = full.indexOf(text);
    while (i !== -1 && out.length < 500) {
      out.push(i);
      i = full.indexOf(text, i + 1);
    }
    return out;
  };
`
