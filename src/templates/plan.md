---
validated: no
---
# Plan — Story <id>

Branch: `feature/<id>` (framing) · tickets: `feature/<id>/<ticket-id>`
Research: `docs/research/<id>.md` — read it first; this plan does not repeat it.

## Target story
<recap + acceptance criteria>

## Oracle
Acceptance tests that judge the story (they translate its acceptance criteria; not the implementer's unit
tests), written at /dm-plan before any code, one `- <path>` line per file, relative to the repo root. Validation
seals them (`oracle: sha256:…` in the frontmatter): changing one afterwards needs a new validation. No oracle →
delete this section.
Written by: <maintainer | agent, reviewed by maintainer>
Authorization story → list its case file here (`tests/authz-cases.json`, skill authz-matrix).
- `<path/to/acceptance.test>`

## Tickets (ordered)
### t01-<slug>
- **size:** <XS|S|M|L|XL>
- **estimate:** <N.N>d   <!-- multiples of 0.5 -->
- **depends on:** <none | other ticket ids>
- **new dependencies:** <none | name — why it is needed, who maintains it, the alternative weighed>
- **scope:** <one execute/review/ship slice>

Tasks:
1. [ ] <verifiable task>
2. [ ] <verifiable task>

### t02-<slug>
- **size:** …
- **estimate:** …d
- **depends on:** …
- **scope:** …

Tasks:
1. [ ] …

## US totals
- **Person-days:** <sum of estimates>
- **Size mix:** <e.g. 1×S, 2×M>

## Run interdicts
<what must NOT change — verifiable by the reviewer>

## The point everything turns on
<the one decision this plan stands on>

## Files touched
<anticipated list per ticket>

## Test strategy
<what to test, at what level>

## Definition of Done
<repo DoD, specialized to the story / tickets>
