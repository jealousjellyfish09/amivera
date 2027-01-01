# Amivera Baseline — page map vs ARIA snapshot vs cleaned HTML

Generated 2027-01-01T17:26:49.553Z · engine: firefox ·
10 page states (the pages the 9 local benchmark tasks start from).

## Verdict

Amivera's page map is **12.2% MORE tokens** than the Playwright ARIA snapshot overall; the snapshot is cheaper on 8/10 pages. That is a real loss on token cost alone, stated plainly.

Against the other baselines the page map is 29.8% fewer
than cleaned HTML, 68% fewer than raw HTML, and
198.1% more than visible text.

Totals across all 10 page states:

| Representation | Tokens |
| --- | ---: |
| Amivera page map | 4012 |
| Playwright ARIA snapshot | 3577 |
| Cleaned HTML | 5713 |
| Raw HTML | 12529 |
| Visible text | 1346 |

| Page | Page map | ARIA snapshot | Cleaned HTML | Raw HTML | Visible text | Map vs ARIA |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| shop | 676 | 443 | 960 | 1639 | 172 | 52.6% more |
| search | 431 | 418 | 822 | 1609 | 151 | 3.1% more |
| signup | 423 | 248 | 687 | 1508 | 76 | 70.6% more |
| article | 358 | 612 | 719 | 1444 | 433 | 41.5% fewer |
| data | 326 | 506 | 481 | 1076 | 129 | 35.6% fewer |
| modal | 372 | 241 | 478 | 1183 | 86 | 54.4% more |
| catalog-1 | 346 | 258 | 370 | 966 | 74 | 34.1% more |
| catalog-2 | 372 | 275 | 393 | 989 | 80 | 35.3% more |
| catalog-3 | 348 | 258 | 372 | 967 | 75 | 34.9% more |
| checkout | 360 | 318 | 431 | 1148 | 70 | 13.2% more |

## Where Amivera wins, where it loses

- **Versus raw and cleaned HTML**, the page map wins by a wide margin on
  every page. Stripping scripts/styles helps HTML, but attributes, classes,
  and wrapper structure still cost far more than a named-element map.
- **Versus the ARIA snapshot**, the honest picture is in the table: the
  snapshot is a strong baseline — it is already a compact semantic tree.
  On these pages the snapshot is cheaper, because the map pays JSON structure per element while the snapshot is terse YAML-like text.
- **Versus visible text**, the map costs more: text is cheapest to *read*
  but cannot be clicked. Amivera's extract_text (structured data first)
  is the reading path; the map is the acting path.

## Actionability — the part token counts don't show

- The ARIA snapshot is **not directly actionable by stable id**. It gives
  roles and names; the agent (or its harness) must re-resolve them through
  locators like `getByRole('button', { name: 'Add to cart' })`, and
  duplicate names — eight identical "Add to cart" buttons on the shop
  page — are ambiguous without positional hacks that break when the page
  changes.
- Amivera's map gives every element a **stable id**
  (`button:add-to-cart#3`) that click_by_name / fill_form accept
  directly, plus receipts and an approval gate around the action. That
  is what the token difference (either direction) buys.
- Information content differs: the snapshot and visible text include
  paragraph text; the page map deliberately does not. Comparing token
  counts without that note would flatter the map on text-heavy pages
  (article, data) — so we state it.

## Method

- Same local benchmark site as `npm run benchmark` (`src/bench-site.js`);
  the 10 initial page states of its 9 tasks (catalog
  counts as its 3 pages). Post-action states are not measured here, so
  totals differ from BENCHMARK.md.
- One estimator for every representation: `ceil(JSON length / 4)`
  (~4 chars/token), applied identically to the page-map object, the ARIA
  snapshot string (`locator('body').ariaSnapshot()`), cleaned HTML, raw HTML (`page.content()`), and visible text
  (body `innerText`). An estimate, not a model tokenizer.
- Cleaned HTML = serialized DOM with script, style, noscript, link, meta,
  svg, iframe, template, and comment nodes removed; attributes kept.
  That mirrors common "strip and send" agent stacks; a more aggressive
  cleaner (dropping classes/attributes) would narrow the gap.
- No external network: `npm run benchmark:baseline` reproduces this.

## Honest limits

- A **local site we wrote**. Real pages carry more markup (likely widening
  the HTML gap) and more text (likely narrowing or reversing the ARIA
  gap, since the snapshot includes that text and the map does not).
  Live-site baseline numbers are the next step, not yet measured.
- This compares **representations**, not full competitor products:
  Stagehand, browser-use, and Playwright MCP add caching, element
  indexing, and model-side tricks this harness does not model.
- Token estimate only. No model was run; task success with each
  representation is a separate, harder benchmark.
