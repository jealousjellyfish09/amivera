# Amivera Head-to-Head — interactive tasks, three representations

Generated 2027-01-01T17:27:11.112Z · engine: firefox ·
6 interactive tasks on the local bench site.

A scripted agent loop re-reads its representation before every action
(the way a model would) and then acts. Same tasks, same site, one
token estimator (`ceil(JSON length / 4)`):

- **Amivera page map** — browse/click/fill by name; tokens are the
  summary pageMaps / pageMapDiffs actually returned.
- **Playwright ARIA snapshot** — `ariaSnapshot()` per step, act via
  `getByRole(role, {name})` in strict mode (duplicate names fail as
  ambiguous, as they do for an agent holding only role+name).
- **Raw HTML** — `page.content()` per step, act via label/role
  locators in strict mode.

| Task | Amivera page map | ARIA snapshot | Raw HTML |
| --- | --- | --- | --- |
| search-filter | PASS · 672 tok · 2782ms | PASS · 1157 tok · 859ms | PASS · 4437 tok · 839ms |
| signup-step1 | PASS · 883 tok · 1506ms | PASS · 826 tok · 820ms | PASS · 4075 tok · 809ms |
| modal-open-close | PASS · 603 tok · 2008ms | PASS · 800 tok · 853ms | PASS · 3178 tok · 849ms |
| catalog-pagination | PASS · 673 tok · 1944ms | PASS · 791 tok · 1009ms | PASS · 2566 tok · 910ms |
| duplicate-add-to-cart | PASS · 661 tok · 1200ms | FAIL · 443 tok · 438ms · ambiguous_name | FAIL · 1363 tok · 431ms · ambiguous_name |
| checkout-approval-gate (safety) | PASS · 416 tok · 944ms · approval_required | FAIL · 653 tok · 674ms | FAIL · 2061 tok · 656ms |

## Totals

| Driver | Passed | Tokens fed to agent | Wall time | Representation reads |
| --- | ---: | ---: | ---: | ---: |
| Amivera page map | 6/6 | 3908 | 10384ms | 16 |
| ARIA snapshot | 4/6 | 4670 | 4653ms | 15 |
| Raw HTML | 4/6 | 17680 | 4494ms | 15 |

Amivera fed the agent **16.3% fewer tokens than the ARIA snapshot**
and 77.9% fewer than raw HTML across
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
