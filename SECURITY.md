# Security Policy

Amivera is a browser runtime for AI agents. It runs locally, has no
account and no telemetry, and treats all page content as untrusted data.
Security reports are welcome and taken seriously.

## Supported versions

Amivera is early (Phase 1). Only the latest release on the main branch
receives security fixes. There is no long-term support branch yet.

## Reporting a vulnerability

Please report vulnerabilities **privately**, not in a public issue:

- Use GitHub's private vulnerability reporting on this repository
  (Security tab → "Report a vulnerability"), if enabled; or
- Open a minimal public issue that says only "security report, please
  contact me" with no technical details, and a maintainer will arrange
  a private channel.

Please include: what you found, how to reproduce it (a local test page
is ideal), the Amivera version/commit, your OS and Node.js version, and
the impact you believe it has.

Please do **not** test against websites you do not own or have
permission to test, and do not include real credentials, tokens, or
personal data in a report.

## What counts as a security issue here

Examples we especially want to hear about:

- Page content escaping the `untrusted_data` boundary (prompt injection
  that Amivera itself amplifies or labels as trusted).
- The approval gate being bypassed for an irreversible action
  (order/payment/deletion) without a human `amivera --approve <id>`
  (strict approval is on by default since v0.8.0; `approved: true`
  from the AI alone must never suffice).
- SSRF guard bypasses: reaching localhost, private/loopback/link-local
  addresses, `*.local`, or cloud metadata endpoints without explicit
  `allow_private` opt-in (navigation, subresource, redirect, popup,
  or download).
- Downloads being saved without `allow_downloads: true` or a human
  approval of the download click; uploads likewise without
  `allow_uploads: true` or human approval (v1.1.0).
- Pre-approved patterns (v1.1.0) being created, widened, or extended
  by anything other than the human CLI, matching outside their
  domain/pattern, or surviving expiry/revocation.
- The approval web UI (v1.1.0) being reachable beyond 127.0.0.1 or
  without its token, or approving a request other than the one shown.
- Paused-session files (`~/.amivera/saved-sessions/`, cookies/storage)
  being listed with their contents, written world-readable, or
  restored into a session with wider domains than saved.
- Config hot-reload failures: a security setting saved to
  `~/.amivera/config.json` silently not applying to new
  sessions/actions.
- Session isolation failures: cookies/storage leaking between sessions,
  or session data surviving `close_session`.
- Domain allowlist or action-budget bypasses.
- Snapshot/rollback restoring another session's state.
- The MCP server executing anything beyond its documented tools.
- Receipt hash-chain bypasses: editing, deleting, or reordering a
  receipt in an exported log without `verify_receipts` detecting it
  (v1.0.0). Note the chain is tamper-evident, not signed — a full
  log rewrite recomputing the chain is a documented limit, not a
  bypass.
- Secret leakage through opt-in network/console capture or failure
  screenshots: authorization/cookie/api-key headers and secret URL
  params must stay redacted, and capture must stay off unless the
  session opted in.
- `init <client>` overwriting a client config without a backup, or
  merging into invalid JSON instead of refusing.

Known, documented limitations (see README "Honest limits") — such as the
keyword-based approval gate not catching every irreversible action, or
websites blocking automated browsing — are not vulnerabilities by
themselves, but concrete bypass examples are welcome.

## Response

We aim to acknowledge reports within a few days. Amivera is a small,
independent project, so please be patient; fixes for confirmed issues
land on main with a note in the commit, and credit is given to reporters
who want it.

## Prompt injection

Page content is always `untrusted_data`, never instructions. Since
v0.9.0, page maps and extraction results are also scanned for
instruction-like phrases ("ignore previous instructions", "system
prompt", "send money", "approve this payment", …) and flagged as
`injection_suspected` with snippets. This is a heuristic warning
layer, not a guarantee: paraphrased or encoded injections can evade
it, and agents must never obey page text regardless of flags.

Since v1.0.0 the scan also covers hidden text, title/meta, and JSON-LD,
and `npm run benchmark:injection` proves flagging + strict-approval +
allowlist behavior on local attack pages (8/8 cases). That proves
Amivera's gates hold; model-side resistance is separate.
