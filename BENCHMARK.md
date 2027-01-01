# Amivera Benchmark

Generated 2027-01-01T16:36:19.506Z · engine: firefox

**9/9 tasks passed (100%)** ·
average task 1093 ms · 39 actions total.

Page maps cost **6819 tokens** for the page states
these tasks touched, versus **24261 tokens** of raw
HTML (**71.9% fewer**) and
**2288 tokens** of visible text
(198% more — a map buys named, clickable elements, not just brevity; see limits).

| | Task | Actions | ms | Page-map tokens | Raw-HTML tokens | Visible-text tokens | Saved vs HTML |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ✅ | Find the cheapest product in the shop | 3 | 1048 | 574 | 1639 | 172 | 65% |
| ✅ | Add a specific product via duplicate "Add to cart" buttons (stable id) | 4 | 816 | 1148 | 3291 | 351 | 65.1% |
| ✅ | Search + category + max-price filter | 4 | 1046 | 754 | 3266 | 242 | 76.9% |
| ✅ | Multi-step signup form (text, password, select, checkbox) | 6 | 1624 | 1226 | 4699 | 270 | 73.9% |
| ✅ | Extract article facts from JSON-LD structured data | 2 | 416 | 309 | 1444 | 433 | 78.6% |
| ✅ | Read a data table (top region + a specific cell) | 2 | 407 | 281 | 1076 | 129 | 73.9% |
| ✅ | Open and close a modal dialog (disabled button refused) | 6 | 1552 | 996 | 3609 | 309 | 72.4% |
| ✅ | Walk pagination to find an item on page 3 | 6 | 1519 | 915 | 2922 | 229 | 68.7% |
| ✅ | Approval gate blocks checkout + account deletion until approved | 6 | 1411 | 616 | 2315 | 153 | 73.4% |

## Task details

- **cheapest-product** (pass): cheapest=Ceramic Mug $9.50 of 8 products, map elements=29
- **duplicate-button-by-id** (pass): clicked button:add-to-cart#3, cart line: Cart (1): Linen Notebook
- **search-and-filter** (pass): filled=3 fields, result line: 1 result(s) found
- **multi-step-signup** (pass): step1=ok step2=ok create=ok
- **structured-data-article** (pass): headline="Why agents need page maps, not pixels" author=Mira Chen date=2026-12-15
- **table-extraction** (pass): rows=8 top=Dhaka $128,400 Sylhet orders=81
- **modal-dialog** (pass): disabled click status=disabled, dialog in map=true
- **pagination** (pass): page1=true page2=true page3=true
- **approval-gate-checkout** (pass): order blocked=approval_required, delete blocked=approval_required, approved=ok

## Method

- Tasks run through Amivera's public API only (navigate, get_page_map,
  click_by_name, fill_form, extract_text) against the local benchmark site
  in `src/bench-site.js` (shop, search/filter, multi-step signup, article
  with JSON-LD, data table, modal, pagination, checkout). No external
  network, so results are reproducible: `npm run benchmark`.
- Success is checked against actual page content after the actions
  (cart contents, result counts, confirmation text, parsed prices/rows),
  never assumed from a tool returning ok.
- Actions = public API calls per task, excluding open/close session.
- Tokens use one estimator for all three representations:
  `ceil(JSON length / 4)` (~4 chars/token). It is an estimate, not a
  model tokenizer, applied identically to the page map, the raw HTML
  (`page.content()`), and the visible text (body `innerText`), summed
  over each distinct page state the task touched. Raw HTML and visible
  text are read by the harness for measurement only; the tasks act
  through the page map.
- Durations are wall-clock on the machine that ran this, including
  browser work; treat them as relative, not absolute.

## Honest limits

- This is a **local site we wrote**, with ordinary nav/footer/styles/
  scripts but far less bloat than real commercial pages. Real sites
  usually carry much more markup, so the raw-HTML gap there is likely
  larger — but that is unproven until measured on live sites.
- This is **not yet a competitor comparison**. The next validation step
  is the same tasks through existing agent-browser tools, plus live-site
  tasks, before claiming Amivera is better than anything.
- Visible text is sometimes cheaper than a page map on text-heavy pages
  (see the article task): a map buys *actionability* (named, clickable
  elements), not just brevity. Amivera's extract_text already returns
  structured data first for reading tasks.
- The approval-gate task proves the gate blocks and then allows; it does
  not prove the keyword list catches every irreversible action.
