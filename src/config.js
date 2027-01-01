/**
 * Amivera persistent config: ~/.amivera/config.json
 *
 * Stored choices: browser engine, strict approval, allow-private,
 * and human pre-approved approval patterns (v1.1, expiring).
 * Config is re-read from disk on every session/action resolution
 * (hot-reload): editing this file mid-process applies to the next
 * session/action, no MCP server restart needed.
 * AMIVERA_CONFIG_PATH overrides the location (used by tests).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ENGINE_CHOICES = [
  {
    id: 'firefox',
    label: 'Firefox',
    description: 'Recommended: independent engine, privacy-first, not controlled by Google.',
  },
  {
    id: 'chromium',
    label: 'Chromium (Chrome engine)',
    description: 'Chrome-compatible engine for sites that work best in Chrome. This is Chromium, not Google Chrome itself.',
  },
];

export function normalizeEngine(value) {
  if (value === undefined || value === null || value === '') return null;
  const v = String(value).trim().toLowerCase();
  if (v === 'chrome') return 'chromium'; // friendly alias; honest label stays Chromium
  if (v === 'firefox' || v === 'chromium') return v;
  throw new Error(`Unknown engine "${value}". Use "firefox" or "chromium" (Chrome engine).`);
}

export function getConfigPath(env = process.env) {
  if (env.AMIVERA_CONFIG_PATH) return env.AMIVERA_CONFIG_PATH;
  return path.join(os.homedir(), '.amivera', 'config.json');
}

export function loadConfig(env = process.env) {
  const configPath = getConfigPath(env);
  try {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const engine = normalizeEngine(parsed.engine);
    return {
      ...(engine ? { engine } : {}),
      ...(typeof parsed.strictApproval === 'boolean' ? { strictApproval: parsed.strictApproval } : {}),
      ...(typeof parsed.allowPrivate === 'boolean' ? { allowPrivate: parsed.allowPrivate } : {}),
      ...(Array.isArray(parsed.preapprovals) ? { preapprovals: parsed.preapprovals } : {}),
      configPath, exists: true,
    };
  } catch {
    return { configPath, exists: false };
  }
}

export function saveConfig(patch, env = process.env) {
  const configPath = getConfigPath(env);
  const current = loadConfig(env);
  const next = {
    ...(current.engine ? { engine: current.engine } : {}),
    ...(typeof current.strictApproval === 'boolean' ? { strictApproval: current.strictApproval } : {}),
    ...(typeof current.allowPrivate === 'boolean' ? { allowPrivate: current.allowPrivate } : {}),
    ...(Array.isArray(current.preapprovals) && current.preapprovals.length ? { preapprovals: current.preapprovals } : {}),
    ...patch,
  };
  if (typeof next.strictApproval !== 'boolean') delete next.strictApproval;
  if (typeof next.allowPrivate !== 'boolean') delete next.allowPrivate;
  if (!Array.isArray(next.preapprovals) || !next.preapprovals.length) delete next.preapprovals;
  if (next.engine) next.engine = normalizeEngine(next.engine);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return { ...next, configPath, exists: true };
}

/**
 * Resolution order: explicit param > AMIVERA_ENGINE env > saved config
 * > firefox default. Returns { engine, source }.
 */
export function resolveEngine({ param, env = process.env, config } = {}) {
  const fromParam = normalizeEngine(param);
  if (fromParam) return { engine: fromParam, source: 'param' };
  const fromEnv = normalizeEngine(env.AMIVERA_ENGINE);
  if (fromEnv) return { engine: fromEnv, source: 'env' };
  const cfg = config ?? loadConfig(env);
  const fromConfig = normalizeEngine(cfg.engine);
  if (fromConfig) return { engine: fromConfig, source: 'config' };
  return { engine: 'firefox', source: 'default' };
}

/**
 * Strict approval is ON by default (v0.8.0): irreversible actions need
 * a human to run `amivera --approve <id>`; approved:true from the AI
 * is not enough. Opt out explicitly: param false,
 * AMIVERA_STRICT_APPROVAL=0, "strictApproval": false in config, or
 * `amivera --no-strict-approval`. Re-read from disk every call.
 */
export function resolveStrictApproval({ param, env = process.env, config } = {}) {
  if (param !== undefined && param !== null) return { strict: Boolean(param), source: 'param' };
  const fromEnv = String(env.AMIVERA_STRICT_APPROVAL || '').trim().toLowerCase();
  if (fromEnv === '1' || fromEnv === 'true' || fromEnv === 'yes') return { strict: true, source: 'env' };
  if (fromEnv === '0' || fromEnv === 'false' || fromEnv === 'no') return { strict: false, source: 'env' };
  const cfg = config ?? loadConfig(env);
  if (typeof cfg.strictApproval === 'boolean') return { strict: cfg.strictApproval, source: 'config' };
  return { strict: true, source: 'default' };
}

/**
 * Private/local network access (SSRF guard) is OFF by default:
 * localhost, private/loopback/link-local IPs, *.local and cloud
 * metadata endpoints are blocked. Opt in explicitly: param true,
 * AMIVERA_ALLOW_PRIVATE=1, "allowPrivate": true in config, or by
 * naming the exact host in a session's allowed_domains.
 */
export function resolveAllowPrivate({ param, env = process.env, config } = {}) {
  if (param !== undefined && param !== null) return { allowPrivate: Boolean(param), source: 'param' };
  const fromEnv = String(env.AMIVERA_ALLOW_PRIVATE || '').trim().toLowerCase();
  if (fromEnv === '1' || fromEnv === 'true' || fromEnv === 'yes') return { allowPrivate: true, source: 'env' };
  if (fromEnv === '0' || fromEnv === 'false' || fromEnv === 'no') return { allowPrivate: false, source: 'env' };
  const cfg = config ?? loadConfig(env);
  if (typeof cfg.allowPrivate === 'boolean') return { allowPrivate: cfg.allowPrivate, source: 'config' };
  return { allowPrivate: false, source: 'default' };
}
