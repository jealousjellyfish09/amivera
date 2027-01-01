/**
 * Amivera CLI flags. With no arguments the bin starts the MCP server
 * (stdio); these flags are for humans choosing their browser engine:
 *
 *   npx amivera --choose-engine     interactive Firefox / Chromium chooser
 *   npx amivera --engine chromium   set + save engine (firefox|chromium|chrome)
 *   npx amivera --show-config       print current choice and where it came from
 *   npx amivera --approve <id>      human approves a strict-approval request
 *   npx amivera --pending-approvals list strict-approval requests waiting
 *   npx amivera --strict-approval   require human CLI approval (saved)
 *   npx amivera --print-config <client>  MCP config snippet for your AI client
 *   npx amivera --doctor            health/config/browser check
 *   npx amivera --help
 */
import readline from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ENGINE_CHOICES, loadConfig, normalizeEngine, resolveAllowPrivate, resolveEngine, resolveStrictApproval, saveConfig } from './config.js';
import { approvePending, listPendingApprovals } from './approval.js';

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
  lines.push(`OK   Pending approvals: ${pending.length}${pending.length ? ` — approve with: npx amivera --approve ${pending[0].id}` : ''}`);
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
  amivera --strict-approval   Turn strict approval on (saved; it is ON by default)
  amivera --no-strict-approval Turn strict approval OFF (saved; opt-out)
  amivera --doctor            Check Node, config, strict/SSRF posture, browsers, download dir
  amivera --print-config <client>  Print MCP config: claude-desktop | claude-code | cursor | vscode | opencode | generic
  amivera --help              This help

Engine resolution: open_session engine > AMIVERA_ENGINE env > saved config
(~/.amivera/config.json) > Firefox default.

Strict approval is ON by default (v0.8.0): irreversible actions return
an approval id; a human runs "amivera --approve <id>" and the AI
retries with approval_id. approved:true from the AI alone is NOT
enough. Opt out: --no-strict-approval, AMIVERA_STRICT_APPROVAL=0,
config "strictApproval": false, or open_session strict_approval:false.

SSRF guard: localhost, private/loopback/link-local IPs, *.local and
cloud metadata endpoints are blocked by default (navigation,
subresources, downloads). Opt in: allow_private:true,
AMIVERA_ALLOW_PRIVATE=1, or name the exact host in allowed_domains.

Downloads are gated off by default: allow_downloads:true per session,
or one human approval per download click.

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
    case 'doctor': {
      const lines = await doctorReport(env);
      output.write(`Amivera doctor\n${lines.join('\n')}\n`);
      return parsed;
    }
    case 'print-config':
      output.write(`${printConfig(parsed.client)}\n`);
      return parsed;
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
