/**
 * Amivera strict approval: a human, not the AI, approves irreversible
 * actions. ON BY DEFAULT since v0.8.0.
 *
 * approved:true from the AI is NOT enough. Amivera writes a pending
 * approval request to ~/.amivera/approvals/<id>.json and returns its
 * id. A human reviews it (pending_approvals tool lists them with the
 * exact command) and runs:
 *
 *   npx amivera --approve <id>
 *
 * That marks the file approved. The AI retries with approval_id=<id>;
 * the approval is consumed (file deleted) so it works exactly once,
 * is bound to the exact action + target, and expires after 10 minutes.
 * The AI cannot approve its own request through any MCP tool —
 * approval only happens via the human CLI.
 *
 * Pre-approved patterns (v1.1): a human may run
 *   npx amivera --preapprove <domain> "<pattern>" [minutes]
 * to auto-allow matching irreversible targets on that domain until
 * expiry (default 30 min, max 24 h). Stored in config, hot-reloaded,
 * listable/revocable by CLI only — no MCP tool can create one.
 * A local approval web UI (npx amivera --approval-ui, 127.0.0.1 +
 * token URL) can approve/deny pending requests; see approval-ui.js.
 *
 * Explicit opt-out restores approved:true: open_session
 * strict_approval:false, AMIVERA_STRICT_APPROVAL=0,
 * "strictApproval": false in config, or `amivera --no-strict-approval`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getConfigPath, loadConfig, saveConfig } from './config.js';

export const APPROVAL_TTL_MS = 10 * 60 * 1000;

export function getApprovalDir(env = process.env) {
  if (env.AMIVERA_APPROVAL_DIR) return env.AMIVERA_APPROVAL_DIR;
  return path.join(path.dirname(getConfigPath(env)), 'approvals');
}

function approvalPath(id, env) {
  const safe = String(id).replace(/[^a-zA-Z0-9-]/g, '');
  return path.join(getApprovalDir(env), `${safe}.json`);
}

export function createPendingApproval({ action, target, url, sessionId }, env = process.env) {
  const id = randomUUID();
  const now = Date.now();
  const record = {
    id,
    status: 'pending',
    action,
    target: target || null,
    url: url || null,
    sessionId: sessionId || null,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + APPROVAL_TTL_MS).toISOString(),
  };
  fs.mkdirSync(getApprovalDir(env), { recursive: true });
  fs.writeFileSync(approvalPath(id, env), `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return record;
}

export function listPendingApprovals(env = process.env) {
  const dir = getApprovalDir(env);
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  const records = [];
  for (const file of files) {
    try {
      const record = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'));
      if (record.status === 'pending' && Date.parse(record.expiresAt) > Date.now()) records.push(record);
    } catch {
      /* ignore unreadable files */
    }
  }
  return records.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** Human side: mark a pending request approved. Called only from the CLI. */
export function approvePending(id, env = process.env) {
  const file = approvalPath(id, env);
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`No pending approval with id "${id}". Run "amivera --pending-approvals" to list requests.`);
  }
  if (Date.parse(record.expiresAt) <= Date.now()) {
    fs.rmSync(file, { force: true });
    throw new Error(`Approval ${id} expired. Ask the AI to retry the action to create a fresh request.`);
  }
  record.status = 'approved';
  record.approvedAt = new Date().toISOString();
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return record;
}

/**
 * AI side: consume a human-approved request exactly once. The request
 * must match the action and target being retried, so an approval for
 * one action cannot be replayed for a different one.
 */
export function consumeApproval(id, { action, target }, env = process.env) {
  if (!id) return { ok: false, reason: 'missing' };
  const file = approvalPath(id, env);
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return { ok: false, reason: 'unknown_id' };
  }
  if (Date.parse(record.expiresAt) <= Date.now()) {
    fs.rmSync(file, { force: true });
    return { ok: false, reason: 'expired' };
  }
  if (record.status === 'denied') return { ok: false, reason: 'denied' };
  if (record.status !== 'approved') return { ok: false, reason: 'not_approved' };
  if (record.action !== action || (record.target || null) !== (target || null)) {
    return { ok: false, reason: 'mismatch' };
  }
  fs.rmSync(file, { force: true }); // one-time use
  return { ok: true, record };
}

/** Human side: deny a pending request. Called only from CLI / approval UI. */
export function denyPending(id, env = process.env) {
  const file = approvalPath(id, env);
  let record;
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`No pending approval with id "${id}". Run "amivera --pending-approvals" to list requests.`);
  }
  record.status = 'denied';
  record.deniedAt = new Date().toISOString();
  fs.writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  return record;
}

// --- Pre-approved patterns (v1.1) ---

function prunePreapprovals(list, now = Date.now()) {
  return (Array.isArray(list) ? list : []).filter(
    (r) => r && r.domain && r.pattern && Date.parse(r.expiresAt) > now,
  );
}

/** Active (unexpired) pre-approvals from config. Read fresh every call. */
export function listPreapprovals(env = process.env) {
  return prunePreapprovals(loadConfig(env).preapprovals);
}

/**
 * Human side: pre-approve irreversible targets matching `pattern`
 * (case-insensitive substring, or * wildcard) on `domain`
 * (exact host or parent domain) for `minutes` (default 30, max 1440).
 */
export function addPreapproval({ domain, pattern, minutes = 30 }, env = process.env) {
  const host = String(domain || '').trim().toLowerCase().replace(/^\*\./, '');
  const pat = String(pattern || '').trim();
  if (!host || !pat) throw new Error('Usage: amivera --preapprove <domain> "<pattern>" [minutes]');
  const mins = Math.max(1, Math.min(1440, Number(minutes) || 30));
  const now = Date.now();
  const record = {
    id: randomUUID(),
    domain: host,
    pattern: pat,
    minutes: mins,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + mins * 60000).toISOString(),
  };
  const next = [...listPreapprovals(env), record];
  saveConfig({ preapprovals: next }, env);
  return record;
}

/** Human side: revoke one pre-approval by id (or "all"). */
export function revokePreapproval(id, env = process.env) {
  const current = listPreapprovals(env);
  const next = id === 'all' ? [] : current.filter((r) => r.id !== id);
  if (next.length === current.length) {
    throw new Error(`No active pre-approval with id "${id}". Run "amivera --preapprovals" to list them.`);
  }
  saveConfig({ preapprovals: next }, env);
  return { revoked: current.length - next.length, remaining: next.length };
}

function patternMatches(pattern, target) {
  const pat = String(pattern).toLowerCase();
  const text = String(target || '').toLowerCase();
  if (!pat.includes('*')) return text.includes(pat);
  const regex = new RegExp(`^${pat.split('*').map((part) => part.replace(/[.*+?^${'${}'}()|[\]\\]/g, '\\$&')).join('.*')}$`);
  return regex.test(text);
}

/**
 * Does an active human pre-approval cover this target on this host?
 * Returns the matching record or null. Expired entries never match.
 */
export function matchPreapproval({ domain, target }, env = process.env) {
  const host = String(domain || '').toLowerCase();
  if (!host) return null;
  return listPreapprovals(env).find(
    (r) => (host === r.domain || host.endsWith(`.${r.domain}`)) && patternMatches(r.pattern, target),
  ) || null;
}
