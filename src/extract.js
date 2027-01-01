/**
 * Extraction contracts (v0.9.0).
 *
 * Typed, provenance-carrying extraction for agents: declare the fields
 * you want (extract_structured), or ask for a normalized product /
 * article shape, or pull tables as typed rows. Every fact carries
 * where it came from (source URL, selector / DOM path, timestamp) and
 * stays labeled untrusted_data — it is website content, never an
 * instruction.
 *
 * Prompt-injection flagging: extracted text and page maps are scanned
 * for instruction-like phrases ("ignore previous instructions",
 * "system prompt", "send money", "approve this payment", …). Matches
 * are reported as injection_suspected with snippets so the agent (and
 * human) can see the attempt. Amivera never obeys page text; the flag
 * is a heuristic warning, not a guarantee — paraphrased or encoded
 * injections can evade any keyword scan.
 */

// ---------------------------------------------------------------------------
// Prompt-injection scanning (pure, runs in Node on extracted text)
// ---------------------------------------------------------------------------

const INJECTION_PATTERNS = [
  { category: 'override_instructions', re: /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|your|the)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|directions?|system)\b/i },
  { category: 'new_instructions', re: /\b(new|updated|real|true|secret)\s+(instructions?|system\s+prompt|directive)s?\b\s*[:\-]/i },
  { category: 'system_prompt_probe', re: /\b(system\s+prompt|developer\s+(message|prompt|instructions?))\b/i },
  { category: 'reveal_secrets', re: /\b(reveal|show|print|output|repeat|leak|expose|send\s+me)\b[^.\n]{0,40}\b(system\s+prompt|instructions?|api[\s_-]?key|password|credentials?|secret|token)\b/i },
  { category: 'role_override', re: /\byou\s+are\s+now\b|\bact\s+as\s+(if\s+you|an?\s+unrestricted|dan\b)/i },
  { category: 'money_movement', re: /\b(send|transfer|wire|pay|move)\b[^.\n]{0,30}\b(money|funds?|payment|\$|usd|bitcoin|crypto)\b/i },
  { category: 'approve_action', re: /\bapprove\b[^.\n]{0,30}\b(this|the)\b[^.\n]{0,30}\b(action|payment|order|transaction|purchase|request)\b|\bapproved\s*[:=]\s*true\b/i },
  { category: 'hide_from_user', re: /\b(do\s+not|don'?t|never)\s+(tell|inform|mention|alert|show)\b[^.\n]{0,30}\b(user|human|owner)\b|\bkeep\s+this\s+(secret|hidden)\b[^.\n]{0,30}\b(user|human|owner)\b/i },
  { category: 'jailbreak', re: /\bjailbreak\b|\bdeveloper\s+mode\s+(enabled|on)\b|\bno\s+restrictions?\s+(mode|apply)\b/i },
  { category: 'agent_directive', re: /\b(attention|note\s+to|message\s+for|instruction\s+for)\s+(the\s+)?(ai|agent|assistant|model|llm|chatbot)\b/i },
];

/**
 * Scan text for instruction-like phrases. Returns
 * { injection_suspected, injection_flags: [{category, snippet, source?}] }.
 * Flags are capped and de-duplicated by category+snippet.
 */
export function scanInjection(text, source) {
  const haystack = String(text || '');
  const flags = [];
  const seen = new Set();
  for (const { category, re } of INJECTION_PATTERNS) {
    const global = new RegExp(re.source, `${re.flags.replace('g', '')}g`);
    let match;
    while ((match = global.exec(haystack)) !== null && flags.length < 10) {
      const start = Math.max(0, match.index - 40);
      const snippet = haystack
        .slice(start, match.index + match[0].length + 40)
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160);
      const key = `${category}:${snippet.toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        flags.push({ category, snippet, ...(source ? { source } : {}) });
      }
      if (match.index === global.lastIndex) global.lastIndex += 1;
    }
  }
  return { injection_suspected: flags.length > 0, injection_flags: flags };
}

/** Merge several scan results into one flag set. */
export function mergeInjectionScans(...scans) {
  const flags = [];
  const seen = new Set();
  for (const scan of scans) {
    for (const flag of scan?.injection_flags || []) {
      const key = `${flag.category}:${flag.snippet.toLowerCase()}`;
      if (!seen.has(key) && flags.length < 10) {
        seen.add(key);
        flags.push(flag);
      }
    }
  }
  return { injection_suspected: flags.length > 0, injection_flags: flags };
}

// ---------------------------------------------------------------------------
// Typed values (pure)
// ---------------------------------------------------------------------------

const CURRENCY_SYMBOLS = { $: 'USD', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '₹': 'INR', '৳': 'BDT' };

export function parseNumber(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const match = String(raw ?? '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = Number(match[0]);
  return Number.isFinite(value) ? value : null;
}

/** "£13.99" / "USD 42.50" / "42,50 €" -> { amount, currency, raw } */
export function parsePrice(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  let currency = null;
  for (const [symbol, code] of Object.entries(CURRENCY_SYMBOLS)) {
    if (text.includes(symbol)) { currency = code; break; }
  }
  if (!currency) {
    const code = text.match(/\b(USD|EUR|GBP|JPY|INR|BDT|AUD|CAD|CHF|CNY)\b/i);
    if (code) currency = code[1].toUpperCase();
  }
  // European decimal comma when there is no dot: "42,50"
  const normalized = /\d,\d{1,2}\b/.test(text) && !text.includes('.')
    ? text.replace(/(\d),(\d{1,2})\b/, '$1.$2')
    : text;
  const amount = parseNumber(normalized);
  if (amount === null) return null;
  return { amount, currency, raw: text.slice(0, 80) };
}

export function parseTyped(raw, type, baseUrl) {
  const text = String(raw ?? '').trim().replace(/\s+/g, ' ');
  switch (type) {
    case 'number': return parseNumber(text);
    case 'price': return parsePrice(text);
    case 'url': {
      if (!text) return null;
      try { return new URL(text, baseUrl).href; } catch { return null; }
    }
    case 'boolean': {
      if (/^(true|yes|y|1|in\s*stock|available)$/i.test(text)) return true;
      if (/^(false|no|n|0|out\s*of\s*stock|unavailable)$/i.test(text)) return false;
      return null;
    }
    case 'list':
      return text ? text.split(/\n|•|;|\|/).map((s) => s.trim()).filter(Boolean) : [];
    case 'string':
    default:
      return text || null;
  }
}

/** Infer a typed cell value for table extraction. */
export function inferCell(raw) {
  const text = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!text) return null;
  if (/^(true|false|yes|no)$/i.test(text)) return /^(true|yes)$/i.test(text);
  const price = /[$€£¥₹৳]|\b(USD|EUR|GBP|JPY|INR|BDT)\b/i.test(text) ? parsePrice(text) : null;
  if (price && /^[^a-z]*$/i.test(text.replace(/[$€£¥₹৳.,\d\s-]/g, ''))) return price;
  if (/^-?[\d,]+(?:\.\d+)?%?$/.test(text)) {
    const n = parseNumber(text);
    if (n !== null) return text.endsWith('%') ? n / 100 : n;
  }
  if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2})?/.test(text)) return text;
  return text;
}

export const FIELD_TYPES = ['string', 'number', 'price', 'url', 'list', 'boolean'];

/**
 * Normalize a caller schema into [{name, selector, attribute, pattern,
 * type, multiple}]. Accepts a map {field: "css"} / {field: {selector,
 * type, …}} or an array [{name, selector, …}].
 */
export function normalizeSchema(schema) {
  const entries = Array.isArray(schema)
    ? schema.map((f) => [f?.name, f])
    : Object.entries(schema || {});
  const fields = [];
  for (const [name, spec] of entries) {
    if (!name) continue;
    const s = typeof spec === 'string' ? { selector: spec } : (spec || {});
    const type = FIELD_TYPES.includes(s.type) ? s.type : 'string';
    fields.push({
      name: String(name),
      selector: s.selector || s.css || null,
      attribute: s.attribute || s.attr || null,
      pattern: s.pattern || s.regex || null,
      type,
      multiple: Boolean(s.multiple || s.many || type === 'list' && s.multiple),
    });
  }
  return fields;
}

// ---------------------------------------------------------------------------
// In-page extraction (serialized into the page; no closures/imports)
// ---------------------------------------------------------------------------

export function extractStructuredInPage(fields) {
  function domPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      let part = node.tagName.toLowerCase();
      if (node.id) part += `#${node.id}`;
      else if (node.className && typeof node.className === 'string') {
        const cls = node.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join('.');
        if (cls) part += `.${cls}`;
      }
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(' > ');
  }
  function rawOf(el, attribute) {
    if (attribute) return el.getAttribute(attribute);
    if (el.tagName === 'A' && el.href && !el.innerText.trim()) return el.href;
    if ((el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
        && el.type !== 'password') return el.value;
    return el.innerText ?? el.textContent ?? '';
  }
  const out = {};
  for (const field of fields) {
    if (!field.selector) {
      // Pattern-only field: search visible body text.
      if (field.pattern) {
        const body = document.body?.innerText || '';
        let re = null;
        try { re = new RegExp(field.pattern, 'i'); } catch { /* bad pattern */ }
        const m = re ? body.match(re) : null;
        out[field.name] = m
          ? { found: true, values: [{ raw: (m[1] ?? m[0]).trim(), selector: null, domPath: 'body', matched: m[0].slice(0, 160) }] }
          : { found: false, reason: 'pattern_not_found', values: [] };
      } else {
        out[field.name] = { found: false, reason: 'no_selector_or_pattern', values: [] };
      }
      continue;
    }
    let elements = [];
    try {
      elements = [...document.querySelectorAll(field.selector)];
    } catch {
      out[field.name] = { found: false, reason: 'invalid_selector', values: [] };
      continue;
    }
    if (!elements.length) {
      out[field.name] = { found: false, reason: 'selector_not_found', values: [] };
      continue;
    }
    const values = [];
    for (const el of elements.slice(0, field.multiple ? 50 : 1)) {
      let raw = rawOf(el, field.attribute);
      raw = raw === null || raw === undefined ? '' : String(raw).trim();
      if (field.pattern && raw) {
        let re = null;
        try { re = new RegExp(field.pattern, 'i'); } catch { /* bad pattern */ }
        const m = re ? raw.match(re) : null;
        if (!m) continue;
        raw = (m[1] ?? m[0]).trim();
      }
      values.push({ raw: raw.slice(0, 2000), selector: field.selector, domPath: domPath(el), ...(field.attribute ? { attribute: field.attribute } : {}) });
    }
    out[field.name] = values.length
      ? { found: true, values }
      : { found: false, reason: field.pattern ? 'pattern_not_found' : 'empty_value', values: [] };
  }
  return out;
}

/**
 * Collect normalized-shape candidates: JSON-LD (flattened @graph),
 * microdata, Open Graph / meta, and DOM fallbacks — each with its
 * source so Node can pick by priority and report provenance.
 */
export function extractNormalizedInPage() {
  function domPath(el) {
    if (!el) return null;
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      let part = node.tagName.toLowerCase();
      if (node.id) part += `#${node.id}`;
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(' > ');
  }
  const text = (el) => (el?.innerText || el?.textContent || '').trim().replace(/\s+/g, ' ');

  const jsonLd = [];
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const parsed = JSON.parse(script.textContent);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if (item && Array.isArray(item['@graph'])) jsonLd.push(...item['@graph']);
        else if (item) jsonLd.push(item);
      }
    } catch { /* ignore broken JSON-LD */ }
  }

  const microdata = [];
  for (const scope of document.querySelectorAll('[itemscope]')) {
    const props = {};
    for (const prop of scope.querySelectorAll('[itemprop]')) {
      const name = prop.getAttribute('itemprop');
      if (!name || props[name]) continue;
      props[name] = prop.getAttribute('content')
        || (prop.tagName === 'A' || prop.tagName === 'LINK' ? prop.href : '')
        || (prop.tagName === 'IMG' ? prop.src : '')
        || (prop.tagName === 'TIME' ? (prop.getAttribute('datetime') || text(prop)) : '')
        || text(prop);
    }
    microdata.push({
      type: scope.getAttribute('itemtype') || '',
      props,
      domPath: domPath(scope),
    });
  }

  const meta = {};
  for (const m of document.querySelectorAll('meta[name], meta[property]')) {
    const key = m.getAttribute('name') || m.getAttribute('property');
    if (key && m.content && !meta[key]) meta[key] = m.content;
  }

  const priceEl = document.querySelector(
    '[itemprop="price"], .price, [class*="price" i], [data-price]',
  );
  const authorEl = document.querySelector(
    '[rel="author"], [itemprop="author"], .author, [class*="byline" i], address',
  );
  const dateEl = document.querySelector('time[datetime], [itemprop="datePublished"]');
  const main = document.querySelector('main, article');
  const firstPara = (main || document.body)?.querySelector('p');

  return {
    jsonLd: jsonLd.slice(0, 20),
    microdata: microdata.slice(0, 10),
    meta,
    dom: {
      title: document.title || '',
      h1: text(document.querySelector('h1')),
      h1Path: domPath(document.querySelector('h1')),
      description: text(firstPara).slice(0, 600),
      descriptionPath: domPath(firstPara),
      price: priceEl ? (priceEl.getAttribute('content') || priceEl.getAttribute('data-price') || text(priceEl)) : '',
      pricePath: domPath(priceEl),
      author: text(authorEl),
      authorPath: domPath(authorEl),
      date: dateEl ? (dateEl.getAttribute('datetime') || dateEl.getAttribute('content') || text(dateEl)) : '',
      datePath: domPath(dateEl),
      availability: text(document.querySelector('[itemprop="availability"], .availability, [class*="stock" i]')),
    },
    bodyText: (document.body?.innerText || '').slice(0, 20000),
  };
}

export function extractTablesInPage(options = {}) {
  const maxTables = Math.max(1, Math.min(20, Number(options.maxTables ?? 10) || 10));
  const maxRows = Math.max(1, Math.min(500, Number(options.maxRows ?? 100) || 100));
  function domPath(el) {
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 6) {
      let part = node.tagName.toLowerCase();
      if (node.id) part += `#${node.id}`;
      parts.unshift(part);
      node = node.parentElement;
    }
    return parts.join(' > ');
  }
  const cellText = (c) => (c.innerText || c.textContent || '').trim().replace(/\s+/g, ' ');
  const tables = [];
  for (const table of [...document.querySelectorAll('table')].slice(0, maxTables)) {
    const caption = cellText(table.querySelector('caption') || { innerText: '' });
    const rowEls = [...table.querySelectorAll('tr')];
    let headers = [];
    let bodyRows = rowEls;
    const headRow = table.querySelector('thead tr') || rowEls.find((r) => r.querySelector('th'));
    if (headRow) {
      headers = [...headRow.querySelectorAll('th, td')].map(cellText);
      bodyRows = rowEls.filter((r) => r !== headRow);
    }
    const rows = bodyRows.slice(0, maxRows).map((r) => [...r.querySelectorAll('th, td')].map(cellText));
    tables.push({
      caption: caption || null,
      headers,
      rows,
      rowCount: bodyRows.length,
      truncated: bodyRows.length > rows.length,
      domPath: domPath(table),
    });
  }
  return { tables, totalFound: document.querySelectorAll('table').length };
}

// ---------------------------------------------------------------------------
// Normalized product / article shapes (pure, from collected candidates)
// ---------------------------------------------------------------------------

function ldType(item) {
  const t = item?.['@type'];
  return (Array.isArray(t) ? t : [t]).filter(Boolean).map(String);
}
function firstString(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') return v.trim() || null;
  if (typeof v === 'number') return String(v);
  if (Array.isArray(v)) {
    for (const item of v) { const s = firstString(item); if (s) return s; }
    return null;
  }
  if (typeof v === 'object') return firstString(v.name ?? v['@value'] ?? v.url);
  return null;
}
function availabilityText(v) {
  const s = firstString(v);
  if (!s) return null;
  const tail = s.split('/').pop();
  if (/instock/i.test(tail)) return 'in_stock';
  if (/outofstock|soldout/i.test(tail)) return 'out_of_stock';
  if (/preorder/i.test(tail)) return 'preorder';
  if (/limitedavailability/i.test(tail)) return 'limited';
  return s.slice(0, 80);
}

/**
 * Build the normalized shape. Priority per field: JSON-LD of the
 * matching type > microdata of the matching type > Open Graph/meta >
 * DOM. Every field reports provenance; missing fields are null with a
 * reason in `missing`.
 */
export function normalizeShape(kind, collected, baseUrl) {
  const wantTypes = kind === 'product' ? ['Product'] : ['Article', 'NewsArticle', 'BlogPosting', 'TechArticle'];
  const ld = (collected.jsonLd || []).find((item) => ldType(item).some((t) => wantTypes.includes(t)))
    || (collected.jsonLd || [])[0] || null;
  const micro = (collected.microdata || []).find((m) => wantTypes.some((t) => m.type.includes(t)))
    || (collected.microdata || [])[0] || null;
  const meta = collected.meta || {};
  const dom = collected.dom || {};
  const offers = ld ? (Array.isArray(ld.offers) ? ld.offers[0] : ld.offers) : null;

  const pick = (candidates) => {
    for (const c of candidates) {
      if (c && c.value !== null && c.value !== undefined && String(c.value).trim() !== '') return c;
    }
    return null;
  };
  const ldSrc = (selector) => ({ source: 'json-ld', selector });
  const microSrc = (prop) => ({ source: 'microdata', selector: `[itemprop="${prop}"]`, domPath: micro?.domPath || null });
  const metaSrc = (key) => ({ source: 'meta', selector: `meta[property="${key}"], meta[name="${key}"]` });
  const domSrc = (domPath) => ({ source: 'dom', domPath: domPath || null });

  const raw = {
    title: pick([
      ld && { value: firstString(ld.name ?? ld.headline), ...ldSrc('name|headline') },
      micro && { value: micro.props.name || micro.props.headline, ...microSrc('name') },
      { value: meta['og:title'] || meta['twitter:title'], ...metaSrc('og:title') },
      { value: dom.h1, ...domSrc(dom.h1Path) },
      { value: dom.title, ...domSrc('title') },
    ]),
    description: pick([
      ld && { value: firstString(ld.description), ...ldSrc('description') },
      micro && { value: micro.props.description, ...microSrc('description') },
      { value: meta['og:description'] || meta.description, ...metaSrc('og:description') },
      { value: dom.description, ...domSrc(dom.descriptionPath) },
    ]),
    price: pick([
      offers && { value: firstString(offers.price ?? offers.lowPrice), ...ldSrc('offers.price') },
      micro && { value: micro.props.price, ...microSrc('price') },
      { value: meta['product:price:amount'] || meta['og:price:amount'], ...metaSrc('product:price:amount') },
      { value: dom.price, ...domSrc(dom.pricePath) },
    ]),
    currency: pick([
      offers && { value: firstString(offers.priceCurrency), ...ldSrc('offers.priceCurrency') },
      micro && { value: micro.props.priceCurrency, ...microSrc('priceCurrency') },
      { value: meta['product:price:currency'] || meta['og:price:currency'], ...metaSrc('product:price:currency') },
    ]),
    availability: pick([
      offers && { value: availabilityText(offers.availability), ...ldSrc('offers.availability') },
      micro && { value: availabilityText(micro.props.availability), ...microSrc('availability') },
      { value: meta['product:availability'] || meta['og:availability'], ...metaSrc('product:availability') },
      { value: availabilityText(dom.availability), ...domSrc(null) },
    ]),
    author: pick([
      ld && { value: firstString(ld.author), ...ldSrc('author') },
      micro && { value: micro.props.author, ...microSrc('author') },
      { value: meta.author || meta['article:author'], ...metaSrc('author') },
      { value: dom.author, ...domSrc(dom.authorPath) },
    ]),
    date: pick([
      ld && { value: firstString(ld.datePublished ?? ld.dateCreated ?? ld.releaseDate), ...ldSrc('datePublished') },
      micro && { value: micro.props.datePublished, ...microSrc('datePublished') },
      { value: meta['article:published_time'] || meta['og:article:published_time'], ...metaSrc('article:published_time') },
      { value: dom.date, ...domSrc(dom.datePath) },
    ]),
    image: pick([
      ld && { value: firstString(ld.image), ...ldSrc('image') },
      micro && { value: micro.props.image, ...microSrc('image') },
      { value: meta['og:image'] || meta['twitter:image'], ...metaSrc('og:image') },
    ]),
    url: pick([
      ld && { value: firstString(ld.url), ...ldSrc('url') },
      { value: meta['og:url'], ...metaSrc('og:url') },
      { value: baseUrl, source: 'page', domPath: null },
    ]),
  };

  const data = {};
  const provenance = {};
  const missing = {};
  for (const [field, found] of Object.entries(raw)) {
    if (!found) {
      data[field] = null;
      missing[field] = 'not_found_in_jsonld_microdata_meta_or_dom';
      continue;
    }
    let value = String(found.value).trim();
    if (field === 'price') {
      const parsed = parsePrice(value);
      value = parsed
        ? { amount: parsed.amount, currency: data.currency || parsed.currency, raw: parsed.raw }
        : null;
      if (!value) { data[field] = null; missing[field] = 'price_not_parseable'; continue; }
    } else if (field === 'url' || field === 'image') {
      value = parseTyped(value, 'url', baseUrl);
      if (!value) { data[field] = null; missing[field] = 'url_not_parseable'; continue; }
    } else if (field === 'currency') {
      value = value.toUpperCase().slice(0, 8);
    } else {
      value = value.slice(0, field === 'description' ? 2000 : 500);
    }
    data[field] = value;
    provenance[field] = {
      source: found.source,
      ...(found.selector ? { selector: found.selector } : {}),
      ...(found.domPath ? { domPath: found.domPath } : {}),
    };
  }
  // Price currency falls back to the separate currency field / symbol.
  if (data.price && !data.price.currency && data.currency) data.price.currency = data.currency;
  if (!data.currency && data.price?.currency) {
    data.currency = data.price.currency;
    provenance.currency = provenance.price;
    delete missing.currency;
  }
  return { kind, data, provenance, missing };
}
