/**
 * Renderer-side preparation for an interactive card.
 *
 * The card HTML is untrusted by construction (the model wrote it). This file owns the two things
 * that must be true before it reaches the iframe:
 *
 * 1. **Sanitize**: no `<script>` (behaviour belongs in `js`), no nested browsing contexts, no
 *    `on*` handlers, no `javascript:` URLs, no meta refresh. The iframe sandbox is the second wall;
 *    this is the first.
 * 2. **Style**: Tailwind is compiled at runtime for exactly the classes present, scoped to
 *    `.moji-doc-tw`, plus the app theme variables. No CDN, no network.
 */
import type { ChannelInteractive } from '../../../agent/types'
import { docTailwindCss } from '../../../lib/docTailwind'
import { themeCssBlock } from '../../../lib/themeTokens'

const DROP_TAGS = new Set(['SCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'LINK', 'BASE', 'META'])

const SAFE_LINK = /^(https?:|mailto:|#|\/(?!\/)|\.{1,2}\/)/i
const ACTIVE_URL = /^\s*(javascript:|vbscript:|data:text\/html)/i
const LOCAL_ASSET = /^@(files|goal)\//i
const STATIC_ASSET = /^(?:moji|unyra):static\//i

/**
 * Card HTML usually writes local images as `@files/...` (the model's normal path vocabulary),
 * but an iframe inherits the renderer's base URL and would turn that into a request against the
 * app origin. Map both the alias and a dev-server URL back to the alias, then let the host read
 * bytes and hand back a `data:` URL. This keeps the iframe CSP strict and works in production.
 *
 * `api.web.images` / screenshots now return `@files/…`; legacy `moji:static/<uuid>` references
 * from old cards are not network URLs either, so defer both to the same asset bridge instead of
 * letting CSP block them.
 */
function localAssetPath(value: string): string | null {
  const raw = value.trim()
  if (LOCAL_ASSET.test(raw) || STATIC_ASSET.test(raw)) return raw
  try {
    const url = new URL(raw)
    const localHost = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
    if (!localHost || !url.pathname.startsWith('/')) return null
    const path = decodeURIComponent(url.pathname.slice(1))
    return LOCAL_ASSET.test(path) || STATIC_ASSET.test(path) ? path : null
  } catch {
    return null
  }
}

/** The live theme block is replaced in place over postMessage, so a theme switch does not rebuild the iframe. */
export const INTERACTIVE_THEME_STYLE_ID = '__interactive_theme'

/**
 * Semantic layer for generated elements. The app tokens are injected as `--color-*`; these aliases
 * give a card a stable, short vocabulary and keep default form controls readable on every theme.
 */
const INTERACTIVE_THEME_CSS = `
:root{
  --interactive-surface:var(--color-card,#fcfbf7);
  --interactive-paper:var(--color-paper,#f5f2eb);
  --interactive-sunken:var(--color-sunken,#faf7f0);
  --interactive-inset:var(--color-inset,#f3eee2);
  --interactive-elevated:var(--color-elevated,#fffdf6);
  --interactive-text:var(--color-ink,#2e2a25);
  --interactive-text-strong:var(--color-ink-strong,#1f1b17);
  --interactive-text-soft:var(--color-ink-soft,#6e665b);
  --interactive-text-faint:var(--color-ink-faint,#a89e90);
  --interactive-border:var(--color-line,#e4ddcd);
  --interactive-border-strong:var(--color-line-strong,#d0c6b1);
  --interactive-accent:var(--color-seal,#a8432f);
  --interactive-accent-deep:var(--color-seal-deep,#8c3524);
  --interactive-ok:var(--color-ok-text,#5c7a3f);
  --interactive-warn:var(--color-warn-deep,#8a6420);
}
html,body{color:var(--interactive-text);}
html{color-scheme:light;}
html[data-theme="dark"],html[data-theme="graphite"],html[data-theme="navy"],html[data-theme="contrast"],html[data-theme="black"],html[data-theme="cyber"]{color-scheme:dark;}
body{background:transparent;}
::selection{background:var(--interactive-accent);color:#fff;}
input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="color"]):not([type="file"]),select,textarea{
  color:var(--interactive-text);
  background:var(--interactive-elevated);
  border:1px solid var(--interactive-border);
  border-radius:7px;
  padding:5px 8px;
  font:inherit;
  accent-color:var(--interactive-accent);
}
input[type="checkbox"],input[type="radio"]{accent-color:var(--interactive-accent);}
input::placeholder,textarea::placeholder{color:var(--interactive-text-faint);}
select option{background:var(--interactive-elevated);color:var(--interactive-text);}
a{color:var(--interactive-accent);}
hr{border:0;border-top:1px solid var(--interactive-border);}
button{
  color:var(--interactive-text);
  background:var(--interactive-elevated);
  border:1px solid var(--interactive-border);
  border-radius:7px;
  padding:5px 10px;
  font:inherit;
  cursor:pointer;
}
button:hover{border-color:var(--interactive-accent);}
button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{
  outline:2px solid var(--interactive-accent);
  outline-offset:1px;
}
/* The card scrolls inside its own iframe; a native scrollbar would add a second frame.
   Keep a 5px translucent thumb, invisible track and no arrow buttons. */
*{
  scrollbar-width:thin;
  scrollbar-color:var(--interactive-text-faint) transparent;
  scrollbar-color:color-mix(in srgb,var(--interactive-text-faint) 42%,transparent) transparent;
}
*::-webkit-scrollbar{width:5px;height:5px;}
*::-webkit-scrollbar-thumb{
  background:var(--interactive-text-faint);
  background:color-mix(in srgb,var(--interactive-text-faint) 42%,transparent);
  border-radius:999px;
}
*::-webkit-scrollbar-thumb:hover{
  background:var(--interactive-text-soft);
  background:color-mix(in srgb,var(--interactive-text-soft) 58%,transparent);
}
*::-webkit-scrollbar-track,*::-webkit-scrollbar-corner{background:transparent;}
*::-webkit-scrollbar-button{display:none;width:0;height:0;}
`

/**
 * Compatibility bridge for the default Tailwind neutrals/blues the model most often reaches for.
 * It is intentionally limited to neutral surfaces and the primary accent; semantic red/green must
 * keep their meaning. The compiled Tailwind layer remains authoritative for every other utility.
 */
const INTERACTIVE_COMPAT_CSS = `
.moji-doc-tw.moji-doc-tw .bg-white,
.moji-doc-tw.moji-doc-tw .bg-gray-50,
.moji-doc-tw.moji-doc-tw .bg-slate-50,
.moji-doc-tw.moji-doc-tw .bg-zinc-50,
.moji-doc-tw.moji-doc-tw .bg-neutral-50{background-color:var(--interactive-surface)!important;}
.moji-doc-tw.moji-doc-tw .bg-gray-100,
.moji-doc-tw.moji-doc-tw .bg-slate-100,
.moji-doc-tw.moji-doc-tw .bg-zinc-100{background-color:var(--interactive-sunken)!important;}
.moji-doc-tw.moji-doc-tw .bg-gray-200,
.moji-doc-tw.moji-doc-tw .bg-slate-200{background-color:var(--interactive-inset)!important;}
.moji-doc-tw.moji-doc-tw .text-black,
.moji-doc-tw.moji-doc-tw .text-gray-900,
.moji-doc-tw.moji-doc-tw .text-gray-800,
.moji-doc-tw.moji-doc-tw .text-slate-900,
.moji-doc-tw.moji-doc-tw .text-slate-800,
.moji-doc-tw.moji-doc-tw .text-zinc-900{color:var(--interactive-text-strong)!important;}
.moji-doc-tw.moji-doc-tw .text-gray-700,
.moji-doc-tw.moji-doc-tw .text-gray-600,
.moji-doc-tw.moji-doc-tw .text-slate-700,
.moji-doc-tw.moji-doc-tw .text-slate-600{color:var(--interactive-text)!important;}
.moji-doc-tw.moji-doc-tw .text-gray-500,
.moji-doc-tw.moji-doc-tw .text-slate-500{color:var(--interactive-text-soft)!important;}
.moji-doc-tw.moji-doc-tw .text-gray-400,
.moji-doc-tw.moji-doc-tw .text-slate-400,
.moji-doc-tw.moji-doc-tw .text-gray-300{color:var(--interactive-text-faint)!important;}
.moji-doc-tw.moji-doc-tw .border-gray-200,
.moji-doc-tw.moji-doc-tw .border-gray-300,
.moji-doc-tw.moji-doc-tw .border-slate-200,
.moji-doc-tw.moji-doc-tw .border-slate-300,
.moji-doc-tw.moji-doc-tw .border-zinc-200{border-color:var(--interactive-border)!important;}
.moji-doc-tw.moji-doc-tw .border-gray-400,
.moji-doc-tw.moji-doc-tw .border-slate-400{border-color:var(--interactive-border-strong)!important;}
.moji-doc-tw.moji-doc-tw .bg-blue-600,
.moji-doc-tw.moji-doc-tw .bg-blue-500,
.moji-doc-tw.moji-doc-tw .bg-indigo-600,
.moji-doc-tw.moji-doc-tw .bg-indigo-500{background-color:var(--interactive-accent)!important;}
.moji-doc-tw.moji-doc-tw .text-blue-600,
.moji-doc-tw.moji-doc-tw .text-blue-500,
.moji-doc-tw.moji-doc-tw .text-indigo-600,
.moji-doc-tw.moji-doc-tw .text-indigo-500{color:var(--interactive-accent)!important;}
.moji-doc-tw.moji-doc-tw .border-blue-600,
.moji-doc-tw.moji-doc-tw .border-blue-500,
.moji-doc-tw.moji-doc-tw .border-indigo-600,
.moji-doc-tw.moji-doc-tw .border-indigo-500{border-color:var(--interactive-accent)!important;}
`

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
}

/** The resolved app theme (light/dark family or an explicit palette) for `[data-theme]` selectors. */
export function interactiveThemeKey(): string {
  try {
    return document.documentElement.dataset.theme || 'light'
  } catch {
    return 'light'
  }
}

/** Re-injectable theme block: the host posts this after a palette/system theme change. */
export function interactiveThemeCss(): string {
  return themeCssBlock()
}

/** Strip active content from the layout fragment. `<style>` and `<form>` are kept (CSP blocks submit). */
export function sanitizeInteractiveHtml(html: string): string {
  const template = document.createElement('template')
  template.innerHTML = html
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_ELEMENT)
  const remove: Element[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node as Element
    if (DROP_TAGS.has(el.tagName)) {
      remove.push(el)
      continue
    }
    for (const attr of [...el.attributes]) {
      const name = attr.name.toLowerCase()
      const value = attr.value.trim()
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name)
      } else if (name === 'srcdoc') {
        el.removeAttribute(attr.name)
      } else if ((name === 'href' || name === 'action' || name === 'formaction') && (!SAFE_LINK.test(value) || ACTIVE_URL.test(value))) {
        el.removeAttribute(attr.name)
      } else if ((name === 'src' || name === 'xlink:href') && ACTIVE_URL.test(value)) {
        el.removeAttribute(attr.name)
      } else if (name === 'src' && el.tagName === 'IMG') {
        const local = localAssetPath(value)
        if (local) {
          // Remove src before the fragment reaches the iframe: otherwise the browser starts the
          // request during parse and logs a CSP violation before the async asset bridge can run.
          el.setAttribute('data-interactive-src', local)
          el.removeAttribute(attr.name)
          el.removeAttribute('srcset')
        }
      } else if (name === 'srcset' && el.tagName === 'IMG' && /(?:@files|@goal|moji:static|unyra:static|127\.0\.0\.1|localhost)/i.test(value)) {
        el.removeAttribute(attr.name)
      } else if (name === 'style' && /(javascript|vbscript|expression)\s*[:(]/i.test(value)) {
        el.removeAttribute(attr.name)
      }
    }
  }
  for (const el of remove) el.remove()
  return template.innerHTML
}

/** Local images a card wants to show, already mapped to the host asset bridge form. */
export function localImagePaths(html: string): string[] {
  const template = document.createElement('template')
  template.innerHTML = sanitizeInteractiveHtml(html)
  return [...template.content.querySelectorAll('img[data-interactive-src]')]
    .map((el) => el.getAttribute('data-interactive-src')?.trim() ?? '')
    .filter((path, index, all) => path.length > 0 && all.indexOf(path) === index)
}

/** Replace pre-resolved local images before the iframe is built; unresolved ones stay on the live bridge. */
function injectLocalImages(html: string, assets: Record<string, string>): string {
  if (!Object.keys(assets).length) return html
  const template = document.createElement('template')
  template.innerHTML = html
  for (const el of template.content.querySelectorAll('img[data-interactive-src]')) {
    const path = el.getAttribute('data-interactive-src')?.trim() ?? ''
    const url = assets[path]
    if (!url) continue
    el.setAttribute('src', url)
    el.removeAttribute('data-interactive-src')
  }
  return template.innerHTML
}

/** CSS for the card's classes. A detached `.moji-doc-tw` root is enough for the collector. */
export async function interactiveCss(html: string): Promise<string> {
  const root = document.createElement('div')
  root.className = 'moji-doc-tw'
  root.innerHTML = sanitizeInteractiveHtml(html)
  return docTailwindCss(root)
}

function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, '')
}

/**
 * Build the iframe document.
 *
 * `nonce` is checked on every bridge message; the iframe is `sandbox="allow-scripts"` with no
 * `allow-same-origin`, so its origin is opaque and `event.source` is the only reliable identity.
 */
export function buildInteractiveSrcDoc(
  card: ChannelInteractive,
  nonce: string,
  css: string,
  messageId = '',
  assets: Record<string, string> = {},
): string {
  const clean = injectLocalImages(sanitizeInteractiveHtml(card.html), assets)
  const theme = themeCssBlock()
  const themeKey = interactiveThemeKey()
  const meta = {
    id: messageId,
    title: card.title,
    description: card.description ?? '',
    state: card.state ?? null,
    access: card.access ?? 'read',
    theme: themeKey,
  }
  return `<!doctype html>
<html data-theme="${escapeAttribute(themeKey)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: https:; media-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval'; font-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
<style id="${INTERACTIVE_THEME_STYLE_ID}">${theme}</style>
<style>
${INTERACTIVE_THEME_CSS}
html,body{margin:0;padding:0;color:var(--interactive-text,var(--color-ink,#1f2328));font-family:var(--font-sans,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif);}
body{padding:10px 12px;box-sizing:border-box;}
*,*::before,*::after{box-sizing:border-box;}
#root{min-height:1px;}
#__interactive_error{display:none;margin-top:8px;padding:8px 10px;border-radius:8px;background:var(--interactive-inset,var(--color-inset,#fef2f2));color:var(--interactive-accent,var(--color-seal,#b91c1c));font-size:12px;line-height:1.5;white-space:pre-wrap;}
</style>
<style>${css}</style>
<style>${INTERACTIVE_COMPAT_CSS}</style>
</head>
<body class="moji-doc-tw">
<div id="root">${clean}</div>
<div id="__interactive_error"></div>
<script>
(function () {
  'use strict';
  var NONCE = ${jsonForScript(nonce)};
  var META = ${jsonForScript(meta)};
  var root = document.getElementById('root');
  var errBox = document.getElementById('__interactive_error');
  var pending = new Map();
  var seq = 0;
  var stopped = false;
  var ac = new AbortController();

  function showError(message) {
    errBox.textContent = String(message || 'Interactive card failed.');
    errBox.style.display = 'block';
    try { parent.postMessage({ __moji: 'interactive', nonce: NONCE, kind: 'error', message: String(message || '') }, '*'); } catch (_) {}
  }

  function rpc(kind, payload) {
    return new Promise(function (resolve, reject) {
      if (stopped) return reject(new Error('Interactive card was closed.'));
      var id = 'r' + (++seq);
      pending.set(id, { resolve: resolve, reject: reject });
      parent.postMessage(Object.assign({ __moji: 'interactive', nonce: NONCE, kind: kind, id: id }, payload || {}), '*');
    });
  }

  window.addEventListener('message', function (event) {
    if (event.source !== parent) return;
    var data = event.data;
    if (!data || data.__moji !== 'interactive' || data.nonce !== NONCE) return;
    if (data.kind === 'result') {
      var entry = pending.get(data.id);
      if (!entry) return;
      pending.delete(data.id);
      if (data.ok) entry.resolve(data.value);
      else entry.reject(new Error(data.error || 'Call failed.'));
    } else if (data.kind === 'abort') {
      stopped = true;
      ac.abort();
    } else if (data.kind === 'theme') {
      var themeStyle = document.getElementById('__interactive_theme');
      if (themeStyle && typeof data.css === 'string') themeStyle.textContent = data.css;
      if (typeof data.theme === 'string' && data.theme) {
        document.documentElement.dataset.theme = data.theme;
        META.theme = data.theme;
        message.theme = data.theme;
      }
    }
  });

  function call(name) {
    var args = Array.prototype.slice.call(arguments, 1);
    return rpc('api', { name: name, args: args });
  }

  var api = {
    call: call,
    help: function () { return call('__help'); }
  };
  if (META.access === 'read' || META.access === 'write') {
    var methods = {
      node: ['list', 'get', 'search'],
      relay: ['get', 'list', 'has'],
      setting: ['list', 'search']
    };
    if (META.access === 'write') {
      methods.userInfo = ['get', 'setAvatar'];
      methods.web = ['images'];
      methods.files = ['download'];
    }
    Object.keys(methods).forEach(function (group) {
      api[group] = {};
      methods[group].forEach(function (method) {
        api[group][method] = function () {
          var args = Array.prototype.slice.call(arguments);
          return call.apply(null, [group + '.' + method].concat(args));
        };
      });
    });
  }

  function upload(file) {
    return new Promise(function (resolve, reject) {
      if (!file || typeof FileReader === 'undefined') {
        reject(new Error('message.upload needs a File from an input'));
        return;
      }
      var reader = new FileReader();
      reader.onerror = function () { reject(new Error('Could not read the selected file')); };
      reader.onload = function () {
        var data = String(reader.result || '');
        var comma = data.indexOf(',');
        if (comma < 0) { reject(new Error('Could not read the selected file')); return; }
        resolve(call('__upload', {
          name: file.name || 'upload',
          mime: file.type || '',
          base64: data.slice(comma + 1)
        }));
      };
      reader.readAsDataURL(file);
    });
  }

  var message = {
    id: META.id,
    title: META.title,
    description: META.description,
    state: META.state,
    theme: META.theme,
    el: root,
    upload: upload,
    asset: function (path) { return call('__asset', { path: path }); },
    uploadUrl: function (url) { return call('__uploadUrl', { url: url }); },
    setState: function (state) { return rpc('state', { state: state }); },
    submit: function (result) { return rpc('submit', { result: result }); },
    reply: function (text) { return rpc('submit', { result: { reply: text } }); },
    resize: function (height) { return rpc('resize', { height: height }); },
    close: function () { return rpc('close', {}); }
  };

  // A static <img src="@files/…"> is rewritten by sanitizeInteractiveHtml to data-interactive-src
  // before it reaches this document (otherwise the initial request is already too late for CSP).
  // Resolve those, and any such image the card JS appends later, into data: URLs.
  // Some cards put the reference in data-ref and forget to hydrate it (or assign an object to
  // src); treat a local data-ref as the same deferred asset instead of letting CSP block it.
  function hydrateAssetImages(scope) {
    if (!scope) return;
    var localRef = function (value) {
      var lower = String(value || '').toLowerCase();
      return lower.indexOf('@files/') === 0 || lower.indexOf('@goal/') === 0 ||
        lower.indexOf('moji:static/') === 0 || lower.indexOf('unyra:static/') === 0;
    };
    var nodes = [];
    function collect(selector) {
      if (!scope.querySelectorAll) return [];
      var found = scope.querySelectorAll(selector);
      for (var n = 0; n < found.length; n++) nodes.push(found[n]);
    }
    if (scope.matches && scope.matches('img[data-interactive-src], img[data-ref]')) nodes.push(scope);
    collect('img[data-interactive-src]');
    collect('img[data-ref]');
    for (var i = 0; i < nodes.length; i++) {
      (function (img) {
        if (img.getAttribute('data-interactive-loading') === '1') return;
        var deferred = img.getAttribute('data-interactive-src') || '';
        var ref = deferred || img.getAttribute('data-ref') || '';
        if (!ref || !localRef(ref)) return;
        var current = img.getAttribute('src') || '';
        // Keep a valid src the card JS already produced; repair the missing / object case.
        if (!deferred && current && current !== '[object Object]') return;
        img.setAttribute('data-interactive-loading', '1');
        call('__asset', { path: ref }).then(function (url) {
          if (typeof url === 'string' && url) {
            img.src = url;
            img.removeAttribute('data-interactive-src');
          }
        }).catch(function (e) {
          img.setAttribute('data-interactive-error', String(e && e.message ? e.message : e));
        }).finally(function () {
          img.removeAttribute('data-interactive-loading');
        });
      })(nodes[i]);
    }
  }
  hydrateAssetImages(root);
  try {
    var mo = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var added = records[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          if (added[j].nodeType === 1) hydrateAssetImages(added[j]);
        }
      }
    });
    mo.observe(root, { childList: true, subtree: true });
  } catch (_) {}

  try {
    var fn = new Function('root', 'api', 'message', 'signal', '"use strict"; return (async function(){\\n' + ${jsonForScript(card.js ?? '')} + '\\n}).call(null)');
    Promise.resolve(fn(root, api, message, ac.signal)).catch(function (e) { showError(e && e.stack ? e.stack : e); });
  } catch (e) {
    showError(e && e.stack ? e.stack : e);
  }

  // Grow the iframe to the content height; the host clamps and stores it for this mount only.
  try {
    var ro = new ResizeObserver(function () {
      var h = Math.ceil(document.documentElement.getBoundingClientRect().height);
      parent.postMessage({ __moji: 'interactive', nonce: NONCE, kind: 'height', height: h }, '*');
    });
    ro.observe(document.body);
  } catch (_) {}
})();
</script>
</body>
</html>`
}