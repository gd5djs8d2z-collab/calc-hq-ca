# CLAUDE.md — calc-hq.ca

Canadian payroll, benefit and tax calculators for the 2026 tax year.

Every figure the calculators consume comes from `data/tax-constants-2026.js`,
each one stamped with `source_url` + `last_verified` (see MAINTENANCE.md).
Page prose restates figures as literals — there is no runtime fill — so the
pack and the copy can drift apart. That is what the gates in `scripts/` exist
to catch.

Global rules (word ban, voice, surgical patch protocol, incomplete specs) load
from `~/.claude/CLAUDE.md` and are deliberately not repeated here.

## "Deepen [page]"

When I say **deepen** a page, it means all of the following without my having
to restate any of it:

1. **800–1000 words** of body content — a target, not a hard cap. Don't cut
   substance to hit it. Report the actual count and let me decide whether a
   long page gets trimmed.
2. **Content only — no calculator changes.** The `.calc-card` markup and the
   page's `<script type="module">` stay untouched.
3. **Verify rates on Canada.ca.** Not against the pack — go to the CRA or
   Service Canada page that carries the number, confirm it there, and say
   which page it came from. The pack being stamped is not verification; it is
   the thing being checked.
4. **Read the sibling pages first, then diverge.** Different opening move,
   different section headings, different example framing. If a sentence would
   work on a sibling page with the noun swapped, rewrite it.
5. **Run the 6-gram overlap check** against the siblings before calling it
   done. Anything shared beyond site chrome is a defect — fix it, or tell me
   why it stays.
6. **Show me the diff before committing.** Never commit or push until I say
   so, in chat, in that message.

### The 6-gram check

```bash
python3 - <<'PY'
import re, html
def words(p):
    s = re.sub(r'<script[\s\S]*?</script>', '', open(p).read())
    return html.unescape(re.sub(r'<[^>]+>', ' ', s)).split()
def grams(w, n=6):
    return {' '.join(w[i:i+n]).lower() for i in range(len(w) - n + 1)}
a = grams(words('tax-on-extra-income/bonus/index.html'))
b = grams(words('tax-on-extra-income/commission/index.html'))
for c in sorted(a & b): print(' ', c)
PY
```

Header nav, footer, the province dropdown and the disclaimer will dominate the
output — that is expected. Read past it and look for shared *body* prose.

## Before finishing any content change

Run the gates:

```bash
for s in check-schema check-constants check-redirects test-schema test-invariants check-faq-parity check-seo; do printf "%-18s " "$s"; node scripts/$s.mjs >/dev/null 2>&1 && echo PASS || echo FAIL; done; node scripts/sync-social-tags.mjs --check | tail -1; node scripts/sync-lead-block.mjs --check | tail -1
```

Then render the page and confirm it — grep does not prove wiring. The `static`
launch config is blocked by the sandbox; use the `wrangler` one
(`preview_start` with name `wrangler`, port 8788) and check:

- the live calculator output matches any figures quoted in the prose
- new tables actually lay out (`getBoundingClientRect`, not just presence)
- internal links return 200 from the running server, not merely exist on disk
- no console errors

Derive worked-example numbers by running the engine, never by hand — that is
what keeps prose and calculator from drifting.

## FAQ JSON-LD

Every page restates its visible FAQ inside an `application/ld+json` FAQPage
block, word for word: same questions, same answers, same order, as plain text.
The visible answer is the source of truth — edit it, then copy it into the
JSON-LD. `scripts/check-faq-parity.mjs` enforces this in CI (MAINTENANCE.md,
Rule 8); register any figure in an FAQ answer on both the `main` and `jsonld`
surfaces.

## SEO rules

Enforced by `scripts/check-seo.mjs` (in the gate loop above and in CI). Every page is
hand-written HTML — there is no shared template — so these hold page by page, except
where a generator owns the tags (noted below).

1. **Titles ≤ 60 characters**, entities decoded, unique across the site. Main keyword
   first. Drop the " | calc-hq.ca" suffix before cutting words. Bracket-page titles live
   in `PAGES` in `scripts/sync-tax-brackets.mjs`, not in the HTML.
2. **Meta descriptions 120–155 characters**, unique, saying what the calculator does and
   for which year and province. Avoid $/% figures here: no gate ties head tags to the
   pack, so a figure in a description goes stale silently (bracket pages excepted — their
   descriptions are generated from the pack).
3. **Open Graph + X tags on every indexable page.** Each page owns `og:title`,
   `og:description`, `og:type` and `og:url` (= canonical, `https://calc-hq.ca/...`).
   Everything else — `og:site_name`, `og:image` (`/assets/img/og-default.png`, 1200×630),
   `twitter:card=summary_large_image`, `twitter:title/description/image` — is written by
   `node scripts/sync-social-tags.mjs` into the `seo:social` region. Re-run it after
   changing any og:title/og:description, and after `sync-tax-brackets.mjs`.
4. **Internal links.** No indexable page with only one inbound internal link. New
   provincial pages join the generated `tb:others` block; new date pages go on the Key
   Dates hub plus at least two relevant calculator or benefit pages. Plain dofollow links.
5. **hreflang only between true translations**, pointing at the final 200 URL — never a
   `_redirects` source. Today the only pair is `/payroll/quebec-income-tax/` ↔
   `/fr/calculateur-impot-quebec/`. A page with no translation carries no hreflang.
6. **Apex host only.** Never link to `www.calc-hq.ca`; use `https://calc-hq.ca/`.
7. **Schema.** Organization JSON-LD on the homepage only (`sameAs` only for profiles that
   actually exist — none today). No Article schema on calculators or hubs. Leave existing
   FAQPage / BreadcrumbList blocks alone.

Exemptions live in `EXEMPT` in `check-seo.mjs`, each with a reason and date. Today:
`/payroll/take-home-pay/` title and meta are frozen during its ranking recovery.

**Head-tag freeze until 2027-01-15** (owner, 2026-12-07). No `<title>` or meta-description
change on any page — pay-raise and take-home-pay above all — so the November and December
2026 core updates can be read cleanly. The two retitles that shipped with the freeze
(`/benefits/cdb/`, `/key-dates-limits/ccb-payment-dates/`) are the last until then. Ask before
touching either tag on any page, even to fix a gate failure.
