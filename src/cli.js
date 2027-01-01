/**
 * Amivera CLI flags. With no arguments the bin starts the MCP server
 * (stdio); these flags are for humans choosing their browser engine:
 *
 *   npx amivera --choose-engine     interactive Firefox / Chromium chooser
 *   npx amivera --engine chromium   set + save engine (firefox|chromium|chrome)
 *   npx amivera --show-config       print current choice and where it came from
 *   npx amivera --approve <id>      human approves a strict-approval request
 *   npx amivera --pending-approvals list strict-approval requests waiting
 *   npx amivera --approval-ui [port] local approval web UI (127.0.0.1 + token)
 *   npx amivera --preapprove <domain> "<pattern>" [minutes]
 *   npx amivera --preapprovals      list active pre-approved patterns
 *   npx amivera --revoke-preapproval <id|all>
 *   npx amivera --strict-approval   require human CLI approval (saved)
 *   npx amivera --print-config <client>  MCP config snippet for your AI client
 *   npx amivera init <client>      write/merge MCP config into the client config file (backup first)
 *   npx amivera --doctor            health/config/browser check
 *   npx amivera --help
 */
import readline from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINE_CHOICES, loadConfig, normalizeEngine, resolveAllowPrivate, resolveEngine, resolveStrictApproval, saveConfig } from './config.js';
import { addPreapproval, approvePending, listPendingApprovals, listPreapprovals, revokePreapproval } from './approval.js';
import { startApprovalUi } from './approval-ui.js';

export function parseArgs(argv) {
  const args = [...argv];
  if (args.length === 0) return { command: 'mcp' };
  const [first, second] = args;
  switch (first) {
    case '--choose-engine':
    case 'choose-engine':
      return { command: 'choose-engine' };
    case '--show-config':
    case 'show-config':
      return { command: 'show-config' };
    case '--engine': {
      if (!second) throw new Error('Usage: amivera --engine firefox|chromium');
      return { command: 'set-engine', engine: normalizeEngine(second) };
    }
    case '--approve': {
      if (!second) throw new Error('Usage: amivera --approve <approval-id>');
      return { command: 'approve', approvalId: second };
    }
    case '--pending-approvals':
    case 'pending-approvals':
      return { command: 'pending-approvals' };
    case '--approval-ui':
    case 'approval-ui': {
      const port = second ? Number(second) : 8377;
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        throw new Error('Usage: amivera --approval-ui [port]');
      }
      return { command: 'approval-ui', port };
    }
    case '--preapprove':
    case 'preapprove': {
      const [, domain, pattern, minutes] = args;
      if (!domain || !pattern) throw new Error('Usage: amivera --preapprove <domain> "<pattern>" [minutes]');
      return { command: 'preapprove', domain, pattern, minutes: minutes ? Number(minutes) : 30 };
    }
    case '--preapprovals':
    case 'preapprovals':
      return { command: 'preapprovals' };
    case '--revoke-preapproval':
    case 'revoke-preapproval': {
      if (!second) throw new Error('Usage: amivera --revoke-preapproval <id|all>');
      return { command: 'revoke-preapproval', id: second };
    }
    case '--doctor':
    case 'doctor':
      return { command: 'doctor' };
    case '--strict-approval':
      return { command: 'set-strict-approval', strict: true };
    case '--no-strict-approval':
      return { command: 'set-strict-approval', strict: false };
    case '--print-config':
    case 'print-config': {
      if (!second) throw new Error(`Usage: amivera --print-config <${CONFIG_CLIENTS.join('|')}>`);
      return { command: 'print-config', client: normalizeClient(second) };
    }
    case 'init':
    case '--init': {
      if (!second) throw new Error(`Usage: amivera init <${CONFIG_CLIENTS.join('|')}> [--dry-run] [--path <file>]`);
      const rest = args.slice(2);
      const pathAt = rest.indexOf('--path');
      return {
        command: 'init',
        client: normalizeClient(second),
        dryRun: rest.includes('--dry-run'),
        path: pathAt >= 0 ? rest[pathAt + 1] : null,
      };
    }
    case '--help':
    case '-h':
    case 'help':
      return { command: 'help' };
    default:
      throw new Error(`Unknown argument "${first}". Run "amivera --help".`);
  }
}

export const CONFIG_CLIENTS = ['claude-desktop', 'claude-code', 'cursor', 'vscode', 'opencode', 'generic'];

export function normalizeClient(name) {
  const key = String(name || '').trim().toLowerCase().replace(/[\s_]+/g, '-');
  const aliases = { claude: 'claude-desktop', desktop: 'claude-desktop', code: 'claude-code', 'vs-code': 'vscode', 'open-code': 'opencode' };
  const client = aliases[key] || key;
  if (!CONFIG_CLIENTS.includes(client)) {
    throw new Error(`Unknown client "${name}". Use one of: ${CONFIG_CLIENTS.join(', ')}.`);
  }
  return client;
}

/** Ready-to-paste MCP config snippet for an AI client. */
export function printConfig(clientName) {
  const client = normalizeClient(clientName);
  const server = { command: 'npx', args: ['-y', 'amivera'] };
  switch (client) {
    case 'claude-code':
      return [
        '# Claude Code — run this once:',
        'claude mcp add amivera -- npx -y amivera',
        '',
        '# One-time browser download: npx playwright install firefox',
      ].join('\n');
    case 'vscode':
      return [
        '// VS Code — add to .vscode/mcp.json (or user mcp.json):',
        JSON.stringify({ servers: { amivera: { type: 'stdio', ...server } } }, null, 2),
      ].join('\n');
    case 'opencode':
      return [
        '// OpenCode — add to opencode.json:',
        JSON.stringify({
          $schema: 'https://opencode.ai/config.json',
          mcp: { amivera: { type: 'local', command: ['npx', '-y', 'amivera'], enabled: true } },
        }, null, 2),
      ].join('\n');
    case 'claude-desktop':
      return [
        '// Claude Desktop — Settings > Developer > Edit Config, add, then restart:',
        JSON.stringify({ mcpServers: { amivera: server } }, null, 2),
      ].join('\n');
    case 'cursor':
      return [
        '// Cursor — add to ~/.cursor/mcp.json (or project .cursor/mcp.json):',
        JSON.stringify({ mcpServers: { amivera: server } }, null, 2),
      ].join('\n');
    default:
      return [
        '// Generic MCP client (stdio):',
        JSON.stringify({ mcpServers: { amivera: server } }, null, 2),
        '// One-time browser download: npx playwright install firefox',
      ].join('\n');
  }
}

/** Where each client's config file lives (init writes/merges there). */
export function clientConfigPath(clientName, { env = process.env, cwd = process.cwd(), platform = process.platform } = {}) {
  const client = normalizeClient(clientName);
  const home = env.HOME || os.homedir();
  switch (client) {
    case 'claude-desktop':
      if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
      if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
      return path.join(home, '.config', 'Claude', 'claude_desktop_config.json');
    case 'cursor':
      return path.join(home, '.cursor', 'mcp.json');
    case 'vscode':
      return path.join(cwd, '.vscode', 'mcp.json');
    case 'opencode':
      return path.join(cwd, 'opencode.json');
    default:
      return null; // claude-code / generic: print-only, no safe file to merge
  }
}

/** The config fragment init merges in for a client. */
export function clientConfigFragment(clientName) {
  const client = normalizeClient(clientName);
  const server = { command: 'npx', args: ['-y', 'amivera'] };
  switch (client) {
    case 'vscode': return { servers: { amivera: { type: 'stdio', ...server } } };
    case 'opencode':
      return { $schema: 'https://opencode.ai/config.json', mcp: { amivera: { type: 'local', command: ['npx', '-y', 'amivera'], enabled: true } } };
    default: return { mcpServers: { amivera: server } };
  }
}

function deepMerge(base, fragment) {
  const out = { ...(base && typeof base === 'object' && !Array.isArray(base) ? base : {}) };
  for (const [key, value] of Object.entries(fragment)) {
    out[key] = value && typeof value === 'object' && !Array.isArray(value)
      ? deepMerge(out[key], value)
      : value;
  }
  return out;
}

/**
 * init <client>: write/merge the Amivera MCP entry into the client's
 * config file where that is safe (claude-desktop, cursor, vscode,
 * opencode), backing up any existing file first. Invalid existing
 * JSON is never overwritten — the snippet is printed instead.
 * claude-code and generic are print-only (no safe file to merge).
 * --dry-run reports the path and merged JSON without writing.
 */
export function initClient(clientName, { env = process.env, cwd = process.cwd(), platform = process.platform, dryRun = false, path: pathOverride = null } = {}) {
  const client = normalizeClient(clientName);
  const fragment = clientConfigFragment(client);
  const target = pathOverride ? path.resolve(cwd, pathOverride) : clientConfigPath(client, { env, cwd, platform });
  if (!target) {
    return {
      client, action: 'print-only', path: null,
      note: client === 'claude-code'
        ? 'Claude Code manages its own config; run the command below instead of editing a file.'
        : 'Generic client: paste the snippet into your client config.',
      snippet: printConfig(client),
    };
  }
  let existing = {};
  let existed = false;
  if (fs.existsSync(target)) {
    existed = true;
    const raw = fs.readFileSync(target, 'utf8');
    if (raw.trim()) {
      try {
        existing = JSON.parse(raw);
      } catch {
        return {
          client, action: 'refused-invalid-json', path: target,
          note: `${target} exists but is not valid JSON (comments/trailing commas?). Amivera will not overwrite it. Fix it or merge this snippet by hand:`,
          snippet: printConfig(client),
        };
      }
    }
  }
  const merged = deepMerge(existing, fragment);
  const json = `${JSON.stringify(merged, null, 2)}\n`;
  const already = existed && JSON.stringify(existing) === JSON.stringify(merged);
  if (dryRun) {
    return { client, action: already ? 'already-configured' : 'dry-run', path: target, json, note: 'Dry run: nothing written.' };
  }
  if (already) {
    return { client, action: 'already-configured', path: target, note: 'Amivera entry already present and identical; nothing changed.' };
  }
  let backup = null;
  if (existed) {
    backup = `${target}.bak-${new Date().toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(target, backup);
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, json);
  return {
    client, action: existed ? 'merged' : 'created', path: target, backup,
    note: 'One-time browser download if needed: npx playwright install firefox. Restart the client to pick up the new MCP server.',
  };
}

export function formatConfig(env = process.env) {
  const config = loadConfig(env);
  const resolved = resolveEngine({ env, config });
  const label = ENGINE_CHOICES.find((c) => c.id === resolved.engine)?.label || resolved.engine;
  return [
    `Engine: ${label} (${resolved.engine})`,
    `Source: ${resolved.source}${resolved.source === 'env' ? ' (AMIVERA_ENGINE)' : ''}`,
    `Saved choice: ${config.engine || '(none yet)'}`,
    `Strict approval: ${resolveStrictApproval({ env, config }).strict ? 'on' : 'off'} (${resolveStrictApproval({ env, config }).source})${resolveStrictApproval({ env, config }).source === 'default' ? ' — on by default since v0.8.0' : ''}`,
    `Allow private/local hosts: ${resolveAllowPrivate({ env, config }).allowPrivate ? 'yes' : 'no'} (${resolveAllowPrivate({ env, config }).source}) — SSRF guard blocks localhost/private/metadata by default`,
    'Config hot-reload: edits apply to new sessions/actions without restarting the MCP server.',
    `Pre-approved patterns: ${listPreapprovals(env).length} active (amivera --preapprovals)`,
    `Config file: ${config.configPath}`,
    '',
    'Change it any time:',
    '  npx amivera --choose-engine',
    '  npx amivera --engine firefox',
    '  npx amivera --engine chromium',
  ].join('\n');
}

export async function chooseEngineInteractive({ input = process.stdin, output = process.stdout, env = process.env } = {}) {
  const current = resolveEngine({ env });
  output.write('\nAmivera — choose your browser engine\n\n');
  ENGINE_CHOICES.forEach((choice, i) => {
    const marker = choice.id === current.engine ? ' (current)' : '';
    output.write(`  ${i + 1}. ${choice.label}${marker}\n     ${choice.description}\n`);
  });
  output.write('\nYour choice is saved and used for new sessions. You can change it any time.\n');

  const rl = readline.createInterface({ input, output });
  try {
    const answer = await new Promise((resolve) => {
      rl.question('\nChoose 1 or 2 [1]: ', resolve);
    });
    const trimmed = String(answer).trim().toLowerCase();
    let engine;
    if (trimmed === '' || trimmed === '1' || trimmed === 'firefox') engine = 'firefox';
    else if (trimmed === '2' || trimmed === 'chromium' || trimmed === 'chrome') engine = 'chromium';
    else throw new Error(`"${answer}" is not a choice. Run again and pick 1 (Firefox) or 2 (Chromium).`);
    const saved = saveConfig({ engine }, env);
    const label = ENGINE_CHOICES.find((c) => c.id === engine).label;
    output.write(`\nSaved: ${label} (${engine}) → ${saved.configPath}\n`);
    output.write(`One-time browser download if needed: npx playwright install ${engine}\n`);
    return { engine, configPath: saved.configPath };
  } finally {
    rl.close();
  }
}

/**
 * --doctor: check Node, config, strict/SSRF posture, browser installs,
 * and the download directory. Read-only except ensuring the default
 * download dir exists. Returns lines; never throws for a missing piece.
 */
export async function doctorReport(env = process.env) {
  const lines = [];
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  lines.push(`${nodeMajor >= 20 ? 'OK  ' : 'FAIL'} Node.js ${process.versions.node} (need >= 20)`);
  const config = loadConfig(env);
  lines.push(`${config.exists ? 'OK  ' : 'WARN'} Config ${config.configPath}${config.exists ? '' : ' (not created yet; defaults apply)'}`);
  const engine = resolveEngine({ env, config });
  lines.push(`OK   Engine: ${engine.engine} (source: ${engine.source})`);
  const strict = resolveStrictApproval({ env, config });
  lines.push(`${strict.strict ? 'OK  ' : 'WARN'} Strict approval: ${strict.strict ? 'ON' : 'OFF'} (source: ${strict.source}${strict.source === 'default' ? ', on by default since v0.8.0' : ''})`);
  const allowPrivate = resolveAllowPrivate({ env, config });
  lines.push(`${allowPrivate.allowPrivate ? 'WARN' : 'OK  '} SSRF guard: private/local/metadata hosts ${allowPrivate.allowPrivate ? 'ALLOWED' : 'blocked'} (allowPrivate source: ${allowPrivate.source})`);
  lines.push('OK   Downloads: gated off by default (allow_downloads:true per session, or human approval)');
  lines.push(`OK   Failure screenshots: ${env.AMIVERA_FAILURE_SCREENSHOTS === '0' ? 'OFF' : 'on failure'} (${env.AMIVERA_FAILURE_DIR || path.join(os.homedir(), '.amivera', 'failures')})`);
  lines.push('OK   Receipts: hash-chained per session (verify_receipts / export_receipts / replay_session)');
  lines.push('OK   Network/console capture: opt-in per session (capture_network / capture_console), secrets redacted');
  try {
    const { chromium, firefox } = await import('playwright');
    for (const [name, type] of [['firefox', firefox], ['chromium', chromium]]) {
      let exe = null;
      try { exe = type.executablePath(); } catch { exe = null; }
      const installed = Boolean(exe && fs.existsSync(exe));
      lines.push(`${installed ? 'OK  ' : 'WARN'} Browser ${name}: ${installed ? exe : `not downloaded — run: npx playwright install ${name}`}`);
    }
  } catch (err) {
    lines.push(`FAIL Playwright not importable: ${String(err?.message || err).split('\n')[0]}`);
  }
  const downloadDir = env.AMIVERA_DOWNLOAD_DIR || path.join(os.homedir(), '.amivera', 'downloads');
  try {
    fs.mkdirSync(downloadDir, { recursive: true });
    fs.accessSync(downloadDir, fs.constants.W_OK);
    lines.push(`OK   Download dir: ${downloadDir} (writable)`);
  } catch (err) {
    lines.push(`FAIL Download dir: ${downloadDir} (${String(err?.message || err).split('\n')[0]})`);
  }
  const pending = listPendingApprovals(env);
  lines.push(`OK   Pending approvals: ${pending.length}${pending.length ? ` — approve with: npx amivera --approve ${pending[0].id} or npx amivera --approval-ui` : ''}`);
  const pre = listPreapprovals(env);
  lines.push(`${pre.length ? 'WARN' : 'OK  '} Pre-approved patterns: ${pre.length} active${pre.length ? ` (${pre.map((r) => `"${r.pattern}" on ${r.domain} until ${r.expiresAt}`).join('; ')})` : ''}`);
  lines.push('OK   Uploads: gated off by default (allow_uploads:true per session, or human approval)');
  lines.push(`OK   Saved sessions: ${env.AMIVERA_SAVED_DIR || path.join(os.homedir(), '.amivera', 'saved-sessions')} (pause_session/resume_session; files contain cookies)`);
  return lines;
}

const HELP = `Amivera — the true friend for every AI.

Usage:
  amivera                     Start the MCP server (stdio) for your AI client
  amivera --choose-engine     Choose Firefox or Chromium (Chrome engine), saved
  amivera --engine <name>     Set + save engine: firefox | chromium
  amivera --show-config       Show current engine choice and its source
  amivera --approve <id>      Approve a strict-approval request (human only)
  amivera --pending-approvals List strict-approval requests waiting for a human
  amivera --approval-ui [port] Local approval web UI on 127.0.0.1 (token URL printed; approve/deny in your browser)
  amivera --preapprove <domain> "<pattern>" [minutes]
                              Pre-approve irreversible targets matching pattern on domain (default 30 min, max 24 h)
  amivera --preapprovals      List active pre-approved patterns
  amivera --revoke-preapproval <id|all>  Revoke a pre-approved pattern
  amivera --strict-approval   Turn strict approval on (saved; it is ON by default)
  amivera --no-strict-approval Turn strict approval OFF (saved; opt-out)
  amivera --doctor            Check Node, config, strict/SSRF posture, browsers, download dir
  amivera --print-config <client>  Print MCP config: claude-desktop | claude-code | cursor | vscode | opencode | generic
  amivera init <client>       Write/merge MCP config into the client file (backup first; --dry-run to preview, --path <file> to override)
  amivera --help              This help

Engine resolution: open_session engine > AMIVERA_ENGINE env > saved config
(~/.amivera/config.json) > Firefox default.

Strict approval is ON by default (v0.8.0): irreversible actions return
an approval id; a human runs "amivera --approve <id>" and the AI
retries with approval_id. approved:true from the AI alone is NOT
enough. Opt out: --no-strict-approval, AMIVERA_STRICT_APPROVAL=0,
config "strictApproval": false, or open_session strict_approval:false.

Pre-approved patterns (v1.1.0): "amivera --preapprove shop.example.com
\"Add to cart\" 30" auto-allows matching irreversible targets on that
domain until expiry. Human CLI only; no MCP tool can create one.
List/revoke: --preapprovals / --revoke-preapproval <id|all>.
Approval UI: "amivera --approval-ui" serves approve/deny buttons on
127.0.0.1 only, behind a random token in the printed URL.

SSRF guard: localhost, private/loopback/link-local IPs, *.local and
cloud metadata endpoints are blocked by default (navigation,
subresources, downloads). Opt in: allow_private:true,
AMIVERA_ALLOW_PRIVATE=1, or name the exact host in allowed_domains.

Downloads are gated off by default: allow_downloads:true per session,
or one human approval per download click. Uploads likewise:
allow_uploads:true per session, or human approval per upload.

Config (~/.amivera/config.json) is hot-reloaded: edits apply to new
sessions/actions without restarting the MCP server.
`;

export async function runCli(argv, { env = process.env, input = process.stdin, output = process.stdout } = {}) {
  const parsed = parseArgs(argv);
  switch (parsed.command) {
    case 'help':
      output.write(HELP);
      return parsed;
    case 'show-config':
      output.write(`${formatConfig(env)}\n`);
      return parsed;
    case 'set-engine': {
      const saved = saveConfig({ engine: parsed.engine }, env);
      const label = ENGINE_CHOICES.find((c) => c.id === parsed.engine).label;
      output.write(`Saved engine: ${label} (${parsed.engine}) → ${saved.configPath}\n`);
      output.write(`One-time browser download if needed: npx playwright install ${parsed.engine}\n`);
      return parsed;
    }
    case 'choose-engine': {
      if (!input.isTTY) {
        throw new Error('--choose-engine needs an interactive terminal. Use "amivera --engine firefox" or "amivera --engine chromium" instead.');
      }
      await chooseEngineInteractive({ input, output, env });
      return parsed;
    }
    case 'approve': {
      const record = approvePending(parsed.approvalId, env);
      output.write(`Approved: ${record.action} "${record.target}" (${record.id})\n`);
      output.write('The AI can now retry once with this approval_id. It expires in 10 minutes.\n');
      return parsed;
    }
    case 'pending-approvals': {
      const pending = listPendingApprovals(env);
      if (!pending.length) output.write('No pending approval requests.\n');
      for (const r of pending) {
        output.write(`${r.id}  ${r.action} "${r.target}"  ${r.url || ''}  expires ${r.expiresAt}\n`);
      }
      return parsed;
    }
    case 'approval-ui': {
      const ui = await startApprovalUi({ port: parsed.port, env });
      output.write(`Amivera approval UI (this computer only):\n  ${ui.url}\n`);
      output.write('Open that exact URL to approve/deny pending requests. Keep the token private. Ctrl+C to stop.\n');
      return { ...parsed, url: ui.url, port: ui.port, close: ui.close, server: ui.server };
    }
    case 'preapprove': {
      const record = addPreapproval(
        { domain: parsed.domain, pattern: parsed.pattern, minutes: parsed.minutes }, env,
      );
      output.write(`Pre-approved: "${record.pattern}" on ${record.domain} for ${record.minutes} minutes (until ${record.expiresAt})\n`);
      output.write(`Id: ${record.id} — revoke with: npx amivera --revoke-preapproval ${record.id}\n`);
      return { ...parsed, record };
    }
    case 'preapprovals': {
      const pre = listPreapprovals(env);
      if (!pre.length) output.write('No active pre-approved patterns.\n');
      for (const r of pre) {
        output.write(`${r.id}  "${r.pattern}" on ${r.domain}  expires ${r.expiresAt}\n`);
      }
      return { ...parsed, preapprovals: pre };
    }
    case 'revoke-preapproval': {
      const result = revokePreapproval(parsed.id, env);
      output.write(`Revoked ${result.revoked} pre-approval(s); ${result.remaining} remaining.\n`);
      return { ...parsed, result };
    }
    case 'doctor': {
      const lines = await doctorReport(env);
      output.write(`Amivera doctor\n${lines.join('\n')}\n`);
      return parsed;
    }
    case 'print-config':
      output.write(`${printConfig(parsed.client)}\n`);
      return parsed;
    case 'init': {
      const result = initClient(parsed.client, { env, dryRun: parsed.dryRun, path: parsed.path });
      if (result.action === 'print-only' || result.action === 'refused-invalid-json') {
        output.write(`${result.note}\n${result.snippet}\n`);
      } else if (result.action === 'dry-run') {
        output.write(`Dry run — would write ${result.path}:\n${result.json}`);
      } else if (result.action === 'already-configured') {
        output.write(`Already configured: ${result.path}\n${result.note}\n`);
      } else {
        output.write(`${result.action === 'created' ? 'Created' : 'Merged into'} ${result.path}\n`);
        if (result.backup) output.write(`Backup of previous file: ${result.backup}\n`);
        output.write(`${result.note}\n`);
      }
      return { ...parsed, result };
    }
    case 'set-strict-approval': {
      const saved = saveConfig({ strictApproval: parsed.strict }, env);
      output.write(`Strict approval ${parsed.strict ? 'ON' : 'OFF'} → ${saved.configPath}\n`);
      if (parsed.strict) output.write('Irreversible actions will need: npx amivera --approve <id>\n');
      else output.write('Warning: approved=true from the AI will be accepted. Keep client tool-permission prompts on.\n');
      return parsed;
    }
    default:
      return parsed; // 'mcp' handled by caller
  }
}
