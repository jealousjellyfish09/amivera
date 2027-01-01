/**
 * Amivera CLI flags. With no arguments the bin starts the MCP server
 * (stdio); these flags are for humans choosing their browser engine:
 *
 *   npx amivera --choose-engine     interactive Firefox / Chromium chooser
 *   npx amivera --engine chromium   set + save engine (firefox|chromium|chrome)
 *   npx amivera --show-config       print current choice and where it came from
 *   npx amivera --help
 */
import readline from 'node:readline';
import { ENGINE_CHOICES, loadConfig, normalizeEngine, resolveEngine, saveConfig } from './config.js';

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
    case '--help':
    case '-h':
    case 'help':
      return { command: 'help' };
    default:
      throw new Error(`Unknown argument "${first}". Run "amivera --help".`);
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

const HELP = `Amivera — the true friend for every AI.

Usage:
  amivera                     Start the MCP server (stdio) for your AI client
  amivera --choose-engine     Choose Firefox or Chromium (Chrome engine), saved
  amivera --engine <name>     Set + save engine: firefox | chromium
  amivera --show-config       Show current engine choice and its source
  amivera --help              This help

Engine resolution: open_session engine > AMIVERA_ENGINE env > saved config
(~/.amivera/config.json) > Firefox default.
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
    default:
      return parsed; // 'mcp' handled by caller
  }
}
