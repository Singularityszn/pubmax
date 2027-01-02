# PUBMAX voice

_The one doc that decides how every string in the app reads. If copy fights this, the copy is wrong._

People open PUBMAX to get from "fancy a drink?" to sitting in a good place together, knowing what it costs.
Write like the useful reply in a forum thread: the pub, the drink, the price, the time, then stop.
People supply the jokes. The screen supplies the facts.

---

## The mission, said plainly

- Every price says exactly what its own record supports. Keep publisher labels, source links and estimate labels off price figures. Keep read and report dates internal except for the opening pint answer on public search guides. There, use only the selected listing’s own observation date. A comparison can give its sample period. Keep independent credits for history, events, photos, calories and dietary claims. Historical comparison periods remain. Estimated amounts show as plain prices without **est.** or other qualifiers, and unavailable prices stay explicit. A source read does not confirm the pub's current price. Never describe it as "accurate until" a date. No made-up numbers.
- Nobody buys their way to the top. There's a hard wall in the code (`lib/sponsorship.ts`) between paid placements and the prices you see. A sponsored thing says "Sponsored" and sits in its own slot. Prices are never for sale.

---

## The rules

**1. Name the thing.** A title is the name of the screen or the job. It matches the tab, link or button that led there. No slogans and no wordplay. "Social", not "Your mates, their pints".

**2. Cut before you rewrite.** If the title, the button or the content already says it, delete the line. If people need a sentence to find their way, fix the order or the button first.

**3. A button says what happens, in one to three words.** "Log a price". "Invite friends". "Get directions".

**4. One short sentence, one idea.** Aim for 12 words or fewer. A ten year old and an eighty year old both get it the first time.

**5. Facts first, then stop.** Drink, size, price, pub, area, time. Real numbers and place names, no empty adjectives. No summing up, no praise for the reader, no slang put on for effect, no lists of three for rhythm.

**6. Bad news: what failed, then the next step.** "Couldn't load prices. Try again." No blame, no apology, no character. An empty screen says what is missing and gives the button that fills it.

**7. One name per thing, on every screen.** The names are in the table below. Never show the plumbing: `capture`, `snapshot`, `provenance`, `observation`, `upstream`, `renderer` and other code words stay in code.

**8. Never lose a fact that protects someone.** Who can see it, what a delete removes, how location is used, what a price covers, safety and allergies. Shorten these lines. Keep every fact.

Use everyday words: find, get, need, check. Not locate, purchase, require, verify. Contractions are fine where people use them. An accessible name is always plain, and matches the words on screen.

---

## House law (non-negotiable)

- **No em dashes. Anywhere in product copy.** Use a full stop, a comma, or a colon. (See the em-dash law below. Never reintroduce one.)
- **No exclamation marks.** A Londoner doesn't oversell. One confident line beats a shouted one.
- **No fake counts, no invented data.** If a number isn't real, don't show it. "No price logged here yet" beats "0 observations". (Taste doctrine.)
- **Name alcohol-free choices in words.** Controls and prose say "alcohol-free", never bare "0.0" category shorthand that reads like broken number formatting. A real drink name may keep its branded wording.
- **British spelling.** _colour, favourite, realise, licence, metre, cancelled._ Never _color, favorite, realize._
- **No begging.** No "please try again", no "check back later", no "don't miss out".

## The em-dash law

An em dash in product copy is the single loudest tell that a machine wrote it. So the ban is not a style note. It covers every user-facing surface a reader could ever see.

**What it scans.** Every `.tsx` under `app/` and `components/`, plus the `lib` files that export copy a person reads (API errors, the freeze wall, TfL disruption phrasing, weather nudges, the OG card). It parses each file to an AST and inspects only JSX text, string literals, and template literals, so the words on a screen are judged and nothing else.

**What it fails on.** A literal em dash (U+2014), its HTML entity (`&mdash;`, `&#8212;`, `&#x2014;`), and an en dash used as a clause separator (a space on each side, ` – `), which is just an em dash in a smaller coat.

**What it allows.** Code comments, because they are not copy and the AST never sees them. Decorative glyphs inside an `aria-hidden` element, because a screen reader skips them. Module specifiers in imports. Number and date ranges written with an en dash and no spaces (`2019–2024`, `28A–28B`), which is correct typography. And an explicit exceptions list, which is empty today and should stay that way: if a string seems to need a dash, the sentence around it is the problem, not the punctuation.

The fix is never a mechanical swap. When you find one, rewrite the sentence so it does not want the dash. The dash is a symptom; the sentence built around it is the disease.

## Banned words

Hard bans in product copy. These are the AI/marketing tells:

> experience, discover, elevate, seamless, curated, unleash, empower, vibrant, delve, dive into, whether you're X or Y, look no further, game-changer, unlock, journey, effortless, immerse, robust, leverage, so much more, revolutionary, at your fingertips, take it to the next level

Plus plumbing words (`capture`, `evidence gate`, `snapshot`, `provenance`, `Night Area`, etc.) and long office words (Rule 7).

## Code names are not screen names

Plain, short and confident beats clever (UX audit P2-B, 16 Oct 2026). A feature
can keep a coined name in its routes, tables, analytics events, storage keys and
identifiers, because renaming those breaks data. The screen says what the thing
is. When you add a surface for one of these, print the right-hand column.

| Code and data name | What the screen says |
|---|---|
| Wanted | Pubs to try |
| Night Memory | memory, Memories |
| Step Out | Weekly nudge |
| Soft Plan, soft plans | your plan for tonight; Ideas for tonight (the /tonight module) |
| Desk mode (`/near?mode=desk`) | Work spots (the toggle reads Pints, Work spots) |
| Drink Wall (`/wall`) | Photos from drinkers (heading), Photos (menu) |
| Describe the outing, Sort it, Guide me instead | Plan a night, Plan it, Step by step (`lib/planCopy.ts`) |
| Open Table (`featuredOpenTable`, `OpenTableCard`) | Open crawl. Never "Open Table" on a screen: OpenTable is a booking brand in the same trade |
| Your lot, mates, crew (people) | friends, or who's coming |
| Venue | pub, or place when it may not be a pub |
| Destination | place, or Where to? |
| Listed, on record, provenance | say the price or the fact, nothing more |
| Unavailable | Couldn't load it. Try again. |
| Crew (the group in Social, and live location) | Group in Social. For live location the button and title can say Friends. The consent line says "Everyone on this plan" or "Everyone in this group", because a group can hold strangers |
| Pint Drop, Spill | price, or post. The action is Log a price |
| Bar Tab | Prices and photos |
| Ledger, logbook, Family Table | this pub's page, Notes, Family notes |
| Lore | History |
| Summon | Invite friends; Ask (Pub Pal's name) |
| Moment | photo or note |
| Pint Line, Pint Roulette | Route, Random pub |
| PUBMAXXER (hidden name) | a visitor |

## Template patterns

Captain, 3 September 2026: "I don't want AI slop; remove anything that looks AI generated." The tells are not a matter of taste. They are shapes a template generator reaches for and a person at the bar never asked for. Nine of them are banned in every file under `components/` and `app/`.

| Pattern | What it looks like | What to do instead |
|---|---|---|
| `orbit-or-scanline` | A ring, a drifting circle, a thin vertical line breathing behind the copy. | Nothing. The copy and the photo are the atmosphere. |
| `glass-blur` | `backdrop-filter: blur()` on a section, a card or a marketing bar. | A solid surface from the elevation ladder. Blur belongs to the sheet material and floating chrome alone (`docs/DESIGN_SYSTEM.md`, "Sheet material"). |
| `dot-grid` | A blueprint dot grid or graph paper painted under a section. | Paper. `--paper` is the ground; texture is not structure. |
| `numbered-icon-triplet` | 01, 02, 03 in mono with an icon each and a line of copy. | Say the three things in one paragraph, or one list with no numbers and no icons. |
| `hedge-copy` | "Whether you're X or Y", "we believe", "our mission", "look no further", "seamless", "effortless", "elevate". | State the fact and hand the reader a choice (Rule 5). |
| `emoji` | Keep emoji out of prices, safety, privacy, legal and error text. Never use an emoji as the only label. | Lead choices, reactions, invites and empty screens with one emoji per item. Hide decorative emoji from screen readers with `aria-hidden="true"`. |
| `card-in-card` | A bordered card whose child is another bordered card. | The de-box rule: a heading with controls under it is already a section. One edge at most, and usually none. |
| `three-column-grid` | `repeat(3, 1fr)` of identical cells, each with an icon, a title and a sentence. | One column that reads top to bottom, the same on a phone and a desktop. |
| `gamified-level` | XP, mastery points, "level up". | Points and a plain level ("Level 3", "140 points"). See the [Points definition](../CONTEXT.md). A referral is a mark of honour and a Pal is a companion; neither earns points. |

Two things the fence deliberately leaves alone. A comment about a banned phrase is not copy, because the scan reads the AST. And the sheet material over the map keeps its blur, because a movable overlay needs to show what is under it.

---

## Page-level editing

Lead with the answer and one clear next action. Explain each policy once, then
link to it where useful. Follow the [price copy rule](#the-mission-said-plainly).
Keep other source labels, relevant dates and uncertainty beside the facts they
qualify. Optional history and background can use a labelled disclosure. Permission and data-loss explanations stay visible before the action.

A short sentence must still say something useful. Replace internal progress
counts with the action available to the reader. Keep quoted sources and
user-written posts intact. Review copy in the rendered page at phone and desktop
widths before calling the edit complete.
