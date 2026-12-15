// Small page helpers shared by selection capture / anchor positioning / drawing (plain strings, injected into the guest page).
//
/**
 * Flatten the whole page's text in DOM order, remembering which range each text node occupies.
 */
/**
 * The shared in-page helper: flatten the page's text in DOM order and remember which range each text
 * node occupies. Selection capture, annotation anchoring and drawing all share this one source (the
 * three must agree, or marks land in the wrong place).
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
