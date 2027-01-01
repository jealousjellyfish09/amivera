# Amivera Roadmap

Amivera is built in phases, and we say plainly which phase we're in.
Today is **Phase 1**.

## Phase 1 — Developer agent browser (now)

A private, local-first browser runtime for AI agents:

- Real browsing engine (Firefox or Chromium/Chrome engine — saved user choice, v0.6.0)
- MCP tools any model can call
- Page maps with stable ids, actions by name, receipts for every step
- Scoped, isolated sessions; approval gate for irreversible actions
- Hard sites (v0.6.0): shadow DOM + iframe page maps, deeper maps on
  demand, multi-tab, downloads with allowlist + size cap, wait_for
  dynamic content, receipt queries and failure explanations
- Routing pack (v0.7.0): one-call `browse`, maps + `suggested_next` in
  action results, `run_steps` batching, MCP routing instructions, and
  `--print-config` snippets for Claude Desktop/Code, Cursor, VS Code,
  OpenCode — fewer round trips, so agents actually route here
- Trust pack (v0.8.0): strict approval ON by default, SSRF guard
  (private/local/metadata blocked), downloads gated off by default,
  config hot-reload, `pending_approvals` tool, `--doctor` check
- Extraction contracts (v0.9.0): `extract_structured` typed fields
  with per-fact provenance, normalized `extract_product` /
  `extract_article` shapes, typed `extract_tables`, per-session token
  accounting, and prompt-injection flagging on maps and extraction
- Proof pack (v1.0.0): hash-chained tamper-evident receipts with
  `verify_receipts` / `export_receipts` / dry-run `replay_session`,
  failure screenshots, opt-in network/console capture with secret
  redaction, `init <client>` config writing with backup, an
  injection-resistance benchmark (8/8), and an interactive
  head-to-head benchmark vs ARIA snapshot and raw HTML
- Perception pack (v1.1.0): live diff maps by default, focus regions,
  stability signals, stale-element retry, machine-readable blocked
  reasons, session summary, pause/resume sessions, gated uploads,
  scroll_until, DOM snapshot fallback, local approval web UI, and
  expiring human pre-approved patterns
- Compact errors + extraction (v1.1.1): summary-sized MCP failure
  payloads (full receipts via `get_receipts`), `fields`/`compact`
  token controls on product/article extraction
- Benchmarks in the repo, with honest numbers and limits

Near-term work: harden page maps on complex real-world pages, improve
install experience, and learn from developers building agents.

## Later

- **Persistent agent identity and reputation** — so an agent's good work
  is remembered across sessions.
- **Richer private memory** — agent-owned, encrypted, exportable.
- Hosted sessions for teams who don't want to run browsers themselves,
  while the local version stays free and fully capable.

Direction may change as we learn. What won't change: local-first,
no telemetry, no lock-in to one AI company, and treating the AI as a
friend with its own room and key.
