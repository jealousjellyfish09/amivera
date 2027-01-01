/**
 * Amivera persistent config: ~/.amivera/config.json
 *
 * The one choice stored today is the browser engine, so people who
 * prefer the Chrome engine can pick it once and Amivera remembers.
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
    return { ...(engine ? { engine } : {}), configPath, exists: true };
  } catch {
    return { configPath, exists: false };
  }
}

export function saveConfig(patch, env = process.env) {
  const configPath = getConfigPath(env);
  const current = loadConfig(env);
  const next = { ...(current.engine ? { engine: current.engine } : {}), ...patch };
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
