#!/usr/bin/env node
/**
 * Amivera live benchmark — real public websites, read-only tasks only.
 *
 * No logins, no form submissions to real services, no purchases. Tasks
 * navigate, read page maps, follow ordinary links, and extract text.
 *
 * Network honesty: some environments (including the VM this was first
 * run in) intercept HTTPS with a certificate Firefox rejects
 * (SEC_ERROR_UNKNOWN_ISSUER). Each task tries HTTPS first and falls back
 * to HTTP where the site allows it, recording the scheme actually used.
 * Sites that redirect HTTP→HTTPS are then unreachable there; they are
 * listed as attempted-and-failed with the reason, never faked. On a
 * normal home connection HTTPS should work and more sites will load.
 *
 * Token method: identical to src/benchmark.js — estimateTokens()
 * (ceil(JSON length / 4)) applied to page map, raw HTML, visible text.
 *
 * Run: npm run benchmark:live
 * (writes live-benchmark-report.json and LIVE-BENCHMARK.md)
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Amivera } from './amivera.js';
import { estimateTokens } from './page-map.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

class TaskRun {
  constructor(amivera, sessionId) {
    this.amivera = amivera;
    this.sessionId = sessionId;
    this.actions = 0;
    this.pages = [];
    this.seenStates = new Set();
    this.schemes = [];
  }

  /** Try HTTPS, fall back to HTTP, record what actually loaded. */
  async navigate(hostPath) {
    this.actions += 1;
    let result = await this.amivera.navigate(this.sessionId, `https://${hostPath}`);
    if (result.success) {
      this.schemes.push({ site: hostPath, scheme: 'https' });
    } else {
      const httpsError = result.error || result.status;
      result = await this.amivera.navigate(this.sessionId, `http://${hostPath}`);
      this.schemes.push({
        site: hostPath,
        scheme: result.success ? 'http (https failed)' : 'unreachable',
        httpsError,
        ...(result.success ? {} : { httpError: result.error || result.status }),
      });
    }
    if (result.success) await this.measure();
    return result;
  }

  async pageMap() {
    this.actions += 1;
    return this.amivera.getPageMap(this.sessionId);
  }

  async click(name, options) {
    this.actions += 1;
    const result = await this.amivera.clickByName(this.sessionId, name, options);
    if (result.success) await this.measure();
    return result;
  }

  async extract(options) {
    this.actions += 1;
    return this.amivera.extractText(this.sessionId, options);
  }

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
      totalFound: map.totalFound,
      truncated: map.truncated,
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

const TASKS = [
  {
    id: 'example-read',
    site: 'example.com',
    name: 'Read example.com and find its link',
    async run(t) {
      const nav = await t.navigate('example.com/');
      if (!nav.success) return { ok: false, detail: `unreachable: ${nav.error}` };
      const map = await t.pageMap();
      const extracted = await t.extract();
      const ok =
        /documentation examples/i.test(extracted.text) &&
        map.elements.some((e) => e.role === 'link' && /more information|learn more/i.test(e.name));
      return { ok, detail: `title="${nav.title}", map elements=${map.elements.length}` };
    },
  },
  {
    id: 'books-cheapest',
    site: 'books.toscrape.com',
    name: 'Find the cheapest book on the books.toscrape.com home page',
    async run(t) {
      const nav = await t.navigate('books.toscrape.com/');
      if (!nav.success) return { ok: false, detail: `unreachable: ${nav.error}` };
      const map = await t.pageMap();
      const extracted = await t.extract({ maxChars: 30000 });
      const prices = [...extracted.text.matchAll(/£([\d.]+)/g)].map((m) => Number(m[1]));
      const cheapest = prices.length ? Math.min(...prices) : null;
      const ok = prices.length >= 20 && cheapest > 0 && cheapest < 20;
      return {
        ok,
        detail: `${prices.length} prices found, cheapest=£${cheapest?.toFixed(2)}, map elements=${map.elements.length}/${map.totalFound}`,
      };
    },
  },
  {
    id: 'books-category',
    site: 'books.toscrape.com',
    name: 'Navigate books.toscrape.com to the Mystery category by link name',
    async run(t) {
      const nav = await t.navigate('books.toscrape.com/');
      if (!nav.success) return { ok: false, detail: `unreachable: ${nav.error}` };
      const clicked = await t.click('link:mystery');
      const extracted = await t.extract({ maxChars: 20000 });
      const ok = clicked.success && /Mystery/.test(extracted.text) && /£[\d.]+/.test(extracted.text);
      return { ok, detail: `clicked=${clicked.status}, landed title="${clicked.receipt?.after?.title}"` };
    },
  },
  {
    id: 'quotes-extract',
    site: 'quotes.toscrape.com',
    name: 'Extract quotes and authors from quotes.toscrape.com',
    async run(t) {
      const nav = await t.navigate('quotes.toscrape.com/');
      if (!nav.success) return { ok: false, detail: `unreachable: ${nav.error}` };
      const extracted = await t.extract({ maxChars: 20000 });
      const quoteCount = (extracted.text.match(/by [A-Z]/g) || []).length;
      const ok = quoteCount >= 10 && extracted.text.includes('Albert Einstein');
      return { ok, detail: `${quoteCount} attributed quotes on page 1, Einstein present=${extracted.text.includes('Albert Einstein')}` };
    },
  },
  {
    id: 'quotes-pagination',
    site: 'quotes.toscrape.com',
    name: 'Follow quotes.toscrape.com pagination to page 2',
    async run(t) {
      const nav = await t.navigate('quotes.toscrape.com/');
      if (!nav.success) return { ok: false, detail: `unreachable: ${nav.error}` };
      const page1 = await t.extract({ maxChars: 20000 });
      const clicked = await t.click('Next');
      const page2 = await t.extract({ maxChars: 20000 });
      const ok =
        clicked.success &&
        page2.text !== page1.text &&
        (page2.text.match(/by [A-Z]/g) || []).length >= 10;
      return { ok, detail: `next click=${clicked.status}, page2 differs=${page2.text !== page1.text}` };
    },
  },
  {
    id: 'cern-first-website',
    site: 'info.cern.ch',
    name: 'Open the first website from info.cern.ch by link name',
    async run(t) {
      const nav = await t.navigate('info.cern.ch/');
      if (!nav.success) return { ok: false, detail: `unreachable: ${nav.error}` };
      const clicked = await t.click('link:browse-the-first-website');
      const extracted = await t.extract({ maxChars: 20000 });
      const ok = clicked.success && /World Wide Web|hypertext/i.test(extracted.text);
      return { ok, detail: `clicked=${clicked.status}, landed="${clicked.receipt?.after?.title}"` };
    },
  },
];

// Attempted for reachability only; recorded honestly either way.
const ATTEMPTED_SITES = [
  'en.wikipedia.org/wiki/Web_browser',
  'news.ycombinator.com/',
  'developer.mozilla.org/en-US/docs/Web/HTML',
];

function pctSaved(smaller, bigger) {
  return bigger > 0 ? Math.round((1 - smaller / bigger) * 1000) / 10 : 0;
}

export async function runLiveBenchmark() {
  const amivera = new Amivera();
  const results = [];
  const attempts = [];
  let engineUsed = null;
  let fallbackReason = null;
  try {
    await amivera.launch();
    engineUsed = amivera.engineUsed;
    fallbackReason = amivera.fallbackReason;
    for (const task of TASKS) {
      const session = await amivera.openSession({ maxActions: 30 });
      const run = new TaskRun(amivera, session.sessionId);
      const started = Date.now();
      let outcome;
      try {
        outcome = await task.run(run);
      } catch (err) {
        outcome = { ok: false, detail: `threw: ${String(err?.message || err).split('\n')[0]}` };
      }
      const durationMs = Date.now() - started;
      await amivera.closeSession(session.sessionId).catch(() => {});
      const totals = run.totals();
      results.push({
        id: task.id,
        site: task.site,
        name: task.name,
        success: outcome.ok,
        detail: outcome.detail,
        actions: run.actions,
        durationMs,
        schemes: run.schemes,
        pages: run.pages,
        ...totals,
        savedVsRawHtmlPct: pctSaved(totals.pageMapTokens, totals.rawHtmlTokens),
      });
    }
    for (const hostPath of ATTEMPTED_SITES) {
      const session = await amivera.openSession({ maxActions: 5 });
      const run = new TaskRun(amivera, session.sessionId);
      const nav = await run.navigate(hostPath);
      attempts.push({
        site: hostPath,
        reachable: nav.success,
        title: nav.title || null,
        scheme: run.schemes[0],
      });
      await amivera.closeSession(session.sessionId).catch(() => {});
    }
  } finally {
    await amivera.shutdown().catch(() => {});
  }

  const passed = results.filter((r) => r.success).length;
  const sum = (key) => results.reduce((total, r) => total + r[key], 0);
  const summary = {
    generatedAt: new Date().toISOString(),
    engine: engineUsed,
    fallbackReason,
    tasksTotal: results.length,
    tasksPassed: passed,
    distinctSites: [...new Set(results.map((r) => r.site))].length,
    successRatePct: Math.round((passed / results.length) * 1000) / 10,
    avgDurationMs: Math.round(sum('durationMs') / results.length),
    totalActions: sum('actions'),
    totalPageMapTokens: sum('pageMapTokens'),
    totalRawHtmlTokens: sum('rawHtmlTokens'),
    totalVisibleTextTokens: sum('visibleTextTokens'),
  };
  summary.savedVsRawHtmlPct = pctSaved(summary.totalPageMapTokens, summary.totalRawHtmlTokens);
  summary.savedVsVisibleTextPct = pctSaved(summary.totalPageMapTokens, summary.totalVisibleTextTokens);
  return { summary, results, attempts };
}

function renderMarkdown({ summary, results, attempts }) {
  const rows = results
    .map(
      (r) =>
        `| ${r.success ? '✅' : '❌'} | ${r.name} | ${r.schemes[0]?.scheme || ''} | ${r.actions} | ${r.durationMs} | ${r.pageMapTokens} | ${r.rawHtmlTokens} | ${r.visibleTextTokens} | ${r.savedVsRawHtmlPct}% |`,
    )
    .join('\n');
  const details = results.map((r) => `- **${r.id}** (${r.success ? 'pass' : 'FAIL'}): ${r.detail}`).join('\n');
  const attemptLines = attempts
    .map(
      (a) =>
        `- ${a.site}: ${a.reachable ? `reachable (${a.scheme.scheme}), title "${a.title}"` : `**unreachable from this network** — https: ${a.scheme.httpsError || 'failed'}; http: ${a.scheme.httpError || 'failed'}`}`,
    )
    .join('\n');
  return `# Amivera Live Benchmark — real websites

Generated ${summary.generatedAt} · engine: ${summary.engine}${summary.fallbackReason ? ` (fallback: ${summary.fallbackReason})` : ''}

**${summary.tasksPassed}/${summary.tasksTotal} read-only tasks passed (${summary.successRatePct}%)**
across ${summary.distinctSites} real sites · average task ${summary.avgDurationMs} ms ·
${summary.totalActions} actions total.

Page maps cost **${summary.totalPageMapTokens} tokens** for the page states
these tasks touched, versus **${summary.totalRawHtmlTokens} tokens** of raw
HTML (**${summary.savedVsRawHtmlPct}% fewer**) and
**${summary.totalVisibleTextTokens} tokens** of visible text
(${Math.abs(summary.savedVsVisibleTextPct)}% ${summary.savedVsVisibleTextPct >= 0 ? 'fewer' : 'more — a map buys named, clickable elements, not just brevity'}).

| | Task | Scheme | Actions | ms | Page-map tokens | Raw-HTML tokens | Visible-text tokens | Saved vs HTML |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
${rows}

## Task details

${details}

## Also attempted (reachability check)

${attemptLines}

## Method and honest limits

- Real public websites, **read-only**: navigate, page map, follow
  ordinary links, extract. No logins, no submissions, no purchases.
  books.toscrape.com and quotes.toscrape.com are public scraping-practice
  sites; example.com and info.cern.ch are public reference pages.
- Success is checked against real page content (prices parsed, quotes
  counted, landed titles), never assumed.
- Tokens: same estimator as the local benchmark, \`ceil(JSON length / 4)\`,
  applied identically to page map, raw HTML, and visible text, summed
  over each distinct page state touched.
- **Network caveat:** the environment this was first run in intercepts
  HTTPS with a certificate Firefox rejects (\`SEC_ERROR_UNKNOWN_ISSUER\`),
  so tasks fell back to HTTP where the site allows it, and sites that
  redirect HTTP→HTTPS (Wikipedia, Hacker News, MDN above) were
  unreachable there. That is an environment limit, not an Amivera
  result; on a normal connection re-run \`npm run benchmark:live\` and
  HTTPS should be used. The scheme column records what actually loaded.
- Live sites change; numbers are a dated snapshot, not a guarantee.
  Durations include real network time.
- This still is **not a competitor comparison** — same tasks through
  existing agent-browser tools is the next validation step.
`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const report = await runLiveBenchmark();
  const { summary, results, attempts } = report;
  await writeFile(join(ROOT, 'live-benchmark-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(ROOT, 'LIVE-BENCHMARK.md'), renderMarkdown(report));

  console.log(`\nAmivera live benchmark — engine: ${summary.engine}${summary.fallbackReason ? ` (${summary.fallbackReason})` : ''}\n`);
  console.table(
    results.map((r) => ({
      result: r.success ? 'PASS' : 'FAIL',
      task: r.id,
      scheme: r.schemes[0]?.scheme,
      actions: r.actions,
      ms: r.durationMs,
      'map tok': r.pageMapTokens,
      'html tok': r.rawHtmlTokens,
      'text tok': r.visibleTextTokens,
      'saved vs html': `${r.savedVsRawHtmlPct}%`,
    })),
  );
  for (const r of results) console.log(`${r.success ? '✅' : '❌'} ${r.id}: ${r.detail}`);
  for (const a of attempts) {
    console.log(`${a.reachable ? '🌐' : '🚫'} attempted ${a.site}: ${a.reachable ? `reachable via ${a.scheme.scheme}` : 'unreachable from this network (see LIVE-BENCHMARK.md)'}`);
  }
  console.log(
    `\n${summary.tasksPassed}/${summary.tasksTotal} tasks passed across ${summary.distinctSites} sites · avg ${summary.avgDurationMs} ms/task · ` +
      `page-map ${summary.totalPageMapTokens} tok vs raw HTML ${summary.totalRawHtmlTokens} tok (${summary.savedVsRawHtmlPct}% fewer) ` +
      `vs visible text ${summary.totalVisibleTextTokens} tok`,
  );
  console.log('Wrote live-benchmark-report.json and LIVE-BENCHMARK.md');
  if (summary.tasksPassed < summary.tasksTotal) process.exitCode = 1;
}
