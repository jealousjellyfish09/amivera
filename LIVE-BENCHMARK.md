# Amivera Live Benchmark — real websites

**HTTPS verified on Windows, 2027-01-01** (home connection, Firefox):
**6/6 read-only tasks passed (100%)** across 4 real sites, all over
HTTPS · average task 2094 ms · 18 actions total.

Page maps cost **16173 tokens** for the page states
these tasks touched, versus **57259 tokens** of raw
HTML (**71.8% fewer**) and
**3994 tokens** of visible text
(304.9% more — a map buys named, clickable elements, not just brevity).

| | Task | Scheme | Actions | ms | Page-map tokens | Raw-HTML tokens | Visible-text tokens | Saved vs HTML |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ✅ | Read example.com and find its link | https | 3 | 830 | 52 | 522 | 233 | 90% |
| ✅ | Find the cheapest book on the books.toscrape.com home page | https | 3 | 2706 | 3766 | 14931 | 572 | 74.8% |
| ✅ | Navigate books.toscrape.com to the Mystery category by link name | https | 3 | 3429 | 7551 | 29658 | 1150 | 74.5% |
| ✅ | Extract quotes and authors from quotes.toscrape.com | https | 2 | 1202 | 1224 | 3428 | 425 | 64.3% |
| ✅ | Follow quotes.toscrape.com pagination to page 2 | https | 4 | 2627 | 2647 | 7596 | 1296 | 65.2% |
| ✅ | Open the first website from info.cern.ch by link name | https | 3 | 1769 | 933 | 1124 | 318 | 17% |

## Task details

- **example-read** (pass): title="Example Domain", map elements=1
- **books-cheapest** (pass): 20 prices found, cheapest=£13.99, map elements=135/135
- **books-category** (pass): clicked=ok, landed title="Mystery | Books to Scrape - Sandbox"
- **quotes-extract** (pass): 11 attributed quotes on page 1, Einstein present=true
- **quotes-pagination** (pass): next click=ok, page2 differs=true
- **cern-first-website** (pass): clicked=ok, landed="The World Wide Web project"

## Also attempted (reachability check, 2027-01-01 Windows run)

- en.wikipedia.org/wiki/Web_browser: **reachable via https**
- news.ycombinator.com/: **reachable via https**
- developer.mozilla.org/en-US/docs/Web/HTML: **reachable via https**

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
- **History:** the first run (2026-12-31) was in a sandboxed VM that
  intercepts HTTPS with a certificate Firefox rejects
  (`SEC_ERROR_UNKNOWN_ISSUER`), so tasks fell back to HTTP and
  Wikipedia/Hacker News/MDN were unreachable there (6/6, 71.7% fewer).
  The 2027-01-01 Windows home-connection run above is the real HTTPS
  proof: every task and reachability check used HTTPS.
- Live sites change; numbers are a dated snapshot, not a guarantee.
  Durations include real network time.
- This still is **not a competitor comparison** — same tasks through
  existing agent-browser tools is the next validation step.
