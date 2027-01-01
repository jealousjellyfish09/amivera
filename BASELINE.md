# Amivera Baseline — page map vs ARIA snapshot vs cleaned HTML

Generated 2027-01-01T16:54:42.370Z · engine: firefox ·
10 page states (the pages the 9 local benchmark tasks start from).

## Verdict

Amivera's page map is **3.8% fewer tokens** than the Playwright ARIA snapshot overall, and cheaper on 4/10 pages.

Against the other baselines the page map is 39.8% fewer
than cleaned HTML, 72.5% fewer than raw HTML, and
155.6% more than visible text.

Totals across all 10 page states:

| Representation | Tokens |
| --- | ---: |
| Amivera page map | 3441 |
| Playwright ARIA snapshot | 3577 |
| Cleaned HTML | 5713 |
| Raw HTML | 12529 |
| Visible text | 1346 |

| Page | Page map | ARIA snapshot | Cleaned HTML | Raw HTML | Visible text | Map vs ARIA |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| shop | 574 | 443 | 960 | 1639 | 172 | 29.6% more |
| search | 371 | 418 | 822 | 1609 | 151 | 11.2% fewer |
| signup | 363 | 248 | 687 | 1508 | 76 | 46.4% more |
| article | 309 | 612 | 719 | 1444 | 433 | 49.5% fewer |
| data | 281 | 506 | 481 | 1076 | 129 | 44.5% fewer |
| modal | 320 | 241 | 478 | 1183 | 86 | 32.8% more |
| catalog-1 | 297 | 258 | 370 | 966 | 74 | 15.1% more |
| catalog-2 | 319 | 275 | 393 | 989 | 80 | 16% more |
| catalog-3 | 299 | 258 | 372 | 967 | 75 | 15.9% more |
| checkout | 308 | 318 | 431 | 1148 | 70 | 3.1% fewer |

## Where Amivera wins, where it loses

- **Versus raw and cleaned HTML**, the page map wins by a wide margin on
  every page. Stripping scripts/styles helps HTML, but attributes, classes,
  and wrapper structure still cost far more than a named-element map.
- **Versus the ARIA snapshot**, the honest picture is in the table: the
  snapshot is a strong baseline — it is already a compact semantic tree.
  The map still comes out cheaper overall here, mostly because it lists only headings and interactive elements instead of the full text tree.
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
