# The UK price harvest

How a real, dated, attributed drink price gets from a pub's own website into
`public/data/uk_prices/`. Four lanes read pages, one builder bundles what they
found beside everything else this tree holds.

```
npm run harvest:uk-prices            # document lane: read what a page SERVES
npm run harvest:uk-prices -- --osm-menu-tags --hosts 12 --pages 12
npm run harvest:uk-prices-rendered   # rendered lane: read what a page SHOWS
npm run harvest:uk-prices-ocr        # scan lane:     read what a pub PHOTOGRAPHED
npm run harvest:uk-prices-tavily     # Tavily lane:   find the site, read it through Tavily
npm run build:uk-price-bundle        # bundle every lane into one dataset
npm run build:slim                   # refresh the London map index
npm run build:city-slim              # refresh the other city map indexes
npm run build:uk-base                # refresh the UK base map shards
npm run validate-data                # refuse a row nobody could check
```

The price bundle and slim index use the current time unless `SOURCE_DATE_EPOCH`
sets a Unix timestamp in seconds. The bundle builder uses that build time to
rank observations both when it combines duplicate rows and when it selects
prices for sampled estimates. With the same inputs and `SOURCE_DATE_EPOCH`,
the UK price rows stay the same even if the machine clock changes.
Live readers use the current time.

For `validate-data` rebuilds, an unset
`SOURCE_DATE_EPOCH` uses the committed price manifest's `sourceDateEpoch` when
available. Validation also uses the committed slim manifest's revision when no
data revision is set in the environment.

The price bundle reads `data/generated/venue_details.jsonl`, which is not
committed. On a fresh checkout, run `npm run build:venue-details` first.

`npm run tavily:nightly` is a separate pass. It queues Listed evidence for a curator and does not write this bundle. The command and the two ways to schedule it are in [`docs/TAVILY_NIGHTLY_PASS.md`](./TAVILY_NIGHTLY_PASS.md).

The OSM menu-tag pass reads each pub's `website:menu` tag from the committed OSM chunks.
It checks the tag against the same pub's website in the national snapshot.
It reads a single menu per eligible host and checks robots and policy before each request.
Use `--dry-run` to retain the current ledger and print the run counts.
The pass uses its own host checkpoint and report. Verified prices enter the existing UK price bundle build.

## London coverage dry run

`npm run harvest:london-price-coverage` checks a roster of 100 London venues.
It reads the committed OSM snapshot, published base IDs, borough boundaries, and existing UK prices.
Selection starts with the least-covered boroughs and includes shared-host and independent sites.
The roster requires an official website and address. It is not an inventory of every London venue.

Both output and host-exclusion paths are required:

```bash
npm run harvest:london-price-coverage -- --out data-harvest/london-coverage --exclude-hosts data-harvest/excluded-hosts.txt --judgment-budget 0
```

The exclusion file contains one lowercase hostname per line, without the `www.` prefix. It can be empty.
The output directory must be outside `public/`.
The command writes `roster.json`, `dry-run.json`, and `gap-report.json` there.
Each output records the candidate commit and run start time.
The command does not update the crawl ledger, public bundles, or database.

The collector checks venue names and addresses before retaining prices.
It reads served HTML, plain text, and PDF text layers. It does not render pages or use OCR.
The [source permission rules](rules/scripts-harvest-and-source-permission.md) still apply.
The collector checks linked terms URLs on the landing page before extraction and stops when those terms prohibit collection or cannot be read.
Requests use a per-host delay, increased by the largest numeric `Crawl-delay` found in that host's robots file.
Wetherspoon app and QR ordering remain an `app-only` outcome.

Without `TYPESAFE_API_KEY`, the collector uses deterministic extraction and identity checks only.
With the key, `--judgment-budget` defaults to 20 model calls and accepts values from 0 to 30.
Set it to 0 to disable model calls even when the key is present.

The gap report separates priced-menu coverage from standard comparable-pint coverage.
It counts food, drinks, and deals separately, with outcomes grouped by borough and source host.
It also distinguishes newly priced venues, previously priced venues, and quotes without an exact match in the existing bundle.
A quote without an exact match is a candidate, not proof of a newly published price.
Source age uses a stated observation date when available. The page check time remains separate.
The observation contract and comparison filter live in `lib/harvest/londonPriceCoverage.ts`.
Collection does not establish permission to republish another dataset.

## The boundary, before anything else

`lib/harvest/sourcePolicy.ts` decides what may be read, and nothing takes a host
from a caller. A pub's own site is first-party by definition and needs no table
row. A chain estate needs one. The
[source permission rule](rules/scripts-harvest-and-source-permission.md)
owns estate refusals, including the terms restrictions that bind before robots checks.

Permission is then asked AGAIN, live, per host, every run, through
`lib/harvest/robots.ts`. An unreadable `robots.txt` is a REFUSAL, not a
missing one: a challenge page or a 403 means no permission can be read, and a
page we cannot ask about is a page we do not take. A genuine 404 publishes no
restriction and is honoured.

The [harvest redirect contract](./rules/scripts-harvest-and-source-permission.md)
also governs page redirects, robots redirects and refusal reasons.

Four findings live under that one word, and they are separated because only two
of them are about permission.

* **A rules file with no rules is still a rules file.** What decides is whether
  the body PARSES as `robots.txt`, not whether it holds a `User-agent` line. An
  empty file, one that names only its Sitemap, and one that is comments to the
  last line each publish no restriction, which is the permission a 404 gives.
* **An ordinary HTML page served on a 200 where a rules file should be is an
  absent rules file** (captain's ruling, 2026-09-05). A small site that routes
  every unknown path to its home page or its own 404 page has published no
  rules, which RFC 9309 section 2.3.1.3 reads as no restriction. The ledger row
  carries `robots: "html-page"` so each such admission is auditable.
* **A challenge page is a door, not a page,** and it stays refused at every
  status, a 200 included. `CHALLENGE_PAGE_SIGNATURES` in `lib/harvest/robots.ts`
  is the closed table (Cloudflare, Akamai, hCaptcha, Imperva, DataDome,
  PerimeterX, DDoS-Guard, and a meta refresh that points into a challenge).
  A 401, 403, 429 or 5xx is refused whatever its body says.
* **A network failure is not a refusal,** it is `robots-unreachable`, asked once
  more before it is believed. Reporting a host nobody was home at as a refusal
  says a pub turned us away when it has no site left.

The ledger records what each host SERVED at `/robots.txt` apart from what was
decided (`rules-file`, `absent`, `html-page`, `challenge-page`, `http-refused`,
`not-a-rules-file`, `unreachable`), and `harvest_report.json` counts them as
`robotsFiles`. A row written before that field existed counts as `unrecorded`.

`npm run harvest:uk-prices -- --recheck <outcome>` asks one finding again after
a rule changes, rather than throwing seven thousand answers away with `--reset`.

No lane bypasses anything. The rendered lane runs its browser with stealth
off, TLS shaping off and no challenge wait, identifying as PUBMAXX. A page
behind a challenge is counted as `blocked-by-challenge` and left alone.

## Lane one: the document

`scripts/harvest/uk-prices/run.mjs`. Candidate hosts are the `website` tags the
committed UK OSM pub snapshot already carries, grouped by host and crawled
biggest first. With `--london`, the `website` a curated London venue states in
`public/data/pint_prices_app_dataset.json` joins them where the snapshot carries
no such host (`addCuratedLondonWebsiteHosts` in `londonScope.mjs`): it is a page
the pub stated about itself, so it is derived rather than typed, and its rows
carry the curated venue's id, name and position. An aggregator
(`pint-prices.com`), a social page, a host a source-table row names (a chain
estate has its own lane) and a URL `sourcePolicy` refuses never join, and the
report counts them under `londonScope.curatedWebsites`. Per host it reads the home page, whatever the host's own
`robots.txt` names as a sitemap, and the links on the home page that look like a
drinks list, to a per-host page ceiling. Resumable: `data-harvest/uk_prices/hosts.json`
records what each host answered, so a rerun continues.

`--city manchester,leeds` selects hosts that serve a pub inside those city maps'
boxes (`lib/cityBounds.mjs`). Overlay menu-URL and Exa inputs join the national
snapshot host list before city selection. Each host keeps its national pub membership, so
city selection cannot make a shared host look like one pub's own website
(`scripts/harvest/uk-prices/cityScope.mjs`). Use `--london` for London.
The document lane refuses a run that combines `--city` and `--london`.
With `--recheck`, existing findings remain until the selected host completes its crawl.
City selection, host filters and run limits leave findings for uncrawled hosts unchanged.
If another worker spends the last page during a host's robots check, that host keeps its existing finding and does not count as crawled.
For chain menus, use the [rendered lane](#lane-two-the-browser) with `--city`
and without `--pub-sites`.

### Websites Exa found

OpenStreetMap states a website for about one London pub in two. The Exa lane
finds the others, and the document lane reads them only after an address check:

```
npm run harvest:uk-pubs -- --london --enrich      # Exa, London pubs (EXA_API_KEY)
npm run harvest:uk-exa-sites                      # cut data/uk_prices/exa_site_candidates.json
npm run harvest:uk-prices -- --london --exa-sites data/uk_prices/exa_site_candidates.json --exa-sites-only
npm run build:uk-price-bundle
npm run harvest:uk-record-publications -- --reader "<how the rows were read>"
```

The last command [records the new publications](#record-or-replay-captured-prices).

A site only Exa named gives a price only when one of its pages states the pub's
own OSM postcode or house number and street. A namesake's site never binds and
is counted as `exa-site-unbound`. An `--exa-sites-only` run writes its counts
to `data/uk_prices/exa_sites_report.json`, never over `harvest_report.json`. The
rule is in
[`docs/rules/scripts-harvest-and-source-permission.md`](./rules/scripts-harvest-and-source-permission.md#an-exa-website-is-read-for-a-price-only-when-its-own-page-states-the-pub-s-address).

### Record or replay captured prices

`harvest:uk-record-publications` records the unrecorded ledger tail, grouped by
source URL and observation time. Normal recording preserves the recorded ledger
prefix byte for byte and keeps every appended row.
The [bundle reference](../public/data/uk_prices/README.md) owns the reconciliation record format.

The recorder reads each source again through source policy and live robots checks.
When a recorded figure appears, it saves the complete extracted HTML text or PDF
text layer. Earlier captures can contain excerpts or read-status messages instead.
A refusal, failed read or missing figure produces a status message without removing
the previously collected rows. A re-read does not establish that every row is correct.

Saved-text replay uses an existing capture without a new fetch:

```bash
npm run harvest:uk-record-publications -- --replay-saved YYYY-MM-DD --candidates <candidate-file.jsonl> --dry-run
```

Remove `--dry-run` to write the replay. The date must select the complete final
sequence of recorded publications. Replay refuses a changed preceding ledger prefix.
Replay also refuses unrecorded ledger rows before any evidence write, including in
dry runs. Record the crawl before replaying its captures.
If replay changes the ledger, rebuild the UK price bundle and run the recorder
again without `--replay-saved` to audit the rebuilt bundle.

Each candidate JSONL row supplies `sourceUrl` and `drinkLabel` as search terms.
Prices come from saved text under recognised drinks headings, with explicit servings
retained. A fallback can recover a printed title absent from the candidate labels.
It reads the title immediately before the price on its line, or after the previous
drink's calorie note in flattened text. It removes dot leaders and rejects
bare size words and trailing single-letter serving markers.
A comma marks an ingredient list, so the title is the words before the first
comma with any trailing ingredient phrase removed ("Pomegranate gi Fizz" from
"Pomegranate gi Fizz Plymouth Gin, Elderflower, ..."). The phrase is accepted
only with boundary evidence: the stripped run starts on a capitalised word and
the title it leaves ends on one. A line whose leading words are all ingredient
names nothing.
A title holding a food word is dropped rather than published as a drink.
The fallback rejects a title when another price follows on the same line.
Under a soft-drink or alcohol-free heading, it also rejects a recognised alcoholic
title unless the title states zero strength. Outside those sections, zero-strength
wording in the title selects the alcohol-free category.

Replay keeps existing rows and honours `withdrawnDrinkLabels`.
New beer and wine readings require a serving. A bottled heading supplies `bottle`
when the item states no measure.
Replay updates the selected evidence files, ledger tail and reconciliation hashes without
changing observation times. The public bundle requires a separate rebuild.

`followUpOmissions` lists candidate labels that remain unpublished, excluding recorded
withdrawals. `pricedFigureOmissions` is the complete inventory: every £ figure on
the captured page that published no row, with its section and its reason, including
figures that sat outside a recognised drinks heading and readings the recorder
skipped as withdrawn, already in the ledger, without a collect key, or already
held in the saved rows (already-published, or conflicting-price when the figure
differs from the held row).
`__tests__/recordLaterPublications.test.ts` covers evidence reads and section parsing.
`__tests__/siteHarvestReconciliation.test.ts` covers publication accounting.

## Lane two: the browser

`scripts/harvest/uk-prices/render.mjs`, using wigolo (AGPL, local). It exists
because the document lane finds nothing on a menu assembled in the browser. That
is not a corner case: the served HTML of a Greene King per-pub menu carries
150 KB and no figure, which is how "Greene King publishes no web price" came to
be written into the source table on 2026-09-03. The same permitted URL read with
a browser on 2026-09-04 states 102 prices, so that verdict was withdrawn.

The lane reads the per-pub menu page of every chain the source table allows,
one page per pub, and the source row names the brand hosts that chain publishes
the same menu on.

`--city` uses the [city scope](#lane-one-the-document) to select individual menu targets by each pub's position.
It applies to chain menus and `--pub-sites` targets after national host admission.

`--pub-sites` points the same browser at a pub's OWN website instead:

```
npm run harvest:uk-prices-rendered -- --pub-sites --only tapeast.co.uk,lvls.london
```

The site is the snapshot `website` the document lane reads, permitted by the same
rule (`scripts/harvest/uk-prices/pubSites.mjs`), and only a site serving exactly
one pub is rendered, because a price on an estate's home page belongs to no one
pub. The lane renders the home page, then up to three of that page's own drinks
links, asking robots before each. A drink stated on several pages keeps its
cheapest page, as in the document lane. Where the environment reaches the web
through a proxy, the lane hands the renderer `HTTPS_PROXY`, since wigolo strips
proxy variables from its browser and takes a proxy only through its own
settings.

## Lane three: the scan

`scripts/harvest/uk-prices/ocr.mjs`. A pub that photographed its drinks list
published a price as plainly as one that typed it, and the document lane cannot
read a photograph: a scan carries no text layer, so it yields nothing and is
counted `unreadable` rather than guessed at. The first national crawl found 16
such documents across 12 hosts, which is the narrowest, most attributable supply
gap it reported.

This lane reads only scans identified by the document lane.

* **It cannot widen the crawl.** Its hosts are derived from the crawl's own
  ledger, taken off the evidence sentence that records how many of a host's PDFs
  carried no text. There is no `--url` flag.
* **It asks the text layer first, every time.** A document that has one is
  counted `has-text-layer` and left to the document lane. Without that rule a
  rerun would quietly re-read the whole estate through a model.
* **Its byte ceiling is not the document lane's.** That lane stops at 12 MB
  because a document far past it "is a brochure or a scan". A scan is this
  lane's whole subject and is large for the ordinary reason, and every menu this
  lane was built for sits above that ceiling. What bounds the cost is PAGES, not
  bytes, and those are capped.
* **The model is a reader, not an author.** It is asked to transcribe and
  nothing else, and what it returns goes through the same three calls the other
  lanes make. That is what stops an invented figure becoming a price: a number a
  model hallucinates still has to sit beside a drink word, inside that drink's
  band, on a document stating at least four such lines, on a page that names the
  pub.

### Running it

olmOCR (Ai2, Apache-2.0) is **not a dependency of this repository and must never
become one.** It is a pinned Python tool under `uv`, and the script shells out to
it, so `npm install` neither pulls it nor needs it.

```
uv tool install --python 3.12 'olmocr==0.4.27'
```

olmOCR also needs poppler's `pdftoppm` on the PATH and REFUSES TO START without
it, which is a hard check at startup rather than a missing fallback. On a Mac
whose Homebrew is declarative, nix is the way in:

```
nix profile install nixpkgs#poppler-utils
```

Its own default engine is vLLM on an NVIDIA GPU. `olmocr --server` points the
same pipeline at any OpenAI-compatible endpoint, so on Apple Silicon the model is
served locally against Metal:

```
brew install llama.cpp
llama-server -hf lmstudio-community/olmOCR-2-7B-1025-GGUF:Q8_0 \
  --host 127.0.0.1 --port 8099 -c 16384 -ngl 99 --jinja
```

Q8_0 rather than a smaller quantisation deliberately: this lane reads DIGITS, and
a price misread in the last decimal place is worse than no price at all. Nothing
here calls a paid API and no document leaves the machine.

`--dry-run` does the whole discovery and reports what it would read without
starting the model, which is the cheap way to check the hosts still publish.

### What it costs, measured on 2026-09-04

Measured on an Apple M5 Pro with 24 GB of memory, olmOCR-2-7B-1025 at Q8_0 served
by llama.cpp against Metal.

| | Measured |
| --- | ---: |
| One page, end to end | 88.7 s |
| Input tokens for that page | 1,602 |
| Output tokens for that page | 962 |
| Output rate | 10.9 tokens/s |
| Weights to download, once | 9.0 GB |
| Memory resident while serving | about 8 GB |
| Marginal cost per page | none, the model is local |

The supply this lane faces, measured the same day: 12 hosts, 43 documents
discovered, **14 of them scans with no text layer** and 29 carrying one, for
**28 pages**. At the rate above that is about **41 minutes of model time** for
the whole national backlog, one page at a time.

**The memory, not the time, is what makes this a scheduled job rather than a
background one.** Eight resident gigabytes is a third of this machine, so the
lane is run deliberately, on its own, and the server is stopped afterwards. It is
never left running beside other work.

## Lane four: Tavily and Browserbase

`scripts/harvest/uk-prices/tavily.mjs` runs the rules in `tavilyLane.mjs`.
It reads eligible pubs from the UK OSM snapshot in resumable batches, with
unpriced pubs first. Chain pubs remain with the chain lanes.
`TAVILY_API_KEY` is required. The renderer is Browserbase when
`BROWSERBASE_API_KEY` is set, else TinyFish's free fetch when
`TINYFISH_API_KEY` is set. TinyFish's agent and stealth modes are never used.
Without either key, a pub that needs rendering stays `partial`.

```
npm run harvest:uk-prices-tavily -- --london --pubs 50
npm run harvest:uk-prices-tavily -- --city manchester --pubs 500
npm run harvest:uk-prices-tavily -- --pubs 2000 --max-credits 400
npm run harvest:uk-prices-tavily -- --max-credits 200 --renders 40
npm run harvest:uk-prices-tavily -- --recheck unreachable
npm run harvest:uk-prices-tavily -- --dry-run
```

`--dry-run` reports the queue without network requests. `--recheck` selects
an existing outcome for another read. `--london` and `--city` cannot be combined.

1. A pub that states a website starts there. A pub with none gets one basic
   Tavily search. A result counts only when its registered domain spells a
   distinctive word of the pub's name and no other snapshot pub states that
   host. If no distinctive word remains, the registered domain must contain
   the compact pub name, with "the" omitted. A directory, social page or chain
   estate never counts.
2. A searched-for site gives a price only when a page read on it states the
   pub's postcode or house number and street (`pageBindsPub`).
3. Policy and a live robots ask come before every URL goes to a provider. The
   page a provider read is asked again with `harvestRedirectLanding`, and it
   must stay on the same host.
4. Tavily's markdown can omit navigation. The lane uses the document lane's
   `fetchText` to inspect queued non-PDF pages for menu and contact links.
   It follows menu links from served HTML, Tavily markdown and rendered pages,
   including links on menu landing pages. If no menu is queued or completed,
   one Tavily search inside the site asks which page states prices.
   The lane decodes HTML character references before resolving link URLs.
   The page queue removes `modal`, `scroll-to`, `scrollto`, `utm_*`, `fbclid`,
   `gclid`, and `ref` query parameters before menu eligibility checks and
   matching queued or completed URLs.
   Content parameters, such as `section=wine`, remain.
5. Tavily flattens a PDF's columns. So a PDF is read through its text layer
   (`lib/harvest/pdfText.ts`), never through Tavily.
6. The renderer reads pages Tavily read without a usable drinks list,
   as determined by `pageStatesADrinksList`. Contact pages are not rendered.
   The start page normally skips rendering when a menu is available or deferred.
   A pending start page remains eligible for rendering.
   A page Tavily could not read is not rendered. A rendered challenge page is refused.
   TinyFish must return a nonblank `final_url`, even when its response contains menu text.
   Without that landing URL, acquisition stays pending.
   TinyFish per-URL errors for bot blocks, login walls, or HTTP 401, 403, 407,
   429 or 451 are definitive refusals. Other TinyFish failures keep the pub `partial`.

   Unavailable, exhausted or failed rendering keeps the pub `partial`, with valid attributed rows retained.
   Loading messages keep a rendered page pending. Without a pound figure,
   the shared `renderLooksEmpty` check can also keep it pending.
   Each run admits at most three menu or seed pages per pub,
   in addition to start and contact pages.
   A fresh queue reads its start page before menu or seed pages.
   The next round ranks seeds together with links discovered on the start page.
   At each read round, fresh queued URLs rank drinks pages before mixed menus and food pages.
   The ranking uses the path and retained query values.
   Saved pending order takes precedence when selecting menu and seed pages.
   Any unread menu makes the outcome `partial`, including a page limit,
   exhausted credits, or a transient failure.

   The ledger keeps pending URLs, completed URLs, discovery seeds, refusals,
   verified address binding, the binding page, and retained price keys.
   Later runs retry `partial` and `budget-spent` pubs with their saved refusals.
   URLs with definitive refusals cannot re-enter the queue through saved seeds or newly discovered links.
   Each admitted URL gets another permission check.
   An explicit `--recheck` of a terminal outcome starts without saved refusals and checks current permission.
   Completed menus leave capacity for pending menus.
   Both row ledgers append new observations and preserve recorded lines unchanged.
   Repeating the same collect key, price and observation date adds no duplicate.

A run spends at most the smaller of `--max-credits` and the plan remainder
less 50 credits. The ledger is `data-harvest/uk_prices/tavily_pubs.json`. The
report, with every refused host, is `data/uk_prices/tavily_report.json`. Rows
go to `data/uk_prices/site_harvest.jsonl` as `site-harvest` rows with
`renderer` set to `tavily`, `browserbase`, `tinyfish` or `pdf-text`.

## What counts as a price

`lib/harvest/ukPriceCrawl.ts` owns the deterministic reader shared by the lanes.
When a TypeSafe batch is refused, times out, fails or returns a malformed answer,
`lib/harvest/ukPriceJudgment.server.ts` uses the same section-aware decisions and
records the batch failure reason.

The shared `pageText` normaliser takes `UkPriceSourceFormat` from the transport.
Served HTML and chain-menu HTML use `html`: source whitespace is collapsed
before structural tags establish item boundaries. Context.dev Markdown,
browser-rendered Markdown, PDF text, and OCR text use `text`, the reader's
default. With item boundaries requested, LF and CRLF rows stay separate.
In mixed Markdown and HTML, the normaliser
collapses formatting whitespace within HTML elements and between adjacent
elements while preserving surrounding Markdown rows. Inline and table-cell
fragments therefore keep a wrapped drink name within its item.

In `text`, Markdown syntax is layout, not words. Before whitespace is
collapsed, an image is dropped (its alt text states no price), a link reads
as its own words without its target, and heading marks, `**`/`__` emphasis and
backslash escapes are removed. A rendered line therefore names its drink as the
served page does, and lands on the same ledger key. The 2026-10-17 Lvls read
had stored `#### Coke / Diet Coke 330ml glass bottle` beside the served page's
`Coke / Diet Coke 330ml glass bottle`. Served HTML is not touched, so a page's
own `#` or brackets stay.

The judged reader and its deterministic fallback use the same format and
boundary-preserving text. Candidate offsets identify figures in that text,
so failed batches recover the decision for the same item.
`printedPriceLayout` associates each figure with its printed name, measure,
description, and section. The pint and venue-drink mappers use that item record
instead of searching for the first line with the same figure.
`pricedMenuSnippets` preserves wrapped names and serving qualifiers for callers
that read menu extracts. For a price-only snippet, the preceding line is
recovered only if it is a heading or the page has no headings.

* **Verbatim.** A figure is kept only if it appears literally in the text of the
  page that was read.
* **A split-line Markdown cocktail is joined to its name.** Some menus print a
  drink's name, its ingredients, then a price on its own line, each as a
  separate paragraph. In `text`, a paragraph that holds one figure, optionally
  preceded by a list marker, joins the first paragraph after the previous price
  or heading.
  At most two description paragraphs may sit between, and they never become
  the name. The decoded name must be one line of at most 60 characters that
  names a cocktail by itself. It permits only letters, numbers, apostrophes,
  ampersands, spaces, and periods. Internal item separators and a final period
  prevent the join. The section heading must be a drinks heading.
  Other drink categories stay unjoined. The reader checks names and descriptions
  after Markdown decoding. Zero-strength or low-alcohol wording anywhere in
  either prevents the join, including bare `0.0`, `AF`, `mocktail`, and `virgin`.
  Descriptions with another recognised cocktail or alcohol-free title,
  semicolons, pipes, serving or container terms, food or meal terms, or offer
  wording also prevent the join. Accepted descriptions follow the price on the
  joined line. A comma in the name can indicate an ingredient list from an
  extract that dropped the printed name. A price followed by another lone price
  stays unjoined because the serving measure is unknown. Served HTML is not changed.
  `__tests__/ukPriceCrawl.test.ts` holds the fixtures.
* **The item's printed name takes priority.** An early zero-strength marker or
  cocktail name takes priority over ingredient words. Complete `0%`, `0.0%`
  and `0.00%` tokens qualify; `4.0%`, `10.0%` and `0.5%` do not.
  Explicit alcohol-free wording also qualifies. Otherwise, the reader uses the
  nearest recognised category word in the name, then the surrounding text.
  Juice names identify soft drinks, and matcha files as coffee. A chai latte
  or tea latte is not coffee. A soda, tea or chai name (other than iced tea)
  with no recognised category is dropped instead of borrowing a neighbouring
  drink's category.
  Named cocktails such as "Negroni on tap" and "Espresso Martini on draught"
  keep their cocktail category. When the priced line has no early cocktail or
  zero-strength title, a conflicting cocktail or zero-strength title on a
  preceding unpriced line makes the reader drop the figure as
  `item-name-ambiguous`. It does not join a split title and description into an
  assumed drink name.
* **Wine context stays within its section and item.** In a `section`, `article`
  or `div.menubox`, paragraphs can use the preceding wine heading until another
  heading changes it. Paragraphs before the first heading get no section context.
  Paired glass prices retain the preceding wine name within the same item,
  including pairs separated by slashes or dashes. A measure alone never borrows
  a name across a structural item boundary; `250ml` alone does not establish wine.
  The reader emits explicit glass measures separately from the wine name. The
  [bundle reference](../public/data/uk_prices/README.md#what-a-row-is) owns the
  serving field and its publication contract.
* **Beer readings preserve serving evidence.**
  The shared reader marks a stated pint as `pint` and an unstated serving as
  `unknown`. It can retain packaged beer with its printed size. A package with
  no size carries `bottle` or `can`, and a 568ml package carries `568ml bottle`
  or `568ml can`. Neither reads as a pint.
  The chain lane picks its cheapest pint with `isRecordedPintPrice` in
  `lib/beerPintServing.ts`: a stated pint or an unmeasured beer, never cider.
  `pintServingDrop` checks the complete printed item for conflicting measures.
  Recognised halves, fractions, schooners, and uncertain serving descriptions withhold
  the price.
  Packaged readings with conflicting pint wording or ambiguous printed sizes
  remain excluded. A conflicting 284ml and 568ml item therefore remains excluded.
  Fractional holds apply before punctuation splits a line into separate items.
  Every beer price in the same paragraph, list item, or table row is withheld
  when that block contains a recognised fractional qualifier.
  Prices on neighbouring lines can also be withheld, including separate HTML
  paragraphs. Unpriced wrapped notes can extend the qualifier's context.
  An explicit pint label does not override a hold, and the reader never scales
  a fractional price into a pint price.
  A bottle or can section applies until the next recognised heading.
  `On Draught`, `Draught Beer`, `Draught Beers`, and the `Draft` variants end
  bottle scope regardless of letter case (`packageHeading`).
  Successful model judgments also check the serving and preserve the shared
  reader's beer measure.
  Regressions are in `__tests__/subPintMenuGuard.test.ts`,
  `__tests__/subPintHarvestPaths.test.ts`, and
  `__tests__/fractionalMeasureOwnership.test.ts`.
* **Its own category's band.** £14 is a fair cocktail and an impossible pint.
* **No food word,** checked after the drink word, so a steak-and-a-pint meal
  deal is not the price of the pint.
* **No offer wording.** "2 for £9", "only £5.99" and "wines from £5.50" all
  state a number a drinker cannot walk in and pay for one named drink. The first
  run of this crawler wrote a Brewers Fayre happy hour onto 27 pubs as the price
  of a beer, which is why this rule exists.
* **The page has to be a list.** Four priced drink lines. One or two is a
  banner, and a banner is where the offers live.
* **An estate page must NAME the pub.** A host serving one pub is that pub's own
  site. A host serving an estate is not, and attributing its home page price to
  every pub on it turns one figure into hundreds of wrong ones.
* **A page that names another branch is not this pub's.** A host the snapshot
  gives one pub can still be a chain: its other branches simply carry no OSM
  website tag. A path segment after `locations`, `venues`, `pubs` and kin names
  a branch, and the page is this pub's only when that segment shares a word with
  the pub's name, locality, address or own website path
  (`pageNamesAnotherBranch`). The first read put the Barnsley Botanist's offers
  on the Birmingham one, and Simmons Shoreditch's prices on Simmons Camden.

Every rejection is counted under its own reason and printed. A skip is a
finding: "we crawled 7,000 sites and found 900 prices" is only honest beside the
reasons the other 6,100 gave.

`__tests__/ukPriceCrawl.test.ts` and `__tests__/ukPriceJudgmentFailure.test.ts`
cover item and heading boundaries, complete zero-strength tokens and paired
wine measures, including the failed-batch fallback. Synthetic menus establish
parser behaviour, not the original context or category of quarantined source
observations. The quarantine does not establish that other labels are correct.

## PDF menus

A pub that keeps its drinks list in a PDF has published a price as plainly as
one that keeps it in a table. The first crawl reached 839 PDFs across 400 hosts
and read none of them.

`lib/harvest/pdfText.ts` reads the text layer with `pdfjs-dist`, pinned and
harvest-only. It joins fragments within a row and preserves the extractor's
`hasEOL` row breaks before handing text to the shared price reader. It is a
leaf module because `run.mjs` ends in a `main()` call, so a reader living inside
it could not be tested without running a crawl.

It never renders and never guesses. A scanned menu carries no text layer, so it
yields nothing and is counted as `unreadable` rather than passed to an image
model that would invent a price. The run report counts PDFs three ways: seen,
read, and reached but unreadable.

The documents it counts `unreadable` are exactly what lane three reads, and the
model there is held to the same rule this one keeps: it transcribes, and the
price rules above still decide what a transcription is worth.

## What comes out

`data/uk_prices/harvest_report.json`, `data/uk_prices/rendered_report.json` and
`data/uk_prices/ocr_report.json` carry the counts, the first including the `pdfs`
tally of seen, read and unreadable. `data/uk_prices/site_harvest.jsonl` is the published copy of
the accepted rows, so the bundle rebuilds from the tree rather than from a
working directory nobody commits. `public/data/uk_prices/README.md` owns the
bundle itself.

Nothing here writes to a price surface. Publishing is the bundle builder, and it
is a separate, deliberate step.
