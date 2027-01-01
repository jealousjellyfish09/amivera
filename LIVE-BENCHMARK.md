# Amivera Live Benchmark — real websites

Generated 2026-12-30T19:54:15.823Z · engine: firefox

**6/6 read-only tasks passed (100%)**
across 4 real sites · average task 1746 ms ·
18 actions total.

Page maps cost **16167 tokens** for the page states
these tasks touched, versus **57205 tokens** of raw
HTML (**71.7% fewer**) and
**3994 tokens** of visible text
(304.8% more — a map buys named, clickable elements, not just brevity).

| | Task | Scheme | Actions | ms | Page-map tokens | Raw-HTML tokens | Visible-text tokens | Saved vs HTML |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ✅ | Read example.com and find its link | http (https failed) | 3 | 1414 | 52 | 522 | 233 | 90% |
| ✅ | Find the cheapest book on the books.toscrape.com home page | http (https failed) | 3 | 1591 | 3766 | 14914 | 572 | 74.7% |
| ✅ | Navigate books.toscrape.com to the Mystery category by link name | http (https failed) | 3 | 2519 | 7551 | 29621 | 1150 | 74.5% |
| ✅ | Extract quotes and authors from quotes.toscrape.com | http (https failed) | 2 | 578 | 1224 | 3428 | 425 | 64.3% |
| ✅ | Follow quotes.toscrape.com pagination to page 2 | http (https failed) | 4 | 1995 | 2646 | 7596 | 1296 | 65.2% |
| ✅ | Open the first website from info.cern.ch by link name | http (https failed) | 3 | 2376 | 928 | 1124 | 318 | 17.4% |

## Task details

- **example-read** (pass): title="Example Domain", map elements=1
- **books-cheapest** (pass): 20 prices found, cheapest=£13.99, map elements=135/135
- **books-category** (pass): clicked=ok, landed title="Mystery | Books to Scrape - Sandbox"
- **quotes-extract** (pass): 11 attributed quotes on page 1, Einstein present=true
- **quotes-pagination** (pass): next click=ok, page2 differs=true
- **cern-first-website** (pass): clicked=ok, landed="The World Wide Web project"

## Also attempted (reachability check)

- en.wikipedia.org/wiki/Web_browser: **unreachable from this network** — https: page.goto: SEC_ERROR_UNKNOWN_ISSUER; http: page.goto: SEC_ERROR_UNKNOWN_ISSUER
- news.ycombinator.com/: **unreachable from this network** — https: page.goto: SEC_ERROR_UNKNOWN_ISSUER; http: page.goto: SEC_ERROR_UNKNOWN_ISSUER
- developer.mozilla.org/en-US/docs/Web/HTML: **unreachable from this network** — https: page.goto: SEC_ERROR_UNKNOWN_ISSUER; http: page.goto: SEC_ERROR_UNKNOWN_ISSUER

## Method and honest limits

- Real public websites, **read-only**: navigate, page map, follow
  ordinary links, extract. No logins, no submissions, no purchases.
  books.toscrape.com and quotes.toscrape.com are public scraping-practice
  sites; example.com and info.cern.ch are public reference pages.
- Success is checked against real page content (prices parsed, quotes
  counted, landed titles), never assumed.
- Tokens: same estimator as the local benchmark, `ceil(JSON length / 4)`,
  applied identically to page map, raw HTML, and visible text, summed
  over each distinct page state touched.
- **Network caveat:** the environment this was first run in intercepts
  HTTPS with a certificate Firefox rejects (`SEC_ERROR_UNKNOWN_ISSUER`),
  so tasks fell back to HTTP where the site allows it, and sites that
  redirect HTTP→HTTPS (Wikipedia, Hacker News, MDN above) were
  unreachable there. That is an environment limit, not an Amivera
  result; on a normal connection re-run `npm run benchmark:live` and
  HTTPS should be used. The scheme column records what actually loaded.
- Live sites change; numbers are a dated snapshot, not a guarantee.
  Durations include real network time.
- This still is **not a competitor comparison** — same tasks through
  existing agent-browser tools is the next validation step.
