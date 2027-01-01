#!/usr/bin/env node
/**
 * Amivera competitor-baseline benchmark.
 *
 * The earlier benchmarks compared Amivera's page map against raw HTML and
 * visible text. A fair critic asks: "what about what existing tools
 * actually feed the model?" The strongest common baseline is Playwright's
 * accessibility (ARIA) snapshot — the YAML tree Playwright MCP and similar
 * tools hand to agents — plus "cleaned HTML" (scripts/styles stripped),
 * which is what many scraping/agent stacks send.
 *
 * This harness visits the same local benchmark pages the 9 tasks in
 * src/benchmark.js start from (shop, search, signup, article, data,
 * modal, catalog pages 1-3, checkout) and measures five representations
 * of each page state with ONE token estimator (estimateTokens from
 * page-map.js, ceil(JSON length / 4)):
 *
 *   a. Amivera page map        (headings + interactive elements, stable ids)
 *   b. Playwright ARIA snapshot (locator('body').ariaSnapshot())
 *   c. Cleaned HTML            (script/style/noscript/link/meta/svg/
 *                               iframe/template and comments removed,
 *                               attributes kept)
 *   d. Raw HTML                (page.content())
 *   e. Visible text            (body innerText)
 *
 * Scope honesty: this measures the *initial* page state of each task
 * page, not post-action states, so totals differ from BENCHMARK.md.
 * It also compares information content that is not identical: the ARIA
 * snapshot and visible text include paragraph text; the page map does
 * not (Amivera reads text via extract_text, structured data first).
 * The ARIA snapshot is not directly actionable by stable id — an agent
 * must re-resolve role+name through locators, and duplicate names
 * (eight "Add to cart" buttons) are ambiguous there. BASELINE.md
 * states where Amivera wins and loses either way.
 *
 * Run: npm run benchmark:baseline
 *      (writes baseline-report.json and BASELINE.md; no external network)
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Amivera } from './amivera.js';
import { estimateTokens } from './page-map.js';
import { startBenchSite } from './bench-site.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Initial page states of the 9 benchmark tasks (catalog = 3 pages). */
const PAGES = [
  { id: 'shop', path: 'shop', task: 'cheapest-product / duplicate-button-by-id' },
  { id: 'search', path: 'search', task: 'search-and-filter' },
  { id: 'signup', path: 'signup', task: 'multi-step-signup' },
  { id: 'article', path: 'article', task: 'structured-data-article' },
  { id: 'data', path: 'data', task: 'table-extraction' },
  { id: 'modal', path: 'modal', task: 'modal-dialog' },
  { id: 'catalog-1', path: 'catalog?page=1', task: 'pagination' },
  { id: 'catalog-2', path: 'catalog?page=2', task: 'pagination' },
  { id: 'catalog-3', path: 'catalog?page=3', task: 'pagination' },
  { id: 'checkout', path: 'checkout', task: 'approval-gate-checkout' },
];

const REPRESENTATIONS = [
  ['pageMapTokens', 'Amivera page map'],
  ['ariaSnapshotTokens', 'Playwright ARIA snapshot'],
  ['cleanedHtmlTokens', 'Cleaned HTML'],
  ['rawHtmlTokens', 'Raw HTML'],
  ['visibleTextTokens', 'Visible text'],
];

/** In-page cleaned HTML: clone, strip non-content nodes, serialize. */
function cleanedHtmlInPage() {
  const clone = document.documentElement.cloneNode(true);
  clone
    .querySelectorAll('script, style, noscript, link, meta, svg, iframe, template')
    .forEach((node) => node.remove());
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((node) => node.remove());
  return clone.outerHTML;
}

function pctDiff(smaller, bigger) {
  // Positive = smaller is that many % fewer than bigger.
  return bigger > 0 ? Math.round((1 - smaller / bigger) * 1000) / 10 : 0;
}

export async function runBaseline() {
  const site = await startBenchSite();
  const amivera = new Amivera();
  const pages = [];
  let engineUsed = null;
  let fallbackReason = null;
  let ariaSnapshotAvailable = true;
  let ariaSnapshotError = null;
  try {
    await amivera.launch();
    engineUsed = amivera.engineUsed;
    fallbackReason = amivera.fallbackReason;
    const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], allow_private: true, maxActions: 100 });
    const page = amivera.sessions.get(session.sessionId).page;
    for (const target of PAGES) {
      await amivera.navigate(session.sessionId, `${site.url}${target.path}`);
      const map = await amivera.getPageMap(session.sessionId);
      let ariaSnapshot = '';
      try {
        ariaSnapshot = await page.locator('body').ariaSnapshot();
      } catch (err) {
        ariaSnapshotAvailable = false;
        ariaSnapshotError = String(err?.message || err).split('\n')[0];
      }
      const [rawHtml, cleanedHtml, visibleText] = await Promise.all([
        page.content().catch(() => ''),
        page.evaluate(cleanedHtmlInPage).catch(() => ''),
        page.evaluate(() => document.body?.innerText || '').catch(() => ''),
      ]);
      pages.push({
        id: target.id,
        task: target.task,
        url: map.url,
        title: map.title,
        mapElements: map.elements.length,
        mapTotalFound: map.totalFound,
        pageMapTokens: map.tokenEstimate,
        ariaSnapshotTokens: ariaSnapshot ? estimateTokens(ariaSnapshot) : null,
        cleanedHtmlTokens: estimateTokens(cleanedHtml),
        rawHtmlTokens: estimateTokens(rawHtml),
        visibleTextTokens: estimateTokens(visibleText),
        chars: {
          ariaSnapshot: ariaSnapshot.length,
          cleanedHtml: cleanedHtml.length,
          rawHtml: rawHtml.length,
          visibleText: visibleText.length,
        },
      });
    }
    await amivera.closeSession(session.sessionId).catch(() => {});
  } finally {
    await amivera.shutdown().catch(() => {});
    site.server.close();
  }

  const totals = {};
  for (const [key] of REPRESENTATIONS) {
    totals[key] = pages.reduce((sum, p) => sum + (p[key] || 0), 0);
  }
  const vsAria = pages.map((p) => ({
    id: p.id,
    pageMapVsAriaPct: p.ariaSnapshotTokens ? pctDiff(p.pageMapTokens, p.ariaSnapshotTokens) : null,
  }));
  const summary = {
    generatedAt: new Date().toISOString(),
    engine: engineUsed,
    fallbackReason,
    pagesMeasured: pages.length,
    ariaSnapshotAvailable,
    ariaSnapshotError,
    totals,
    pageMapVsAriaPct: pctDiff(totals.pageMapTokens, totals.ariaSnapshotTokens),
    pageMapVsCleanedHtmlPct: pctDiff(totals.pageMapTokens, totals.cleanedHtmlTokens),
    pageMapVsRawHtmlPct: pctDiff(totals.pageMapTokens, totals.rawHtmlTokens),
    pageMapVsVisibleTextPct: pctDiff(totals.pageMapTokens, totals.visibleTextTokens),
    pagesWhereMapBeatsAria: vsAria.filter((v) => v.pageMapVsAriaPct > 0).length,
    pagesWhereAriaBeatsMap: vsAria.filter((v) => v.pageMapVsAriaPct < 0).length,
  };
  return { summary, pages };
}

function fmtPct(pct) {
  if (pct === null || pct === undefined) return 'n/a';
  return pct >= 0 ? `${pct}% fewer` : `${Math.abs(pct)}% more`;
}

function renderMarkdown({ summary, pages }) {
  const t = summary.totals;
  const rows = pages
    .map(
      (p) =>
        `| ${p.id} | ${p.pageMapTokens} | ${p.ariaSnapshotTokens ?? 'n/a'} | ${p.cleanedHtmlTokens} | ${p.rawHtmlTokens} | ${p.visibleTextTokens} | ${fmtPct(p.ariaSnapshotTokens ? pctDiff(p.pageMapTokens, p.ariaSnapshotTokens) : null)} |`,
    )
    .join('\n');
  const ariaVerdict =
    summary.pageMapVsAriaPct >= 0
      ? `Amivera's page map is **${summary.pageMapVsAriaPct}% fewer tokens** than the Playwright ARIA snapshot overall, and cheaper on ${summary.pagesWhereMapBeatsAria}/${summary.pagesMeasured} pages.`
      : `Amivera's page map is **${Math.abs(summary.pageMapVsAriaPct)}% MORE tokens** than the Playwright ARIA snapshot overall; the snapshot is cheaper on ${summary.pagesWhereAriaBeatsMap}/${summary.pagesMeasured} pages. That is a real loss on token cost alone, stated plainly.`;
  return `# Amivera Baseline — page map vs ARIA snapshot vs cleaned HTML

Generated ${summary.generatedAt} · engine: ${summary.engine}${summary.fallbackReason ? ` (fallback: ${summary.fallbackReason})` : ''} ·
${summary.pagesMeasured} page states (the pages the 9 local benchmark tasks start from).

## Verdict

${ariaVerdict}

Against the other baselines the page map is ${fmtPct(summary.pageMapVsCleanedHtmlPct)}
than cleaned HTML, ${fmtPct(summary.pageMapVsRawHtmlPct)} than raw HTML, and
${fmtPct(summary.pageMapVsVisibleTextPct)} than visible text.

Totals across all ${summary.pagesMeasured} page states:

| Representation | Tokens |
| --- | ---: |
| Amivera page map | ${t.pageMapTokens} |
| Playwright ARIA snapshot | ${t.ariaSnapshotTokens} |
| Cleaned HTML | ${t.cleanedHtmlTokens} |
| Raw HTML | ${t.rawHtmlTokens} |
| Visible text | ${t.visibleTextTokens} |

| Page | Page map | ARIA snapshot | Cleaned HTML | Raw HTML | Visible text | Map vs ARIA |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
${rows}

## Where Amivera wins, where it loses

- **Versus raw and cleaned HTML**, the page map wins by a wide margin on
  every page. Stripping scripts/styles helps HTML, but attributes, classes,
  and wrapper structure still cost far more than a named-element map.
- **Versus the ARIA snapshot**, the honest picture is in the table: the
  snapshot is a strong baseline — it is already a compact semantic tree.
  ${summary.pageMapVsAriaPct >= 0 ? 'The map still comes out cheaper overall here, mostly because it lists only headings and interactive elements instead of the full text tree.' : 'On these pages the snapshot is cheaper, because the map pays JSON structure per element while the snapshot is terse YAML-like text.'}
- **Versus visible text**, the map costs more: text is cheapest to *read*
  but cannot be clicked. Amivera's extract_text (structured data first)
  is the reading path; the map is the acting path.

## Actionability — the part token counts don't show

- The ARIA snapshot is **not directly actionable by stable id**. It gives
  roles and names; the agent (or its harness) must re-resolve them through
  locators like \`getByRole('button', { name: 'Add to cart' })\`, and
  duplicate names — eight identical "Add to cart" buttons on the shop
  page — are ambiguous without positional hacks that break when the page
  changes.
- Amivera's map gives every element a **stable id**
  (\`button:add-to-cart#3\`) that click_by_name / fill_form accept
  directly, plus receipts and an approval gate around the action. That
  is what the token difference (either direction) buys.
- Information content differs: the snapshot and visible text include
  paragraph text; the page map deliberately does not. Comparing token
  counts without that note would flatter the map on text-heavy pages
  (article, data) — so we state it.

## Method

- Same local benchmark site as \`npm run benchmark\` (\`src/bench-site.js\`);
  the ${summary.pagesMeasured} initial page states of its 9 tasks (catalog
  counts as its 3 pages). Post-action states are not measured here, so
  totals differ from BENCHMARK.md.
- One estimator for every representation: \`ceil(JSON length / 4)\`
  (~4 chars/token), applied identically to the page-map object, the ARIA
  snapshot string (\`locator('body').ariaSnapshot()\`${
    summary.ariaSnapshotAvailable ? '' : ` — UNAVAILABLE in this run: ${summary.ariaSnapshotError}`
  }), cleaned HTML, raw HTML (\`page.content()\`), and visible text
  (body \`innerText\`). An estimate, not a model tokenizer.
- Cleaned HTML = serialized DOM with script, style, noscript, link, meta,
  svg, iframe, template, and comment nodes removed; attributes kept.
  That mirrors common "strip and send" agent stacks; a more aggressive
  cleaner (dropping classes/attributes) would narrow the gap.
- No external network: \`npm run benchmark:baseline\` reproduces this.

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
`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const report = await runBaseline();
  const { summary, pages } = report;
  await writeFile(join(ROOT, 'baseline-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(ROOT, 'BASELINE.md'), renderMarkdown(report));

  console.log(`\nAmivera baseline — engine: ${summary.engine}${summary.fallbackReason ? ` (${summary.fallbackReason})` : ''}\n`);
  console.table(
    pages.map((p) => ({
      page: p.id,
      'map tok': p.pageMapTokens,
      'aria tok': p.ariaSnapshotTokens ?? 'n/a',
      'cleaned tok': p.cleanedHtmlTokens,
      'raw tok': p.rawHtmlTokens,
      'text tok': p.visibleTextTokens,
      'map vs aria': fmtPct(p.ariaSnapshotTokens ? pctDiff(p.pageMapTokens, p.ariaSnapshotTokens) : null),
    })),
  );
  const t = summary.totals;
  console.log(
    `Totals: page map ${t.pageMapTokens} · ARIA snapshot ${t.ariaSnapshotTokens} · cleaned HTML ${t.cleanedHtmlTokens} · ` +
      `raw HTML ${t.rawHtmlTokens} · visible text ${t.visibleTextTokens}`,
  );
  console.log(
    `Page map vs ARIA snapshot: ${fmtPct(summary.pageMapVsAriaPct)} overall ` +
      `(cheaper on ${summary.pagesWhereMapBeatsAria}/${summary.pagesMeasured} pages); ` +
      `vs cleaned HTML ${fmtPct(summary.pageMapVsCleanedHtmlPct)}; vs raw HTML ${fmtPct(summary.pageMapVsRawHtmlPct)}; ` +
      `vs visible text ${fmtPct(summary.pageMapVsVisibleTextPct)}.`,
  );
  if (!summary.ariaSnapshotAvailable) {
    console.log(`WARNING: ARIA snapshot unavailable: ${summary.ariaSnapshotError}`);
    process.exitCode = 1;
  }
  console.log('Wrote baseline-report.json and BASELINE.md');
}
