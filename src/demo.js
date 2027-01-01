#!/usr/bin/env node
/**
 * Amivera demo: drive a real browser through a full agent task.
 * Run: npm run demo
 * First run in a terminal asks Firefox or Chromium and saves the choice
 * (~/.amivera/config.json). Change later: npx amivera --choose-engine
 */
import { Amivera } from './amivera.js';
import { startDemoSite } from './demo-site.js';
import { loadConfig } from './config.js';
import { chooseEngineInteractive } from './cli.js';

// First-run engine chooser: only in a real terminal, only when the user
// has not saved a choice and has not forced one via AMIVERA_ENGINE.
if (process.stdin.isTTY && process.stdout.isTTY && !process.env.AMIVERA_ENGINE && !loadConfig().engine) {
  await chooseEngineInteractive();
}

function show(label, value) {
  console.log(`\n=== ${label} ===`);
  console.log(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}

const { server, url } = await startDemoSite();
const amivera = new Amivera();

try {
  const session = await amivera.openSession({ allowedDomains: ['127.0.0.1'], maxActions: 50 });
  show('1. Open private session', session);
  const id = session.sessionId;

  show('2. Navigate to the demo site', (await amivera.navigate(id, url)).receipt);
  const map = await amivera.getPageMap(id);
  show('3. Page map (what the AI sees instead of pixels)', {
    url: map.url, title: map.title, tokenEstimate: map.tokenEstimate, elements: map.elements,
  });

  show('4. Fill the form by field name', (await amivera.fillForm(id, {
    'Your name': 'Nova',
    'Email address': 'nova@example.org',
    Message: 'Hello from an AI friend.',
  })).filled);

  show('5. Click by name: "Show greeting"', (await amivera.clickByName(id, 'Show greeting')).receipt.diff);

  const extracted = await amivera.extractText(id);
  show('6. Extract text with trust label + provenance', {
    trust: extracted.trust,
    provenance: extracted.provenance,
    structuredData: extracted.structuredData,
    textPreview: extracted.text.slice(0, 400),
  });

  const blocked = await amivera.clickByName(id, 'Place order');
  show('7. Irreversible action without approval (must be blocked)', {
    status: blocked.status, error: blocked.error,
  });

  const approved = await amivera.clickByName(id, 'Place order', { approved: true });
  show('8. Same action with human approval', approved.approvalId
    ? { status: approved.status, note: `Strict approval is on: a human must run "npx amivera --approve ${approved.approvalId}", then retry with approval_id. Demo does not self-approve.` }
    : { status: approved.status, diff: approved.receipt.diff });

  const shot = await amivera.screenshot(id);
  show('9. Screenshot fallback', { mimeType: shot.mimeType, bytes: shot.bytes });

  show('10. Receipts (audit log)', amivera.getReceipts(id).receipts.map((r) => ({
    action: r.action, status: r.status, durationMs: r.durationMs,
  })));

  show('11. Close session (storage deleted)', await amivera.closeSession(id));

  // One real external website, if the network allows it. Failure here does
  // not fail the demo: your network may be offline or restricted.
  const web = await amivera.openSession({ allowedDomains: ['example.com'], maxActions: 5 });
  let nav = await amivera.navigate(web.sessionId, 'https://example.com/');
  let httpsNote = null;
  if (!nav.success) {
    httpsNote = `HTTPS failed here (${nav.error}); retrying over HTTP. On a normal home connection HTTPS should work.`;
    nav = await amivera.navigate(web.sessionId, 'http://example.com/');
  }
  show('12. Real external site: example.com', nav.success
    ? { success: true, title: nav.receipt.after.title, url: nav.receipt.after.url, engine: amivera.engineUsed, ...(httpsNote ? { httpsNote } : {}) }
    : { success: false, note: 'External network not reachable from here; local demo still passed.', error: nav.error });
  await amivera.closeSession(web.sessionId);

  console.log('\nAmivera demo finished. The AI browsed privately, by name, with receipts.');
} finally {
  await amivera.shutdown();
  server.close();
}
