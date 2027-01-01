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
 * Explicit opt-out restores approved:true: open_session
 * strict_approval:false, AMIVERA_STRICT_APPROVAL=0,
 * "strictApproval": false in config, or `amivera --no-strict-approval`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { getConfigPath } from './config.js';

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
  if (record.status !== 'approved') return { ok: false, reason: 'not_approved' };
  if (record.action !== action || (record.target || null) !== (target || null)) {
    return { ok: false, reason: 'mismatch' };
  }
  fs.rmSync(file, { force: true }); // one-time use
  return { ok: true, record };
}
