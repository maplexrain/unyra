/**
 * Runtime script · semantic index and query segment (ported verbatim from original
 * browserRuntimeScript.ts lines 329–557).
 *
 * Responsibilities: __agentIndex compact semantic index (body area folding, list folding
 * protection, numbering of interactive controls inside shadow DOM); __agentQuery global
 * multi-match query; __agentWaitFor smart waiting for a target element or text to appear;
 * __agentEval controlled evaluation in the guest page context.
 *
 * Pure-port convention: fragment content matches the corresponding lines of the original
 * file byte-for-byte (including all source comments). The facade
 * src/learn/web/browserRuntimeScript.ts assembles it in the original order, so the final
 * script is unchanged.
 */

export const RUNTIME_INDEXING = `
  window.__agentIndex = function(focusTargetOrOpts, maybeOpts) {
    try {
      window.__agentNodeMap.clear();
      const lines = [];
      let nodeId = 1;

      let focusTarget = undefined;
      let opts = {};
      if (focusTargetOrOpts && typeof focusTargetOrOpts === 'object') {
        opts = focusTargetOrOpts;
        focusTarget = opts.focus ?? opts.target;
      } else {
        focusTarget = focusTargetOrOpts;
        opts = maybeOpts || {};
      }

      function mark(el) {
        const id = nodeId++;
        el.setAttribute('data-agent-id', id);
        window.__agentNodeMap.set(id, el);
        return id;
      }

      function walk(el, depth = 0) {
        if (!el || el.nodeType !== 1 || IGNORE_TAGS.has(el.tagName) || !isVisible(el)) return;

        const indent = ' '.repeat(Math.min(depth, 6));
        const tag = el.tagName;
        const isCustomElement = tag.includes('-');
        const isEditable = checkIsEditable(el);

        if (opts.collapse !== false && !opts.full && isProseContainer(el)) {
          const id = mark(el);
          const totalChars = (el.innerText || '').replace(/\\s+/g, '').length;
          const headings = [...el.querySelectorAll('h1, h2, h3, h4')].map(h => cleanText(h.innerText, 15)).slice(0, 6);
          const outline = headings.length ? (' | outline: ' + headings.join(' / ')) : '';
          lines.push(indent + '[' + id + '] ' + getDescriptor(el, false) + ' (prose: ' + totalChars + ' chars' + outline + ' -> "' + cleanText(el.innerText, 35) + '")');
          return;
        }

        const children = getEffectiveChildren(el);

        // List collapse protection: never collapse main layout containers such as DIV, SPAN, SECTION
        if (opts.collapse !== false && !opts.full && children.length >= 3) {
          const tagCounts = {};
          children.forEach(c => tagCounts[c.tagName] = (tagCounts[c.tagName] || 0) + 1);
          const [dominantTag, count] = Object.entries(tagCounts).sort((a, b) => b[1] - a[1])[0];
          const isListableTag = dominantTag.includes('-') || ['LI', 'TR'].includes(dominantTag);

          if (isListableTag && (count >= 3 && count / children.length >= 0.7)) {
            const samples = children
              .map(c => getItemSummary(c))
              .filter(Boolean)
              .slice(0, 3)
              .map(s => '"' + s + '"')
              .join(', ');
            if (samples) {
              const id = mark(el);
              lines.push(indent + "[" + id + "] " + getDescriptor(el, false) + " [list: " + children.length + " items " + dominantTag.toLowerCase() + ", sample: " + samples + " ...]");
              return;
            }
          }
        }

        const isLandmark = LANDMARK_TAGS.has(tag) || isCustomElement;
        const isAction = ACTION_TAGS.has(tag) || isEditable;
        const hasMeaningfulId = Boolean(el.id && !GENERIC_IDS.has(el.id.toLowerCase()));

        let nextDepth = depth;
        if (isLandmark || isAction || hasMeaningfulId) {
          if (isAction && !getItemSummary(el) && !el.shadowRoot) return;

          const lineIndexBefore = lines.length;
          const currentId = mark(el);
          lines.push(indent + "[" + currentId + "] " + getDescriptor(el, isEditable));

          // Core: if there is a shadowRoot, never return early on isAction; drill in and assign ids to inner interactive controls
          if (isAction && !el.shadowRoot) return;

          for (const child of children) {
            walk(child, depth + 1);
          }

          if (lines.length === lineIndexBefore + 1 && !cleanText(getDeepText(el, 2)) && !isAction) {
            lines.pop();
            window.__agentNodeMap.delete(currentId);
            el.removeAttribute('data-agent-id');
            nodeId--;
          }
          return;
        }

        for (const child of children) {
          walk(child, nextDepth);
        }
      }

      let rootEl = document.body;
      if (focusTarget !== undefined && focusTarget !== null) {
        rootEl = window.__findAgentNode(focusTarget) || document.body;
      }

      walk(rootEl);
      return {
        text: lines.join('\\n'),
        count: window.__agentNodeMap.size,
        title: document.title || '',
        url: window.location.href,
        lines,
      };
    } catch (err) {
      return {
        text: '',
        count: 0,
        title: document.title || '',
        url: window.location.href,
        lines: [],
        error: safeFormatError(err),
      };
    }
  };

  /** Global multi-match query (returns matched candidates, assigns ids automatically) */
  window.__agentQuery = function(selector, opts = {}) {
    try {
      const limit = typeof opts.limit === 'number' ? opts.limit : 20;
      const elements = deepQuerySelectorAll(document, selector, limit);
      const matches = elements.map(el => {
        let id = Number(el.getAttribute('data-agent-id'));
        if (!id || isNaN(id)) {
          id = window.__agentNodeMap.size + 1;
          while (window.__agentNodeMap.has(id)) id++;
          el.setAttribute('data-agent-id', id);
          window.__agentNodeMap.set(id, el);
        }
        const rect = el.getBoundingClientRect();
        const isVis = isVisible(el) && rect.width > 0 && rect.height > 0;
        return {
          id,
          tag: el.tagName.toLowerCase(),
          cls: el.className ? String(el.className) : undefined,
          idAttr: el.id || undefined,
          text: cleanText(getDeepText(el, 3), 60),
          href: el.getAttribute('href') || undefined,
          value: ('value' in el && typeof el.value === 'string') ? el.value : undefined,
          placeholder: el.getAttribute('placeholder') || undefined,
          visible: isVis,
          isEditable: checkIsEditable(el),
          rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
        };
      });
      return {
        ok: true,
        selector,
        count: matches.length,
        matches,
      };
    } catch (err) {
      return { ok: false, selector, count: 0, matches: [], error: safeFormatError(err) };
    }
  };

  /** Smart-wait for the target element or text to appear */
  window.__agentWaitFor = async function(targetOrText, opts = {}) {
    const timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : (typeof opts.timeout === 'number' ? opts.timeout : 5000);
    const startTime = Date.now();
    const queryTarget = String(targetOrText);

    while (Date.now() - startTime < timeoutMs) {
      const node = window.__findAgentNode(queryTarget);
      if (node) {
        const rect = node.getBoundingClientRect();
        const isVis = isVisible(node) && rect.width > 0 && rect.height > 0;
        if (opts.visible !== true || isVis) {
          let id = Number(node.getAttribute('data-agent-id'));
          if (!id || isNaN(id)) {
            id = window.__agentNodeMap.size + 1;
            while (window.__agentNodeMap.has(id)) id++;
            node.setAttribute('data-agent-id', id);
            window.__agentNodeMap.set(id, node);
          }
          return {
            ok: true,
            elapsedMs: Date.now() - startTime,
            id,
            tag: node.tagName.toLowerCase(),
            visible: isVis,
          };
        }
      }

      const bodyText = document.body ? getDeepText(document.body, 5) : '';
      if (bodyText.includes(queryTarget)) {
        return {
          ok: true,
          elapsedMs: Date.now() - startTime,
        };
      }

      await new Promise(r => setTimeout(r, 100));
    }

    return {
      ok: false,
      elapsedMs: Date.now() - startTime,
      error: 'Timed out after (' + timeoutMs + 'ms): the target or text [' + queryTarget + '] was not found on the page',
    };
  };

  /** Safely run controlled code in the guest page context and return JSON */
  window.__agentEval = async function(code) {
    try {
      const trimmed = String(code || '').trim();
      const fnBody = trimmed.includes('return ') ? trimmed : ('return (' + trimmed + ');');
      const AsyncFunction = Object.getPrototypeOf(async function(){}).constructor;
      const fn = new AsyncFunction('document', 'window', fnBody);
      const res = await fn(document, window);
      return {
        ok: true,
        result: res !== undefined ? JSON.parse(JSON.stringify(res)) : undefined,
      };
    } catch (err) {
      return {
        ok: false,
        error: safeFormatError(err),
      };
    }
  };
`;
