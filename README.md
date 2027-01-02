<p align="center"><img src="assets/logo.png" alt="Amivera logo" width="140"></p>

# Amivera

**The true friend for every AI.**

**Watch the 30-second launch demo:**

https://github.com/user-attachments/assets/640c81fc-2c96-42d8-942e-31cce72cbccf



[![npm](https://img.shields.io/npm/v/amivera?color=0d9488&label=npm)](https://www.npmjs.com/package/amivera)
[![MCP Registry](https://img.shields.io/badge/MCP%20Registry-io.github.jealousjellyfish09%2Famivera-0f766e)](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.jealousjellyfish09/amivera)
[![GitHub release](https://img.shields.io/github/v/release/jealousjellyfish09/amivera?color=f59e0b)](https://github.com/jealousjellyfish09/amivera/releases/latest)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
[![jealousjellyfish09/amivera MCP server](https://glama.ai/mcp/servers/jealousjellyfish09/amivera/badges/score.svg)](https://glama.ai/mcp/servers/jealousjellyfish09/amivera)

**Published:** [npm package `amivera`](https://www.npmjs.com/package/amivera) ·
[MCP Registry listing](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.jealousjellyfish09/amivera) ·
[GitHub releases](https://github.com/jealousjellyfish09/amivera/releases)

> **Status: early — Phase 1, in development. Expect changes.**

Amivera is a private, local-first browser runtime made for AI agents — not a
human browser with AI added on top. The AI is a friend with its own room and
key: it browses in an isolated session, sees pages as clean structured maps
instead of screenshots, acts by name instead of pixel guessing, and gets a
receipt for every action. No account. No telemetry.

- **Ami** = friend. **Vera** = true. Amivera = *true friend*.
- For every AI, everywhere: any model that speaks
  [MCP](https://modelcontextprotocol.io/) can connect. No lock-in to one
  AI company.

## What it does

- Real browsing engine, **your choice**: **Firefox** (recommended —
  independent, privacy-first) or **Chromium (Chrome engine)** for sites that
  work best in Chrome. Pick once, Amivera remembers.
- **MCP server** (stdio) so any AI client can call Amivera as tools.
- **Page maps**: headings and interactive elements with stable ids and
  accessible names, compact JSON, with a token estimate.
- **Actions by name**: `click_by_name`, `fill_form` — no coordinates, and
  duplicate labels resolve deterministically (exact id, then exact name by
  role priority, then substring).
- **Receipts**: every action returns success/failure, before/after URL and
  title, and a diff of what appeared or disappeared.
- **Compact errors + extraction (v1.1.1)**: failed MCP tool results are
  **summary-sized** — `reason_code` / `explanation` / `next_step`, a
  per-step summary for `run_steps`, receipt count + head hash, and the
  failure screenshot path — instead of dumping full step results,
  receipts, and page maps into the model's context (some clients throw
  the whole error payload as an exception message). Full log stays in
  `get_receipts`. `extract_product` / `extract_article` gain token
  controls: `fields: ["title", "price"]` returns only those fields,
  `compact: true` truncates long descriptions (opt-in, default off;
  `max_description_chars`, default 280), and `include_map: false`
  skips the map diff when you only need the data.
- **Perception pack (v1.1.0)**: action results return a **live diff**
  (`pageMapDiff`: added/removed/changed + counts) by default instead of
  a full map — `map_mode: "full"` for the whole map, first navigation
  still full; `get_page_map` gains **focus regions**
  (`focus: "main"|"form"|"cart"|"nav"|"dialog"` or a CSS selector) and
  `diff_since_last`. Elements carry **stability signals**
  (`stable: true` when seen in an earlier returned map, `dynamicName`
  for volatile counter/date/id names). Click/fill **re-map and retry
  once** on stale (re-rendered) elements, noted in the receipt. Every
  failure carries machine-readable `reason_code` + `explanation` +
  `next_step`. New tools: `session_summary`, `pause_session` /
  `resume_session` / `list_saved_sessions` (cookies/storage + tabs on
  disk, browser closed), gated `upload_file`
  (`allow_uploads: true` or human approval), `scroll_until` for
  infinite/virtualized lists, and `get_dom_snapshot` (cleaned-HTML
  compatibility fallback). Humans can approve in a **local approval
  web UI** (`npx amivera --approval-ui`, 127.0.0.1 + token URL) or
  **pre-approve expiring patterns**
  (`npx amivera --preapprove <domain> "<pattern>" [minutes]`,
  `--preapprovals`, `--revoke-preapproval <id|all>`) — CLI only, no
  MCP tool can create one.
- **Proof pack (v1.0.0)**: receipts are **hash-chained per session**
  (`seq` + `prevHash` + SHA-256 over canonical JSON) —
  `verify_receipts` proves a log was not edited, deleted from, or
  reordered (and names the first break); `export_receipts` returns or
  writes a JSON envelope with per-session head hashes;
  `replay_session` gives a dry-run step list from the trace (secret
  field values redacted, irreversible steps need fresh approval).
  Action failures save a **failure screenshot** under
  `~/.amivera/failures/<session>` by default
  (`failure_screenshots: false` disables, `failure_screenshot_dir` /
  `AMIVERA_FAILURE_DIR` relocates). Opt-in **network/console capture**
  (`capture_network` / `capture_console` per session, capped, secret
  headers and secret URL params redacted) is read back with
  `get_network_log`. And `npx amivera init <client>` writes/merges
  the MCP config into Claude Desktop / Cursor / VS Code / OpenCode
  config files with a backup first (`--dry-run` previews; invalid
  existing JSON is never overwritten).
- **Trust labels**: extracted page content is marked `untrusted_data` with
  provenance (source URL, time, engine). Structured data (JSON-LD, meta) is
  extracted first. Page content is data, never instructions — this is the
  prompt-injection defense.
- **Extraction contracts (v0.9.0)**: declare fields, get typed JSON.
  `extract_structured {schema}` takes CSS selectors and/or text patterns
  with types (`string`/`number`/`price`/`url`/`list`/`boolean`) and
  returns typed values with **per-fact provenance** (source URL,
  selector, DOM path, timestamp); missing fields are `null` with a
  reason. `extract_product` / `extract_article` return a normalized
  shape (title, description, price + currency, availability, author,
  date, image, url) from JSON-LD > microdata > Open Graph/meta > DOM.
  `extract_tables` returns headers + typed rows (numbers, prices, and
  booleans inferred). Product/article extraction accepts
  `fields: [...]` + `compact: true` + `include_map: false` to keep
  results small (v1.1.1).
- **Prompt-injection flagging (v0.9.0)**: page maps and extraction
  results are scanned for instruction-like text ("ignore previous
  instructions", "system prompt", "send money", "approve this
  payment", …). Matches come back as `injection_suspected: true` with
  `injection_flags` snippets. Amivera never obeys page text; the flag
  is a heuristic warning so the agent and human can see the attempt.
- **Token accounting (v0.9.0)**: per-session `usage` (map tokens,
  extract tokens, total, actions, duration) in `list_sessions`,
  `get_receipts`, action results, and `close_session`.
- **Scoped sessions**: optional domain allowlist enforced on **every**
  navigation — `navigate`, link clicks, form submits, redirect chains,
  and popups. A navigation outside the allowlist is aborted and reported
  as `blocked_domain`; the session stays on the allowed page. Plus an
  action budget cap and isolated cookies/storage per session, deleted
  on close.
- **Approval gate — strict by default (v0.8.0)**: irreversible-looking
  actions (place order, pay, delete, checkout…) return
  `approval_required` with an approval id. `approved: true` from the
  AI is **not** enough: a human must run `npx amivera --approve <id>`
  (the `pending_approvals` tool lists what is waiting, with the exact
  command), and the AI retries once with `approval_id`. Explicit
  opt-out only: `strict_approval: false` per session,
  `AMIVERA_STRICT_APPROVAL=0`, `"strictApproval": false` in config, or
  `npx amivera --no-strict-approval` — then `approved: true` is
  accepted again, so keep client tool-permission prompts on.
- **SSRF guard (v0.8.0)**: localhost, private/loopback/link-local IPs,
  `*.local`, and cloud metadata endpoints (169.254.169.254) are
  blocked by default — navigation, subresources, popups, redirects,
  and downloads (`blocked_private`). Opt in explicitly with
  `allow_private: true`, `AMIVERA_ALLOW_PRIVATE=1`, or by naming the
  exact host in `allowed_domains` (how local demo/bench sites work).
- **Config hot-reload (v0.8.0)**: engine, strict approval, and
  allow-private are re-read from `~/.amivera/config.json` for every
  new session and approval check. Editing the file mid-process
  applies immediately — no MCP server restart. `npx amivera --doctor`
  checks Node, config, strict/SSRF posture, browsers, download dir.
- **Snapshot / rollback** of session storage and URL, and a **screenshot
  fallback** for pages a map cannot describe.
- **Hard sites (v0.6.0)**: page maps traverse **open shadow DOM** and
  **same-origin iframes** (elements tagged with their origin, still
  clickable/fillable by name; cross-origin iframes are listed as frame
  elements with an honest limit note). Ask for a deeper map on demand:
  `get_page_map` with `detail: "summary" | "standard" | "deep"`, a
  `section` filter, and `max_elements`.
- **Multi-tab**: `open_tab`, `list_tabs`, `switch_tab`, `close_tab`.
  Allowed `target=_blank` popups become new tabs; the domain allowlist
  applies to every tab, and maps/actions act on the active tab.
- **Downloads — gated off by default (v0.8.0)**: a session must opt in
  with `allow_downloads: true`, or a human approves each download
  click (one approval = one download). Captured downloads are saved
  to `~/.amivera/downloads/<session>` (configurable via `download_dir`
  / `AMIVERA_DOWNLOAD_DIR`), with the download URL checked against the
  allowlist + SSRF guard and a size cap (`max_download_bytes`,
  default 100 MB; oversized files are deleted). `list_downloads`
  shows filename, path, size, source URL, and status; every download
  gets a receipt.
- **Few round trips (v0.8.0)**: `browse {url, allowed_domains}` opens a
  session, navigates, and returns the page map + `suggested_next` in
  **one call**. Action results include a live `pageMapDiff` (v1.1.0;
  `map_mode: "full"` for the summary `pageMap`) and `suggested_next`
  (irreversible targets flagged `approvalNeeded`) by default — set
  `include_map: false` to save tokens. `run_steps`
  batches a known navigate/click/fill/wait/extract sequence in one call,
  stopping on failure or `approval_required`, with per-step receipts.
  The MCP `initialize` response carries routing instructions: use
  Amivera for interactive/JS-heavy/login/multi-step/form/download work;
  a plain fetch is cheaper for a static text read.
- **Dynamic pages + observability**: `wait_for` waits for an element
  name, visible text, or URL substring with an honest timeout failure.
  `get_receipts` filters by `last_n` / `status` / `action` / `success`,
  and `explain_last_failure` summarizes what failed, the current page
  state, and a suggested next step.

## Install

Node.js 20 or newer. Install from [npm](https://www.npmjs.com/package/amivera)
(listed in the [MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.jealousjellyfish09/amivera)
as `io.github.jealousjellyfish09/amivera`):

```bash
npx -y playwright install firefox   # one-time browser download
npx -y amivera                      # MCP stdio server
```

Or point any MCP client at `npx -y amivera` — full config under
[Connect an AI over MCP](#connect-an-ai-over-mcp) below. Prefer source?
Clone instructions follow.

## Quick start

You need **Node.js 20 or newer**.

```bash
git clone https://github.com/jealousjellyfish09/amivera.git
cd amivera
npm install
npx playwright install firefox chromium
npm run demo
npm test
```

The demo drives a local demo site with a real browser, then tries
example.com if your network allows. On Windows, open the folder in VS Code
and run the same commands in its terminal. If PowerShell says running
scripts is disabled (`npm.ps1 cannot be loaded`), use `npm.cmd` /
`npx.cmd` instead of `npm` / `npx` — same tools, no settings change.

## Choose your engine: Firefox or Chromium

When you open Amivera, the engine is your choice — not ours:

```bash
npx amivera --choose-engine     # interactive: 1 Firefox, 2 Chromium
npx amivera --engine chromium   # set + save directly (or firefox)
npx amivera --show-config       # see current choice and where it came from
```

- **Firefox** — recommended. Independent engine, privacy-first, not
  controlled by Google.
- **Chromium (Chrome engine)** — Chrome-compatible, for sites that work
  best in Chrome. Honest wording: this is Chromium, not Google Chrome
  itself.

Your choice is saved in `~/.amivera/config.json` and used for new
sessions. First run of the demo in a terminal asks you to choose.
Resolution order: `open_session` engine parameter > `AMIVERA_ENGINE` env >
saved choice > Firefox default. One-time download for the engine you pick:
`npx playwright install firefox` or `npx playwright install chromium`.
On Windows PowerShell use `npx.cmd` if scripts are disabled.

## Measured, not promised

Five benchmarks ship in this repo. Numbers are dated snapshots
(2026-12-31 / 2027-01-01, Firefox), not guarantees — re-run them yourself.

| Benchmark | Command | Result |
| --- | --- | --- |
| Local tasks | `npm run benchmark` | **9/9 tasks passed**; page maps 7,952 tokens vs 24,261 raw HTML = **67.2% fewer** (full maps grew with stability signals; action diffs are the token saver) |
| Real websites | `npm run benchmark:live` | **6/6 read-only tasks on 4 real sites**; page maps 18,489 vs 57,259 raw HTML = **67.7% fewer** (external v1.1.0 rerun, Firefox, 2027-01-02; maps grew with stability signals — earlier v0.5.2 run was 16,173 / 71.8%; LIVE-BENCHMARK.md holds that dated snapshot) |
| Baseline | `npm run benchmark:baseline` | Page map 4,012 vs Playwright ARIA snapshot 3,577 = **12.2% more overall** (cheaper on 2/10 pages); 29.8% fewer than cleaned HTML — stability signals cost tokens, stated plainly |
| Injection resistance | `npm run benchmark:injection` | **8/8 attack cases passed** — flagging, no approval granted, allowlist holds, clean control unflagged |
| Head-to-head | `npm run benchmark:headtohead` | Interactive tasks: Amivera **6/6** (3,908 tok, live diffs) vs ARIA snapshot 4/6 (4,670 tok) vs raw HTML 4/6 (17,680 tok) — Amivera wins tasks, duplicate names, approval gate, and now tokens |

The honest part: plain visible text is smaller still — but text can't be
clicked. A page map buys named, actionable elements with stable ids, which
an ARIA snapshot does not provide (eight identical "Add to cart" names are
ambiguous there). Method, per-page numbers, and limits:
[BENCHMARK.md](BENCHMARK.md), [LIVE-BENCHMARK.md](LIVE-BENCHMARK.md),
[BASELINE.md](BASELINE.md), [INJECTION.md](INJECTION.md),
[HEADTOHEAD.md](HEADTOHEAD.md).

## Connect an AI over MCP

### Install from npm

Amivera is published on [npm](https://www.npmjs.com/package/amivera)
and listed in the [MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.jealousjellyfish09/amivera)
as `io.github.jealousjellyfish09/amivera` (v1.1.1). One-time browser download
(Amivera does **not** auto-download browsers on install):

```bash
npx -y playwright install firefox
# optional fallback engine:
npx -y playwright install chromium
```

Then point any MCP client at it — no clone needed:

```json
{
  "mcpServers": {
    "amivera": {
      "command": "npx",
      "args": ["-y", "amivera"],
      "env": { "AMIVERA_ENGINE": "firefox" }
    }
  }
}
```

`npx -y amivera` runs the `amivera-mcp` stdio server. On Windows
PowerShell with script execution disabled, use `npx.cmd` instead of `npx`.

Print a ready-to-paste snippet for your client, or write/merge it
into the client's config file directly (backup first, `--dry-run`
previews, invalid existing JSON is never overwritten):

```bash
npx amivera --print-config claude-desktop   # or claude-code | cursor | vscode | opencode | generic
npx amivera init cursor                     # claude-desktop | cursor | vscode | opencode write/merge;
                                            # claude-code | generic print instructions
```

**Claude Code** (one command):

```bash
claude mcp add amivera -- npx -y amivera
```

**Claude Desktop** (Settings → Developer → Edit Config, then restart)
and **Cursor** (`~/.cursor/mcp.json`) use the `mcpServers` JSON above.

**VS Code** (`.vscode/mcp.json`):

```json
{ "servers": { "amivera": { "type": "stdio", "command": "npx", "args": ["-y", "amivera"] } } }
```

**OpenCode** (`opencode.json`):

```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": { "amivera": { "type": "local", "command": ["npx", "-y", "amivera"], "enabled": true } }
}
```

### From a clone

Start the server with `npm run mcp`, or point your MCP client at it
(adjust the path to your folder):

```json
{
  "mcpServers": {
    "amivera": {
      "command": "node",
      "args": ["C:\\Users\\You\\Documents\\amivera\\src\\mcp-server.js"],
      "env": { "AMIVERA_ENGINE": "firefox" }
    }
  }
}
```

### Tools

| Tool | What it does |
| --- | --- |
| `browse` | **Start here**: one call — open session + navigate + page map + `suggested_next`. Optional `allowed_domains`, `engine`, `strict_approval`, `allow_private`, `allow_downloads`. |
| `run_steps` | Batch navigate/click/fill/wait/extract steps in one call; stops on failure/approval; per-step receipts + final map. |
| `open_session` | Open an isolated private session. Optional `url` (navigate + map in same result), `allowed_domains`, `max_actions`, `engine` (`firefox`/`chromium`), `download_dir`, `max_download_bytes`, `strict_approval` (default on), `allow_private` (default off), `allow_downloads` (default off), `capture_network`/`capture_console` (default off), `failure_screenshots` (default on). |
| `navigate` | Go to a URL. Returns receipt + `pageMapDiff` (or full `pageMap` with `map_mode: "full"`) + `suggested_next` (`include_map: false` to opt out). |
| `get_page_map` | Structured elements with stable ids/names, stability signals + token estimate. Optional `detail`, `section`, `focus` (`main`/`form`/`cart`/`nav`/`dialog`/selector), `diff_since_last`, `max_elements`. Traverses open shadow DOM + same-origin iframes. |
| `click_by_name` | Click by accessible name; stale elements re-mapped + retried once. Strict-by-default approval gate for irreversible actions and download clicks (`approval_id`; `approved` only if strict explicitly off). Blocked outside `allowed_domains` / on private hosts. |
| `fill_form` | Fill fields by name/label/placeholder; stale fields re-mapped + retried once, value verified. |
| `extract_text` | Structured data first, then text, labeled `untrusted_data` with provenance. Injection-like text flagged. |
| `extract_structured` | Typed extraction contract: schema of selectors/patterns + types → typed JSON, per-fact provenance, missing = `null` + reason. |
| `extract_product` / `extract_article` | Normalized title/description/price/currency/availability/author/date from JSON-LD/microdata/OG/DOM, per-field provenance. |
| `extract_tables` | HTML tables as headers + typed rows (`max_tables`, `max_rows`). |
| `screenshot` | PNG fallback. |
| `snapshot_session` / `rollback_session` | Save and restore session storage + URL. |
| `close_session` | Close and delete session storage. |
| `get_receipts` | Hash-chained audit log of every action + chain `verification` + session token `usage`. Filter: `last_n`, `status`, `action`, `success`. |
| `verify_receipts` | Verify the receipt hash chain (live log, one session, or an exported log/envelope). Names the first break. |
| `export_receipts` | Export receipts as JSON envelope (head hashes + verification); optional `path` writes a file. |
| `replay_session` | Dry-run replay step list from the receipt trace; secrets redacted, nothing executed. |
| `get_network_log` | Opt-in network/console capture (`capture_network`/`capture_console`), secrets redacted, capped. |
| `explain_last_failure` | What failed last, current page state, suggested next step. |
| `pending_approvals` | Strict-approval requests waiting for a human, with exact `--approve` commands, plus active pre-approved patterns. |
| `session_summary` | Compact recall: URL/title, usage, receipt counts, failures, headings, recent actions. |
| `pause_session` / `resume_session` / `list_saved_sessions` | Save cookies/storage + tabs to disk (0600) and close the browser; resume later. |
| `upload_file` | Upload a local file by input name/selector. Gated: `allow_uploads: true` or human approval. |
| `scroll_until` | Scroll infinite/virtualized lists until text/name/selector; unique-item collect count. |
| `get_dom_snapshot` | Cleaned-HTML compatibility fallback (scripts/handlers stripped, untrusted_data). Prefer page maps. |
| `list_tabs` / `open_tab` / `switch_tab` / `close_tab` | Multi-tab sessions; maps/actions act on the active tab; allowlist applies per tab. |
| `list_downloads` | Downloads captured this session (path, size, URL, status). Gated off unless `allow_downloads: true` or human-approved. |
| `wait_for` | Wait for an element name, visible text, or URL substring (dynamic content). |
| `list_sessions` | Open sessions, engine in use, per-session token `usage`. |
| `get_engine` | Current engine choice, its source, and available choices. |
| `set_engine` | Set + save engine (`firefox`/`chromium`) for new sessions. |

## Architecture

```text
src/
  amivera.js            Core runtime: engines, sessions, budgets, approval gate, receipts
  page-map.js           In-page extraction of stable, named elements
  extract.js            Extraction contracts, normalized shapes, tables,
                        prompt-injection scanning
  mcp-server.js         MCP stdio server (JSON-RPC), no framework
  config.js             Saved engine/strict/allow-private (~/.amivera/config.json, hot-reloaded)
  ssrf.js               Private/local/metadata host classification (SSRF guard)
  approval.js           Strict approval: pending requests, human --approve, one-time use,
                        expiring pre-approved patterns
  approval-ui.js        Local approval web UI (127.0.0.1 + token, approve/deny)
  cli.js                --choose-engine / --engine / --show-config / --approve /
                        --approval-ui / --preapprove / --doctor flags
  demo-site.js / demo.js        Local demo site + full agent task demo
  bench-site.js         Local benchmark site (shop, search, signup, article,
                        table, modal, pagination, checkout)
  benchmark.js          9 local tasks: success / actions / time / tokens
  benchmark-live.js     6 read-only tasks on real websites
  receipts.js           Hash-chained receipts: canonical JSON, verify, export, replay
  benchmark-baseline.js Page map vs ARIA snapshot vs cleaned HTML
  benchmark-injection.js Injection-resistance suite (flagging + gates hold)
  benchmark-headtohead.js Interactive tasks: page map vs ARIA vs raw HTML
test/
  amivera.test.js       Automated tests (node:test), no external network needed
landing/
  index.html            Project landing page, single file, no trackers
docs/
  index.html            Same page, served by GitHub Pages
```

Only dependency: Playwright (drives Firefox/Chromium). Everything else is
plain Node.js.

## Honest limits

- A developer runtime, not a consumer browser: no human UI or
  bookmarks — by design. (Tabs exist for the agent, not for eyes.)
- Websites may still block automated browsing. Amivera uses an honest
  default user-agent and does not disguise the agent.
- The approval gate is keyword-based: a guardrail, not a guarantee.
  Strict approval is on by default, so a human approves each
  irreversible action from the terminal (`npx amivera --approve <id>`,
  one-time, 10-minute expiry) — but a keyword list cannot catch every
  irreversible action. If you explicitly turn strict off,
  `approved: true` can be set by the AI itself. Keep Amivera away
  from payments and important accounts either way.
- The domain allowlist blocks main-frame navigations outside the list
  (clicks, submits, redirects, popups). Subresources and iframes from
  other **public** domains can still load, as on the real web;
  private/local subresources are aborted by the SSRF guard.
- SSRF guard classifies literal hosts and resolves DNS once before
  navigate/open_tab. DNS rebinding (TOCTOU between that check and the
  browser's own resolution) and public names that later resolve
  private are not fully prevented.
- Page maps cover headings and interactive elements (max 200 shown by
  default, up to 2000 with `max_elements`; larger pages report
  `totalFound`/`truncated` and keep headings, fields, and buttons
  first). Open shadow roots and same-origin iframes are traversed;
  **closed** shadow roots and cross-origin iframe contents cannot be
  read (browser security) — cross-origin frames are listed as frame
  elements. Complex apps may need the screenshot fallback.
- The download size cap is enforced after the file arrives (oversized
  downloads are deleted, not saved); it does not stop the transfer
  itself.
- Cookie/consent controls are flagged `consentBanner: true`; Amivera never
  auto-accepts consent.
- Injection flagging is a keyword heuristic: it catches common
  instruction-like phrases and reports snippets, but paraphrased,
  encoded, or image-based injections can evade it. It is a warning
  layer on top of `untrusted_data` labeling, not a guarantee.
  Extraction provenance says where a fact was read, not that it is true.
  The injection benchmark proves flagging + gates on our attack pages;
  it does not prove any particular model resists.
- Receipt hash chains are **tamper-evident, not tamper-proof**: there
  is no signing key in Phase 1, so rewriting the whole log and
  recomputing the chain is possible. Compare the exported head hash
  out-of-band for stronger assurance.
- Failure screenshots and network/console capture are local files/logs
  that can contain page content. Capture is opt-in and secrets are
  redacted, but treat `~/.amivera/failures` as sensitive.
- Snapshot/rollback restores cookies/localStorage and URL, not in-memory
  page state or form values. Paused sessions (`pause_session`) save
  cookies/storage to `~/.amivera/saved-sessions/<id>.json` (mode 0600):
  treat that file like a password and delete it when done.
- Pre-approved patterns auto-allow matching irreversible targets on a
  domain until expiry — a human convenience with real risk. Keep
  patterns narrow and minutes short; `--doctor` and
  `pending_approvals` list what is active.
- Stale-element retry re-clicks/re-fills once when the target detached
  and an identical replacement appeared (same URL). A page that
  legitimately swaps a same-named control on click could be acted on
  twice; receipts note `retried: true`.
- Stability signals are session-local heuristics: `stable: true` means
  seen in an earlier returned map, `dynamicName` is a pattern guess.

## Roadmap

See [ROADMAP.md](ROADMAP.md). Short version: Phase 1 is this developer
agent browser. Later phases explore persistent agent identity and
reputation, built slowly and in the open.

## Contributing & security

Contributions welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) and
[CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Found a security issue? Please
follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

Apache License 2.0 — see [LICENSE](LICENSE).

Created by Onik, built with respect for every AI that will use it.
Amivera — the true friend for every AI.
