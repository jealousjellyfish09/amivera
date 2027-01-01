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
 */

export function extractPageMapInPage(limit = 200) {
  const SELECTOR = [
    'a[href]', 'button', 'input', 'textarea', 'select',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    '[role="button"]', '[role="link"]', '[role="textbox"]',
    '[role="checkbox"]', '[role="radio"]', '[role="tab"]',
    '[role="menuitem"]', '[contenteditable="true"]',
  ].join(',');

  function visible(el) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function labelText(el) {
    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label) return label.innerText.trim();
    }
    const wrapping = el.closest('label');
    if (wrapping) return wrapping.innerText.trim();
    return '';
  }

  function accessibleName(el) {
    const candidates = [
      el.getAttribute('aria-label'),
      labelText(el),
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

  const seen = new Map();
  const all = [];
  for (const el of document.querySelectorAll(SELECTOR)) {
    if (!visible(el)) continue;
    if (el.tagName === 'INPUT' && el.type === 'hidden') continue;
    const role = roleOf(el);
    const name = accessibleName(el);
    if (!name && role === 'heading') continue;
    const base = `${role}:${slug(name)}`;
    const occurrence = seen.get(base) || 0;
    seen.set(base, occurrence + 1);
    const id = occurrence === 0 ? base : `${base}#${occurrence + 1}`;
    el.setAttribute('data-amivera-id', id);

    const entry = { id, role, name };
    if (role === 'heading') entry.level = Number(el.tagName.slice(1));
    if (el.tagName === 'A' && el.href) {
      // Same-origin links as paths: shorter maps, same information.
      try {
        const url = new URL(el.href);
        entry.href = (url.origin === location.origin ? url.pathname + url.search + url.hash : el.href).slice(0, 300);
      } catch {
        entry.href = el.href.slice(0, 300);
      }
    }
    if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
      entry.inputType = el.type || el.tagName.toLowerCase();
      if (el.placeholder) entry.placeholder = el.placeholder;
      if (el.type === 'checkbox' || el.type === 'radio') entry.checked = Boolean(el.checked);
      // Never expose password values. Other values help the agent verify fills.
      if (el.type !== 'password' && el.value) entry.value = String(el.value).slice(0, 200);
    }
    if (el.disabled) entry.disabled = true;
    // Flag cookie/consent banner controls so the agent can recognise (and
    // a human can decide on) them instead of clicking blindly. Amivera
    // never auto-accepts consent.
    const banner = el.closest('[id*="cookie" i],[class*="cookie" i],[id*="consent" i],[class*="consent" i],[aria-label*="cookie" i],[aria-label*="consent" i]');
    if (banner) entry.consentBanner = true;
    entry._order = all.length;
    all.push(entry);
  }
  // Big real pages can have thousands of links. Past the limit, keep the
  // elements an agent most needs — headings, form fields, buttons — and
  // fill remaining slots with links, preserving DOM order in the output.
  // Ids were assigned in DOM order above, so they stay stable either way.
  let elements = all;
  if (all.length > limit) {
    const priority = (e) =>
      e.role === 'heading' ? 0 : ['textbox', 'combobox', 'checkbox', 'radio', 'slider'].includes(e.role) ? 1 : e.role === 'button' ? 2 : 3;
    const keep = new Set(
      [...all].sort((a, b) => priority(a) - priority(b) || a._order - b._order).slice(0, limit).map((e) => e._order),
    );
    elements = all.filter((e) => keep.has(e._order));
  }
  for (const e of elements) delete e._order;
  return { elements, totalFound: all.length, limit, truncated: all.length > elements.length };
}

export function estimateTokens(value) {
  return Math.ceil(JSON.stringify(value).length / 4);
}
