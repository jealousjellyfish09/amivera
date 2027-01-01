/**
 * Page map extraction.
 *
 * Runs inside the page and returns a compact, structured list of the
 * elements an AI actually needs: headings and interactive elements, each
 * with a stable id and an accessible name. No screenshots, no pixel
 * coordinates, no raw DOM dump.
 *
 * Stable id = role + slug(accessible name) + occurrence index, so the same
 * page produces the same ids on every visit. Elements are tagged with a
 * data-amivera-id attribute so later actions can find them exactly.
 *
 * v0.6 hard sites: open shadow roots and same-origin iframes are
 * traversed and tagged with their origin; cross-origin iframes are
 * listed as frame elements (their contents cannot be read — honest
 * limit). Detail levels: summary (id/role/name), standard (default),
 * deep (section, origin, attributes, geometry). A section filter and
 * max-elements cap let agents ask for a deeper map of one part of a
 * big page without blowing up context.
 *
 * v1.1 perception: focus regions (main|form|cart|nav|dialog or a CSS
 * selector) map only that region, so truncation on big pages drops
 * chrome the agent did not ask about instead of the controls it needs.
 */

export function extractPageMapInPage(options = 200) {
  const opts = typeof options === 'number' ? { limit: options } : (options || {});
  const limit = Math.max(1, Math.min(2000, Number(opts.limit ?? opts.maxElements ?? 200) || 200));
  const detail = ['summary', 'standard', 'deep'].includes(opts.detail) ? opts.detail : 'standard';
  const sectionFilter = opts.section ? String(opts.section).trim().toLowerCase() : '';
  const focus = opts.focus ? String(opts.focus).trim() : '';

  // Focus region roots (v1.1). Named regions resolve to landmarks;
  // anything else is treated as a CSS selector. No match / invalid
  // selector is reported, never silently widened to the whole page.
  const FOCUS_SELECTORS = {
    main: 'main, [role="main"]',
    form: 'form',
    cart: '[id*="cart" i], [class*="cart" i], [aria-label*="cart" i], [id*="basket" i], [class*="basket" i], [aria-label*="basket" i], [id*="checkout" i], [class*="checkout" i]',
    nav: 'nav, [role="navigation"]',
    dialog: 'dialog, [role="dialog"], [aria-modal="true"]',
  };
  let focusRoots = null;
  let focusError = null;
  if (focus) {
    try {
      focusRoots = [...document.querySelectorAll(FOCUS_SELECTORS[focus.toLowerCase()] || focus)];
      if (focus.toLowerCase() === 'form' && focusRoots.length > 1) {
        // The form the agent means is the one with the most fields.
        const fieldCount = (f) => f.querySelectorAll('input, textarea, select, button').length;
        focusRoots = [[...focusRoots].sort((a, b) => fieldCount(b) - fieldCount(a))[0]];
      }
      if (!focusRoots.length) focusError = `No "${focus}" region found on this page.`;
    } catch {
      focusRoots = [];
      focusError = `"${focus}" is not a known focus region (main|form|cart|nav|dialog) or a valid CSS selector.`;
    }
  }
  function inFocus(el) {
    if (!focusRoots) return true;
    if (!focusRoots.length) return false;
    // Walk out through shadow hosts / iframe elements: content inside
    // them belongs to the region containing the host.
    let node = el;
    while (node) {
      if (focusRoots.some((root) => root === node || root.contains(node))) return true;
      const root = node.getRootNode?.();
      node = root?.host || node.ownerDocument?.defaultView?.frameElement || null;
      if (node === el) break;
    }
    return false;
  }

  const SELECTOR = [
    'a[href]', 'button', 'input', 'textarea', 'select',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    '[role="button"]', '[role="link"]', '[role="textbox"]',
    '[role="checkbox"]', '[role="radio"]', '[role="tab"]',
    '[role="menuitem"]', '[contenteditable="true"]',
  ].join(',');

  function visible(el) {
    const view = el.ownerDocument?.defaultView || window;
    const style = view.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function labelText(el, root) {
    if (el.id) {
      const scope = root && root.querySelector ? root : el.ownerDocument;
      const label = scope.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label) return label.innerText.trim();
    }
    const wrapping = el.closest('label');
    if (wrapping) return wrapping.innerText.trim();
    return '';
  }

  function accessibleName(el, root) {
    const candidates = [
      el.getAttribute('aria-label'),
      labelText(el, root),
      el.getAttribute('placeholder'),
      el.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(el.type) ? el.value : '',
      el.innerText,
      el.getAttribute('alt'),
      el.getAttribute('title'),
      el.getAttribute('name'),
      el.id,
    ];
    for (const c of candidates) {
      if (c && String(c).trim()) return String(c).trim().replace(/\s+/g, ' ').slice(0, 120);
    }
    return '';
  }

  function roleOf(el) {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) return 'heading';
    if (tag === 'a') return 'link';
    if (tag === 'button') return 'button';
    if (tag === 'select') return 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      if (['submit', 'button', 'reset', 'image'].includes(el.type)) return 'button';
      if (el.type === 'checkbox') return 'checkbox';
      if (el.type === 'radio') return 'radio';
      if (el.type === 'range') return 'slider';
      return 'textbox';
    }
    return tag;
  }

  function slug(text) {
    return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'unnamed';
  }

  function sectionOf(el) {
    // Walk out through shadow hosts and iframe elements so content
    // inside them still belongs to the section that contains the host.
    let node = el;
    while (node) {
      const landmark = node.closest?.('section,article,nav,header,footer,main,aside,form,[role="region"],[role="navigation"],[role="main"]');
      if (landmark && landmark.tagName.toLowerCase() !== 'main') {
        const label = landmark.getAttribute('aria-label') || landmark.id || '';
        const heading = landmark.querySelector('h1,h2,h3,h4,h5,h6');
        const name = (label || heading?.innerText || landmark.tagName.toLowerCase()).trim().replace(/\s+/g, ' ').slice(0, 80);
        if (name) return name;
      }
      const root = node.getRootNode?.();
      node = root?.host || node.ownerDocument?.defaultView?.frameElement || null;
      if (node === el) break;
    }
    return state.lastHeading || '';
  }

  const seen = new Map();
  const all = [];
  const state = { lastHeading: '', frameIndex: -1 };

  function nextId(role, name) {
    const base = `${role}:${slug(name)}`;
    const occurrence = seen.get(base) || 0;
    seen.set(base, occurrence + 1);
    return occurrence === 0 ? base : `${base}#${occurrence + 1}`;
  }

  function addEntry(el, root, origin) {
    if (!inFocus(el)) return;
    if (!visible(el)) return;
    if (el.tagName === 'INPUT' && el.type === 'hidden') return;
    const role = roleOf(el);
    const name = accessibleName(el, root);
    if (!name && role === 'heading') return;
    const id = nextId(role, name);
    el.setAttribute('data-amivera-id', id);
    if (role === 'heading') state.lastHeading = name;

    const entry = { id, role, name };
    const section = sectionOf(el);
    if (detail === 'summary') {
      if (el.disabled) entry.disabled = true;
      if (origin) entry.origin = origin;
      entry._section = section;
      entry._order = all.length;
      all.push(entry);
      return;
    }
    if (role === 'heading') entry.level = Number(el.tagName.slice(1));
    if (el.tagName === 'A' && el.href) {
      // Same-origin links as paths: shorter maps, same information.
      try {
        const url = new URL(el.href);
        entry.href = (url.origin === location.origin ? url.pathname + url.search + url.hash : el.href).slice(0, 300);
      } catch {
        entry.href = el.href.slice(0, 300);
      }
      if (el.hasAttribute('download')) entry.download = true;
      if (el.target && el.target !== '_self') entry.target = el.target;
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      entry.inputType = el.type || el.tagName.toLowerCase();
      if (el.placeholder) entry.placeholder = el.placeholder;
      if (el.type === 'checkbox' || el.type === 'radio') entry.checked = Boolean(el.checked);
      // Never expose password values. Other values help the agent verify fills.
      if (el.type !== 'password' && el.value) entry.value = String(el.value).slice(0, 200);
      if (detail === 'deep' && el.tagName === 'SELECT') {
        entry.options = [...el.options].slice(0, 50).map((o) => o.value);
      }
    }
    if (el.disabled) entry.disabled = true;
    // Flag cookie/consent banner controls so the agent can recognise (and
    // a human can decide on) them instead of clicking blindly. Amivera
    // never auto-accepts consent.
    const banner = el.closest('[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[aria-label*="cookie" i],[aria-label*="consent" i]');
    if (banner) entry.consentBanner = true;
    if (origin) entry.origin = origin;
    if (detail === 'deep' || sectionFilter) entry.section = section;
    if (detail === 'deep') {
      entry.tag = el.tagName.toLowerCase();
      const rect = el.getBoundingClientRect();
      entry.rect = {
        x: Math.round(rect.x), y: Math.round(rect.y),
        width: Math.round(rect.width), height: Math.round(rect.height),
      };
      const text = (el.innerText || '').trim().replace(/\s+/g, ' ');
      if (text && text !== name) entry.text = text.slice(0, 200);
      if (el.getAttribute('aria-expanded') !== null) entry.expanded = el.getAttribute('aria-expanded') === 'true';
      if (el.getAttribute('aria-selected') !== null) entry.selected = el.getAttribute('aria-selected') === 'true';
    }
    entry._section = section;
    entry._order = all.length;
    all.push(entry);
  }

  function addFrameEntry(iframe, origin, crossOrigin) {
    if (!inFocus(iframe)) return;
    if (!visible(iframe)) return;
    const src = iframe.src || '';
    let host = '';
    try { host = new URL(src).hostname; } catch { /* relative/about */ }
    const name = (iframe.getAttribute('aria-label') || iframe.title || iframe.name || host || 'iframe')
      .trim().replace(/\s+/g, ' ').slice(0, 120);
    const id = nextId('frame', name);
    iframe.setAttribute('data-amivera-id', id);
    const entry = { id, role: 'frame', name, origin, crossOrigin };
    if (src) entry.href = src.slice(0, 300);
    if (crossOrigin) {
      entry.note = 'Cross-origin iframe: contents cannot be read or clicked from the parent page (browser security). Navigate to its URL in a tab if allowed.';
    }
    const section = sectionOf(iframe);
    if (detail === 'deep' || sectionFilter) entry.section = section;
    entry._section = section;
    entry._order = all.length;
    all.push(entry);
  }

  function collect(root, origin) {
    // Walk every element in DOM order so shadow/iframe content lands
    // where the host sits on the page, interleaved correctly.
    for (const el of root.querySelectorAll('*')) {
      if (el.matches(SELECTOR)) addEntry(el, root, origin);
      if (el.shadowRoot) {
        // Open shadow root only; closed roots are invisible by design.
        collect(el.shadowRoot, {
          type: 'shadow',
          host: el.tagName.toLowerCase() + (el.id ? `#${el.id}` : ''),
        });
      }
      if (el.tagName === 'IFRAME') {
        state.frameIndex += 1;
        const frameIndex = state.frameIndex;
        let doc = null;
        let crossOrigin = false;
        try {
          doc = el.contentDocument;
          if (!doc || (el.src && new URL(el.src, location.href).origin !== location.origin)) crossOrigin = true;
        } catch {
          crossOrigin = true;
        }
        const frameOrigin = {
          type: 'iframe',
          frameIndex,
          frameUrl: (el.src || '').slice(0, 300),
          crossOrigin,
        };
        addFrameEntry(el, frameOrigin, crossOrigin);
        if (!crossOrigin && doc) collect(doc, frameOrigin);
      }
    }
  }

  collect(document, null);

  const totalFound = all.length;
  let pool = all;
  if (sectionFilter) {
    pool = all.filter((e) => (e._section || '').toLowerCase().includes(sectionFilter));
  }
  // Big real pages can have thousands of links. Past the limit, keep the
  // elements an agent most needs — headings, form fields, buttons — and
  // fill remaining slots with links, preserving DOM order in the output.
  // Ids were assigned in DOM order above, so they stay stable either way.
  let elements = pool;
  if (pool.length > limit) {
    const priority = (e) =>
      e.role === 'heading' ? 0 : ['textbox', 'combobox', 'checkbox', 'radio', 'slider'].includes(e.role) ? 1 : e.role === 'button' ? 2 : 3;
    const keep = new Set(
      [...pool].sort((a, b) => priority(a) - priority(b) || a._order - b._order).slice(0, limit).map((e) => e._order),
    );
    elements = pool.filter((e) => keep.has(e._order));
  }
  for (const e of elements) { delete e._order; delete e._section; }
  return {
    elements,
    totalFound,
    ...(sectionFilter ? { section: opts.section, matchedFound: pool.length } : {}),
    ...(focus ? { focus, focusFound: Boolean(focusRoots?.length), ...(focusError ? { focusError } : {}) } : {}),
    detail,
    limit,
    truncated: pool.length > elements.length,
  };
}

export function estimateTokens(value) {
  return Math.ceil(JSON.stringify(value).length / 4);
}
