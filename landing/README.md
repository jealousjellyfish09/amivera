# Amivera landing page

The project landing page: one self-contained file, no external assets,
fonts, or trackers — privacy is the product. Nothing here collects
emails or sends data anywhere. Amivera v0.7.0 is public on GitHub, npm,
and the MCP Registry; the closing section links there. A copy lives at
`../docs/index.html` for GitHub Pages (serve from `/docs`).

## Files

- `index.html` — the whole page: inline CSS/JS. Respects
  `prefers-color-scheme` (light/dark) and `prefers-reduced-motion`.
- `preview-desktop.png` / `preview-mobile.png` — screenshots rendered
  with Playwright Firefox.

## Preview it

Open `index.html` in any browser, or serve it locally:

```bash
npx serve landing
```

then open the URL it prints (usually http://localhost:3000).

## Numbers on the page

All figures come from the benchmark reports in the project root —
no invented claims:

- Local benchmark (`../BENCHMARK.md`): 9/9 tasks passed; page maps
  6,515 tokens vs 24,261 raw HTML = **73.1% fewer**.
- Live benchmark (`../LIVE-BENCHMARK.md`): 6/6 read-only tasks on 4 real
  websites; page maps 16,173 tokens vs 57,259 raw HTML =
  **71.8% fewer**; average task ~2.1 s including network.
  HTTPS verified on a Windows home connection, 2027-01-01;
  Wikipedia, Hacker News, and MDN reachable over HTTPS.
- The page also states the honest counterpoint: visible text is
  smaller, but it isn't clickable; a map buys named, actionable
  elements. Benchmarks are dated snapshots, not a guarantee that
  every site will work.
