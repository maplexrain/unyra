/**
 * In-frame half of the open-book highlighter for sandboxed preview documents.
 *
 * SuperDoc runs in `<iframe sandbox="allow-scripts">`, an opaque origin: the host cannot read its
 * DOM. The host posts the answer list with `postMessage`; this script wraps matching text **inside
 * the rendered document** with a span that uses the seal font colour and a breathing text-shadow,
 * then posts the picked string back. No fixed overlay is created, so highlights cannot leak onto
 * another page when the preview is hidden.
 *
 * Exported as source text, not a module: it runs inside the frame's isolated realm.
 */
export const OPEN_BOOK_FRAME_SCRIPT = String.raw`
;(function () {
  if (window.__mojiOpenBookFrame) return
  window.__mojiOpenBookFrame = true
  var answers = []
  var observer = null
  var scanTimer = null
  var applying = false
  var STYLE_ID = '__moji_openbook_style'
  var HIT_ATTR = 'data-moji-openbook-hit'
  var HIT_SELECTOR = '[' + HIT_ATTR + ']'
  var SKIP = 'script,style,noscript,textarea,input,select,option,button,[role="button"],nav,header,footer,[aria-hidden="true"],' + HIT_SELECTOR

  function style() {
    if (document.getElementById(STYLE_ID)) return
    if (!document.head) return
    var s = document.createElement('style')
    s.id = STYLE_ID
    s.textContent =
      HIT_SELECTOR + '{color:var(--color-seal,#d0705a)!important;' +
      'text-shadow:0 0 .04em currentColor;animation:mojiOpenBookTextBreathe 2.2s ease-in-out infinite;' +
      'cursor:pointer;border-radius:2px}' +
      HIT_SELECTOR + ':hover{text-shadow:0 0 .18em currentColor}' +
      '@keyframes mojiOpenBookTextBreathe{0%,100%{opacity:.68;text-shadow:0 0 .02em currentColor}' +
      '50%{opacity:1;text-shadow:0 0 .32em currentColor}}' +
      '@media (prefers-reduced-motion: reduce){' + HIT_SELECTOR + '{animation:none!important;opacity:1}}'
    document.head.appendChild(s)
  }

  function visible(el) {
    if (!el || !el.getClientRects || !el.getClientRects().length) return false
    var s = getComputedStyle(el)
    return s.visibility !== 'hidden' && s.display !== 'none'
  }

  function textIndex() {
    if (!document.body) return { text: '', segs: [] }
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        var p = node.parentElement
        if (!p || p.closest(SKIP)) return NodeFilter.FILTER_REJECT
        if (!visible(p)) return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_ACCEPT
      }
    })
    var segs = []
    var text = ''
    for (var n = walker.nextNode(); n; n = walker.nextNode()) {
      var v = n.nodeValue || ''
      if (!v) continue
      segs.push({ node: n, start: text.length, end: text.length + v.length })
      text += v
    }
    return { text: text, segs: segs }
  }

  function locate(segs, index) {
    for (var i = 0; i < segs.length; i++) {
      var s = segs[i]
      if (index >= s.start && index < s.end) return { node: s.node, offset: index - s.start }
    }
    var last = segs[segs.length - 1]
    if (last && index === last.end) return { node: last.node, offset: (last.node.nodeValue || '').length }
    return null
  }

  function collect() {
    var hits = []
    if (!answers.length) return hits
    var index = textIndex()
    if (!index.text) return hits
    for (var a = 0; a < answers.length; a++) {
      var answer = answers[a]
      if (!answer) continue
      var from = 0
      while (from <= index.text.length - answer.length) {
        var at = index.text.indexOf(answer, from)
        if (at < 0) break
        var start = locate(index.segs, at)
        var end = locate(index.segs, at + answer.length)
        if (start && end) {
          try {
            var range = document.createRange()
            range.setStart(start.node, start.offset)
            range.setEnd(end.node, end.offset)
            if (!range.collapsed) hits.push({ range: range, answer: answer })
          } catch (e) {}
        }
        from = at + Math.max(1, answer.length)
      }
    }
    return hits
  }

  function clear() {
    if (!document.body) return
    var nodes = document.body.querySelectorAll(HIT_SELECTOR)
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i]
      var parent = node.parentNode
      if (!parent) continue
      parent.replaceChild(document.createTextNode(node.textContent || ''), node)
      parent.normalize()
    }
  }

  function wrap(hits) {
    if (!hits.length || !document.body) return
    var byNode = []
    var byNodeLookup = new Map()
    for (var h = 0; h < hits.length; h++) {
      var range = hits[h].range
      var startNode = range.startContainer
      var endNode = range.endContainer
      if (!startNode || !endNode || startNode.nodeType !== 3 || endNode.nodeType !== 3) continue
      var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
        acceptNode: function (node) {
          var p = node.parentElement
          if (!p || p.closest(SKIP)) return NodeFilter.FILTER_REJECT
          if (!visible(p)) return NodeFilter.FILTER_REJECT
          return NodeFilter.FILTER_ACCEPT
        }
      })
      for (var n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!range.intersectsNode(n)) continue
        var start = n === startNode ? range.startOffset : 0
        var end = n === endNode ? range.endOffset : (n.nodeValue || '').length
        if (end <= start) continue
        var list = byNodeLookup.get(n)
        if (!list) {
          list = []
          byNodeLookup.set(n, list)
          byNode.push({ node: n, list: list })
        }
        list.push({ start: start, end: end, answer: hits[h].answer })
      }
    }

    for (var i = 0; i < byNode.length; i++) {
      var node = byNode[i].node
      var list = byNode[i].list.sort(function (a, b) { return a.start - b.start || b.end - a.end })
      var merged = []
      for (var j = 0; j < list.length; j++) {
        var item = list[j]
        var last = merged[merged.length - 1]
        if (last && item.start < last.end) last.end = Math.max(last.end, item.end)
        else merged.push({ start: item.start, end: item.end, answer: item.answer })
      }
      merged.sort(function (a, b) { return b.start - a.start })
      for (var k = 0; k < merged.length; k++) {
        var interval = merged[k]
        var target = node
        if (interval.end < target.length) target.splitText(interval.end)
        if (interval.start > 0) target = target.splitText(interval.start)
        var parent = target.parentNode
        if (!parent) continue
        var span = document.createElement('span')
        span.setAttribute(HIT_ATTR, '1')
        span.setAttribute('data-answer', interval.answer)
        span.className = 'openbook-highlight-text'
        parent.insertBefore(span, target)
        span.appendChild(target)
      }
    }
  }

  function apply() {
    if (applying) return
    applying = true
    if (observer) observer.disconnect()
    try {
      style()
      clear()
      wrap(collect())
    } finally {
      if (observer && document.body) {
        observer.observe(document.body, { subtree: true, childList: true, characterData: true })
      }
      applying = false
    }
  }

  function schedule() {
    if (scanTimer) clearTimeout(scanTimer)
    scanTimer = setTimeout(function () { scanTimer = null; apply() }, 220)
  }

  function observe() {
    if (!document.body) return
    observer = new MutationObserver(function (records) {
      if (applying) return
      if (records.every(function (r) {
        var t = r.target
        return t && t.nodeType === 1 && t.closest(HIT_SELECTOR)
      })) return
      schedule()
    })
    observer.observe(document.body, { subtree: true, childList: true, characterData: true })
    apply()
  }

  window.addEventListener('message', function (ev) {
    var d = ev.data
    if (!d || d.__mojiOpenBook !== true) return
    if (d.type === 'answers') {
      answers = Array.isArray(d.answers)
        ? d.answers.filter(function (x) { return typeof x === 'string' && x.trim() }).map(function (x) { return x.trim() })
        : []
      apply()
    }
  })

  document.addEventListener('click', function (e) {
    var target = e.target
    var hit = target && target.closest ? target.closest(HIT_SELECTOR) : null
    if (!hit) return
    var answer = hit.getAttribute('data-answer')
    if (!answer) return
    e.preventDefault()
    e.stopPropagation()
    parent.postMessage({ __mojiOpenBook: true, type: 'pick', value: answer, values: [answer] }, '*')
  }, true)

  if (document.body) observe()
  else document.addEventListener('DOMContentLoaded', observe, { once: true })
})()
`