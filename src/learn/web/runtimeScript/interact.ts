/**
 * Runtime script: controlled-interaction slice (ported verbatim from lines 558-1049 of
 * the former browserRuntimeScript.ts).
 *
 * Responsibilities: __agentClick a real user-level click; __agentFill controlled entry
 * (self-check comparison after write to avoid false positives); __agentType
 * per-character keystroke simulation and IME input simulation; __agentPress keypress
 * simulation; __agentScroll page/container scrolling; __agentText paginated text
 * extraction; __agentInspect node detail inspection.
 *
 * Pure-port contract: the slice content is byte-identical to the corresponding lines of
 * the original file (including all Chinese comments); the facade
 * src/learn/web/browserRuntimeScript.ts assembles it in the original order, so the
 * final script is unchanged.
 */

export const RUNTIME_INTERACT = `
  window.__agentClick = function(target, opts = {}) {
    try {
      const el = window.__findAgentNode(target);
      if (!el) {
        const isSelector = typeof target === 'string' && isNaN(Number(target));
        return {
          ok: false,
          error: isSelector
            ? ('Selector did not match any node: "' + target + '"')
            : ('Node ID [' + target + '] not found (the page may have refreshed or the DOM node was removed; run index() again)'),
        };
      }

      const resolvedEl = resolveClickableTarget(el);

      try {
        resolvedEl.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      } catch {}

      const rect = resolvedEl.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      const doc = resolvedEl.ownerDocument || document;
      const win = doc.defaultView || window;
      const eventInit = { bubbles: true, cancelable: true, composed: true, view: win, clientX: x, clientY: y };

      try { resolvedEl.focus?.(); } catch {}
      try { resolvedEl.dispatchEvent(new PointerEvent('pointerdown', eventInit)); } catch {}
      try { resolvedEl.dispatchEvent(new MouseEvent('mousedown', eventInit)); } catch {}
      try { resolvedEl.dispatchEvent(new PointerEvent('pointerup', eventInit)); } catch {}
      try { resolvedEl.dispatchEvent(new MouseEvent('mouseup', eventInit)); } catch {}

      try {
        if (typeof resolvedEl.click === 'function') {
          resolvedEl.click();
        } else {
          resolvedEl.dispatchEvent(new MouseEvent('click', eventInit));
        }
      } catch {
        resolvedEl.dispatchEvent(new MouseEvent('click', eventInit));
      }

      const isVis = isVisible(resolvedEl) && rect.width > 0 && rect.height > 0;
      return {
        ok: true,
        tag: el.tagName.toLowerCase(),
        resolvedTag: resolvedEl.tagName.toLowerCase(),
        visible: isVis,
        warning: !isVis ? 'The node has a 0x0 size or is hidden; the click may not produce a page interaction' : undefined,
      };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };

  window.__agentFill = function(target, text, opts = {}) {
    try {
      const el = window.__findAgentNode(target);
      if (!el) {
        const isSelector = typeof target === 'string' && isNaN(Number(target));
        return {
          ok: false,
          error: isSelector
            ? \`Selector did not match any node: "\${target}"\`
            : \`Node ID [\${target}] not found (the page may have refreshed or the DOM node was removed; run index() again)\`,
        };
      }

      const resolvedEl = resolveEditableTarget(el);
      const isNativeInput = resolvedEl instanceof HTMLInputElement || resolvedEl instanceof HTMLTextAreaElement;
      const isCE = resolvedEl.isContentEditable || resolvedEl.getAttribute('contenteditable') === 'true' || resolvedEl.getAttribute('contenteditable') === '';

      try {
        resolvedEl.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      } catch {}
      try {
        resolvedEl.focus?.();
      } catch {}

      const val = String(text ?? '');
      const doc = resolvedEl.ownerDocument || document;
      const win = doc.defaultView || window;

      let resolvedType = 'generic';

      if (isNativeInput) {
        resolvedType = resolvedEl instanceof HTMLTextAreaElement ? 'textarea' : 'input';
        const proto = resolvedEl instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        const currentVal = opts.clear === false ? (resolvedEl.value || '') : '';
        const newVal = currentVal + val;

        if (setter) {
          setter.call(resolvedEl, newVal);
        } else {
          resolvedEl.value = newVal;
        }

        resolvedEl.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        resolvedEl.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      } else if (isCE) {
        resolvedType = 'contenteditable';
        const sel = win.getSelection?.();
        if (sel) {
          const range = doc.createRange();
          range.selectNodeContents(resolvedEl);
          if (opts.clear === false) {
            range.collapse(false);
          }
          sel.removeAllRanges();
          sel.addRange(range);
        }

        let inserted = false;
        try {
          if (opts.clear !== false) {
            doc.execCommand('selectAll', false, null);
          }
          inserted = doc.execCommand('insertText', false, val);
        } catch {}

        const InputEventClass = win.InputEvent || win.Event;
        try {
          resolvedEl.dispatchEvent(new InputEventClass('beforeinput', {
            bubbles: true,
            cancelable: true,
            composed: true,
            inputType: 'insertText',
            data: val,
          }));
        } catch {}

        if (!inserted || (resolvedEl.innerText !== val && !resolvedEl.textContent?.includes(val))) {
          if (opts.clear === false) {
            resolvedEl.innerText = (resolvedEl.innerText || '') + val;
          } else {
            resolvedEl.innerText = val;
          }
        }

        try {
          resolvedEl.dispatchEvent(new InputEventClass('input', {
            bubbles: true,
            cancelable: false,
            composed: true,
            inputType: 'insertText',
            data: val,
          }));
        } catch {}
      } else {
        resolvedType = 'custom';
        if ('value' in resolvedEl && typeof Object.getOwnPropertyDescriptor(Object.getPrototypeOf(resolvedEl), 'value')?.set === 'function') {
          try {
            resolvedEl.value = val;
          } catch {}
        } else {
          resolvedEl.textContent = val;
        }
        resolvedEl.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        resolvedEl.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      }

      if (opts.pressEnter) {
        const keyOpts = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true, composed: true };
        resolvedEl.dispatchEvent(new KeyboardEvent('keydown', keyOpts));
        resolvedEl.dispatchEvent(new KeyboardEvent('keypress', keyOpts));
        resolvedEl.dispatchEvent(new KeyboardEvent('keyup', keyOpts));
        const form = resolvedEl.closest?.('form');
        if (form) {
          try {
            if (typeof form.requestSubmit === 'function') form.requestSubmit();
            else form.submit();
          } catch {}
        }
      }

      // Post-write self-check (readback) to fully prevent false positives
      const readbackVal = (isNativeInput ? resolvedEl.value : (resolvedEl.innerText || resolvedEl.textContent || '')).trim();
      const expectedSnippet = val.trim().slice(0, 15);
      if (expectedSnippet.length > 0 && !readbackVal.includes(expectedSnippet)) {
        return {
          ok: false,
          tag: el.tagName.toLowerCase(),
          resolvedTag: resolvedEl.tagName.toLowerCase(),
          wrote: 0,
          readback: readbackVal.slice(0, 50),
          hint: 'The text could not be written to the target editor (often because the framework intercepts synthetic events); use api.browser.type(target, text) instead',
        };
      }

      return {
        ok: true,
        tag: el.tagName.toLowerCase(),
        resolvedTag: resolvedEl.tagName.toLowerCase(),
        resolvedType,
        wrote: val.length,
        readback: readbackVal.slice(0, 80),
      };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };

  /** Per-character keystroke simulation and IME input (robust channel for Shadow DOM rich editors such as Bilibili, Zhihu) */
  window.__agentType = async function(target, text, opts = {}) {
    try {
      const el = target ? window.__findAgentNode(target) : document.activeElement || document.body;
      if (!el) return { ok: false, error: 'No input target node found' };

      const resolvedEl = resolveEditableTarget(el);
      try {
        resolvedEl.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
      } catch {}
      try {
        resolvedEl.focus?.();
      } catch {}

      const str = String(text ?? '');
      const doc = resolvedEl.ownerDocument || document;
      const win = doc.defaultView || window;
      const isNativeInput = resolvedEl instanceof HTMLInputElement || resolvedEl instanceof HTMLTextAreaElement;
      const delayMs = typeof opts.delayMs === 'number' && opts.delayMs > 0 ? opts.delayMs : 0;

      try {
        resolvedEl.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, cancelable: true, composed: true, data: '' }));
      } catch {}

      for (let i = 0; i < str.length; i++) {
        const char = str[i];
        const keyCode = char.charCodeAt(0);
        const keyOpts = { key: char, code: 'Key' + char.toUpperCase(), keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true };

        resolvedEl.dispatchEvent(new KeyboardEvent('keydown', keyOpts));
        resolvedEl.dispatchEvent(new KeyboardEvent('keypress', keyOpts));

        const InputEventClass = win.InputEvent || win.Event;
        try {
          resolvedEl.dispatchEvent(new InputEventClass('beforeinput', {
            bubbles: true,
            cancelable: true,
            composed: true,
            inputType: 'insertText',
            data: char,
          }));
        } catch {}

        if (isNativeInput) {
          const start = resolvedEl.selectionStart ?? resolvedEl.value.length;
          const end = resolvedEl.selectionEnd ?? resolvedEl.value.length;
          const current = resolvedEl.value || '';
          resolvedEl.value = current.slice(0, start) + char + current.slice(end);
          resolvedEl.selectionStart = resolvedEl.selectionEnd = start + 1;
        } else {
          let inserted = false;
          try {
            inserted = doc.execCommand('insertText', false, char);
          } catch {}
          if (!inserted) {
            const sel = win.getSelection?.();
            if (sel && sel.rangeCount > 0) {
              const range = sel.getRangeAt(0);
              range.deleteContents();
              const textNode = doc.createTextNode(char);
              range.insertNode(textNode);
              range.setStartAfter(textNode);
              range.setEndAfter(textNode);
              sel.removeAllRanges();
              sel.addRange(range);
            } else {
              resolvedEl.innerText = (resolvedEl.innerText || '') + char;
            }
          }
        }

        try {
          resolvedEl.dispatchEvent(new InputEventClass('input', {
            bubbles: true,
            cancelable: false,
            composed: true,
            inputType: 'insertText',
            data: char,
          }));
        } catch {}

        resolvedEl.dispatchEvent(new KeyboardEvent('keyup', keyOpts));

        if (delayMs > 0) {
          await new Promise(r => setTimeout(r, delayMs));
        }
      }

      try {
        resolvedEl.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, cancelable: true, composed: true, data: str }));
      } catch {}

      if (isNativeInput) {
        resolvedEl.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      }

      return {
        ok: true,
        tag: el.tagName.toLowerCase(),
        resolvedTag: resolvedEl.tagName.toLowerCase(),
        typedChars: str.length,
      };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };

  window.__agentPress = function(key, target) {
    try {
      const el = target ? window.__findAgentNode(target) : document.activeElement || document.body;
      if (!el) return { ok: false, error: 'No key-press target node found' };

      el.focus?.();
      const keyName = String(key);
      const map = { Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35 };
      const keyCode = map[keyName] ?? (keyName.length === 1 ? keyName.toUpperCase().charCodeAt(0) : 0);
      const keyOpts = { key: keyName, code: keyName, keyCode, which: keyCode, bubbles: true, cancelable: true, composed: true };

      el.dispatchEvent(new KeyboardEvent('keydown', keyOpts));
      el.dispatchEvent(new KeyboardEvent('keypress', keyOpts));
      el.dispatchEvent(new KeyboardEvent('keyup', keyOpts));

      return {
        ok: true,
        key: keyName,
        dispatched: true,
        warning: 'If the page relies on trusted native shortcuts, synthetic events may be ignored; if it does not take effect, prefer api.browser.click() to click the button',
      };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };

  window.__agentScroll = function(opts = {}) {
    try {
      const container = opts.target ? window.__findAgentNode(opts.target) : window;
      if (opts.target && !container) return { ok: false, error: 'No scroll target node found' };

      const scrollEl = document.scrollingElement || document.documentElement || document.body;
      const getDocHeight = () => Math.max(
        document.body ? document.body.scrollHeight : 0,
        document.documentElement ? document.documentElement.scrollHeight : 0,
        scrollEl ? scrollEl.scrollHeight : 0
      );
      const getDocY = () => window.scrollY || (scrollEl ? scrollEl.scrollTop : 0) || 0;

      if (container === window) {
        const curY = getDocY();
        let targetY = curY;
        const totalHeight = getDocHeight();

        if (opts.to === 'top') targetY = 0;
        else if (opts.to === 'bottom') targetY = totalHeight;
        else if (typeof opts.by === 'number') targetY = curY + opts.by;

        // Synchronous instant scroll so smooth async animation does not read stale coordinates
        const behavior = opts.smooth ? 'smooth' : 'auto';
        window.scrollTo({ top: targetY, behavior });
        if (scrollEl && !opts.smooth) {
          scrollEl.scrollTop = targetY;
        }

        const newDocY = getDocY();
        const updatedHeight = getDocHeight();
        const atBottom = window.innerHeight + newDocY >= updatedHeight - 20;

        return {
          ok: true,
          scrollY: newDocY,
          scrollHeight: updatedHeight,
          atBottom,
          documentScrollY: newDocY,
          documentScrollHeight: updatedHeight,
          documentAtBottom: atBottom,
        };
      } else {
        const el = container;
        if (opts.to === 'top') el.scrollTop = 0;
        else if (opts.to === 'bottom') el.scrollTop = el.scrollHeight;
        else if (typeof opts.by === 'number') el.scrollTop += opts.by;

        const containerAtBottom = el.clientHeight + el.scrollTop >= el.scrollHeight - 20;
        const currentDocY = getDocY();
        const currentDocHeight = getDocHeight();
        const docAtBottom = window.innerHeight + currentDocY >= currentDocHeight - 20;

        return {
          ok: true,
          scrollY: el.scrollTop,
          scrollHeight: el.scrollHeight,
          atBottom: containerAtBottom,
          containerScrollY: el.scrollTop,
          containerScrollHeight: el.scrollHeight,
          containerAtBottom,
          documentScrollY: currentDocY,
          documentScrollHeight: currentDocHeight,
          documentAtBottom: docAtBottom,
        };
      }
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };

  window.__agentText = function(target, opts = {}) {
    try {
      const el = window.__findAgentNode(target);
      if (!el) {
        const isSelector = typeof target === 'string' && isNaN(Number(target));
        return {
          ok: false,
          error: isSelector
            ? \`Selector did not match any node: "\${target}"\`
            : \`Node ID [\${target}] not found (the page may have refreshed or the DOM node was removed; run index() again)\`,
        };
      }

      const deep = getDeepText(el, 16, Infinity);
      const fullText = (deep || el.innerText || el.textContent || '').trim();
      const maxChars = typeof opts.maxChars === 'number' ? Math.max(opts.maxChars, 100) : 8000;
      const offset = typeof opts.offset === 'number' ? Math.max(opts.offset, 0) : 0;
      const sliced = fullText.slice(offset, offset + maxChars);

      return {
        ok: true,
        id: target,
        text: sliced,
        totalChars: fullText.length,
        offset,
        hasMore: offset + sliced.length < fullText.length,
        nextOffset: offset + sliced.length < fullText.length ? offset + sliced.length : undefined,
      };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };

  window.__agentInspect = function(target, opts = {}) {
    try {
      let el = null;
      let matchCount = 1;
      if (typeof target === 'string' && isNaN(Number(target))) {
        const list = deepQuerySelectorAll(document, target, 50);
        matchCount = list.length;
        const idx = typeof opts.nth === 'number' ? opts.nth : 0;
        el = list[idx] || null;
      } else {
        el = window.__findAgentNode(target);
      }

      if (!el) {
        const isSelector = typeof target === 'string' && isNaN(Number(target));
        const errorMsg = isSelector
          ? \`Selector did not match any node: "\${target}"\`
          : ('Node ID [' + target + '] not found (the page may have refreshed or the DOM node was removed; run index() again)');
        return { ok: false, error: errorMsg };
      }

      const resolvedEl = resolveEditableTarget(el);
      const rect = el.getBoundingClientRect();
      const isVis = isVisible(el) && rect.width > 0 && rect.height > 0;
      const textVal = cleanText(getDeepText(el, 4), 500);

      return {
        ok: true,
        id: target,
        matchCount,
        tag: el.tagName.toLowerCase(),
        resolvedTag: resolvedEl !== el ? resolvedEl.tagName.toLowerCase() : undefined,
        idAttr: el.id || undefined,
        className: el.className || undefined,
        text: textVal,
        value: (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)
          ? el.value
          : ('value' in resolvedEl ? resolvedEl.value : (resolvedEl.innerText || undefined)),
        placeholder: el.getAttribute('placeholder') || resolvedEl.getAttribute('placeholder') || undefined,
        href: el.getAttribute('href') || undefined,
        checked: (el instanceof HTMLInputElement) ? el.checked : undefined,
        disabled: Boolean(el.disabled || el.getAttribute('disabled')),
        visible: isVis,
        warning: !isVis ? 'The node has a 0x0 size or is not visible; clicking it may be ineffective' : undefined,
        isEditable: checkIsEditable(el),
        rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
      };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };
`;
