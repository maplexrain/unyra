/**
 * Runtime script: element capture slice (ported verbatim from lines 1050-1289 of the
 * former browserRuntimeScript.ts).
 *
 * Responsibilities: __captureTokens capture session table; __agentPrepareElementCapture
 * occlusion isolation and collapse/expand; __agentGetCaptureSlice viewport slice
 * location; __agentCleanupElementCapture scene restore; __agentElementToImage
 * element-to-image (direct canvas extraction with SVG foreignObject fallback).
 *
 * Pure-port contract: the slice content is byte-identical to the corresponding lines of
 * the original file (including all Chinese comments); the facade
 * src/learn/web/browserRuntimeScript.ts assembles it in the original order, so the
 * final script is unchanged.
 */

export const RUNTIME_CAPTURE = `
  window.__captureTokens = window.__captureTokens || new Map();

  window.__agentPrepareElementCapture = function(target, opts = {}) {
    try {
      const el = window.__findAgentNode(target);
      if (!el) {
        return { ok: false, error: 'Target DOM element not found: ' + target };
      }

      // 1. Native CANVAS: extract the highest-quality lossless data directly
      if (el instanceof HTMLCanvasElement || el.tagName === 'CANVAS') {
        try {
          const dataUrl = el.toDataURL('image/png');
          return {
            ok: true,
            directDataUrl: dataUrl,
            tag: 'canvas',
            totalWidth: el.width || 300,
            totalHeight: el.height || 150,
            slices: 1,
          };
        } catch (e) {
          // Cross-origin tainted canvas: fall back to ordinary capture
        }
      }

      const isolate = opts.isolate !== false;
      const full = opts.full !== false;
      const padding = typeof opts.padding === 'number' ? Math.max(0, opts.padding) : 0;
      const maxHeight = typeof opts.maxHeight === 'number' ? Math.max(100, opts.maxHeight) : 16000;

      const restoreFns = [];
      const prevScrollX = window.scrollX || window.pageXOffset || 0;
      const prevScrollY = window.scrollY || window.pageYOffset || 0;

      // 2. Occlusion removal (Anti-Occlusion Isolation)
      if (isolate) {
        const ancestors = new Set();
        let curr = el;
        while (curr && curr !== document && curr !== document.documentElement) {
          ancestors.add(curr);
          curr = curr.parentElement || (curr.getRootNode && curr.getRootNode().host);
        }

        // Hide fixed/sticky elements outside the target's ancestor chain (e.g. sticky headers, floating balls, overlays)
        const allNodes = document.querySelectorAll('*');
        for (const node of allNodes) {
          if (ancestors.has(node) || el.contains(node)) continue;
          try {
            const cs = window.getComputedStyle(node);
            if (cs.position === 'fixed' || cs.position === 'sticky') {
              const prev = node.style.visibility;
              node.style.visibility = 'hidden';
              restoreFns.push(() => { node.style.visibility = prev; });
            }
          } catch (e) {}
        }

        // Sample occlusion hit: floating popups/overlays above the target
        try {
          const b = el.getBoundingClientRect();
          if (b.width > 0 && b.height > 0) {
            const pts = [
              { x: b.left + b.width * 0.5, y: b.top + b.height * 0.5 },
              { x: b.left + 8, y: b.top + 8 },
              { x: b.right - 8, y: b.top + 8 },
              { x: b.left + 8, y: b.bottom - 8 },
              { x: b.right - 8, y: b.bottom - 8 },
              { x: b.left + b.width * 0.5, y: b.top + 16 },
              { x: b.left + b.width * 0.5, y: b.bottom - 16 },
            ];
            for (const p of pts) {
              if (p.x < 0 || p.y < 0 || p.x > window.innerWidth || p.y > window.innerHeight) continue;
              const stack = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(p.x, p.y) : [];
              for (const top of stack) {
                if (!ancestors.has(top) && !el.contains(top) && top !== document.documentElement && top !== document.body) {
                  const prev = top.style.visibility;
                  top.style.visibility = 'hidden';
                  restoreFns.push(() => { top.style.visibility = prev; });
                }
              }
            }
          }
        } catch (e) {}
      }

      // 3. Unfold article/long-content collapse (e.g. max-height collapse, read-more overlays)
      if (full) {
        if (el.style && el.style.maxHeight && el.style.maxHeight !== 'none') {
          const prev = el.style.maxHeight;
          el.style.maxHeight = 'none';
          restoreFns.push(() => { el.style.maxHeight = prev; });
        }
        if (el.style && el.style.overflow && el.style.overflow !== 'visible') {
          const prev = el.style.overflow;
          el.style.overflow = 'visible';
          restoreFns.push(() => { el.style.overflow = prev; });
        }
        // Unfold common internal height limits and gradient overlays
        try {
          const foldNodes = el.querySelectorAll('[style*="max-height"], [style*="maxHeight"], .collapse, .collapsed, .fold');
          for (const fn of foldNodes) {
            if (fn.style && fn.style.maxHeight && fn.style.maxHeight !== 'none') {
              const prev = fn.style.maxHeight;
              fn.style.maxHeight = 'none';
              restoreFns.push(() => { fn.style.maxHeight = prev; });
            }
          }
        } catch (e) {}
      }

      // 4. Compute the element's absolute coordinates and size in the document
      const rect = el.getBoundingClientRect();
      const docLeft = Math.max(0, Math.floor(rect.left + (window.scrollX || window.pageXOffset || 0)));
      const docTop = Math.max(0, Math.floor(rect.top + (window.scrollY || window.pageYOffset || 0)));
      const totalWidth = Math.ceil(el.offsetWidth || rect.width || el.scrollWidth || 300);
      const measuredHeight = Math.ceil(Math.max(el.offsetHeight || 0, el.scrollHeight || 0, rect.height || 0));
      const totalHeight = Math.min(maxHeight, Math.max(1, measuredHeight));

      const token = 'cap_' + Math.random().toString(36).slice(2) + Date.now();
      const session = {
        token,
        el,
        docLeft,
        docTop,
        totalWidth,
        totalHeight,
        padding,
        full,
        prevScrollX,
        prevScrollY,
        restoreFns,
        viewportW: window.innerWidth || 1280,
        viewportH: window.innerHeight || 800,
      };
      window.__captureTokens.set(token, session);

      return {
        ok: true,
        token,
        docLeft,
        docTop,
        totalWidth,
        totalHeight,
        padding,
        full,
        viewportW: session.viewportW,
        viewportH: session.viewportH,
        tag: el.tagName.toLowerCase(),
        className: el.className || undefined,
      };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };

  window.__agentGetCaptureSlice = function(token, offsetY) {
    try {
      const session = window.__captureTokens?.get(token);
      if (!session) return { ok: false, error: 'The capture session has expired or the token was not found' };

      const { el, docLeft, docTop, totalWidth, totalHeight, padding, viewportW, viewportH } = session;
      const targetY = docTop + offsetY;

      // Viewport precise positioning to the current slice
      window.scrollTo({ left: docLeft, top: targetY, behavior: 'instant' });

      // Compute the visible rect of the element in the viewport
      const r = el.getBoundingClientRect();
      const clipX = Math.max(0, Math.floor(r.left - padding));
      const clipY = Math.max(0, Math.floor(r.top));
      const clipW = Math.min(viewportW - clipX, Math.ceil(totalWidth + padding * 2));
      const remainingH = totalHeight - offsetY;
      const clipH = Math.min(viewportH - clipY, Math.ceil(remainingH));

      return {
        ok: true,
        rect: {
          x: Math.max(0, clipX),
          y: Math.max(0, clipY),
          width: Math.max(1, clipW),
          height: Math.max(1, clipH),
        },
        offsetY,
        done: (offsetY + clipH >= totalHeight) || clipH <= 0,
      };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };

  window.__agentCleanupElementCapture = function(token) {
    try {
      const session = window.__captureTokens?.get(token);
      if (!session) return { ok: true };
      try {
        if (Array.isArray(session.restoreFns)) {
          for (const fn of session.restoreFns) {
            try { fn(); } catch (e) {}
          }
        }
        window.scrollTo({ left: session.prevScrollX, top: session.prevScrollY, behavior: 'instant' });
      } finally {
        window.__captureTokens.delete(token);
      }
      return { ok: true };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };

  window.__agentElementToImage = function(target, opts = {}) {
    try {
      const prep = window.__agentPrepareElementCapture(target, opts);
      if (!prep.ok) return prep;
      if (prep.directDataUrl) {
        return { ok: true, dataUrl: prep.directDataUrl, width: prep.totalWidth, height: prep.totalHeight, tag: prep.tag };
      }
      // Pure in-page SVG foreignObject snapshot fallback (for tests or lightweight headless extraction)
      const el = window.__captureTokens?.get(prep.token)?.el || window.__findAgentNode(target);
      if (el) {
        try {
          const clone = el.cloneNode(true);
          const xml = new XMLSerializer().serializeToString(clone);
          const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + prep.totalWidth + '" height="' + prep.totalHeight + '">' +
            '<foreignObject width="100%" height="100%">' +
            '<div xmlns="http://www.w3.org/1999/xhtml">' + xml + '</div>' +
            '</foreignObject></svg>';
          const dataUrl = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
          window.__agentCleanupElementCapture(prep.token);
          return { ok: true, dataUrl, width: prep.totalWidth, height: prep.totalHeight, tag: prep.tag };
        } catch (e) {}
      }
      window.__agentCleanupElementCapture(prep.token);
      return { ok: true, width: prep.totalWidth, height: prep.totalHeight, tag: prep.tag };
    } catch (err) {
      return { ok: false, error: safeFormatError(err) };
    }
  };
`;
