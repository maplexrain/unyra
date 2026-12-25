/**
 * Constructor for the in-page immersive bilingual translation and selection-popup DOM
 * injection script, running in the web guest process.
 * Pure string code template, executed by the host via webview.executeJavaScript.
 */

/** Extract eligible untranslated paragraph blocks from the page (smartly protects inline hyperlinks and buttons, supports standalone interactive controls) */
export function buildExtractBlocksScript(targetLang = 'zh-CN'): string {
  const safeLang = JSON.stringify(targetLang || 'zh-CN')
  return `(() => {
    try {
      const targetLang = ${safeLang}.toLowerCase();
      const CONTAINER_BLOCKS = 'p, h1, h2, h3, h4, h5, h6, li, blockquote, dt, dd, figcaption, summary';
      const STANDALONE_INTERACTIVE = 'nav a, header a, footer a, aside a, button';
      const BLOCKS = CONTAINER_BLOCKS + ', ' + STANDALONE_INTERACTIVE;
      const IGNORED = 'script, style, noscript, template, iframe, object, embed, pre, code, kbd, samp, svg, math, .katex, .MathJax, input, textarea, select, [contenteditable], [translate="no"], .notranslate, #unyra-selection-trans-card, .unyra-trans-block';
      // 段落内不想交给机翻、但必须在译文里原样出现的行内原子：代码、公式、明确标记 no-translate 的片段
      const INLINE_ATOMS = 'code, kbd, samp, var, math, .katex, .MathJax, [translate="no"], .notranslate';
      
      const elements = Array.from(document.querySelectorAll(BLOCKS));
      const candidates = [];
      let idCounter = 1;

      for (const el of elements) {
        if (el.closest(IGNORED)) continue;
        if (el.getAttribute('data-unyra-translated') === 'true') continue;
        if (el.getAttribute('data-unyra-translating') === 'true') continue;
        if (el.offsetParent === null) continue;

        const tag = el.tagName.toLowerCase();
        // 若独立链接或按钮已经处于段落等容器块内，则跳过（由外层容器通过占位符整体翻译与交互挂载）
        if ((tag === 'a' || tag === 'button') && el.closest(CONTAINER_BLOCKS)) continue;
        // 避免父子容器嵌套重复提取（如 li 内套 p 时只翻 p）
        if (el.matches(CONTAINER_BLOCKS) && el.querySelector(CONTAINER_BLOCKS)) continue;

        // 克隆节点并剔除脚本、样式、预格式化代码等非文本节点；行内 code / 公式不在这里删，
        // 下面会换成占位符随译文回填，否则译文里会出现截图里那种空括号。
        const clone = el.cloneNode(true);
        const noiseNodes = Array.from(clone.querySelectorAll('script, style, noscript, template, iframe, object, embed, svg, pre'));
        for (const n of noiseNodes) {
          n.remove();
        }

        // 若块内包含有效的内联超链接或按钮，构造带占位符的克隆文本，实现精准语境保护
        const activeLinks = Array.from(el.querySelectorAll('a[href]')).filter((a) => {
          return !a.closest(IGNORED) && (a.innerText || a.textContent || '').trim().length > 0;
        });
        const activeButtons = Array.from(el.querySelectorAll('button')).filter((b) => {
          return !b.closest(IGNORED) && (b.innerText || b.textContent || '').trim().length > 0;
        });

        // 只保护最外层的行内原子：链接 / 按钮里的内容由 a/b 占位符负责，不重复编号。
        const atomIn = (root) => Array.from(root.querySelectorAll(INLINE_ATOMS)).filter((n) => {
          if (n.closest('pre, a[href], button')) return false;
          return !(n.parentElement && n.parentElement.closest(INLINE_ATOMS));
        });

        if (activeLinks.length > 0 || activeButtons.length > 0) {
          const cloneLinks = Array.from(clone.querySelectorAll('a[href]')).filter((a) => {
            return !a.closest(IGNORED) && (a.innerText || a.textContent || '').trim().length > 0;
          });
          cloneLinks.forEach((a, i) => {
            const inner = (a.innerText || a.textContent || '').trim();
            a.replaceWith(document.createTextNode('[a' + i + ']' + inner + '[/a' + i + ']'));
          });
          const cloneButtons = Array.from(clone.querySelectorAll('button')).filter((b) => {
            return !b.closest(IGNORED) && (b.innerText || b.textContent || '').trim().length > 0;
          });
          cloneButtons.forEach((b, i) => {
            const inner = (b.innerText || b.textContent || '').trim();
            b.replaceWith(document.createTextNode('[b' + i + ']' + inner + '[/b' + i + ']'));
          });
        }

        // 行内代码、公式、no-translate 片段：换成 [x0] 这样的单占位符，
        // 机翻只看到标记，回填时把原节点整个克隆回来，保住内容与样式。
        atomIn(clone).forEach((n, i) => {
          n.replaceWith(document.createTextNode('[x' + i + ']'));
        });

        let text = clone.innerText ? clone.innerText.trim() : (clone.textContent ? clone.textContent.trim() : '');
        // 清理残存的脚本模式匹配（如内联即时执行函数、Shreddit 模块加载调用等）
        text = text
          .replace(/\\(\\s*\\(\\s*\\)\\s*=>\\s*\\{[\\s\\S]*?\\}\\s*\\)\\s*\\(\\s*\\);?/g, '')
          .replace(/SML\\.load\\([\\s\\S]*?\\);?/g, '')
          .trim();

        if (text.length < 2 || text.length > 5000) continue;

        // 根据目标语言智能过滤：如果原文已经属于目标语言，则跳过
        if (targetLang.startsWith('zh')) {
          // 目标语言是中文：中文字符数占全文本比重超 35% 说明原本就是中文
          const chineseMatches = text.match(/[\\u4e00-\\u9fa5]/g);
          const chineseCount = chineseMatches ? chineseMatches.length : 0;
          if (chineseCount / text.length > 0.35) continue;
          // 必须含有外文词汇
          if (!/[a-zA-Z]{2,}|[\\u3040-\\u30ff]|[\\uac00-\\ud7af]/.test(text)) continue;
        } else if (targetLang.startsWith('en')) {
          // 目标语言是英文：如果纯 ASCII/英文且不含非英文字符，则原本就是英文
          const nonAsciiMatches = text.match(/[^\\x00-\\x7F]/g);
          const nonAsciiCount = nonAsciiMatches ? nonAsciiMatches.length : 0;
          if (nonAsciiCount / text.length < 0.15 && /[a-zA-Z]{2,}/.test(text)) continue;
        }

        let uid = el.getAttribute('data-unyra-id');
        if (!uid) {
          uid = 'ut-' + Date.now().toString(36) + '-' + (idCounter++);
          el.setAttribute('data-unyra-id', uid);
        }

        // 立即标记为正在派发翻译中，使得后续 DOM 变动与滚动扫描能立刻独立跳过它，彻底摆脱串行锁
        el.setAttribute('data-unyra-translating', 'true');

        candidates.push({ id: uid, text });
      }

      return { ok: true, candidates };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`
}

/** Inject the paragraph translation (restore inline hyperlink/button interactivity, supports click-event passthrough and fallback chips) */
export function buildInsertTranslationsScript(items: Array<{ id: string; translation: string }>): string {
  const json = JSON.stringify(items)
  return `(() => {
    try {
      const items = ${json};
      // 与提取脚本同口径：这些行内原子不机翻，回填时整块克隆回来
      const INLINE_ATOMS = 'code, kbd, samp, var, math, .katex, .MathJax, [translate="no"], .notranslate';
      // 这些区域里的链接 / 按钮在提取端已被排除，回填端也必须排除，否则 a/b 下标会错位
      const NON_TRANSLATABLE = 'pre, code, kbd, samp, var, svg, math, .katex, .MathJax, [contenteditable], [translate="no"], .notranslate';
      for (const item of items) {
        const el = document.querySelector('[data-unyra-id="' + item.id + '"]');
        if (!el || !el.parentNode) continue;

        const isTranslated =
          el.getAttribute('data-unyra-translated') === 'true' ||
          !!document.querySelector('[data-unyra-for="' + item.id + '"]');
        if (isTranslated) {
          el.removeAttribute('data-unyra-translating');
          continue;
        }

        el.setAttribute('data-unyra-translated', 'true');
        el.removeAttribute('data-unyra-translating');

        // 克隆原元素（浅克隆，保留原标签、类名、行内样式、字体与排版特征）
        const transEl = el.cloneNode(false);
        transEl.removeAttribute('id');
        transEl.removeAttribute('data-unyra-id');
        transEl.removeAttribute('data-unyra-translating');
        transEl.setAttribute('data-unyra-for', item.id);
        transEl.setAttribute('data-unyra-trans', 'true');
        transEl.classList.add('unyra-trans-block');
        transEl.classList.add('notranslate');

        // 若原元素是 li 列表项，去除重复项目符号/序号，保持为原生 li 紧随排版
        if (el.tagName.toLowerCase() === 'li') {
          transEl.style.listStyleType = 'none';
          transEl.style.listStyle = 'none';
        }

        // 微调间距与沉浸感对比度（保持原字号、原色调、原字体，仅留舒适的对比透明度）
        transEl.style.marginTop = '4px';
        transEl.style.opacity = '0.88';
        transEl.style.transition = 'opacity 0.2s ease';

        const tag = el.tagName.toLowerCase();
        const isSelfLink = tag === 'a';
        const isSelfButton = tag === 'button';

        // 独立控件处理：若原节点本身就是 <a> 或 <button>，继承目标与属性并透传原生/框架点击事件
        if (isSelfLink) {
          const origHref = el.getAttribute('href');
          if (origHref) transEl.setAttribute('href', origHref);
          const origTarget = el.getAttribute('target');
          if (origTarget) transEl.setAttribute('target', origTarget);
          transEl.style.cursor = 'pointer';
          transEl.addEventListener('click', (e) => {
            e.preventDefault();
            el.click();
          });
        } else if (isSelfButton) {
          transEl.style.cursor = 'pointer';
          transEl.addEventListener('click', (e) => {
            e.preventDefault();
            el.click();
          });
        }

        // 检索原元素中的活动超链接与按钮
        const childLinks = Array.from(el.querySelectorAll('a[href]')).filter((a) => {
          return !a.closest(NON_TRANSLATABLE) && (a.innerText || a.textContent || '').trim().length > 0;
        });
        const childButtons = Array.from(el.querySelectorAll('button')).filter((b) => {
          return !b.closest(NON_TRANSLATABLE) && (b.innerText || b.textContent || '').trim().length > 0;
        });
        // 行内代码 / 公式 / no-translate 片段：与提取端的 [xN] 一一对应
        const childAtoms = Array.from(el.querySelectorAll(INLINE_ATOMS)).filter((n) => {
          if (n.closest('pre, a[href], button')) return false;
          return !(n.parentElement && n.parentElement.closest(INLINE_ATOMS));
        });
        const hasInteractive = childLinks.length > 0 || childButtons.length > 0;
        const hasAtoms = childAtoms.length > 0;

        const cloneAtom = (atom) => {
          const copy = atom.cloneNode(true);
          copy.removeAttribute('id');
          copy.removeAttribute('data-unyra-id');
          if (copy.querySelectorAll) {
            copy.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'));
            copy.querySelectorAll('[data-unyra-id]').forEach((n) => n.removeAttribute('data-unyra-id'));
          }
          return copy;
        };

        if (!hasInteractive && !hasAtoms) {
          transEl.textContent = item.translation;
        } else {
          // 解析占位符：支持 [a0]...[/a0] / [b0]...[/b0]、<a0>...</a0> / <b0>...</b0>，以及行内原子 [x0]
          const markerRegex = /\\[([ab])(\\d+)\\]([\\s\\S]*?)\\[\\/\\1\\2\\]|<([ab])(\\d+)>([\\s\\S]*?)<\\/\\4\\5>|\\[x(\\d+)\\]/gi;
          let lastIdx = 0;
          let match;
          const usedLinks = new Set();
          const usedAtoms = new Set();

          while ((match = markerRegex.exec(item.translation)) !== null) {
            if (match.index > lastIdx) {
              transEl.appendChild(document.createTextNode(item.translation.slice(lastIdx, match.index)));
            }
            lastIdx = markerRegex.lastIndex;

            // [xN]：把原节点整块克隆回来，内容与样式都不经过机翻
            if (match[7]) {
              const atomIdx = parseInt(match[7], 10);
              if (atomIdx < childAtoms.length) {
                usedAtoms.add(atomIdx);
                transEl.appendChild(cloneAtom(childAtoms[atomIdx]));
              } else {
                transEl.appendChild(document.createTextNode(match[0]));
              }
              continue;
            }

            const tagType = (match[1] || match[4] || '').toLowerCase();
            const tagIdx = parseInt(match[2] || match[5], 10);
            const tagText = match[3] || match[6] || '';

            if (tagType === 'a' && tagIdx < childLinks.length) {
              usedLinks.add(tagIdx);
              const origLink = childLinks[tagIdx];
              const newLink = origLink.cloneNode(false);
              newLink.removeAttribute('id');
              newLink.removeAttribute('data-unyra-id');
              newLink.textContent = tagText;
              const href = origLink.getAttribute('href');
              if (href) newLink.setAttribute('href', href);
              const target = origLink.getAttribute('target');
              if (target) newLink.setAttribute('target', target);
              newLink.style.cursor = 'pointer';
              newLink.addEventListener('click', (e) => {
                e.preventDefault();
                origLink.click();
              });
              transEl.appendChild(newLink);
            } else if (tagType === 'b' && tagIdx < childButtons.length) {
              const origBtn = childButtons[tagIdx];
              const newBtn = origBtn.cloneNode(false);
              newBtn.removeAttribute('id');
              newBtn.removeAttribute('data-unyra-id');
              newBtn.textContent = tagText;
              newBtn.style.cursor = 'pointer';
              newBtn.addEventListener('click', (e) => {
                e.preventDefault();
                origBtn.click();
              });
              transEl.appendChild(newBtn);
            } else {
              transEl.appendChild(document.createTextNode(tagText));
            }
          }

          if (lastIdx < item.translation.length) {
            transEl.appendChild(document.createTextNode(item.translation.slice(lastIdx)));
          }

          // 容错兜底：机翻删掉了某个链接 / 原子占位符时，追加到段末，绝不丢内容
          const missingLinks = childLinks.filter((_, i) => !usedLinks.has(i));
          if (missingLinks.length > 0) {
            const tray = document.createElement('span');
            tray.className = 'unyra-trans-links-tray';
            tray.style.cssText = 'display:inline-flex;flex-wrap:wrap;gap:6px;margin-left:6px;vertical-align:baseline;font-size:0.9em;';
            for (const origLink of missingLinks) {
              const chip = origLink.cloneNode(false);
              chip.className = 'unyra-trans-link-chip';
              chip.removeAttribute('id');
              chip.removeAttribute('data-unyra-id');
              const href = origLink.getAttribute('href');
              if (href) chip.setAttribute('href', href);
              const target = origLink.getAttribute('target');
              if (target) chip.setAttribute('target', target);
              chip.textContent = '🔗 ' + (origLink.innerText || origLink.textContent || 'Link').trim();
              chip.style.cssText = 'color:#6366f1;text-decoration:underline;cursor:pointer;opacity:0.9;';
              chip.addEventListener('click', (e) => {
                e.preventDefault();
                origLink.click();
              });
              tray.appendChild(chip);
            }
            transEl.appendChild(tray);
          }

          const missingAtoms = childAtoms.filter((_, i) => !usedAtoms.has(i));
          if (missingAtoms.length > 0) {
            const tray = document.createElement('span');
            tray.className = 'unyra-trans-atoms-tray';
            tray.style.cssText = 'display:inline;margin-left:0.25em;';
            missingAtoms.forEach((atom, i) => {
              if (i > 0) tray.appendChild(document.createTextNode(' '));
              tray.appendChild(cloneAtom(atom));
            });
            transEl.appendChild(tray);
          }
        }

        if (el.nextSibling) {
          el.parentNode.insertBefore(transEl, el.nextSibling);
        } else {
          el.parentNode.appendChild(transEl);
        }
      }
      return { ok: true, count: items.length };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`
}

/** Toggle bilingual translation visibility */
export function buildToggleTranslationsScript(): string {
  return `(() => {
    let style = document.getElementById('unyra-trans-toggle-style');
    if (!style) {
      style = document.createElement('style');
      style.id = 'unyra-trans-toggle-style';
      document.head.appendChild(style);
    }
    if (style.textContent.includes('none')) {
      style.textContent = '';
      return 'visible';
    } else {
      style.textContent = '.unyra-trans-block { display: none !important; }';
      return 'hidden';
    }
  })()`
}

/** On a failed translation request or invalid translation, release the data-unyra-translating lock on the pending element, allowing later retry */
export function buildUnmarkTranslatingScript(ids: string[]): string {
  const json = JSON.stringify(ids)
  return `(() => {
    try {
      const ids = ${json};
      for (const id of ids) {
        const el = document.querySelector('[data-unyra-id="' + id + '"]');
        if (el) {
          el.removeAttribute('data-unyra-translating');
        }
      }
    } catch {}
  })()`
}

/** Clear all injected bilingual translations from the page and stop dynamic listeners */
export function buildClearTranslationsScript(): string {
  return `(() => {
    if (window.__unyraObserver) {
      window.__unyraObserver.disconnect();
      window.__unyraObserver = null;
    }
    if (window.__unyraObserverTimer) {
      clearTimeout(window.__unyraObserverTimer);
      window.__unyraObserverTimer = null;
    }
    const blocks = document.querySelectorAll('.unyra-trans-block');
    blocks.forEach((b) => b.remove());
    const originEls = document.querySelectorAll('[data-unyra-translated], [data-unyra-translating]');
    originEls.forEach((el) => {
      el.removeAttribute('data-unyra-translated');
      el.removeAttribute('data-unyra-translating');
      el.removeAttribute('data-unyra-id');
    });
    const style = document.getElementById('unyra-trans-toggle-style');
    if (style) style.remove();
    return blocks.length;
  })()`
}

/** Start the page DOM change listener (auto-notifies the host to continue translating on SPA / scroll loading / async-injected content) */
export function buildStartDomObserverScript(): string {
  return `(() => {
    try {
      if (window.__unyraObserver) {
        window.__unyraObserver.disconnect();
        window.__unyraObserver = null;
      }
      if (window.__unyraObserverTimer) {
        clearTimeout(window.__unyraObserverTimer);
        window.__unyraObserverTimer = null;
      }

      const observer = new MutationObserver((mutations) => {
        let hasRelevant = false;
        for (const m of mutations) {
          if (m.addedNodes && m.addedNodes.length > 0) {
            for (let i = 0; i < m.addedNodes.length; i++) {
              const node = m.addedNodes[i];
              if (node.nodeType === 1) {
                const el = node;
                if (el.classList && el.classList.contains('unyra-trans-block')) continue;
                if (el.getAttribute && el.getAttribute('data-unyra-trans')) continue;
                if (el.id === 'unyra-trans-toggle-style' || el.id === 'unyra-selection-trans-card') continue;
                hasRelevant = true;
                break;
              }
            }
          }
          if (hasRelevant) break;
        }

        if (!hasRelevant) return;

        if (window.__unyraObserverTimer) {
          clearTimeout(window.__unyraObserverTimer);
        }
        window.__unyraObserverTimer = setTimeout(() => {
          console.log('__UNYRA_PAGE_MUTATION__');
        }, 400);
      });

      observer.observe(document.body, { childList: true, subtree: true });
      window.__unyraObserver = observer;
      return { ok: true, observing: true };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`
}

/** Stop the page DOM change listener */
export function buildStopDomObserverScript(): string {
  return `(() => {
    try {
      if (window.__unyraObserverTimer) {
        clearTimeout(window.__unyraObserverTimer);
        window.__unyraObserverTimer = null;
      }
      if (window.__unyraObserver) {
        window.__unyraObserver.disconnect();
        window.__unyraObserver = null;
        return { ok: true, stopped: true };
      }
      return { ok: true, stopped: false };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  })()`
}

/** Pop up the translation card overlay for the selected text */
export function buildSelectionPopupScript(payload: {
  original: string
  translation: string
  engine: 'fast' | 'ai'
  x: number
  y: number
}): string {
  const safeTranslation = payload.translation
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')

  const safePayload = {
    ...payload,
    translation: safeTranslation,
  }
  const json = JSON.stringify(safePayload)
  return `(() => {
    const p = ${json};
    const old = document.getElementById('unyra-selection-trans-card');
    if (old) old.remove();

    const card = document.createElement('div');
    card.id = 'unyra-selection-trans-card';
    const posX = Math.min(Math.max(16, p.x), window.innerWidth - 360);
    const posY = Math.min(Math.max(16, p.y + 12), window.innerHeight - 240);

    card.style.cssText = [
      'position: fixed',
      'z-index: 2147483647',
      'left: ' + posX + 'px',
      'top: ' + posY + 'px',
      'width: 340px',
      'max-width: calc(100vw - 32px)',
      'background: #ffffff',
      'color: #0f172a',
      'border: 1px solid rgba(148, 163, 184, 0.4)',
      'box-shadow: 0 12px 28px -4px rgba(0, 0, 0, 0.18), 0 8px 12px -6px rgba(0, 0, 0, 0.12)',
      'border-radius: 12px',
      'padding: 12px 14px',
      'font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
      'font-size: 13px',
      'line-height: 1.55',
      'box-sizing: border-box',
    ].join(';');

    const isDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    if (isDark) {
      card.style.background = '#1e293b';
      card.style.color = '#f1f5f9';
      card.style.borderColor = 'rgba(255, 255, 255, 0.15)';
      card.style.boxShadow = '0 12px 28px -4px rgba(0, 0, 0, 0.6)';
    }

    const engineLabel = p.engine === 'ai' ? '🤖 AI deep translation' : '⚡ Fast translation';
    card.innerHTML = [
      '<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;padding-bottom:6px;border-bottom:1px solid rgba(148,163,184,0.2);">',
      '  <span style="font-size:11px;font-weight:600;color:#6366f1;background:rgba(99,102,241,0.1);padding:2px 6px;border-radius:4px;">' + engineLabel + '</span>',
      '  <button id="unyra-trans-close-btn" style="background:none;border:none;cursor:pointer;color:#94a3b8;font-size:18px;line-height:1;padding:0 4px;">&times;</button>',
      '</div>',
      '<div id="unyra-trans-text-box" style="max-height:160px;overflow-y:auto;margin-bottom:10px;font-size:13px;line-height:1.6;word-break:break-word;user-select:text;">',
      '  ' + p.translation,
      '</div>',
      '<div style="display:flex;align-items:center;justify-content:flex-end;gap:8px;">',
      '  <button id="unyra-trans-copy-btn" style="background:rgba(148,163,184,0.15);border:none;border-radius:6px;padding:4px 10px;font-size:11px;cursor:pointer;color:inherit;">Copy translation</button>',
      '</div>',
    ].join('');

    card.querySelector('#unyra-trans-close-btn').onclick = () => card.remove();
    card.querySelector('#unyra-trans-copy-btn').onclick = (e) => {
      const btn = e.currentTarget;
      navigator.clipboard.writeText(p.translation).then(() => {
        btn.textContent = 'Copied';
        setTimeout(() => { btn.textContent = 'Copy translation'; }, 1500);
      });
    };

    document.body.appendChild(card);

    const onDown = (e) => {
      if (!card.contains(e.target)) {
        card.remove();
        document.removeEventListener('mousedown', onDown);
      }
    };
    setTimeout(() => {
      document.addEventListener('mousedown', onDown);
    }, 100);
  })()`
}
