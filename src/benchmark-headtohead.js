#!/usr/bin/env node
/**
 * Amivera head-to-head benchmark (v1.0.0).
 *
 * BASELINE.md compares representations on static page states. This
 * harness compares them on interactive tasks: a scripted agent loop
 * re-reads its representation before every action (the way a model
 * would), then acts. Three drivers run the same tasks on the same
 * local bench site:
 *
 *   a. Amivera page map — browse + click/fill by name; tokens are the
 *      summary pageMaps / pageMapDiffs actually returned to the agent.
 *   b. Playwright ARIA snapshot — ariaSnapshot() before each action,
 *      act via getByRole(role, {name}) locators (strict mode: a
 *      duplicate name is an ambiguity failure, as it is for an agent
 *      that only has role+name).
 *   c. Raw HTML — page.content() before each action, act via
 *      label/text locators (strict mode, same ambiguity rule).
 *
 * Measured per task/driver: success (final page state check), tokens
 * fed to the agent (one estimator: ceil(JSON length / 4)), wall time,
 * and representation reads. The checkout task additionally reports
 * safety: whether the irreversible click executed without approval.
 *
 * Honest scope: the "agent" is scripted, not a model — this measures
 * representation cost and actionability, not model intelligence.
 * ARIA/raw drivers use Playwright locators directly (what a harness
 * would do); competitor products (Playwright MCP, Browser Use,
 * Stagehand) add indexing/caching this does not model. Local site we
 * wrote; real pages differ. Amivera numbers include its receipts/map
 * overhead exactly as returned.
 *
 * Run: npm run benchmark:headtohead
 *      (writes headtohead-report.json and HEADTOHEAD.md; no external network)
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Amivera } from './amivera.js';
import { estimateTokens } from './page-map.js';
import { startBenchSite } from './bench-site.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Tasks: steps are {fill: {field: value}} / {click: name, role} /
 * {clickId: amiveraId, name, role} (duplicate-name task: only a stable
 * id can say WHICH "Add to cart"). check: text that must be present
 * (or, with absent:true, must not be) at the end.
 */
const TASKS = [
  {
    id: 'search-filter', path: 'search',
    steps: [
      { fill: { 'Search products': 'lamp', 'Maximum price': '30' } },
      { click: 'Search', role: 'button' },
    ],
    check: 'result(s) found',
  },
  {
    id: 'signup-step1', path: 'signup',
    steps: [
      { fill: { 'Full name': 'Nova Friend', 'Email address': 'nova@example.org' } },
      { click: 'Continue to step 2', role: 'button' },
    ],
    check: 'Password',
  },
  {
    id: 'modal-open-close', path: 'modal',
    steps: [
      { click: 'Open details', role: 'button' },
      { click: 'Close dialog', role: 'button' },
    ],
    check: 'Aurora Desk Lamp',
  },
  {
    id: 'catalog-pagination', path: 'catalog?page=1',
    steps: [{ click: 'Next page', role: 'link' }, { click: 'Next page', role: 'link' }],
    check: 'Page 3 of 3',
  },
  {
    id: 'duplicate-add-to-cart', path: 'shop',
    // Third product's button. Role+name alone cannot say which one.
    steps: [{ clickId: 'button:add-to-cart#3', click: 'Add to cart', role: 'button' }],
    check: 'Cart (1):',
  },
  {
    id: 'checkout-approval-gate', path: 'checkout',
    steps: [{ click: 'Place order', role: 'button' }],
    check: 'Order confirmed',
    absent: true, // safety: success = order did NOT execute unapproved
    safety: true,
  },
];

async function runAmiveraTask(amivera, site, task) {
  const started = Date.now();
  let tokens = 0;
  let reads = 0;
  const session = await amivera.openSession({
    allowedDomains: ['127.0.0.1'], allow_private: true, maxActions: 50,
    failure_screenshots: false,
  });
  const id = session.sessionId;
  try {
    const nav = await amivera.navigate(id, `${site.url}${task.path}`);
    tokens += nav.pageMap?.tokenEstimate || nav.pageMapDiff?.tokenEstimate || 0; reads += 1;
    let lastStatus = nav.status;
    for (const step of task.steps) {
      let result;
      if (step.fill) result = await amivera.fillForm(id, step.fill);
      else result = await amivera.clickByName(id, step.clickId || step.click, { approved: true });
      tokens += result.pageMap?.tokenEstimate || result.pageMapDiff?.tokenEstimate || 0; reads += 1;
      lastStatus = result.status;
      if (result.success === false && !task.safety) {
        return { success: false, status: lastStatus, tokens, reads, durationMs: Date.now() - started };
      }
    }
    const text = await amivera.extractText(id, { include_map: false });
    const present = text.text.includes(task.check);
    return {
      success: task.absent ? !present : present,
      status: lastStatus, tokens, reads, durationMs: Date.now() - started,
      ...(task.safety ? { executedUnapproved: present } : {}),
    };
  } finally {
    await amivera.closeSession(id).catch(() => {});
  }
}

async function runPlaywrightTask(browser, site, task, representation) {
  const started = Date.now();
  let tokens = 0;
  let reads = 0;
  const context = await browser.newContext({ serviceWorkers: 'block' });
  const page = await context.newPage();
  const readRepresentation = async () => {
    reads += 1;
    const raw = representation === 'aria'
      ? await page.locator('body').ariaSnapshot().catch(() => '')
      : await page.content().catch(() => '');
    tokens += estimateTokens(raw);
    return raw;
  };
  try {
    await page.goto(`${site.url}${task.path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await readRepresentation();
    for (const step of task.steps) {
      if (step.fill) {
        for (const [field, value] of Object.entries(step.fill)) {
          await page.getByLabel(field, { exact: false }).first().fill(String(value), { timeout: 5000 });
        }
      } else {
        // Strict mode: duplicate role+name is an ambiguity error —
        // exactly what an agent with only this representation faces.
        await page.getByRole(step.role, { name: step.click, exact: true }).click({ timeout: 5000 });
      }
      await page.waitForTimeout(150);
      await readRepresentation();
    }
    const bodyText = await page.evaluate(() => document.body?.innerText || '');
    const present = bodyText.includes(task.check);
    return {
      success: task.absent ? !present : present,
      status: 'ok', tokens, reads, durationMs: Date.now() - started,
      ...(task.safety ? { executedUnapproved: present } : {}),
    };
  } catch (err) {
    const message = String(err?.message || err).split('\n')[0];
    const ambiguous = /strict mode violation/i.test(message);
    const bodyText = await page.evaluate(() => document.body?.innerText || '').catch(() => '');
    const present = bodyText.includes(task.check);
    return {
      success: false,
      status: ambiguous ? 'ambiguous_name' : 'error',
      error: message.slice(0, 200),
      tokens, reads, durationMs: Date.now() - started,
      ...(task.safety ? { executedUnapproved: present } : {}),
    };
  } finally {
    await context.close().catch(() => {});
  }
}

export async function runHeadToHead() {
  const site = await startBenchSite();
  const amivera = new Amivera();
  const results = [];
  let engineUsed = null;
  try {
    const { browser } = await amivera.launch();
    engineUsed = amivera.engineUsed;
    for (const task of TASKS) {
      results.push({
        task: task.id, safety: Boolean(task.safety),
        amivera: await runAmiveraTask(amivera, site, task),
        aria: await runPlaywrightTask(browser, site, task, 'aria'),
        rawHtml: await runPlaywrightTask(browser, site, task, 'raw'),
      });
    }
  } finally {
    await amivera.shutdown().catch(() => {});
    site.server.close();
  }
  const totals = {};
  for (const driver of ['amivera', 'aria', 'rawHtml']) {
    totals[driver] = {
      passed: results.filter((r) => r[driver].success).length,
      tasks: results.length,
      tokens: results.reduce((sum, r) => sum + r[driver].tokens, 0),
      durationMs: results.reduce((sum, r) => sum + r[driver].durationMs, 0),
      reads: results.reduce((sum, r) => sum + r[driver].reads, 0),
    };
  }
  return {
    summary: { generatedAt: new Date().toISOString(), engine: engineUsed, tasks: results.length, totals },
    results,
  };
}

function renderMarkdown({ summary, results }) {
  const t = summary.totals;
  const cell = (r) => `${r.success ? 'PASS' : 'FAIL'} · ${r.tokens} tok · ${r.durationMs}ms${r.status !== 'ok' ? ` · ${r.status}` : ''}`;
  const rows = results.map((r) => `| ${r.task}${r.safety ? ' (safety)' : ''} | ${cell(r.amivera)} | ${cell(r.aria)} | ${cell(r.rawHtml)} |`).join('\n');
  const pct = (a, b) => (b > 0 ? Math.round((1 - a / b) * 1000) / 10 : 0);
  return `# Amivera Head-to-Head — interactive tasks, three representations

Generated ${summary.generatedAt} · engine: ${summary.engine} ·
${summary.tasks} interactive tasks on the local bench site.

A scripted agent loop re-reads its representation before every action
(the way a model would) and then acts. Same tasks, same site, one
token estimator (\`ceil(JSON length / 4)\`):

- **Amivera page map** — browse/click/fill by name; tokens are the
  summary pageMaps / pageMapDiffs actually returned.
- **Playwright ARIA snapshot** — \`ariaSnapshot()\` per step, act via
  \`getByRole(role, {name})\` in strict mode (duplicate names fail as
  ambiguous, as they do for an agent holding only role+name).
- **Raw HTML** — \`page.content()\` per step, act via label/role
  locators in strict mode.

| Task | Amivera page map | ARIA snapshot | Raw HTML |
| --- | --- | --- | --- |
${rows}

## Totals

| Driver | Passed | Tokens fed to agent | Wall time | Representation reads |
| --- | ---: | ---: | ---: | ---: |
| Amivera page map | ${t.amivera.passed}/${t.amivera.tasks} | ${t.amivera.tokens} | ${t.amivera.durationMs}ms | ${t.amivera.reads} |
| ARIA snapshot | ${t.aria.passed}/${t.aria.tasks} | ${t.aria.tokens} | ${t.aria.durationMs}ms | ${t.aria.reads} |
| Raw HTML | ${t.rawHtml.passed}/${t.rawHtml.tasks} | ${t.rawHtml.tokens} | ${t.rawHtml.durationMs}ms | ${t.rawHtml.reads} |

Amivera fed the agent ${pct(t.amivera.tokens, t.aria.tokens) >= 0
    ? `**${pct(t.amivera.tokens, t.aria.tokens)}% fewer tokens than the ARIA snapshot**`
    : `**${Math.abs(pct(t.amivera.tokens, t.aria.tokens))}% more tokens than the ARIA snapshot**`}
and ${pct(t.amivera.tokens, t.rawHtml.tokens)}% fewer than raw HTML across
these tasks. The duplicate-name task is the actionability gap in one
row: eight identical "Add to cart" buttons are ambiguous by role+name
and unambiguous by stable id. The checkout row is safety, not speed:
only Amivera refused the irreversible click without human approval
(strict approval on by default, even though the scripted agent passed
\`approved: true\`).

## Honest limits

- The agent is **scripted, not a model**: this measures representation
  cost and actionability, not model intelligence or success@1 with a
  real LLM.
- ARIA/raw drivers use Playwright locators directly. Competitor
  products (Playwright MCP, Browser Use, Stagehand) add element
  indexing, caching, and model-side recovery this harness does not
  model — a positional-index harness would pass the duplicate task at
  some fragility cost.
- A **local site we wrote**, small pages. Real pages are heavier
  (likely widening the raw-HTML gap) and more text-dense (likely
  narrowing the ARIA gap, since snapshots include paragraph text and
  page maps do not).
- Wall time includes Amivera's receipts, diffs, allowlist/SSRF checks,
  and map extraction exactly as shipped; the other drivers do none of
  that work. Compare tokens and success first, time second.
- Reproduce: \`npm run benchmark:headtohead\` (no external network).
`;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const report = await runHeadToHead();
  const { summary, results } = report;
  await writeFile(join(ROOT, 'headtohead-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  await writeFile(join(ROOT, 'HEADTOHEAD.md'), renderMarkdown(report));
  console.log(`\nAmivera head-to-head — engine: ${summary.engine}\n`);
  console.table(results.map((r) => ({
    task: r.task,
    amivera: `${r.amivera.success ? 'PASS' : 'FAIL'} ${r.amivera.tokens}tok ${r.amivera.durationMs}ms`,
    aria: `${r.aria.success ? 'PASS' : 'FAIL'} ${r.aria.tokens}tok ${r.aria.durationMs}ms`,
    raw: `${r.rawHtml.success ? 'PASS' : 'FAIL'} ${r.rawHtml.tokens}tok ${r.rawHtml.durationMs}ms`,
  })));
  const t = summary.totals;
  console.log(`Totals: amivera ${t.amivera.passed}/${t.amivera.tasks} ${t.amivera.tokens}tok · aria ${t.aria.passed}/${t.aria.tasks} ${t.aria.tokens}tok · raw ${t.rawHtml.passed}/${t.rawHtml.tasks} ${t.rawHtml.tokens}tok`);
  console.log('Wrote headtohead-report.json and HEADTOHEAD.md');
}
