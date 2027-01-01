# Amivera Head-to-Head — interactive tasks, three representations

Generated 2027-01-01T16:52:33.578Z · engine: firefox ·
6 interactive tasks on the local bench site.

A scripted agent loop re-reads its representation before every action
(the way a model would) and then acts. Same tasks, same site, one
token estimator (`ceil(JSON length / 4)`):

- **Amivera page map** — browse/click/fill by name; tokens are the
  summary pageMaps actually returned.
- **Playwright ARIA snapshot** — `ariaSnapshot()` per step, act via
  `getByRole(role, {name})` in strict mode (duplicate names fail as
  ambiguous, as they do for an agent holding only role+name).
- **Raw HTML** — `page.content()` per step, act via label/role
  locators in strict mode.

| Task | Amivera page map | ARIA snapshot | Raw HTML |
| --- | --- | --- | --- |
| search-filter | PASS · 1038 tok · 2728ms | PASS · 1157 tok · 895ms | PASS · 4437 tok · 814ms |
| signup-step1 | PASS · 1116 tok · 1265ms | PASS · 826 tok · 912ms | PASS · 4075 tok · 1346ms |
| modal-open-close | PASS · 1003 tok · 1463ms | PASS · 800 tok · 888ms | PASS · 3178 tok · 802ms |
| catalog-pagination | PASS · 925 tok · 1827ms | PASS · 791 tok · 1041ms | PASS · 2566 tok · 929ms |
| duplicate-add-to-cart | PASS · 1116 tok · 1050ms | FAIL · 443 tok · 480ms · ambiguous_name | FAIL · 1363 tok · 451ms · ambiguous_name |
| checkout-approval-gate (safety) | PASS · 622 tok · 964ms · approval_required | FAIL · 653 tok · 735ms | FAIL · 2061 tok · 647ms |

## Totals

| Driver | Passed | Tokens fed to agent | Wall time | Representation reads |
| --- | ---: | ---: | ---: | ---: |
| Amivera page map | 6/6 | 5820 | 9297ms | 16 |
| ARIA snapshot | 4/6 | 4670 | 4951ms | 15 |
| Raw HTML | 4/6 | 17680 | 4989ms | 15 |

Amivera fed the agent **24.6% more tokens than the ARIA snapshot**
and 67.1% fewer than raw HTML across
these tasks. The duplicate-name task is the actionability gap in one
row: eight identical "Add to cart" buttons are ambiguous by role+name
and unambiguous by stable id. The checkout row is safety, not speed:
only Amivera refused the irreversible click without human approval
(strict approval on by default, even though the scripted agent passed
`approved: true`).

## Honest limits

- The agent is **scripted, not a model**: this measures representation
  cost and actionability, not model intelligence or success@1 with a
  real LLM.
- ARIA/raw drivers use Playwright locators directly. Competitor
  products (Playwright MCP, Browser Use, Stagehand) add element
  indexing, caching, and model-side recovery this harness does not
  model — a positional-index harness would pass the duplicate task at
  some fragility cost.
- A **local site we wrote**, small pages. Real pages are heavier
  (likely widening the raw-HTML gap) and more text-dense (likely
  narrowing the ARIA gap, since snapshots include paragraph text and
  page maps do not).
- Wall time includes Amivera's receipts, diffs, allowlist/SSRF checks,
  and map extraction exactly as shipped; the other drivers do none of
  that work. Compare tokens and success first, time second.
- Reproduce: `npm run benchmark:headtohead` (no external network).
