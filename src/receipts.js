/**
 * Tamper-evident receipts (v1.0.0).
 *
 * Every receipt in a session is hash-chained: each receipt carries a
 * per-session sequence number, the previous receipt's hash, and its
 * own SHA-256 hash over the canonical JSON of the receipt (hash field
 * excluded). Editing, deleting, inserting, or reordering a receipt in
 * an exported log breaks the chain at that point, and verifyReceipts
 * names the first break.
 *
 * Honest scope: this is tamper-EVIDENT, not tamper-proof. There is no
 * signing key in Phase 1, so someone who can rewrite the whole log
 * can recompute a fresh chain. What it proves is that a log you were
 * given has not been quietly edited since export — compare the head
 * hash out-of-band for stronger assurance.
 */
import { createHash } from 'node:crypto';

/** Deterministic JSON: sorted keys, undefined dropped, like JSON.stringify. */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v === undefined ? null : v)).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function sha256Hex(text) {
  return createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/** Chain anchor for a session's first receipt. */
export function genesisHash(sessionId) {
  return sha256Hex(`amivera-receipts-genesis:${sessionId}`);
}

/** Hash of a receipt with its `hash` field excluded (prevHash included). */
export function hashReceipt(receipt) {
  const { hash: _hash, ...rest } = receipt || {};
  return sha256Hex(canonicalJson(rest));
}

/**
 * Verify one session's receipt chain (receipts in recorded order).
 * Returns { valid, count, headHash, brokenAt?, reason? }.
 */
export function verifyReceiptChain(receipts) {
  const list = Array.isArray(receipts) ? receipts : [];
  if (!list.length) return { valid: true, count: 0, headHash: null, note: 'No receipts to verify.' };
  const sessionId = list[0].sessionId;
  let prevHash = genesisHash(sessionId);
  for (let i = 0; i < list.length; i += 1) {
    const r = list[i];
    const broken = (reason) => ({
      valid: false, count: list.length, headHash: list.at(-1)?.hash || null,
      brokenAt: { index: i, seq: r.seq ?? null, id: r.id || null, action: r.action || null },
      reason,
    });
    if (r.sessionId !== sessionId) return broken(`receipt ${i} belongs to a different session (${r.sessionId})`);
    if (r.seq !== i + 1) return broken(`receipt ${i} has seq ${r.seq}, expected ${i + 1} (deleted, inserted, or reordered receipt)`);
    if (r.prevHash !== prevHash) return broken(`receipt seq ${r.seq} prevHash does not match the previous receipt hash (chain break)`);
    if (!r.hash || hashReceipt(r) !== r.hash) return broken(`receipt seq ${r.seq} hash does not match its contents (edited receipt)`);
    prevHash = r.hash;
  }
  return { valid: true, count: list.length, headHash: prevHash };
}

/** Verify receipts possibly spanning sessions; groups by sessionId. */
export function verifyReceipts(receipts) {
  const list = Array.isArray(receipts) ? receipts : [];
  const bySession = new Map();
  for (const r of list) {
    if (!bySession.has(r.sessionId)) bySession.set(r.sessionId, []);
    bySession.get(r.sessionId).push(r);
  }
  const sessions = [...bySession.entries()].map(([sessionId, rs]) => ({
    sessionId, ...verifyReceiptChain(rs),
  }));
  const broken = sessions.find((s) => !s.valid);
  return {
    valid: !broken,
    count: list.length,
    sessions,
    ...(broken ? { brokenAt: broken.brokenAt, reason: broken.reason } : {}),
    note: 'Tamper-evident hash chain (SHA-256, canonical JSON). Editing/deleting/reordering breaks the chain; a full rewrite can recompute it — compare headHash out-of-band for stronger assurance.',
  };
}

/** Export envelope for a receipt log (JSON file/string). */
export function exportReceiptLog(receipts, { sessionId = null, exportedAt = new Date().toISOString(), version = null } = {}) {
  const list = Array.isArray(receipts) ? receipts : [];
  const verification = verifyReceipts(list);
  return {
    format: 'amivera-receipts',
    formatVersion: 1,
    ...(version ? { amiveraVersion: version } : {}),
    exportedAt,
    sessionId,
    count: list.length,
    headHashes: Object.fromEntries(verification.sessions.map((s) => [s.sessionId, s.headHash])),
    verification: { valid: verification.valid, ...(verification.reason ? { reason: verification.reason } : {}) },
    receipts: list,
  };
}

const REDACTED = '[redacted]';
const SECRET_FIELD = /pass(word)?|secret|token|api[-_]?key|credential|auth|cookie|session[-_]?id/i;

/** Redact secret-looking values from a replay descriptor. */
export function redactReplay(replay) {
  if (!replay || typeof replay !== 'object') return replay ?? null;
  const out = { ...replay };
  if (out.fields && typeof out.fields === 'object') {
    out.fields = Object.fromEntries(Object.entries(out.fields).map(([k, v]) => [
      k, SECRET_FIELD.test(k) ? REDACTED : v,
    ]));
    if (Object.values(out.fields).includes(REDACTED)) out.redacted = true;
  }
  if (typeof out.url === 'string') out.url = redactUrl(out.url);
  return out;
}

/** Redact secret-looking query params in a URL string. */
export function redactUrl(url) {
  try {
    const parsed = new URL(url);
    for (const key of [...parsed.searchParams.keys()]) {
      if (SECRET_FIELD.test(key)) parsed.searchParams.set(key, REDACTED);
    }
    if (parsed.password) parsed.password = REDACTED;
    return parsed.href;
  } catch {
    return url;
  }
}

/**
 * Derive a dry-run replay plan from receipts: the ordered steps an
 * agent would re-issue, with expected status per step. Receipts
 * without a replay descriptor (downloads, close) are listed as
 * informational. Secret field values were redacted at record time,
 * so a replayed fill needs the human/agent to supply them again.
 */
export function replayPlan(receipts) {
  const list = Array.isArray(receipts) ? receipts : [];
  return list.map((r) => ({
    seq: r.seq ?? null,
    receiptId: r.id || null,
    action: r.action,
    replayable: Boolean(r.replay),
    ...(r.replay ? { step: r.replay } : { note: 'Informational receipt; nothing to re-issue.' }),
    expected: { success: r.success, status: r.status },
    beforeUrl: r.before?.url || null,
    afterUrl: r.after?.url || null,
    hash: r.hash || null,
  }));
}
