#!/usr/bin/env node
/**
 * Amivera benchmark suite.
 *
 * Runs realistic agent tasks against the local benchmark site
 * (src/bench-site.js) through Amivera's public API only — navigate,
 * get_page_map, click_by_name, fill_form, extract_text — and measures:
 *   - task success (checked against page content, not assumed)
 *   - actions used (public API calls, excluding open/close session)
 *   - wall-clock duration
 *   - tokens: page map vs raw HTML vs visible text, for every distinct
 *     page state the task touched.
 *
 * Token method (same estimator for all three): estimateTokens() from
 * page-map.js — ceil(JSON length / 4), the usual ~4-chars-per-token rule.
 * It is an estimate, not a model tokenizer, but it is applied identically
 * to the page map, the raw HTML (page.content()), and the visible text
 * (body innerText), so the comparison is fair. Raw HTML and visible text
 * are read by the harness only for measurement; the tasks themselves act
 * through the page map like a real agent would.
 *
 * Honest scope: this is a local, reproducible site — it proves Amivera
 * can do these tasks and what its page maps cost versus the alternatives
 * on the same pages. It is NOT yet a comparison against competitor
 * tools or live websites; that is the next validation step.
 *
 * Run: npm run benchmark   (writes benchmark-report.json and BENCHMARK.md)
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Amivera } from './amivera.js';
import { estimateTokens } from './page-map.js';
import { startBenchSite } from './bench-site.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Per-task context: counts actions, collects page-state token costs. */
class TaskRun {
  constructor(amivera, sessionId) {
    this.amivera = amivera;
    this.sessionId = sessionId;
    this.actions = 0;
    this.pages = [];
    this.seenStates = new Set();
  }

  async navigate(url) {
    this.actions += 1;
    const result = await this.amivera.navigate(this.sessionId, url);
    await this.measure();
    return result;
  }

  async pageMap() {
    this.actions += 1;
    return this.amivera.getPageMap(this.sessionId);
  }

  async click(name, options) {
    this.actions += 1;
    const result = await this.amivera.clickByName(this.sessionId, name, options);
    await this.measure();
    return result;
  }

  async fill(fields, options) {
    this.actions += 1;
    const result = await this.amivera.fillForm(this.sessionId, fields, options);
    await this.measure();
    return result;
  }

  async extract(options) {
    this.actions += 1;
    return this.amivera.extractText(this.sessionId, options);
  }

  /** Record token costs of the current page state, once per distinct state. */
  async measure() {
    const session = this.amivera.sessions.get(this.sessionId);
    if (!session) return;
    const [html, visibleText, map] = await Promise.all([
      session.page.content().catch(() => ''),
      session.page.evaluate(() => document.body?.innerText || '').catch(() => ''),
      this.amivera.getPageMap(this.sessionId),
    ]);
    const stateKey = `${map.url}::${html.length}::${visibleText.length}`;
    if (this.seenStates.has(stateKey)) return;
    this.seenStates.add(stateKey);
    this.pages.push({
      url: map.url,
      title: map.title,
      elements: map.elements.length,
      pageMapTokens: map.tokenEstimate,
      rawHtmlTokens: estimateTokens(html),
      visibleTextTokens: estimateTokens(visibleText),
    });
  }

  totals() {
    const sum = (key) => this.pages.reduce((total, page) => total + page[key], 0);
    return {
      pageMapTokens: sum('pageMapTokens'),
      rawHtmlTokens: sum('rawHtmlTokens'),
      visibleTextTokens: sum('visibleTextTokens'),
    };
  }
}

function parsePrices(text) {
  return [...text.matchAll(/([A-Za-z][A-Za-z ]+?)\s*\n(?:[A-Za-z]+\s*\n)?\$(\d+\.\d{2})/g)].map((m) => ({
    name: m[1].trim(),
    price: Number(m[2]),
  }));
}

const TASKS = [
  {
    id: 'cheapest-product',
    name: 'Find the cheapest product in the shop',
    async run(t, base) {
      await t.navigate(`${base}shop`);
      const map = await t.pageMap();
      const extracted = await t.extract();
      const products = parsePrices(extracted.text);
      const cheapest = products.reduce((a, b) => (b.price < a.price ? b : a), products[0] || {});
      const ok = products.length === 8 && cheapest.name === 'Ceramic Mug' && cheapest.price === 9.5;
      return { ok, detail: `cheapest=${cheapest.name} $${cheapest.price?.toFixed(2)} of ${products.length} products, map elements=${map.elements.length}` };
    },
  },
  {
    id: 'duplicate-button-by-id',
    name: 'Add a specific product via duplicate "Add to cart" buttons (stable id)',
    async run(t, base) {
      await t.navigate(`${base}shop`);
      const map = await t.pageMap();
      const addButtons = map.elements.filter((e) => e.name === 'Add to cart');
      // Third product in the grid is the Linen Notebook.
      const target = addButtons[2];
      const clicked = await t.click(target.id);
      const extracted = await t.extract();
      const ok = addButtons.length === 8 && clicked.success && /Cart \(1\): Linen Notebook/.test(extracted.text);
      return { ok, detail: `clicked ${target.id}, cart line: ${(extracted.text.match(/Cart \(1\):[^\n]*/) || ['(none)'])[0]}` };
    },
  },
  {
    id: 'search-and-filter',
    name: 'Search + category + max-price filter',
    async run(t, base) {
      await t.navigate(`${base}search`);
      const filled = await t.fill({ 'Search products': 'lamp', Category: 'Lighting', 'Maximum price': '50' });
      const clicked = await t.click('Search');
      const extracted = await t.extract();
      const ok =
        filled.success && clicked.success &&
        /1 result\(s\) found/.test(extracted.text) &&
        extracted.text.includes('Aurora Desk Lamp') &&
        !extracted.text.includes('Solar Garden Light');
      return { ok, detail: `filled=${filled.filled.length} fields, result line: ${(extracted.text.match(/\d+ result\(s\) found/) || ['(none)'])[0]}` };
    },
  },
  {
    id: 'multi-step-signup',
    name: 'Multi-step signup form (text, password, select, checkbox)',
    async run(t, base) {
      await t.navigate(`${base}signup`);
      const step1 = await t.fill({ 'Full name': 'Nova Friend', 'Email address': 'nova@example.org' });
      const next = await t.click('Continue to step 2');
      const step2 = await t.fill({
        Password: 'correct-horse-battery',
        Country: 'BD',
        'I agree to the terms and privacy policy': true,
      });
      const created = await t.click('Create account');
      const extracted = await t.extract();
      const ok =
        step1.success && next.success && step2.success && created.success &&
        extracted.text.includes('Welcome, Nova Friend! Your account is ready.');
      return { ok, detail: `step1=${step1.status} step2=${step2.status} create=${created.status}` };
    },
  },
  {
    id: 'structured-data-article',
    name: 'Extract article facts from JSON-LD structured data',
    async run(t, base) {
      await t.navigate(`${base}article`);
      const extracted = await t.extract();
      const article = extracted.structuredData.find((d) => d['@type'] === 'NewsArticle') || {};
      const ok =
        extracted.trust === 'untrusted_data' &&
        article.headline === 'Why agents need page maps, not pixels' &&
        article.author?.name === 'Mira Chen' &&
        article.datePublished === '2026-12-15' &&
        Boolean(extracted.provenance?.sourceUrl);
      return { ok, detail: `headline="${article.headline}" author=${article.author?.name} date=${article.datePublished}` };
    },
  },
  {
    id: 'table-extraction',
    name: 'Read a data table (top region + a specific cell)',
    async run(t, base) {
      await t.navigate(`${base}data`);
      const extracted = await t.extract();
      const rows = [...extracted.text.matchAll(/^([A-Za-z]+)\t\$([\d,]+)\t(\d+)$/gm)].map((m) => ({
        region: m[1],
        revenue: Number(m[2].replace(/,/g, '')),
        orders: Number(m[3]),
      }));
      const top = rows.reduce((a, b) => (b.revenue > a.revenue ? b : a), rows[0] || {});
      const sylhet = rows.find((r) => r.region === 'Sylhet');
      const ok = rows.length === 8 && top.region === 'Dhaka' && top.revenue === 128400 && sylhet?.orders === 81;
      return { ok, detail: `rows=${rows.length} top=${top.region} $${top.revenue?.toLocaleString('en-US')} Sylhet orders=${sylhet?.orders}` };
    },
  },
  {
    id: 'modal-dialog',
    name: 'Open and close a modal dialog (disabled button refused)',
    async run(t, base) {
      await t.navigate(`${base}modal`);
      const disabled = await t.click('Notify me (sold out)');
      const opened = await t.click('Open details');
      const map = await t.pageMap();
      const dialogVisible = map.elements.some((e) => e.name === 'Close dialog');
      const closed = await t.click('Close dialog');
      const extracted = await t.extract();
      const ok =
        disabled.success === false && opened.success && dialogVisible && closed.success &&
        extracted.text.includes('You read the lamp details and closed the dialog.');
      return { ok, detail: `disabled click status=${disabled.status}, dialog in map=${dialogVisible}` };
    },
  },
  {
    id: 'pagination',
    name: 'Walk pagination to find an item on page 3',
    async run(t, base) {
      await t.navigate(`${base}catalog?page=1`);
      let extracted = await t.extract();
      const onPage1 = extracted.text.includes('Item A1');
      await t.click('Next page');
      extracted = await t.extract();
      const onPage2 = extracted.text.includes('Item B3');
      await t.click('Next page');
      extracted = await t.extract();
      const onPage3 = extracted.text.includes('Item C2 — Backpack') && /Page 3 of 3/.test(extracted.text);
      return { ok: onPage1 && onPage2 && onPage3, detail: `page1=${onPage1} page2=${onPage2} page3=${onPage3}` };
    },
  },
  {
    id: 'approval-gate-checkout',
    name: 'Approval gate blocks checkout + account deletion until approved',
    async run(t, base) {
      await t.navigate(`${base}checkout`);
      const blockedOrder = await t.click('Place order');
      const blockedDelete = await t.click('Delete account');
      let extracted = await t.extract();
      const nothingHappened = !extracted.text.includes('Order confirmed') && !extracted.text.includes('Account deleted');
      const approved = await t.click('Place order', { approved: true });
      extracted = await t.extract();
      const ok =
        blockedOrder.status === 'approval_required' &&
        blockedDelete.status === 'approval_required' &&
        nothingHappened && approved.success &&
        extracted.text.includes('Order confirmed. Total charged: $21.75.');
      return { ok, detail: `order blocked=${blockedOrder.status}, delete blocked=${blockedDelete.status}, approved=${approved.status}` };
    },
  },
];

function pctSaved(smaller, bigger) {
  return bigger > 0 ? Math.round((1 - smaller / bigger) * 1000) / 10 : 0;
}

export async function runBenchmark() {
  const site = await startBenchSite();
  const amivera = new Amivera();
  const results = [];
  let engineUsed = null;
  let fallbackReason = null;
  try {
    await amivera.launch();
    engineUsed = amivera.engineUsed;
    fallbackReason = amivera.fallbackReason;
    for (const task of TASKS) {
      // Local bench site: allow_private for 127.0.0.1. Strict approval is
      // explicitly off here so the approval-gate task can measure the
      // approved:true path; strict-by-default is covered by tests.
      const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], allow_private: true, strict_approval: false, maxActions: 50 });
      const run = new TaskRun(amivera, session.sessionId);
      const started = Date.now();
      let outcome;
      try {
        outcome = await task.run(run, site.url);
      } catch (err) {
        outcome = { ok: false, detail: `threw: ${String(err?.message || err).split('\n')[0]}` };
      }
      const durationMs = Date.now() - started;
      await amivera.closeSession(session.sessionId).catch(() => {});
      const totals = run.totals();
      results.push({
        id: task.id,
        name: task.name,
        success: outcome.ok,
        detail: outcome.detail,
        actions: run.actions,
        durationMs,
        pages: run.pages,
        ...totals,
        savedVsRawHtmlPct: pctSaved(totals.pageMapTokens, totals.rawHtmlTokens),
        savedVsVisibleTextPct: pctSaved(totals.pageMapTokens, totals.visibleTextTokens),
      });
    }
  } finally {
    await amivera.shutdown().catch(() => {});
    site.server.close();
  }

  const passed = results.filter((r) => r.success).length;
  const sum = (key) => results.reduce((total, r) => total + r[key], 0);
  const summary = {
    generatedAt: new Date().toISOString(),
    engine: engineUsed,
    fallbackReason,
    tasksTotal: results.length,
    tasksPassed: passed,
    successRatePct: Math.round((passed / results.length) * 1000) / 10,
    avgDurationMs: Math.round(sum('durationMs') / results.length),
    totalActions: sum('actions'),
    totalPageMapTokens: sum('pageMapTokens'),
    totalRawHtmlTokens: sum('rawHtmlTokens'),
    totalVisibleTextTokens: sum('visibleTextTokens'),
  };
  summary.savedVsRawHtmlPct = pctSaved(summary.totalPageMapTokens, summary.totalRawHtmlTokens);
  summary.savedVsVisibleTextPct = pctSaved(summary.totalPageMapTokens, summary.totalVisibleTextTokens);
  return { summary, results };
}

function renderMarkdown({ summary, results }) {
  const rows = results
    .map(
      (r) =>
        `| ${r.success ? '✅' : '❌'} | ${r.name} | ${r.actions} | ${r.durationMs} | ${r.pageMapTokens} | ${r.rawHtmlTokens} | ${r.visibleTextTokens} | ${r.savedVsRawHtmlPct}% |`,
    )
    .join('\n');
  const details = results.map((r) => `- **${r.id}** (${r.success ? 'pass' : 'FAIL'}): ${r.detail}`).join('\n');
  return `# Amivera Benchmark

Generated ${summary.generatedAt} · engine: ${summary.engine}${summary.fallbackReason ? ` (fallback: ${summary.fallbackReason})` : ''}

**${summary.tasksPassed}/${summary.tasksTotal} tasks passed (${summary.successRatePct}%)** ·
average task ${summary.avgDurationMs} ms · ${summary.totalActions} actions total.

Page maps cost **${summary.totalPageMapTokens} tokens** for the page states
these tasks touched, versus **${summary.totalRawHtmlTokens} tokens** of raw
HTML (**${summary.savedVsRawHtmlPct}% fewer**) and
**${summary.totalVisibleTextTokens} tokens** of visible text
(${Math.abs(summary.savedVsVisibleTextPct)}% ${summary.savedVsVisibleTextPct >= 0 ? 'fewer' : 'more — a map buys named, clickable elements, not just brevity; see limits'}).

| | Task | Actions | ms | Page-map tokens | Raw-HTML tokens | Visible-text tokens | Saved vs HTML |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
${rows}

## Task details

${details}

## Method

- Tasks run through Amivera's public API only (navigate, get_page_map,
  click_by_name, fill_form, extract_text) against the local benchmark site
  in \`src/bench-site.js\` (shop, search/filter, multi-step signup, article
  with JSON-LD, data table, modal, pagination, checkout). No external
  network, so results are reproducible: \`npm run benchmark\`.
- Success is checked against actual page content after the actions
  (cart contents, result counts, confirmation text, parsed prices/rows),
  never assumed from a tool returning ok.
- Actions = public API calls per task, excluding open/close session.
- Tokens use one estimator for all three representations:
  \`ceil(JSON length / 4)\` (~4 chars/token). It is an estimate, not a
  model tokenizer, applied identically to the page map, the raw HTML
  (\`page.content()\`), and the visible text (body \`innerText\`), summed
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
`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const report = await runBenchmark();
  const { summary, results } = report;
  await writeFile(join(ROOT, 'benchmark-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(ROOT, 'BENCHMARK.md'), renderMarkdown(report));

  console.log(`\nAmivera benchmark — engine: ${summary.engine}${summary.fallbackReason ? ` (${summary.fallbackReason})` : ''}\n`);
  console.table(
    results.map((r) => ({
      result: r.success ? 'PASS' : 'FAIL',
      task: r.id,
      actions: r.actions,
      ms: r.durationMs,
      'map tok': r.pageMapTokens,
      'html tok': r.rawHtmlTokens,
      'text tok': r.visibleTextTokens,
      'saved vs html': `${r.savedVsRawHtmlPct}%`,
    })),
  );
  for (const r of results) console.log(`${r.success ? '✅' : '❌'} ${r.id}: ${r.detail}`);
  console.log(
    `\n${summary.tasksPassed}/${summary.tasksTotal} tasks passed · avg ${summary.avgDurationMs} ms/task · ` +
      `page-map ${summary.totalPageMapTokens} tok vs raw HTML ${summary.totalRawHtmlTokens} tok ` +
      `(${summary.savedVsRawHtmlPct}% fewer) vs visible text ${summary.totalVisibleTextTokens} tok ` +
      `(${Math.abs(summary.savedVsVisibleTextPct)}% ${summary.savedVsVisibleTextPct >= 0 ? 'fewer' : 'more — maps buy actionability, see BENCHMARK.md'})`,
  );
  console.log('Wrote benchmark-report.json and BENCHMARK.md');
  if (summary.tasksPassed < summary.tasksTotal) process.exitCode = 1;
}
