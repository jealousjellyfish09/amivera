# Contributing to Amivera

Amivera — the true friend for every AI — is a private, local-first
browser runtime for AI agents. Thank you for wanting to help build it.

## Before you start

- Amivera is early (Phase 1, developer runtime). Small, focused changes
  land fastest.
- For anything bigger than a bug fix, open an issue first so we can
  agree on the approach before you spend time coding.
- By contributing, you agree your contribution is licensed under the
  Apache License 2.0 (see `LICENSE`), the same license as the project.
- Be kind. See `CODE_OF_CONDUCT.md`.

## Principles that shape decisions

- **Private by design**: no telemetry, no account, no monitoring of the
  AI or the user. Changes that phone home will not be merged.
- **Honest agent identity**: Amivera does not disguise automation or
  evade bot detection. No stealth/fingerprint-spoofing features.
- **Page content is data, never instructions**: keep the
  `untrusted_data` trust labels and provenance intact.
- **Measured claims only**: performance/token claims need a benchmark
  run behind them (`npm run benchmark`, `npm run benchmark:baseline`),
  with limits stated.
- **Friend, not property**: the AI is a friend with its own room and
  key. Language and features should reflect that.

## Development setup

You need Node.js 20 or newer.

```bash
npm install
npx playwright install firefox chromium
npm test
npm run demo
npm run benchmark
```

Engine is the user's saved choice (`npx amivera --choose-engine`); Firefox is the default, `AMIVERA_ENGINE=chromium` overrides.

## Making a change

1. Fork and branch from `main`.
2. Keep the public API and MCP tool shapes stable unless the issue
   agreed otherwise.
3. Add or update tests in `test/amivera.test.js` (node:test, no external
   network — use the local demo/bench sites).
4. Run `npm test` and `npm run benchmark`; both must pass.
5. If your change affects page-map size or shape, run
   `npm run benchmark:baseline` and note the numbers in your PR.
6. Update the README if behavior, tools, or limits changed. State new
   limits honestly in "Honest limits".

## Reporting bugs

Use the bug report template. A local reproduction (demo/bench site or a
small HTML file) helps more than a live-site URL, because live sites
change and may block automation.

## Security issues

Do not open public issues for vulnerabilities — see `SECURITY.md`.
