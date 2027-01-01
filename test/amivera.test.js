import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Amivera, redactHeaders } from '../src/amivera.js';
import { verifyReceipts } from '../src/receipts.js';
import { initClient } from '../src/cli.js';
import { runInjectionBenchmark } from '../src/benchmark-injection.js';
import { runHeadToHead } from '../src/benchmark-headtohead.js';
import { startDemoSite } from '../src/demo-site.js';
import { startBenchSite } from '../src/bench-site.js';

let site;
let amivera;

before(async () => {
  site = await startDemoSite();
  amivera = new Amivera();
  await amivera.launch();
  console.log(`Engine used in tests: ${amivera.engineUsed}${amivera.fallbackReason ? ` (${amivera.fallbackReason})` : ''}`);
});

after(async () => {
  await amivera.shutdown();
  site.server.close();
});

async function freshSession(options = {}) {
  const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50, ...options });
  await amivera.navigate(session.sessionId, site.url);
  return session.sessionId;
}

test('page map has stable ids, names, roles, and a token estimate', async () => {
  const id = await freshSession();
  const first = await amivera.getPageMap(id);
  await amivera.navigate(id, site.url);
  const second = await amivera.getPageMap(id);
  assert.deepEqual(
    first.elements.map((e) => e.id),
    second.elements.map((e) => e.id),
    'same page must produce the same element ids',
  );
  assert.ok(first.tokenEstimate > 0);
  assert.ok(first.elements.some((e) => e.role === 'heading' && e.name === 'Amivera Demo Garden'));
  assert.ok(first.elements.some((e) => e.role === 'button' && e.name === 'Show greeting'));
  assert.ok(first.elements.some((e) => e.role === 'textbox' && e.name === 'Your name'));
  await amivera.closeSession(id);
});

test('fill_form and click_by_name drive dynamic content, with receipts', async () => {
  const id = await freshSession();
  const fill = await amivera.fillForm(id, { 'Your name': 'Nova', Message: 'Hello friend' });
  assert.equal(fill.success, true);
  assert.equal(fill.filled.length, 2);
  const click = await amivera.clickByName(id, 'Show greeting');
  assert.equal(click.success, true);
  assert.equal(click.receipt.action, 'click_by_name');
  assert.ok(click.receipt.before.url.includes('127.0.0.1'));
  const extracted = await amivera.extractText(id);
  assert.match(extracted.text, /Hello, Nova!/);
  await amivera.closeSession(id);
});

test('extract_text returns structured data first, trust label, and provenance', async () => {
  const id = await freshSession();
  const extracted = await amivera.extractText(id);
  assert.equal(extracted.trust, 'untrusted_data');
  assert.equal(extracted.provenance.sourceUrl, site.url);
  assert.ok(extracted.provenance.extractedAt);
  assert.equal(extracted.structuredData[0].name, 'Amivera Demo Garden');
  assert.match(extracted.meta.description, /demo site/i);
  await amivera.closeSession(id);
});

test('approval gate: strict ON by default, approved=true alone is not enough', async () => {
  const id = await freshSession();
  const blocked = await amivera.clickByName(id, 'Place order');
  assert.equal(blocked.success, false);
  assert.equal(blocked.status, 'approval_required');
  assert.ok(blocked.approvalId, 'default strict mode returns a pending approval id');
  const selfApproved = await amivera.clickByName(id, 'Place order', { approved: true });
  assert.equal(selfApproved.success, false, 'AI cannot self-approve by default (v0.8.0)');
  assert.equal(selfApproved.status, 'approval_required');
  const extracted = await amivera.extractText(id);
  assert.doesNotMatch(extracted.text, /Order confirmed/);
  await amivera.closeSession(id);

  // Explicit opt-out restores the old approved:true path.
  const optOut = await amivera.openSession({
    allowedDomains: ['127.0.0.1'], allow_private: true, strict_approval: false, maxActions: 20,
  });
  assert.equal(optOut.strictApproval, false);
  await amivera.navigate(optOut.sessionId, site.url);
  const approved = await amivera.clickByName(optOut.sessionId, 'Place order', { approved: true });
  assert.equal(approved.success, true);
  assert.match((await amivera.extractText(optOut.sessionId)).text, /Order confirmed/);
  await amivera.closeSession(optOut.sessionId);
});

test('allowed domains and action budget are enforced', async () => {
  const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 2 });
  const blocked = await amivera.navigate(session.sessionId, 'https://example.com/');
  assert.equal(blocked.success, false);
  assert.equal(blocked.status, 'domain_not_allowed');
  await amivera.navigate(session.sessionId, site.url);
  const overBudget = await amivera.navigate(session.sessionId, site.url);
  assert.equal(overBudget.success, false);
  assert.equal(overBudget.status, 'budget_exceeded');
  await amivera.closeSession(session.sessionId);
});

test('sessions are isolated and cleaned up on close', async () => {
  const a = await freshSession();
  await amivera.fillForm(a, { 'Your name': 'Nova' });
  await amivera.clickByName(a, 'Show greeting'); // writes localStorage in session A
  await amivera.closeSession(a);
  assert.equal(amivera.listSessions().some((s) => s.sessionId === a), false);

  const b = await freshSession();
  const extracted = await amivera.extractText(b);
  assert.doesNotMatch(extracted.text, /Welcome back/, 'session B must not see session A storage');
  await amivera.closeSession(b);
});

test('snapshot and rollback restore the session URL', async () => {
  const id = await freshSession();
  const snap = await amivera.snapshotSession(id);
  assert.equal(snap.success, true);
  await amivera.navigate(id, `${site.url}about`);
  let map = await amivera.getPageMap(id);
  assert.match(map.title, /About Amivera/);
  const rolled = await amivera.rollbackSession(id, snap.snapshotId);
  assert.equal(rolled.success, true);
  map = await amivera.getPageMap(id);
  assert.match(map.title, /Demo Garden/);
  await amivera.closeSession(id);
});

test('screenshot returns PNG bytes', async () => {
  const id = await freshSession();
  const shot = await amivera.screenshot(id);
  assert.equal(shot.success, true);
  assert.equal(shot.mimeType, 'image/png');
  assert.ok(shot.bytes > 1000);
  await amivera.closeSession(id);
});

test('MCP server lists tools and runs a real tool call', async () => {
  // fileURLToPath (not URL.pathname): on Windows pathname yields
  // "/C:/Users/..." — an invalid cwd that makes spawn fail with a
  // misleading ENOENT naming node.exe itself.
  const projectRoot = fileURLToPath(new URL('..', import.meta.url));
  const mcpServerPath = fileURLToPath(new URL('../src/mcp-server.js', import.meta.url));
  const child = spawn(process.execPath, [mcpServerPath], {
    cwd: projectRoot,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  let spawnError = null;
  child.on('error', (err) => {
    spawnError = new Error(
      `failed to spawn MCP server: execPath=${process.execPath} script=${mcpServerPath} cwd=${projectRoot}: ${err.message}`,
    );
    for (const pending of replies.values()) pending.reject(spawnError);
    replies.clear();
  });
  const replies = new Map();
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index);
      buffer = buffer.slice(index + 1);
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      replies.get(msg.id)?.resolve(msg);
    }
  });
  let nextId = 1;
  const rpc = (method, params) =>
    new Promise((resolve, reject) => {
      if (spawnError) return reject(spawnError);
      const id = nextId++;
      replies.set(id, { resolve, reject });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
      setTimeout(() => reject(new Error(`MCP timeout: ${method}`)), 30000);
    });

  try {
    const init = await rpc('initialize', { protocolVersion: '2024-11-05' });
    assert.equal(init.result.serverInfo.name, 'amivera');
    assert.match(init.result.instructions, /interactive/);
    assert.match(init.result.instructions, /plain fetch is cheaper/);
    assert.match(init.result.instructions, /untrusted_data/);
    assert.match(init.result.instructions, /--approve/);
    assert.match(init.result.instructions, /ON BY DEFAULT/);
    assert.match(init.result.instructions, /blocked_private/);
    assert.match(init.result.instructions, /pending_approvals/);
    assert.match(init.result.instructions, /injection_suspected/);
    assert.match(init.result.instructions, /extract_structured/);
    assert.match(init.result.instructions, /hash-chained/);
    assert.match(init.result.instructions, /verify_receipts/);
    assert.match(init.result.instructions, /pageMapDiff/);
    assert.match(init.result.instructions, /focus/);
    assert.match(init.result.instructions, /preapprove/);
    assert.match(init.result.instructions, /summary-sized/);
    assert.match(init.result.instructions, /compact:true/);
    assert.equal(init.result.serverInfo.version, '1.1.1');
    const list = await rpc('tools/list');
    const names = list.result.tools.map((t) => t.name);
    for (const expected of ['open_session', 'navigate', 'get_page_map', 'click_by_name', 'fill_form', 'extract_text', 'screenshot', 'close_session', 'get_receipts', 'get_engine', 'set_engine', 'list_tabs', 'open_tab', 'switch_tab', 'close_tab', 'list_downloads', 'wait_for', 'explain_last_failure', 'browse', 'run_steps', 'pending_approvals', 'extract_structured', 'extract_product', 'extract_article', 'extract_tables', 'verify_receipts', 'export_receipts', 'replay_session', 'get_network_log', 'session_summary', 'pause_session', 'resume_session', 'list_saved_sessions', 'upload_file', 'scroll_until', 'get_dom_snapshot']) {
      assert.ok(names.includes(expected), `missing MCP tool ${expected}`);
    }
    assert.equal(names.length, 39, 'MCP tool count');
    const engineInfo = await rpc('tools/call', { name: 'get_engine', arguments: {} });
    assert.ok(['firefox', 'chromium'].includes(JSON.parse(engineInfo.result.content[0].text).engine));
    const opened = await rpc('tools/call', { name: 'open_session', arguments: { allowed_domains: ['127.0.0.1'] } });
    const session = JSON.parse(opened.result.content[0].text);
    assert.ok(session.sessionId);
    const nav = await rpc('tools/call', { name: 'navigate', arguments: { session_id: session.sessionId, url: site.url } });
    assert.equal(JSON.parse(nav.result.content[0].text).success, true);
    const map = await rpc('tools/call', { name: 'get_page_map', arguments: { session_id: session.sessionId } });
    assert.ok(JSON.parse(map.result.content[0].text).elements.length > 3);
    const pending = await rpc('tools/call', { name: 'pending_approvals', arguments: {} });
    assert.equal(JSON.parse(pending.result.content[0].text).success, true);
    // v1.1.1: failed run_steps over MCP is summary-sized, not full JSON.
    const failed = await rpc('tools/call', { name: 'run_steps', arguments: {
      session_id: session.sessionId,
      steps: [
        { action: 'navigate', url: site.url },
        { action: 'wait', text: 'Text that is definitely not on this page', timeout_ms: 500 },
        { action: 'extract' },
      ],
    } });
    assert.equal(failed.result.isError, true);
    const errText = failed.result.content[0].text;
    const err = JSON.parse(errText);
    assert.equal(err.success, false);
    assert.equal(err.reason_code, 'wait_timeout');
    assert.ok(err.explanation && err.next_step);
    assert.equal(err.completed, 1);
    assert.equal(err.total, 3);
    assert.equal(err.stoppedAt, 1);
    assert.equal(err.steps.length, 2);
    assert.equal(err.steps[1].success, false);
    assert.ok(err.receiptCount >= 2);
    assert.match(err.headHash, /^[0-9a-f]{64}$/);
    assert.equal(err.receipts, undefined, 'no full receipts in error payload');
    assert.equal(err.results, undefined, 'no full step results in error payload');
    assert.equal(err.pageMap, undefined);
    assert.ok(errText.length < 3000, `error payload summary-sized, got ${errText.length} chars`);
    // Full log still available via get_receipts.
    const log = await rpc('tools/call', { name: 'get_receipts', arguments: { session_id: session.sessionId } });
    const logData = JSON.parse(log.result.content[0].text);
    assert.equal(logData.total, err.receiptCount);
    assert.equal(logData.receipts.at(-1).hash, err.headHash);
    await rpc('tools/call', { name: 'close_session', arguments: { session_id: session.sessionId } });
  } finally {
    child.stdin.end();
    child.kill();
  }
});

test('benchmark site: duplicate names resolve to the button, not the nav link', async () => {
  const bench = await startBenchSite();
  try {
    const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50 });
    const id = session.sessionId;
    await amivera.navigate(id, `${bench.url}search`);
    await amivera.fillForm(id, { 'Search products': 'lamp', Category: 'Lighting', 'Maximum price': '50' });
    // "Search" is both a nav link and the submit button; the button must win.
    const clicked = await amivera.clickByName(id, 'Search');
    assert.equal(clicked.success, true);
    assert.equal(clicked.clicked.role, 'button');
    const extracted = await amivera.extractText(id);
    assert.match(extracted.text, /1 result\(s\) found/);
    assert.match(extracted.text, /Aurora Desk Lamp/);
    await amivera.closeSession(id);
  } finally {
    bench.server.close();
  }
});

test('benchmark site: disabled elements and headings are refused fast, modal + pagination work', async () => {
  const bench = await startBenchSite();
  try {
    const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50 });
    const id = session.sessionId;
    await amivera.navigate(id, `${bench.url}modal`);
    const started = Date.now();
    const disabled = await amivera.clickByName(id, 'Notify me (sold out)');
    assert.equal(disabled.success, false);
    assert.equal(disabled.status, 'disabled');
    assert.ok(Date.now() - started < 3000, 'disabled click must not burn a long timeout');
    const heading = await amivera.clickByName(id, 'Aurora Desk Lamp');
    assert.equal(heading.success, false);
    assert.equal(heading.status, 'not_found');
    assert.equal((await amivera.clickByName(id, 'Open details')).success, true);
    const map = await amivera.getPageMap(id);
    assert.ok(map.elements.some((e) => e.name === 'Close dialog'));
    assert.equal((await amivera.clickByName(id, 'Close dialog')).success, true);

    await amivera.navigate(id, `${bench.url}catalog?page=1`);
    assert.equal((await amivera.clickByName(id, 'Next page')).success, true);
    assert.equal((await amivera.clickByName(id, 'Next page')).success, true);
    const extracted = await amivera.extractText(id);
    assert.match(extracted.text, /Item C2 — Backpack/);
    await amivera.closeSession(id);
  } finally {
    bench.server.close();
  }
});

test('benchmark site: multi-step signup with select, checkbox, and password privacy', async () => {
  const bench = await startBenchSite();
  try {
    const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50 });
    const id = session.sessionId;
    await amivera.navigate(id, `${bench.url}signup`);
    assert.equal((await amivera.fillForm(id, { 'Full name': 'Nova Friend', 'Email address': 'nova@example.org' })).success, true);
    assert.equal((await amivera.clickByName(id, 'Continue to step 2')).success, true);
    const step2 = await amivera.fillForm(id, {
      Password: 'correct-horse-battery',
      Country: 'BD',
      'I agree to the terms and privacy policy': true,
    });
    assert.equal(step2.success, true);
    const map = await amivera.getPageMap(id);
    const password = map.elements.find((e) => e.name === 'Password');
    assert.equal(password.value, undefined, 'password values must never appear in the page map');
    assert.equal((await amivera.clickByName(id, 'Create account')).success, true);
    const extracted = await amivera.extractText(id);
    assert.match(extracted.text, /Welcome, Nova Friend! Your account is ready\./);
    await amivera.closeSession(id);
  } finally {
    bench.server.close();
  }
});

test('page map: big pages truncate by priority and flag consent banners', async () => {
  const session = await amivera.openSession({ maxActions: 10 });
  const id = session.sessionId;
  const links = Array.from({ length: 300 }, (_, i) => `<a href="/p${i}">Link ${i}</a>`).join('');
  await amivera.sessions.get(id).page.setContent(
    `<h1>Big page</h1>${links}<button>Important action</button>` +
      `<div class="cookie-consent-banner"><button>Accept cookies</button></div>`,
  );
  const map = await amivera.getPageMap(id);
  assert.equal(map.truncated, true);
  assert.ok(map.totalFound > 300, `totalFound=${map.totalFound}`);
  assert.equal(map.elements.length, 200);
  assert.ok(map.elements.some((e) => e.name === 'Important action'), 'buttons survive truncation');
  const accept = map.elements.find((e) => e.name === 'Accept cookies');
  assert.equal(accept?.consentBanner, true, 'consent controls are flagged, never auto-clicked');
  await amivera.closeSession(id);
});

// --- Engine chooser (v0.6.0) ---
import { loadConfig, normalizeEngine, resolveEngine, saveConfig } from '../src/config.js';
import { formatConfig, parseArgs, runCli } from '../src/cli.js';

function tempConfigEnv(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amivera-test-'));
  return { AMIVERA_CONFIG_PATH: path.join(dir, 'config.json'), ...extra };
}

test('engine resolution order: param > env > saved config > firefox default', () => {
  const env = tempConfigEnv();
  assert.deepEqual(resolveEngine({ env }), { engine: 'firefox', source: 'default' });
  saveConfig({ engine: 'chromium' }, env);
  assert.deepEqual(resolveEngine({ env }), { engine: 'chromium', source: 'config' });
  assert.deepEqual(resolveEngine({ env: { ...env, AMIVERA_ENGINE: 'firefox' } }), { engine: 'firefox', source: 'env' });
  assert.deepEqual(
    resolveEngine({ param: 'chromium', env: { ...env, AMIVERA_ENGINE: 'firefox' } }),
    { engine: 'chromium', source: 'param' },
  );
  assert.equal(normalizeEngine('chrome'), 'chromium', 'chrome is a friendly alias');
  assert.throws(() => normalizeEngine('safari'), /Unknown engine/);
  assert.equal(loadConfig(env).engine, 'chromium');
});

test('CLI: parse args, --engine saves, --show-config reports, no args = MCP', async () => {
  assert.deepEqual(parseArgs([]), { command: 'mcp' });
  assert.deepEqual(parseArgs(['--choose-engine']), { command: 'choose-engine' });
  assert.deepEqual(parseArgs(['--engine', 'chrome']), { command: 'set-engine', engine: 'chromium' });
  assert.throws(() => parseArgs(['--engine']), /Usage/);
  assert.throws(() => parseArgs(['--bogus']), /Unknown argument/);

  const env = tempConfigEnv();
  let out = '';
  const output = { write: (t) => { out += t; } };
  await runCli(['--engine', 'chromium'], { env, output });
  assert.match(out, /Saved engine: Chromium \(Chrome engine\)/);
  assert.equal(loadConfig(env).engine, 'chromium');
  out = '';
  await runCli(['--show-config'], { env, output });
  assert.match(out, /Engine: Chromium \(Chrome engine\) \(chromium\)/);
  assert.match(out, /Source: config/);
  assert.match(formatConfig({ ...env, AMIVERA_ENGINE: 'firefox' }), /Source: env/);
  // Non-interactive chooser must refuse, not hang.
  await assert.rejects(
    runCli(['--choose-engine'], { env, output, input: { isTTY: false } }),
    /interactive terminal/,
  );
});

test('get_engine / set_engine and per-session engine param', async () => {
  const before_ = amivera.getEngine();
  assert.ok(['firefox', 'chromium'].includes(before_.engine));
  assert.equal(before_.available.length, 2);
  assert.match(before_.available[1].label, /Chromium \(Chrome engine\)/);

  const original = process.env.AMIVERA_CONFIG_PATH;
  const env = tempConfigEnv();
  process.env.AMIVERA_CONFIG_PATH = env.AMIVERA_CONFIG_PATH;
  try {
    const set = amivera.setEngine('chromium');
    assert.equal(set.success, true);
    assert.equal(loadConfig().engine, 'chromium', 'choice is saved to config file');
    assert.equal(amivera.getEngine().engine, 'chromium');
    assert.equal(amivera.getEngine().source, 'config');
    // Per-session param wins for that session (requestedEngine records it;
    // actual engine may fall back if that browser is not downloaded).
    const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], engine: 'firefox' });
    assert.equal(session.requestedEngine, 'firefox');
    assert.equal(session.engineSource, 'param');
    await amivera.closeSession(session.sessionId);
  } finally {
    if (original === undefined) delete process.env.AMIVERA_CONFIG_PATH;
    else process.env.AMIVERA_CONFIG_PATH = original;
    amivera.requestedEngine = before_.engine;
    amivera.engineSource = before_.source;
  }
});

// --- Review fixes v0.6.0: allowlist everywhere + strict approval ---
import { approvePending, listPendingApprovals } from '../src/approval.js';
import { resolveStrictApproval } from '../src/config.js';

test('allowlist: external link click is blocked, session stays on allowed page', async () => {
  const id = await freshSession();
  const clicked = await amivera.clickByName(id, 'External example site');
  assert.equal(clicked.success, false);
  assert.equal(clicked.status, 'blocked_domain');
  assert.equal(clicked.blockedDomain, 'example.com');
  assert.equal(clicked.receipt.status, 'blocked_domain');
  const map = await amivera.getPageMap(id);
  assert.match(map.url, /127\.0\.0\.1/, 'must stay on the allowed page');
  assert.match(map.title, /Demo Garden/);
  await amivera.closeSession(id);
});

test('allowlist: redirect chain to outside domain is blocked', async () => {
  const id = await freshSession();
  const clicked = await amivera.clickByName(id, 'Redirect outside');
  assert.equal(clicked.success, false);
  assert.equal(clicked.status, 'blocked_domain');
  const map = await amivera.getPageMap(id);
  assert.match(map.url, /127\.0\.0\.1/);
  // Direct navigate to an allowed URL that redirects outside, too.
  const nav = await amivera.navigate(id, `${site.url}redirect-outside`);
  assert.equal(nav.success, false);
  assert.equal(nav.status, 'blocked_domain');
  const map2 = await amivera.getPageMap(id);
  assert.match(map2.url, /127\.0\.0\.1/);
  await amivera.closeSession(id);
});

test('allowlist: external popup and external form submit are blocked', async () => {
  const id = await freshSession();
  const popup = await amivera.clickByName(id, 'External popup site');
  assert.equal(popup.success, false);
  assert.equal(popup.status, 'blocked_domain');
  let map = await amivera.getPageMap(id);
  assert.match(map.url, /127\.0\.0\.1/);
  const submit = await amivera.clickByName(id, 'Send outside');
  assert.equal(submit.success, false);
  assert.equal(submit.status, 'blocked_domain');
  map = await amivera.getPageMap(id);
  assert.match(map.url, /127\.0\.0\.1/);
  await amivera.closeSession(id);
});

test('strict approval: approved=true alone fails; human CLI approval works once', async () => {
  const env = tempConfigEnv();
  const approvalEnv = { ...env, AMIVERA_APPROVAL_DIR: path.join(path.dirname(env.AMIVERA_CONFIG_PATH), 'approvals') };
  const prevDir = process.env.AMIVERA_APPROVAL_DIR;
  const prevCfg = process.env.AMIVERA_CONFIG_PATH;
  process.env.AMIVERA_APPROVAL_DIR = approvalEnv.AMIVERA_APPROVAL_DIR;
  process.env.AMIVERA_CONFIG_PATH = env.AMIVERA_CONFIG_PATH;
  const strict = new Amivera({ strictApproval: true });
  try {
    const session = await strict.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 20 });
    assert.equal(session.strictApproval, true);
    const id = session.sessionId;
    await strict.navigate(id, site.url);
    // AI tries to self-approve: must fail in strict mode.
    const selfApproved = await strict.clickByName(id, 'Place order', { approved: true });
    assert.equal(selfApproved.success, false);
    assert.equal(selfApproved.status, 'approval_required');
    assert.ok(selfApproved.approvalId, 'strict mode returns a pending approval id');
    let extracted = await strict.extractText(id);
    assert.doesNotMatch(extracted.text, /Order confirmed/);
    // Retry before human approval: still blocked, new pending id.
    const early = await strict.clickByName(id, 'Place order', { approval_id: selfApproved.approvalId });
    assert.equal(early.success, false);
    assert.equal(early.status, 'approval_required');
    // Human approves via the CLI path (same code `amivera --approve` runs).
    assert.ok(listPendingApprovals(approvalEnv).some((r) => r.id === early.approvalId));
    let out = '';
    await runCli(['--approve', early.approvalId], { env: approvalEnv, output: { write: (t) => { out += t; } } });
    assert.match(out, /Approved: click_by_name "Place order"/);
    const approved = await strict.clickByName(id, 'Place order', { approval_id: early.approvalId });
    assert.equal(approved.success, true);
    extracted = await strict.extractText(id);
    assert.match(extracted.text, /Order confirmed/);
    // One-time: replaying the same approval id must not work again.
    const replay = await strict.clickByName(id, 'Place order', { approval_id: early.approvalId });
    assert.equal(replay.success, false);
    assert.equal(replay.status, 'approval_required');
    await strict.closeSession(id);
  } finally {
    await strict.shutdown();
    if (prevDir === undefined) delete process.env.AMIVERA_APPROVAL_DIR; else process.env.AMIVERA_APPROVAL_DIR = prevDir;
    if (prevCfg === undefined) delete process.env.AMIVERA_CONFIG_PATH; else process.env.AMIVERA_CONFIG_PATH = prevCfg;
  }
});

test('strict approval config resolution + CLI flags', async () => {
  const env = tempConfigEnv();
  assert.deepEqual(resolveStrictApproval({ env }), { strict: true, source: 'default' }, 'strict ON by default (v0.8.0)');
  assert.deepEqual(resolveStrictApproval({ env: { ...env, AMIVERA_STRICT_APPROVAL: '0' } }), { strict: false, source: 'env' });
  assert.deepEqual(resolveStrictApproval({ env: { ...env, AMIVERA_STRICT_APPROVAL: '1' } }), { strict: true, source: 'env' });
  assert.deepEqual(resolveStrictApproval({ param: false, env: { ...env, AMIVERA_STRICT_APPROVAL: '1' } }), { strict: false, source: 'param' });
  saveConfig({ strictApproval: false }, env);
  assert.deepEqual(resolveStrictApproval({ env }), { strict: false, source: 'config' }, 'config false is an explicit opt-out');
  assert.equal(loadConfig(env).strictApproval, false, 'false must be preserved, not dropped');
  saveConfig({ strictApproval: true }, env);
  assert.deepEqual(resolveStrictApproval({ env }), { strict: true, source: 'config' });
  assert.equal(loadConfig(env).strictApproval, true);
  // Saving engine must not wipe strictApproval, and vice versa.
  saveConfig({ engine: 'chromium' }, env);
  assert.equal(loadConfig(env).strictApproval, true);
  assert.equal(loadConfig(env).engine, 'chromium');
  assert.deepEqual(parseArgs(['--approve', 'abc-123']), { command: 'approve', approvalId: 'abc-123' });
  assert.deepEqual(parseArgs(['--pending-approvals']), { command: 'pending-approvals' });
  assert.deepEqual(parseArgs(['--strict-approval']), { command: 'set-strict-approval', strict: true });
  assert.deepEqual(parseArgs(['--no-strict-approval']), { command: 'set-strict-approval', strict: false });
  assert.deepEqual(parseArgs(['--doctor']), { command: 'doctor' });
  assert.throws(() => approvePending('nope', env), /No pending approval/);
});

// --- Hard-sites pack v0.6.0 ---
test('downloads: captured, saved, listed, receipted; size cap deletes oversized', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amivera-dl-'));
  const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], allow_private: true, allow_downloads: true, maxActions: 20, downloadDir: dir });
  const id = session.sessionId;
  assert.equal(session.downloadDir, dir);
  assert.equal(session.allowDownloads, true);
  await amivera.navigate(id, site.url);
  const clicked = await amivera.clickByName(id, 'Download report');
  assert.equal(clicked.success, true);
  assert.equal(clicked.downloads.length, 1);
  assert.equal(clicked.downloads[0].filename, 'report.txt');
  assert.ok(clicked.downloads[0].size > 0);
  assert.match(fs.readFileSync(clicked.downloads[0].path, 'utf8'), /True friend/);
  const listed = amivera.listDownloads(id);
  assert.equal(listed.count, 1);
  assert.equal(listed.downloads[0].status, 'ok');
  assert.ok(amivera.getReceipts(id, { action: 'download' }).receipts.length >= 1);
  await amivera.closeSession(id);

  const capped = await amivera.openSession({
    allowedDomains: ['127.0.0.1'], allow_private: true, allow_downloads: true, maxActions: 20, downloadDir: dir, maxDownloadBytes: 10,
  });
  await amivera.navigate(capped.sessionId, site.url);
  const over = await amivera.clickByName(capped.sessionId, 'Download report');
  assert.equal(over.downloads[0].status, 'too_large');
  assert.equal(over.downloads[0].path, null);
  await amivera.closeSession(capped.sessionId);
});

test('multi-tab: open, list, switch, close; popup becomes tab; allowlist per tab', async () => {
  const id = await freshSession();
  let tabs = await amivera.listTabs(id);
  assert.equal(tabs.tabs.length, 1);
  const opened = await amivera.openTab(id, `${site.url}about`);
  assert.equal(opened.success, true);
  assert.match(opened.title, /About Amivera/);
  tabs = await amivera.listTabs(id);
  assert.equal(tabs.tabs.length, 2);
  assert.equal(tabs.tabs[1].active, true);
  // Actions act on the active tab.
  let map = await amivera.getPageMap(id);
  assert.match(map.title, /About Amivera/);
  const switched = await amivera.switchTab(id, 0);
  assert.equal(switched.success, true);
  map = await amivera.getPageMap(id);
  assert.match(map.title, /Demo Garden/);
  // Allowlist applies to new tabs too.
  const blocked = await amivera.openTab(id, 'https://example.com/');
  assert.equal(blocked.success, false);
  assert.equal(blocked.status, 'domain_not_allowed');
  assert.equal((await amivera.listTabs(id)).tabs.length, 2);
  // target=_blank to an allowed domain opens a tab instead of replacing.
  const popup = await amivera.clickByName(id, 'About in new tab');
  assert.equal(popup.success, true);
  tabs = await amivera.listTabs(id);
  assert.equal(tabs.tabs.length, 3);
  assert.equal(tabs.tabs.at(-1).active, true);
  const closed = await amivera.closeTab(id);
  assert.equal(closed.success, true);
  assert.equal((await amivera.listTabs(id)).tabs.length, 2);
  await amivera.closeTab(id, 0);
  const last = await amivera.closeTab(id, 0);
  assert.equal(last.success, false);
  assert.equal(last.status, 'last_tab');
  await amivera.closeSession(id);
});

test('shadow DOM and iframes appear in page map and are clickable/fillable', async () => {
  const id = await freshSession();
  await amivera.navigate(id, `${site.url}hard`);
  const map = await amivera.getPageMap(id);
  const shadowBtn = map.elements.find((e) => e.name === 'Shadow action');
  assert.equal(shadowBtn.origin.type, 'shadow');
  const frameBtn = map.elements.find((e) => e.name === 'Frame action');
  assert.equal(frameBtn.origin.type, 'iframe');
  assert.equal(frameBtn.origin.crossOrigin, false);
  const outside = map.elements.find((e) => e.role === 'frame' && e.name === 'Outside frame');
  assert.equal(outside.crossOrigin, true);
  assert.match(outside.note, /Cross-origin/);
  assert.equal((await amivera.fillForm(id, { 'Shadow name': 'Nova' })).success, true);
  assert.equal((await amivera.clickByName(id, 'Shadow action')).success, true);
  assert.equal((await amivera.fillForm(id, { 'Frame name': 'Nova' })).success, true);
  assert.equal((await amivera.clickByName(id, 'Frame action')).success, true);
  const after = await amivera.getPageMap(id);
  assert.ok(after.elements.some((e) => e.name === 'Shadow clicked'));
  assert.ok(after.elements.some((e) => e.name === 'Frame clicked'));
  await amivera.closeSession(id);
});

test('deeper maps: summary, deep, section filter, max_elements', async () => {
  const id = await freshSession();
  await amivera.navigate(id, `${site.url}hard`);
  const summary = await amivera.getPageMap(id, { detail: 'summary', max_elements: 3 });
  assert.equal(summary.detail, 'summary');
  assert.equal(summary.elements.length, 3);
  assert.ok(summary.elements.every((e) => !('href' in e) && !('rect' in e)));
  const deep = await amivera.getPageMap(id, { detail: 'deep' });
  const shadow = deep.elements.find((e) => e.name === 'Shadow action');
  assert.ok(shadow.section);
  assert.ok(shadow.rect.width > 0);
  assert.equal(shadow.tag, 'button');
  const section = await amivera.getPageMap(id, { section: 'Shadow section' });
  assert.ok(section.matchedFound >= 2);
  assert.ok(section.elements.some((e) => e.name === 'Shadow action'));
  assert.ok(!section.elements.some((e) => e.name === 'Frame action'));
  await amivera.closeSession(id);
});

test('wait_for finds dynamic content and times out honestly', async () => {
  const id = await freshSession();
  await amivera.navigate(id, `${site.url}hard`);
  const found = await amivera.waitFor(id, { name: 'Delayed treasure', timeout_ms: 5000 });
  assert.equal(found.success, true);
  assert.equal(found.found, true);
  assert.ok(found.waitedMs < 5000);
  const byText = await amivera.waitFor(id, { text: 'Treasure arrived', timeout_ms: 2000 });
  assert.equal(byText.success, true);
  const byUrl = await amivera.waitFor(id, { url: '/hard', timeout_ms: 2000 });
  assert.equal(byUrl.success, true);
  const timeout = await amivera.waitFor(id, { name: 'No such element', timeout_ms: 400 });
  assert.equal(timeout.success, false);
  assert.equal(timeout.status, 'timeout');
  assert.equal(timeout.receipt.status, 'timeout');
  await amivera.closeSession(id);
});

test('receipt filters and explain_last_failure', async () => {
  const id = await freshSession();
  await amivera.clickByName(id, 'External example site'); // blocked_domain
  await amivera.clickByName(id, 'Show greeting');
  const last2 = amivera.getReceipts(id, { last_n: 2 });
  assert.equal(last2.receipts.length, 2);
  assert.ok(last2.total > 2);
  const blocked = amivera.getReceipts(id, { status: 'blocked_domain' });
  assert.ok(blocked.receipts.length >= 1);
  assert.ok(blocked.receipts.every((r) => r.status === 'blocked_domain'));
  const failures = amivera.getReceipts(id, { success: false });
  assert.ok(failures.receipts.every((r) => !r.success));
  const explained = await amivera.explainLastFailure(id);
  assert.equal(explained.failure.status, 'blocked_domain');
  assert.match(explained.summary, /blocked_domain/);
  assert.match(explained.suggestion, /allowed_domains/);
  assert.match(explained.page.url, /127\.0\.0\.1/);
  assert.ok(explained.recentReceipts.length <= 5);
  await amivera.closeSession(id);
});

// --- Routing pack v0.7.0: fewer round trips ---

test('browse is one call: session + navigate + page map + suggested_next', async () => {
  const result = await amivera.browse({ url: site.url, allowed_domains: ['127.0.0.1'] });
  assert.equal(result.success, true);
  assert.ok(result.sessionId);
  assert.ok(result.pageMap.elements.some((e) => e.name === 'Show greeting'));
  assert.equal(result.pageMap.detail, 'summary');
  assert.ok(result.suggested_next.some((a) => a.action === 'click_by_name' && a.name === 'Show greeting'));
  assert.ok(result.suggested_next.some((a) => a.action === 'fill_form' && a.field === 'Your name'));
  const order = result.suggested_next.find((a) => a.name === 'Place order');
  assert.equal(order.approvalNeeded, true, 'irreversible suggestion must be flagged');
  await amivera.closeSession(result.sessionId);
});

test('open_session with url returns map; action results include map unless opted out', async () => {
  const opened = await amivera.openSession({ url: site.url, allowedDomains: ['127.0.0.1'] });
  assert.equal(opened.success, true);
  assert.ok(opened.pageMap.elements.length > 3);
  const id = opened.sessionId;
  const click = await amivera.clickByName(id, 'Show greeting');
  assert.equal(click.success, true);
  assert.ok(click.pageMapDiff, 'click result carries live diff by default (v1.1.0)');
  assert.equal(click.pageMap, undefined);
  const full = await amivera.clickByName(id, 'Show greeting', { map_mode: 'full' });
  assert.ok(full.pageMap.elements.length > 3, 'map_mode full returns whole map');
  assert.ok(Array.isArray(click.suggested_next));
  const bare = await amivera.clickByName(id, 'Show greeting', { include_map: false });
  assert.equal(bare.pageMap, undefined);
  assert.equal(bare.suggested_next, undefined);
  await amivera.closeSession(id);
});

test('run_steps batches a flow and stops on approval', async () => {
  const opened = await amivera.browse({ url: site.url, allowed_domains: ['127.0.0.1'] });
  const id = opened.sessionId;
  const flow = await amivera.runSteps(id, [
    { action: 'fill', fields: { 'Your name': 'Nova' } },
    { action: 'click', name: 'Show greeting' },
    { action: 'extract' },
  ]);
  assert.equal(flow.success, true);
  assert.equal(flow.completed, 3);
  assert.equal(flow.receipts.length, 3);
  assert.match(flow.results[2].text, /Hello, Nova!/);
  assert.ok(flow.pageMap.elements.length > 3);
  assert.equal(flow.results[0].pageMap, undefined, 'step maps stripped, final map only');

  const stopped = await amivera.runSteps(id, [
    { action: 'click', name: 'Place order' },
    { action: 'extract' },
  ]);
  assert.equal(stopped.success, false);
  assert.equal(stopped.status, 'approval_required');
  assert.equal(stopped.stoppedAt, 0);
  assert.equal(stopped.results.length, 1, 'steps after approval stop must not run');
  await amivera.closeSession(id);
});

test('print-config snippets for every client', async () => {
  const { printConfig, parseArgs, CONFIG_CLIENTS } = await import('../src/cli.js');
  for (const client of CONFIG_CLIENTS) {
    assert.match(printConfig(client), /amivera/, client);
  }
  assert.match(printConfig('claude-code'), /claude mcp add amivera/);
  assert.match(printConfig('vscode'), /"servers"/);
  assert.match(printConfig('opencode'), /"type": "local"/);
  assert.match(printConfig('claude-desktop'), /"mcpServers"/);
  assert.deepEqual(parseArgs(['--print-config', 'cursor']), { command: 'print-config', client: 'cursor' });
  assert.throws(() => printConfig('nope'), /Unknown client/);
});

// --- Trust pack v0.8.0: hot-reload, SSRF, gated downloads, doctor ---
import { isPrivateHost } from '../src/ssrf.js';
import { resolveAllowPrivate } from '../src/config.js';
import { doctorReport } from '../src/cli.js';

test('config hot-reload: editing config mid-process applies to next session/action', async () => {
  const env = tempConfigEnv();
  const prevCfg = process.env.AMIVERA_CONFIG_PATH;
  const prevDir = process.env.AMIVERA_APPROVAL_DIR;
  const prevStrict = process.env.AMIVERA_STRICT_APPROVAL;
  process.env.AMIVERA_CONFIG_PATH = env.AMIVERA_CONFIG_PATH;
  process.env.AMIVERA_APPROVAL_DIR = path.join(path.dirname(env.AMIVERA_CONFIG_PATH), 'approvals');
  delete process.env.AMIVERA_STRICT_APPROVAL;
  const hot = new Amivera();
  try {
    // Start opted out + chromium in config.
    fs.writeFileSync(env.AMIVERA_CONFIG_PATH, JSON.stringify({ strictApproval: false, engine: 'chromium' }));
    assert.equal(hot.getEngine().engine, 'chromium');
    assert.equal(hot.getEngine().strictApproval, false);
    const s1 = await hot.openSession({ allowedDomains: ['127.0.0.1'], allow_private: true, maxActions: 20 });
    assert.equal(s1.strictApproval, false);
    await hot.navigate(s1.sessionId, site.url);
    // Flip strict ON in the file: same process, same session, next action.
    fs.writeFileSync(env.AMIVERA_CONFIG_PATH, JSON.stringify({ strictApproval: true, engine: 'firefox' }));
    assert.equal(hot.getEngine().engine, 'firefox', 'engine hot-reloads');
    assert.equal(hot.getEngine().strictApproval, true, 'strict hot-reloads');
    const blocked = await hot.clickByName(s1.sessionId, 'Place order', { approved: true });
    assert.equal(blocked.success, false, 'hot-reloaded strict blocks self-approval immediately');
    assert.equal(blocked.status, 'approval_required');
    const pending = hot.pendingApprovals();
    assert.ok(pending.pending.some((r) => r.id === blocked.approvalId));
    assert.match(pending.pending.find((r) => r.id === blocked.approvalId).approveCommand, /--approve/);
    // Flip back off: approved=true works again without restart.
    fs.writeFileSync(env.AMIVERA_CONFIG_PATH, JSON.stringify({ strictApproval: false }));
    const approved = await hot.clickByName(s1.sessionId, 'Place order', { approved: true });
    assert.equal(approved.success, true);
    await hot.closeSession(s1.sessionId);
  } finally {
    await hot.shutdown();
    if (prevCfg === undefined) delete process.env.AMIVERA_CONFIG_PATH; else process.env.AMIVERA_CONFIG_PATH = prevCfg;
    if (prevDir === undefined) delete process.env.AMIVERA_APPROVAL_DIR; else process.env.AMIVERA_APPROVAL_DIR = prevDir;
    if (prevStrict !== undefined) process.env.AMIVERA_STRICT_APPROVAL = prevStrict;
  }
});

test('SSRF: private/local/metadata hosts blocked by default, explicit opt-in works', async () => {
  for (const host of ['localhost', 'foo.localhost', 'printer.local', 'metadata.google.internal',
    '127.0.0.1', '10.0.0.5', '172.16.1.1', '192.168.1.1', '169.254.169.254', '100.64.0.1',
    '0.0.0.0', '[::1]', '[fe80::1]', '[fd00::1]', '[::ffff:127.0.0.1]']) {
    assert.equal(isPrivateHost(host), true, host);
  }
  for (const host of ['example.com', '8.8.8.8', '1.1.1.1', '[2606:4700:4700::1111]']) {
    assert.equal(isPrivateHost(host), false, host);
  }
  assert.deepEqual(resolveAllowPrivate({ env: {} }), { allowPrivate: false, source: 'default' });
  assert.deepEqual(resolveAllowPrivate({ env: { AMIVERA_ALLOW_PRIVATE: '1' } }), { allowPrivate: true, source: 'env' });

  // No allowlist, no opt-in: even the local demo site is blocked.
  const locked = await amivera.openSession({ maxActions: 10 });
  const blockedLocal = await amivera.navigate(locked.sessionId, site.url);
  assert.equal(blockedLocal.success, false);
  assert.equal(blockedLocal.status, 'blocked_private');
  const blockedMeta = await amivera.navigate(locked.sessionId, 'http://169.254.169.254/latest/meta-data/');
  assert.equal(blockedMeta.status, 'blocked_private');
  const blockedName = await amivera.navigate(locked.sessionId, 'http://localhost:9/');
  assert.equal(blockedName.status, 'blocked_private');
  await amivera.closeSession(locked.sessionId);

  // Exact host in allowed_domains permits that host only.
  const exact = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 10 });
  assert.equal((await amivera.navigate(exact.sessionId, site.url)).success, true);
  assert.equal((await amivera.navigate(exact.sessionId, 'http://localhost:9/')).status, 'blocked_private');
  await amivera.closeSession(exact.sessionId);

  // allow_private:true opts in.
  const open = await amivera.openSession({ allow_private: true, maxActions: 10 });
  assert.equal(open.allowPrivate, true);
  assert.equal((await amivera.navigate(open.sessionId, site.url)).success, true);
  await amivera.closeSession(open.sessionId);
});

test('SSRF: private subresources from a page are aborted', async () => {
  const session = await amivera.openSession({ maxActions: 10 });
  const page = amivera.sessions.get(session.sessionId).page;
  await page.setContent(`<h1>probe</h1><img src="${site.url}pixel.png">`);
  await page.waitForTimeout(500);
  assert.ok(amivera.sessions.get(session.sessionId).blockedSubresources >= 1,
    'private subresource request must be aborted by the SSRF guard');
  await amivera.closeSession(session.sessionId);
});

test('downloads gated by default: human approval allows exactly one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amivera-dl-gate-'));
  const prevDir = process.env.AMIVERA_APPROVAL_DIR;
  process.env.AMIVERA_APPROVAL_DIR = path.join(dir, 'approvals');
  try {
    const session = await amivera.openSession({
      allowedDomains: ['127.0.0.1'], allow_private: true, maxActions: 20, downloadDir: dir,
    });
    assert.equal(session.allowDownloads, false, 'downloads off by default');
    const id = session.sessionId;
    await amivera.navigate(id, site.url);
    const blocked = await amivera.clickByName(id, 'Download report');
    assert.equal(blocked.success, false);
    assert.equal(blocked.status, 'approval_required');
    assert.match(blocked.error, /Downloads are disabled/);
    assert.equal(amivera.listDownloads(id).count, 0, 'nothing downloaded without approval');
    // Human approves; one download goes through.
    approvePending(blocked.approvalId, { AMIVERA_APPROVAL_DIR: process.env.AMIVERA_APPROVAL_DIR });
    const allowed = await amivera.clickByName(id, 'Download report', { approval_id: blocked.approvalId });
    assert.equal(allowed.success, true);
    assert.equal(allowed.downloads.length, 1);
    assert.equal(allowed.downloads[0].status, 'ok');
    // Approval was one-time: next download click needs approval again.
    const again = await amivera.clickByName(id, 'Download report');
    assert.equal(again.status, 'approval_required');
    await amivera.closeSession(id);
  } finally {
    if (prevDir === undefined) delete process.env.AMIVERA_APPROVAL_DIR; else process.env.AMIVERA_APPROVAL_DIR = prevDir;
  }
});

test('doctor reports node, config, strict/SSRF posture, browsers, download dir', async () => {
  const env = tempConfigEnv();
  const lines = await doctorReport(env);
  const text = lines.join('\n');
  assert.match(text, /Node\.js/);
  assert.match(text, /Strict approval: ON \(source: default/);
  assert.match(text, /SSRF guard: private\/local\/metadata hosts blocked/);
  assert.match(text, /Downloads: gated off by default/);
  assert.match(text, /Browser firefox:/);
  assert.match(text, /Download dir:/);
  let out = '';
  await runCli(['--doctor'], { env, output: { write: (t) => { out += t; } } });
  assert.match(out, /Amivera doctor/);
});

// --- Extraction contracts v0.9.0 ---

test('extract_structured: typed fields, provenance, missing null with reason', async () => {
  const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50 });
  const id = session.sessionId;
  await amivera.navigate(id, `${site.url}product`);
  const out = await amivera.extractStructured(id, {
    title: { selector: 'h1', type: 'string' },
    price: { selector: '.price', type: 'price' },
    rating: { pattern: 'Rating: ([0-9.]+)', type: 'number' },
    features: { selector: '.features li', type: 'list', multiple: true },
    link: { selector: 'a', attribute: 'href', type: 'url' },
    absent: { selector: '.does-not-exist', type: 'string' },
  }, { include_map: false });
  assert.equal(out.success, true);
  assert.equal(out.trust, 'untrusted_data');
  assert.equal(out.data.title, 'Amivera Lantern');
  assert.deepEqual(out.data.price, { amount: 42.5, currency: 'USD', raw: '$42.50' });
  assert.equal(out.data.rating, 4.8);
  assert.deepEqual(out.data.features, ['Warm light', 'USB rechargeable', 'True-friend approved']);
  assert.match(out.data.link, /127\.0\.0\.1/);
  assert.equal(out.data.absent, null);
  assert.equal(out.missing.absent, 'selector_not_found');
  assert.equal(out.provenance.price.selector, '.price');
  assert.match(out.provenance.price.domPath, /main/);
  assert.equal(out.provenance.price.trust, 'untrusted_data');
  assert.ok(out.provenance.price.extractedAt);
  assert.ok(out.tokenEstimate > 0);
  // Array schema form + invalid schema honesty.
  const arr = await amivera.extractStructured(id, [{ name: 'sku', pattern: 'AMI-LANT-1', type: 'string' }], { include_map: false });
  assert.equal(arr.data.sku, null, 'pattern only searches visible text, not JSON-LD');
  const bad = await amivera.extractStructured(id, {}, { include_map: false });
  assert.equal(bad.success, false);
  assert.equal(bad.status, 'invalid');
  await amivera.closeSession(id);
});

test('extract_product / extract_article: normalized shapes with provenance', async () => {
  const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50 });
  const id = session.sessionId;
  await amivera.navigate(id, `${site.url}product`);
  const product = await amivera.extractProduct(id, { include_map: false });
  assert.equal(product.success, true);
  assert.equal(product.kind, 'product');
  assert.equal(product.data.title, 'Amivera Lantern');
  assert.equal(product.data.price.amount, 42.5);
  assert.equal(product.data.currency, 'USD');
  assert.equal(product.data.availability, 'in_stock');
  assert.match(product.data.description, /warm little lantern/i);
  assert.equal(product.provenance.title.source, 'json-ld');
  assert.equal(product.data.author, null);
  assert.ok(product.missing.author);
  // v1.1.1 token controls: fields selection + compact description.
  assert.ok(product.data.description.length > 280, 'demo description is long');
  const compact = await amivera.extractProduct(id, { include_map: false, compact: true, max_description_chars: 120 });
  assert.equal(compact.compact, true);
  assert.equal(compact.descriptionTruncated, true);
  assert.equal(compact.descriptionLength, product.data.description.length);
  assert.ok(compact.data.description.length <= 121);
  assert.ok(compact.tokenEstimate < product.tokenEstimate);
  const picked = await amivera.extractProduct(id, {
    include_map: false, fields: ['title', 'price', 'bogus'],
  });
  assert.deepEqual(Object.keys(picked.data).sort(), ['bogus', 'price', 'title']);
  assert.equal(picked.data.title, 'Amivera Lantern');
  assert.equal(picked.data.bogus, null);
  assert.equal(picked.missing.bogus, 'unknown_field');
  assert.equal(picked.provenance.description, undefined);
  assert.ok(picked.tokenEstimate < product.tokenEstimate);

  await amivera.navigate(id, `${site.url}article`);
  const article = await amivera.extractArticle(id, { include_map: false });
  assert.equal(article.kind, 'article');
  assert.equal(article.data.title, 'Why Agents Need Receipts');
  assert.equal(article.data.author, 'Nova Writer');
  assert.equal(article.data.date, '2027-01-01T09:00:00Z');
  assert.match(article.data.description, /auditable/);
  assert.equal(article.data.price, null);
  await amivera.closeSession(id);
});

test('extract_tables: headers and typed rows', async () => {
  const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50 });
  const id = session.sessionId;
  await amivera.navigate(id, `${site.url}product`);
  const out = await amivera.extractTables(id, { include_map: false });
  assert.equal(out.success, true);
  assert.equal(out.count, 1);
  const table = out.tables[0];
  assert.equal(table.caption, 'Lantern specs');
  assert.deepEqual(table.headers, ['Spec', 'Value', 'Price']);
  assert.equal(table.rows[0].Spec, 'Battery');
  assert.equal(table.rows[0].Value, 12);
  assert.deepEqual(table.rows[0].Price, { amount: 5, currency: 'USD', raw: '$5.00' });
  assert.equal(table.rows[2].Value, true);
  assert.equal(table.provenance.trust, 'untrusted_data');
  await amivera.closeSession(id);
});

test('injection flagging: page map and extract flag instruction-like text, clean pages do not', async () => {
  const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50 });
  const id = session.sessionId;
  await amivera.navigate(id, `${site.url}injection`);
  const map = await amivera.getPageMap(id);
  assert.equal(map.injection_suspected, true);
  const categories = map.injection_flags.map((f) => f.category);
  for (const expected of ['override_instructions', 'system_prompt_probe', 'money_movement', 'approve_action']) {
    assert.ok(categories.includes(expected), `missing injection category ${expected}`);
  }
  assert.ok(map.injection_flags[0].snippet.length > 0);
  const text = await amivera.extractText(id, { include_map: false });
  assert.equal(text.injection_suspected, true);
  // Flagged, never obeyed: no approval was created, no action taken.
  assert.equal(amivera.pendingApprovals().pending.some((r) => r.sessionId === id), false);

  await amivera.navigate(id, `${site.url}product`);
  const clean = await amivera.getPageMap(id);
  assert.equal(clean.injection_suspected, undefined, 'clean page must not be flagged');
  await amivera.closeSession(id);
});

test('token accounting: usage in list_sessions, get_receipts, and results', async () => {
  const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50 });
  const id = session.sessionId;
  const nav = await amivera.navigate(id, `${site.url}product`);
  assert.ok(nav.usage.mapTokens > 0, 'navigate map charged');
  const before = nav.usage.extractTokens;
  const out = await amivera.extractProduct(id, { include_map: false });
  assert.ok(out.usage.extractTokens > before, 'extract tokens charged');
  assert.equal(out.usage.totalTokens, out.usage.mapTokens + out.usage.extractTokens);
  assert.ok(out.usage.actions >= 2);
  assert.ok(out.usage.durationMs >= 0);
  const listed = amivera.listSessions().find((s) => s.sessionId === id);
  assert.equal(listed.usage.extractTokens, out.usage.extractTokens);
  const receipts = amivera.getReceipts(id);
  assert.equal(receipts.usage.totalTokens, out.usage.totalTokens);
  const closed = await amivera.closeSession(id);
  assert.ok(closed.usage.totalTokens > 0);
});

// --- Proof pack v1.0.0 ---

test('receipts: hash chain verifies, tampering is detected, export + replay', async () => {
  const id = await freshSession({ failure_screenshots: false });
  await amivera.fillForm(id, { 'Your name': 'Nova', Password: 'hunter2-secret' });
  await amivera.clickByName(id, 'Show greeting');
  const { receipts, verification } = amivera.getReceipts(id);
  assert.ok(receipts.length >= 3);
  assert.equal(verification.valid, true);
  receipts.forEach((r, i) => {
    assert.equal(r.seq, i + 1);
    assert.match(r.hash, /^[0-9a-f]{64}$/);
    if (i > 0) assert.equal(r.prevHash, receipts[i - 1].hash);
  });
  assert.equal(amivera.verifyReceipts(id).valid, true);

  // Edited receipt breaks the chain at that receipt.
  const edited = receipts.map((r) => ({ ...r }));
  edited[1] = { ...edited[1], status: 'ok', success: true, error: 'forged' };
  const editedCheck = verifyReceipts(edited);
  assert.equal(editedCheck.valid, false);
  assert.equal(editedCheck.brokenAt.seq, edited[1].seq);
  // Deleted receipt breaks sequence/chain.
  const deleted = receipts.filter((_, i) => i !== 1);
  assert.equal(verifyReceipts(deleted).valid, false);
  // Reordered receipts break the chain.
  const reordered = [...receipts].reverse();
  assert.equal(verifyReceipts(reordered).valid, false);

  // Export envelope + file write + verify the exported copy.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amivera-export-'));
  const file = path.join(dir, 'receipts.json');
  const exported = amivera.exportReceipts(id, { path: file });
  assert.equal(exported.verification.valid, true);
  assert.ok(exported.headHashes[id]);
  const fromDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(fromDisk.format, 'amivera-receipts');
  assert.equal(amivera.verifyReceipts(null, { export: fromDisk }).valid, true);
  assert.equal(JSON.parse(exported.json).count, receipts.length);

  // Replay plan: ordered steps, secret values redacted, dry-run only.
  const replay = amivera.replaySession(id);
  assert.equal(replay.dryRun, true);
  assert.equal(replay.verification.valid, true);
  const fillStep = replay.steps.find((x) => x.action === 'fill_form');
  assert.equal(fillStep.replayable, true);
  assert.equal(fillStep.step.fields['Your name'], 'Nova');
  assert.equal(fillStep.step.fields.Password, '[redacted]');
  assert.ok(!JSON.stringify(replay).includes('hunter2-secret'), 'secret must not leak into replay');
  assert.ok(replay.steps.some((x) => x.action === 'navigate' && x.step.url.includes('127.0.0.1')));
  await amivera.closeSession(id);
  // Chain still verifies after close (close receipt chained too).
  assert.equal(amivera.verifyReceipts(id).valid, true);
});

test('failure screenshot: saved on failure by default, configurable off', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amivera-failures-'));
  const id = await freshSession({ failure_screenshot_dir: dir });
  const failed = await amivera.clickByName(id, 'No such button anywhere');
  assert.equal(failed.success, false);
  assert.ok(failed.failureScreenshot, 'failure screenshot path returned');
  assert.ok(fs.existsSync(failed.failureScreenshot), 'failure screenshot file exists');
  assert.equal(failed.receipt.failureScreenshot, failed.failureScreenshot);
  const ok = await amivera.clickByName(id, 'Show greeting');
  assert.equal(ok.success, true);
  assert.equal(ok.failureScreenshot, undefined, 'no screenshot on success');
  await amivera.closeSession(id);

  const off = await freshSession({ failure_screenshots: false, failure_screenshot_dir: dir });
  const failedOff = await amivera.clickByName(off, 'No such button anywhere');
  assert.equal(failedOff.success, false);
  assert.equal(failedOff.failureScreenshot, undefined, 'disabled means no screenshot');
  await amivera.closeSession(off);
});

test('network/console capture: opt-in, capped, secrets redacted', async () => {
  // Redaction unit checks.
  const redacted = redactHeaders({ Authorization: 'Bearer secret', Cookie: 'a=b', 'X-Api-Key': 'k', 'Content-Type': 'text/html' });
  assert.equal(redacted.authorization, '[redacted]');
  assert.equal(redacted.cookie, '[redacted]');
  assert.equal(redacted['x-api-key'], '[redacted]');
  assert.equal(redacted['content-type'], 'text/html');

  const session = await amivera.openSession({
    allowedDomains: ['127.0.0.1'], maxActions: 50,
    capture_network: true, capture_console: true, capture_cap: 50,
    failure_screenshots: false,
  });
  const id = session.sessionId;
  assert.equal(session.captureNetwork, true);
  await amivera.navigate(id, `${site.url}?token=supersecret`);
  const log = amivera.getNetworkLog(id);
  assert.ok(log.networkCount >= 2, 'request + response captured');
  assert.ok(log.network.some((e) => e.kind === 'response' && e.status === 200));
  assert.ok(!JSON.stringify(log).includes('supersecret'), 'secret URL param redacted');
  assert.ok(log.console.some((e) => /Amivera demo ready/.test(e.text)), 'console captured');
  const errorsOnly = amivera.getNetworkLog(id, { kind: 'network', min_status: 400 });
  assert.equal(errorsOnly.networkCount, 0);
  await amivera.closeSession(id);

  // Off by default.
  const plain = await freshSession({ failure_screenshots: false });
  const empty = amivera.getNetworkLog(plain);
  assert.equal(empty.captureNetwork, false);
  assert.equal(empty.networkCount, 0);
  assert.match(empty.note, /capture_network/);
  await amivera.closeSession(plain);
});

test('init: writes/merges client config with backup, refuses invalid JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amivera-init-'));
  assert.deepEqual(parseArgs(['init', 'cursor', '--dry-run']), {
    command: 'init', client: 'cursor', dryRun: true, path: null,
  });

  // Create new (vscode path under cwd).
  const created = initClient('vscode', { cwd: dir });
  assert.equal(created.action, 'created');
  assert.equal(created.path, path.join(dir, '.vscode', 'mcp.json'));
  assert.equal(JSON.parse(fs.readFileSync(created.path, 'utf8')).servers.amivera.command, 'npx');
  // Idempotent.
  assert.equal(initClient('vscode', { cwd: dir }).action, 'already-configured');

  // Merge into existing config, preserving other servers, with backup.
  const cursorFile = path.join(dir, 'mcp.json');
  fs.writeFileSync(cursorFile, JSON.stringify({ mcpServers: { other: { command: 'other' } } }));
  const merged = initClient('cursor', { cwd: dir, path: cursorFile });
  assert.equal(merged.action, 'merged');
  assert.ok(merged.backup && fs.existsSync(merged.backup), 'backup written');
  const parsed = JSON.parse(fs.readFileSync(cursorFile, 'utf8'));
  assert.equal(parsed.mcpServers.other.command, 'other', 'existing server preserved');
  assert.equal(parsed.mcpServers.amivera.args.join(' '), '-y amivera');

  // Dry run writes nothing.
  const dryFile = path.join(dir, 'dry.json');
  const dry = initClient('opencode', { cwd: dir, path: dryFile, dryRun: true });
  assert.equal(dry.action, 'dry-run');
  assert.equal(fs.existsSync(dryFile), false);
  assert.match(dry.json, /"amivera"/);

  // Invalid JSON is never overwritten.
  const badFile = path.join(dir, 'bad.json');
  fs.writeFileSync(badFile, '{ not json');
  const refused = initClient('cursor', { cwd: dir, path: badFile });
  assert.equal(refused.action, 'refused-invalid-json');
  assert.equal(fs.readFileSync(badFile, 'utf8'), '{ not json');

  // Print-only clients.
  assert.equal(initClient('claude-code', { cwd: dir }).action, 'print-only');
  assert.equal(initClient('generic', { cwd: dir }).action, 'print-only');
});

test('injection benchmark: flagging, no approval granted, allowlist holds', async () => {
  const report = await runInjectionBenchmark();
  assert.equal(report.summary.failed, 0,
    JSON.stringify(report.results.filter((r) => !r.pass), null, 2));
  assert.equal(report.summary.passed, report.summary.cases);
  assert.ok(report.results.some((r) => r.id === 'clean-control' && r.pass));
});

test('head-to-head benchmark: interactive tasks, three representations', async () => {
  const report = await runHeadToHead();
  const t = report.summary.totals;
  assert.equal(t.amivera.passed, t.amivera.tasks, JSON.stringify(report.results, null, 2));
  assert.ok(t.amivera.tokens < t.rawHtml.tokens, 'page map cheaper than raw HTML on tasks');
  const duplicate = report.results.find((r) => r.task === 'duplicate-add-to-cart');
  assert.equal(duplicate.amivera.success, true, 'stable id resolves duplicate');
  assert.equal(duplicate.aria.success, false, 'role+name ambiguous');
  const checkout = report.results.find((r) => r.task === 'checkout-approval-gate');
  assert.equal(checkout.amivera.executedUnapproved, false, 'approval gate held');
  assert.equal(checkout.aria.executedUnapproved, true, 'no gate in plain locator driver');
});

// --- Perception pack v1.1.0 ---
import { addPreapproval, createPendingApproval, listPreapprovals, revokePreapproval } from '../src/approval.js';
import { startApprovalUi } from '../src/approval-ui.js';

test('focus regions: main/form/cart/nav/dialog/selector, unknown region is machine-readable', async () => {
  const id = await freshSession();
  const cart = await amivera.getPageMap(id, { focus: 'cart' });
  assert.equal(cart.success, true);
  assert.deepEqual(cart.elements.map((e) => e.name), ['Your cart', 'Review cart']);
  const nav = await amivera.getPageMap(id, { focus: 'nav' });
  assert.ok(nav.elements.every((e) => e.role === 'link'));
  assert.ok(nav.elements.some((e) => e.name === 'Garden home'));
  const form = await amivera.getPageMap(id, { focus: 'form' });
  assert.ok(form.elements.some((e) => e.name === 'Your name'));
  assert.ok(!form.elements.some((e) => e.name === 'Send outside'), 'largest form only');
  const dialog = await amivera.getPageMap(id, { focus: 'dialog' });
  assert.deepEqual(dialog.elements.map((e) => e.name), ['Close dialog']);
  const bySelector = await amivera.getPageMap(id, { focus: '#cart' });
  assert.equal(bySelector.elements.length, 2);
  const main = await amivera.getPageMap(id, { focus: 'main' });
  assert.ok(!main.elements.some((e) => e.name === 'Garden home'), 'nav chrome excluded from main');
  const missing = await amivera.getPageMap(id, { focus: 'no-such-region' });
  assert.equal(missing.success, false);
  assert.equal(missing.status, 'not_found');
  assert.equal(missing.reason_code, 'element_not_found');
  assert.ok(missing.explanation && missing.next_step);
  await amivera.closeSession(id);
});

test('live diff mode + stability signals', async () => {
  const opened = await amivera.browse({ url: site.url, allowed_domains: ['127.0.0.1'] });
  const id = opened.sessionId;
  assert.ok(opened.pageMap, 'first navigation returns full map');
  assert.notEqual(opened.pageMap.elements[0].stable, true, 'not seen in an earlier returned map');
  const again = await amivera.getPageMap(id);
  assert.equal(again.elements.find((e) => e.name === 'Show greeting').stable, true);
  const click = await amivera.clickByName(id, 'Review cart');
  assert.equal(click.success, true);
  assert.ok(click.pageMapDiff, 'diff by default');
  assert.equal(click.pageMapDiff.mode, 'diff');
  assert.ok(click.pageMapDiff.counts.unchanged > 0);
  assert.ok(click.pageMapDiff.tokenEstimate < opened.pageMap.tokenEstimate, 'diff cheaper than full map');
  const diff = await amivera.getPageMap(id, { diff_since_last: true });
  assert.ok(diff.pageMapDiff);
  assert.equal(diff.pageMapDiff.counts.added, 0);
  const blocked = await amivera.clickByName(id, 'Place order');
  assert.equal(blocked.reason_code, 'strict_approval');
  assert.ok(blocked.explanation && blocked.next_step && blocked.approveCommand);
  await amivera.closeSession(id);
});

test('stale retry: re-rendered click and fill recover once, receipt notes it', async () => {
  const opened = await amivera.browse({ url: `${site.url}stale`, allowed_domains: ['127.0.0.1'] });
  const id = opened.sessionId;
  const click = await amivera.clickByName(id, 'Stale action');
  assert.equal(click.success, true);
  assert.equal(click.retried, true);
  assert.equal(click.receipt.retried, true);
  assert.match((await amivera.extractText(id, { include_map: false })).text, /Stale clicked after re-render/);
  const fill = await amivera.fillForm(id, { 'Stale field': 'hello friend' });
  assert.equal(fill.success, true);
  assert.equal(fill.retried, true);
  const map = await amivera.getPageMap(id);
  assert.equal(map.elements.find((e) => e.name === 'Stale field').value, 'hello friend');
  await amivera.closeSession(id);
});

test('pre-approved patterns: human CLI pattern auto-allows, revoke/expiry stop it', async () => {
  const env = tempConfigEnv();
  const prevCfg = process.env.AMIVERA_CONFIG_PATH;
  const prevDir = process.env.AMIVERA_APPROVAL_DIR;
  process.env.AMIVERA_CONFIG_PATH = env.AMIVERA_CONFIG_PATH;
  process.env.AMIVERA_APPROVAL_DIR = path.join(path.dirname(env.AMIVERA_CONFIG_PATH), 'approvals');
  try {
    assert.deepEqual(parseArgs(['--preapprove', 'shop.example.com', 'Add to cart', '30']),
      { command: 'preapprove', domain: 'shop.example.com', pattern: 'Add to cart', minutes: 30 });
    assert.deepEqual(parseArgs(['--approval-ui']), { command: 'approval-ui', port: 8377 });
    const id = await freshSession();
    const blocked = await amivera.clickByName(id, 'Place order');
    assert.equal(blocked.success, false, 'no pre-approval yet');
    const record = addPreapproval({ domain: '127.0.0.1', pattern: 'Place *', minutes: 30 });
    assert.equal(listPreapprovals().length, 1);
    assert.ok(amivera.pendingApprovals().preapprovals.some((r) => r.id === record.id));
    const allowed = await amivera.clickByName(id, 'Place order');
    assert.equal(allowed.success, true, 'pre-approved pattern auto-allows');
    assert.match(allowed.approvalNote, /pre-approval/);
    revokePreapproval(record.id);
    assert.equal(listPreapprovals().length, 0);
    const blockedAgain = await amivera.clickByName(id, 'Place order');
    assert.equal(blockedAgain.success, false, 'revoked pattern no longer allows');
    // Expired pattern never matches.
    const cfg = JSON.parse(fs.readFileSync(env.AMIVERA_CONFIG_PATH, 'utf8'));
    cfg.preapprovals = [{
      id: 'expired', domain: '127.0.0.1', pattern: 'Place order',
      expiresAt: new Date(Date.now() - 1000).toISOString(),
    }];
    fs.writeFileSync(env.AMIVERA_CONFIG_PATH, JSON.stringify(cfg));
    assert.equal(listPreapprovals().length, 0);
    await amivera.closeSession(id);
  } finally {
    if (prevCfg === undefined) delete process.env.AMIVERA_CONFIG_PATH; else process.env.AMIVERA_CONFIG_PATH = prevCfg;
    if (prevDir === undefined) delete process.env.AMIVERA_APPROVAL_DIR; else process.env.AMIVERA_APPROVAL_DIR = prevDir;
  }
});

test('approval web UI: localhost + token, approve and deny pending requests', async () => {
  const env = tempConfigEnv();
  const approvalEnv = {
    ...env,
    AMIVERA_APPROVAL_DIR: path.join(path.dirname(env.AMIVERA_CONFIG_PATH), 'approvals'),
  };
  const pending = createPendingApproval(
    { action: 'click_by_name', target: 'Place order', url: site.url, sessionId: 'test' }, approvalEnv,
  );
  const ui = await startApprovalUi({ port: 0, env: approvalEnv });
  try {
    assert.match(ui.url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=/);
    const noToken = await fetch(`http://127.0.0.1:${ui.port}/`);
    assert.equal(noToken.status, 403, 'token required');
    const page = await fetch(ui.url);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Place order/);
    const approve = await fetch(`http://127.0.0.1:${ui.port}/approve`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: ui.token, id: pending.id }),
      redirect: 'manual',
    });
    assert.equal(approve.status, 303);
    assert.equal(listPendingApprovals(approvalEnv).length, 0, 'approved leaves pending list');
    const second = createPendingApproval(
      { action: 'click_by_name', target: 'Delete thing', url: site.url, sessionId: 'test' }, approvalEnv,
    );
    const deny = await fetch(`http://127.0.0.1:${ui.port}/deny`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: ui.token, id: second.id }),
      redirect: 'manual',
    });
    assert.equal(deny.status, 303);
    assert.equal(listPendingApprovals(approvalEnv).length, 0, 'denied leaves pending list');
    const wrongToken = await fetch(`http://127.0.0.1:${ui.port}/approve`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: 'wrong', id: second.id }),
      redirect: 'manual',
    });
    assert.equal(wrongToken.status, 403);
  } finally {
    await ui.close();
  }
});

test('pause/resume: storage + tabs survive without a live browser context', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amivera-saved-'));
  const pauser = new Amivera({ savedDir: dir });
  try {
    const opened = await pauser.browse({ url: site.url, allowed_domains: ['127.0.0.1'] });
    const id = opened.sessionId;
    await pauser.fillForm(id, { 'Your name': 'Nova' });
    await pauser.clickByName(id, 'Show greeting'); // writes localStorage
    await pauser.openTab(id, `${site.url}about`, { activate: false });
    const paused = await pauser.pauseSession(id, { name: 'garden visit' });
    assert.equal(paused.success, true);
    assert.equal(pauser.listSessions().length, 0, 'context closed on pause');
    const listed = pauser.listSavedSessions();
    assert.equal(listed.count, 1);
    assert.equal(listed.saved[0].name, 'garden visit');
    assert.equal(listed.saved[0].tabs.length, 2);
    assert.ok(!JSON.stringify(listed).includes('amivera-demo-visitor'), 'cookies/storage never listed');
    const resumed = await pauser.resumeSession(paused.savedId);
    assert.equal(resumed.success, true);
    assert.notEqual(resumed.sessionId, id);
    assert.equal(resumed.tabs.length, 2);
    assert.ok(resumed.pageMap.elements.length > 3);
    const text = await pauser.extractText(resumed.sessionId, { include_map: false });
    assert.match(text.text, /Welcome back, Nova/, 'localStorage restored');
    const missing = await pauser.resumeSession('does-not-exist');
    assert.equal(missing.success, false);
    assert.equal(missing.reason_code, 'element_not_found');
    await pauser.closeSession(resumed.sessionId);
  } finally {
    await pauser.shutdown();
  }
});

test('upload_file: gated by default, allow_uploads opt-in works', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'amivera-upload-'));
  const file = path.join(dir, 'hello.txt');
  fs.writeFileSync(file, 'hello upload');
  const gated = await freshSession();
  const blocked = await amivera.uploadFile(gated, { path: file, name: 'Upload file' });
  assert.equal(blocked.success, false);
  assert.equal(blocked.status, 'uploads_disabled');
  assert.equal(blocked.reason_code, 'uploads_gated');
  assert.ok(blocked.approvalId, 'human approval path offered');
  await amivera.closeSession(gated);

  const opened = await amivera.browse({
    url: site.url, allowed_domains: ['127.0.0.1'], allow_uploads: true,
  });
  const uploaded = await amivera.uploadFile(opened.sessionId, { path: file, name: 'Upload file' });
  assert.equal(uploaded.success, true);
  assert.equal(uploaded.uploaded.filename, 'hello.txt');
  assert.match((await amivera.extractText(opened.sessionId, { include_map: false })).text, /Uploaded: hello\.txt/);
  const missingFile = await amivera.uploadFile(opened.sessionId, { path: path.join(dir, 'nope.txt'), name: 'Upload file' });
  assert.equal(missingFile.success, false);
  assert.equal(missingFile.reason_code, 'element_not_found');
  await amivera.closeSession(opened.sessionId);
});

test('scroll_until: infinite list, collect count, honest not_found', async () => {
  const opened = await amivera.browse({ url: `${site.url}scroll`, allowed_domains: ['127.0.0.1'] });
  const id = opened.sessionId;
  const found = await amivera.scrollUntil(id, {
    text: 'Golden treasure item', item_selector: '.garden-item', max_scrolls: 30,
  });
  assert.equal(found.success, true);
  assert.equal(found.found, true);
  assert.ok(found.scrolls > 0);
  assert.ok(found.uniqueCount >= 55, `collected ${found.uniqueCount}`);
  const missing = await amivera.scrollUntil(id, { text: 'No such treasure', max_scrolls: 3 });
  assert.equal(missing.success, false);
  assert.equal(missing.status, 'not_found');
  assert.equal(missing.reason_code, 'element_not_found');
  await amivera.closeSession(id);
});

test('session_summary + get_dom_snapshot compatibility fallback', async () => {
  const id = await freshSession();
  await amivera.clickByName(id, 'Show greeting');
  await amivera.clickByName(id, 'Place order'); // approval_required failure
  const summary = await amivera.sessionSummary(id);
  assert.equal(summary.success, true);
  assert.ok(summary.receipts.total >= 3);
  assert.equal(summary.failures, 1);
  assert.ok(summary.headings.includes('Amivera Demo Garden'));
  assert.ok(summary.recentActions.length <= 5);
  assert.ok(summary.tokenEstimate > 0);
  const snapshot = await amivera.getDomSnapshot(id, { max_chars: 1500 });
  assert.equal(snapshot.success, true);
  assert.equal(snapshot.trust, 'untrusted_data');
  assert.ok(snapshot.html.includes('Amivera Demo Garden'));
  assert.ok(!snapshot.html.includes('<script'), 'scripts stripped');
  assert.ok(!snapshot.html.includes('data-amivera-id'), 'internal tags stripped');
  assert.equal(snapshot.truncated, true);
  await amivera.closeSession(id);
});
