# PUBMAXX LEGAL UNKNOWNS: BRAND + OSA (2026-07-21)

Research memo resolving unknowns U1 (brand collision and UK trade mark position) and U3 (Online Safety Act 2023 duties) from [`docs/UNKNOWNS_MAP_2026-07-21.md`](https://github.com/Singularityszn/pubmax/blob/ba58ab74eeb1dc70d7f1005e42e3133c86a4ba61/docs/UNKNOWNS_MAP_2026-07-21.md). Written by an Opus research lane.

**This is a research memo, not legal advice. It records what public sources say as of the access dates below and reasons from them. The owner should confirm any significant step (trade mark filing, age-assurance design, publishing DMs or a public feed) with a qualified solicitor before acting. Nothing here is a substitute for professional advice on the owner's specific facts.**

All web sources were accessed on 2026-07-21 unless a different date is stated. WHOIS records were read on 2026-07-21 via the authoritative registry servers (whois.nic.uk for .co.uk, the Verisign/GoDaddy registry for .com). Where a fact could not be verified, the memo says so rather than guessing.

---

## Section 1: Brand (U1)

### 1.1 What pubmaxxing.co.uk actually is

The live site at https://pubmaxxing.co.uk is a near-empty GoDaddy Website Builder page (generator tag "Go Daddy Website Builder 8.0.0000"). It has:

- A single headline, rendered verbatim as "Find ther right pint, explore the crawl , build new memories" (the "ther" typo is on the live page).
- A "Contact Us" email-capture form protected by Google reCAPTCHA.
- Footer "Copyright (c) 2026 PubMaxxing - All Rights Reserved."
- No named operator, company number, address, phone, or About page.

Source: live page content, https://pubmaxxing.co.uk (accessed 2026-07-21, read via Firecrawl scrape and WebFetch).

Important correction to the UNKNOWNS_MAP framing. U1 described the site as a B2B hospitality-consulting business ("Maximize your pub potential with expert growth strategies and hospitality management tips"). That text is not on-page body copy: it is the page's leftover `og:description` / meta description, a GoDaddy AI-generated default that the SERP and its AI Overview surfaced. The actual visible content is a consumer pub-crawl proposition ("explore the crawl, build new memories") that closely mirrors PUBMAXX's own value proposition, not a competing consultancy.

Source: page metadata `og:description` = "PubMaxxing: Maximize your pub potential with expert growth strategies and hospitality management tips. Subscribe for insights and updates!" versus on-page `<h1>`, both captured from https://pubmaxxing.co.uk (accessed 2026-07-21).

### 1.2 Who runs it, and a material coincidence

The registrant is not publicly identifiable. Both domains are behind privacy shields.

- **pubmaxxing.co.uk**: "Registered on: 06-Jul-2026", "Expiry date: 06-Jul-2027". Registrant contact "waiting to be checked" (Nominet withholds it). GoDaddy is the registrar (nameservers ns63/ns64.domaincontrol.com, a GoDaddy range). Source: whois.nic.uk, read 2026-07-21.
- **pubmaxxing.com** (the PUBMAXX product domain): "Creation Date: 2026-07-06T08:29:27Z", "Registrar: GoDaddy.com, LLC", "Registrant Organization: Domains By Proxy, LLC" (GoDaddy's privacy service), nameservers ns73/ns74.domaincontrol.com. Source: registry WHOIS via the `whois` command, read 2026-07-21.

The two domains were registered on the **same calendar day (6 July 2026)**, through the **same registrar (GoDaddy)**, on the **same nameserver family (domaincontrol.com)**, both behind privacy. The .co.uk site's on-page copy is a consumer pub-crawl pitch that echoes PUBMAXX rather than a rival business.

Honest reading of that evidence: the most parsimonious explanation is that the PUBMAXX owner (or someone acting for the project) registered **both** pubmaxxing.com and pubmaxxing.co.uk on the same day, and the .co.uk is an unfinished defensive placeholder built on GoDaddy's site builder, not a third-party competitor. This cannot be confirmed from public data because both registrants are privacy-shielded, and an innocent same-day coincidence by an unrelated party is not impossible. The single cheapest way to resolve U1 is for the owner to check the GoDaddy / Domains By Proxy account and confirm whether pubmaxxing.co.uk is already his. If it is, most of U1 dissolves.

### 1.3 UK trade mark position

No registered or pending UK trade mark for "pubmaxxing", "pub maxxing", or "pubmax" surfaced in public searching (Firecrawl and web searches returned no register hits; general web search only returned the IPO search tooling itself). This is a **negative-evidence** finding, not a clearance: a definitive check requires running the free live search at the UK Intellectual Property Office, which this memo could not script because the register is a session-based JavaScript search form.

- The authoritative free tool: "Search for a trade mark", https://www.gov.uk/search-for-trademark, which runs against the IPO register at https://trademarks.ipo.gov.uk/ipo-tmtext (accessed 2026-07-21).
- The absence of public hits, plus the fact that "pubmaxxing" is a coined term, points toward the mark being **available to register**. Owner or a solicitor should run the live IPO search across the relevant classes before relying on this.

Registrability, with an honest caveat. "PUBMAXX" / "PUBMAXXING" is an invented, distinctive-looking term, which favours registrability. Two risks temper that:

1. **Descriptiveness / non-distinctiveness in the relevant class.** For pub-finding or night-planning services the element "pub" is descriptive; the coined "-maxxing" suffix is what carries distinctiveness. A well-drafted application (figurative mark or the full coined word, correct Nice classes, likely 9 for the app/software, 42 for SaaS, 43 for venue/hospitality info services, possibly 41 for entertainment/events) mitigates this. This is exactly the kind of drafting a trade mark attorney adds value on.
2. **Genericide risk (cross-reference U2).** "Pubmaxxing" is riding an internet meme. A mark that the public treats as a generic activity is harder to enforce and, if it becomes wholly generic, harder to defend. Filing sooner rather than later, and always using the word as a brand (capitalised, as an adjective before a noun such as "the PUBMAXX app"), reduces this.

Source for UK trade mark basics (distinctiveness, descriptiveness, classes, first-to-file priority): UK IPO "Register a trade mark: Overview", https://www.gov.uk/how-to-register-a-trade-mark (accessed 2026-07-21).

### 1.4 Priority and passing-off exposure, both directions

**Domain priority is a wash.** Both names were registered the same day, so neither party can claim seniority from the domain record. UK unregistered rights (passing off) turn on **goodwill and reputation**, not on who registered a domain first. A registered trade mark, by contrast, gives priority by filing date. That makes **filing a UK trade mark the single strongest move to secure priority**, and it works regardless of who the .co.uk registrant turns out to be.

Source: UK passing-off requires goodwill, misrepresentation, and damage (the classic three-part test); registered marks confer statutory priority from filing. General principle stated in UK IPO guidance, https://www.gov.uk/how-to-register-a-trade-mark (accessed 2026-07-21). The specific application of passing off to these facts should be confirmed with a solicitor.

- **Exposure PUBMAXX faces from the .co.uk (if a third party owns it):** low today. The .co.uk has no visible goodwill (empty placeholder, no trading history, no reputation, registered the same day). A passing-off claim by that party against PUBMAXX would likely fail for want of established goodwill. The real risk is not litigation but **confusion and a race to the register**: if the other party files a UK trade mark first, they gain priority.
- **Exposure PUBMAXX could create toward the .co.uk:** also low while neither has strong goodwill, but PUBMAXX should avoid copying anything distinctive from that site and should build its own documented first-use evidence (dated launch, press, user numbers) to anchor its goodwill.
- If the owner already controls the .co.uk (see 1.2), both directions are moot and the .co.uk simply becomes a defensive asset to point at the product or hold.

### 1.5 App Store name-conflict risk

No existing App Store app is named "pubmax", "pubmaxx", or "pubmaxxing". The adjacent competitive set uses different names: "Sessions" (UK pub discovery and crawl planner), "PubCrawls", "Pub Mapper" (London pub crawls), "pubbl", and "Pub Collector".

Source: Apple App Store listings surfaced via search, e.g. https://apps.apple.com/gb/app/pubcrawls/id6743083348 and https://apps.apple.com/gb/app/pub-mapper-the-best-pub-crawls-in-london/id908276115 (accessed 2026-07-21).

Reading: the exact app name appears **free** on the App Store today, so a name collision at submission is unlikely on current evidence. Apple's review can still object to a name that is confusingly similar to an existing app or that the submitter cannot show rights to, which is a further reason a registered trade mark helps: Apple treats a trade mark as strong evidence of name rights and uses it in dispute resolution.

### 1.6 Recommendation (U1)

- **File a UK trade mark for the word "PUBMAXX" (and consider "PUBMAXXING")**, in the app/software and hospitality-information classes, once a solicitor or attorney has run a live clearance search. Filing secures priority that the tied same-day domain registrations cannot, blunts the genericide risk, and strengthens the App Store name position. This is a file recommendation, subject to clearance.
- **First, confirm ownership of pubmaxxing.co.uk** by checking the GoDaddy / Domains By Proxy account. This is free and may collapse U1 entirely.
- **Naming fallbacks if the name is contested or refused as non-distinctive:** keep a figurative/logo mark of "PUBMAXX" as a fallback to a plain word mark (a stylised mark clears the distinctiveness bar more easily); and hold a descriptive-anchor fallback brand for the store listing that leans on "London pub nights" rather than the meme word (docs/ASO.md already hedges this). Do not invest in a rename until a live IPO search and the .co.uk ownership check are done, because both may show the coast is clear.

---

## Section 2: Online Safety Act 2023 (U3)

### 2.1 Is PUBMAXX in scope

Yes. PUBMAXX with direct messages, a feed, and user-generated content is a **user-to-user (U2U) service** under Part 3 of the Online Safety Act 2023, because it lets users encounter content generated, uploaded, or shared by other users. Being pre-revenue, a sole operator, and small does **not** remove the service from scope; it changes only what is proportionate.

Source: Ofcom, "Illegal content duties under the Online Safety Act", https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/illegal-content-duties-under-the-online-safety-act (accessed 2026-07-21).

### 2.2 Commencement status as of July 2026

The core duties are already **in force**; PUBMAXX is entering a regime that is live, not pending.

- **Illegal content duties in force from 17 March 2025.** The illegal-content risk assessment was due by 16 March 2025 for services already operating. Sources: gov.uk, "Online Safety Act: explainer", https://www.gov.uk/government/publications/online-safety-act-explainer/online-safety-act-explainer (accessed 2026-07-21); CMS Law-Now, "Illegal content duties are now in force", https://cms-lawnow.com/en/ealerts/2025/03/online-safety-act-illegal-content-duties-are-now-in-force (accessed 2026-07-21).
- **Children's access assessment (CAA) due 16 April 2025** for services operating on that date; services that come into scope later have **3 months from becoming available** to UK users to complete theirs. Source: Ofcom, "Children's access assessment duties under the Online Safety Act", https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/childrens-access-assessment-duties-under-the-online-safety-act (accessed 2026-07-21).
- **Protection of Children Codes and Children's Risk Assessment Guidance published 24 April 2025; children's risk assessment due 24 July 2025; children's safety duties in force from 25 July 2025.** Sources: Mayer Brown, "The Online Safety Act Enters Phase 2", https://www.mayerbrown.com/en/insights/publications/2025/08/the-online-safety-act-enters-phase-2 (accessed 2026-07-21); gov.uk explainer (as above).
- **2026 enforcement context.** Ofcom is actively enforcing risk-assessment and record-keeping duties and has issued legal notices requiring providers to submit records of their latest risk assessments (a submission deadline of 31 July 2026 has been reported for providers served with such notices). It is not established that a micro service like PUBMAXX would be served such a notice; the underlying duty to hold the records applies regardless. Source: Ofcom, "Helping small services navigate the Online Safety Act", https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/helping-small-services-navigate-the-online-safety-act (accessed 2026-07-21), and Ofcom online safety industry bulletins linked from that hub. The precise scope of the 2026 legal notices could not be verified against a primary Ofcom notice and is flagged as uncertain.

Because PUBMAXX is not yet public with these features, the practical rule is the 3-month-from-availability clock: the assessments should exist **before** DMs and the feed open, not three months after.

### 2.3 What proportionality actually requires for a micro service

Ofcom scales expectations by size and risk. A "large" service is one with more than 7 million monthly active UK users (about 10% of the UK population); everything below that is "smaller", and PUBMAXX is at the micro end. For a small service that has completed a **suitable and sufficient risk assessment and found itself low risk**, Ofcom says only "basic but important measures" are expected:

1. Easy-to-find, understandable **terms and conditions**.
2. A **complaints and reporting tool** that lets users report illegal or harmful material, backed by a **process to deal with those reports**.
3. The ability to **review content and take it down quickly** when there is reason to believe it is illegal.
4. A **named individual responsible for compliance** whom Ofcom can contact.
5. **Record-keeping**: the risk assessments and the measures taken must be documented and reviewed, even for a low-risk service.

Ofcom also states it will "take a reasonable approach to enforcement with smaller services that present low risk", acting only where "proportionate and appropriate", and is "not setting out to penalise small, low risk services trying to comply in good faith".

Source: Ofcom, "Helping small services navigate the Online Safety Act", https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/helping-small-services-navigate-the-online-safety-act (accessed 2026-07-21).

Key nuance: proportionality **discounts the mitigations, not the paperwork**. The illegal-content risk assessment and the children's access assessment are mandatory and must be documented regardless of size. Only the depth of safety measures scales down.

### 2.4 The children's-access trap for an alcohol product

This is the sharpest OSA issue for PUBMAXX and it interacts directly with the 18+ posture.

A "child" means anyone **under 18**. Every U2U service must complete a **children's access assessment**. A provider may only conclude that children **cannot** access the service if it uses **"highly effective age assurance"** (HEAA) plus access controls that keep non-verified users out. Ofcom's examples of HEAA are photo-ID matching, facial age estimation, credit-card checks, open banking, and digital-identity services. If the service cannot claim HEAA, it must assume children **can** access it and then assess the "child user condition" (whether a significant number of children use it, or it is likely to attract them). If the answer is that the service is **likely to be accessed by children**, the provider must complete a **children's risk assessment** and adopt the Protection of Children Codes measures.

Source: Ofcom, "Children's access assessment duties under the Online Safety Act", https://www.ofcom.org.uk/online-safety/illegal-and-harmful-content/childrens-access-assessment-duties-under-the-online-safety-act (accessed 2026-07-21).

Application to PUBMAXX. The current 18+ posture is a **self-attestation** (Pal `adultAttestedAt`, a tick-box "I am 18+"). A self-declared age gate is **not** highly effective age assurance under Ofcom's meaning. On current design, PUBMAXX therefore **cannot** conclude that children are unable to access it, which pushes it toward "likely to be accessed by children" and the heavier children's regime. The owner has two honest routes, and should pick one deliberately with a solicitor:

- **Route A (recommended for an alcohol-adjacent product): deploy highly effective age assurance at sign-up** (a third-party age-estimation or ID provider). This lets PUBMAXX legitimately keep under-18s out, conclude children cannot access the service, avoid the children's risk assessment and the Protection of Children Codes, and it aligns with the alcohol-marketing posture in U4 and with the app's 18+ App Store rating.
- **Route B: keep self-attestation and treat the service as likely accessed by children**, which means completing a children's risk assessment and implementing the Protection of Children Codes. This is more work, and it sits awkwardly with an app whose subject matter is alcohol.

Either way, the children's access assessment itself is mandatory and must be documented before the public feed and DMs open.

### 2.5 What must concretely exist before DMs and the feed open to the public

A pre-launch checklist derived from the sources above:

1. A **documented illegal-content risk assessment** covering the priority offence categories (which include child sexual exploitation and abuse, terrorism, harassment and stalking, hate offences, threats and abuse in messages, intimate-image abuse, and fraud). DMs and a feed introduce user-to-user contact, so the assessment must consider grooming, harassment, and illegal-content sharing paths.
2. A **documented children's access assessment**, plus a deliberate decision on age assurance (Route A or Route B in 2.4).
3. **Published terms of service / rules of conduct** that are easy to find and understandable.
4. An **in-service reporting and complaints mechanism** with a defined handling process and record of outcomes.
5. A **swift takedown capability** for content reasonably believed to be illegal.
6. A **named individual responsible for OSA compliance** (for a sole operator, that is the owner; name and contact recorded).
7. **Record-keeping** of the assessments and the measures, with a review cadence (Ofcom recommends at least annual review and always before a significant change, which shipping DMs and a public feed is).
8. **User safety controls**, in particular **blocking** and contact controls, which Ofcom expects as user-empowerment / safety measures on U2U services.

Sources: Ofcom illegal-content duties page, small-services page, and children's-access page (all cited above, accessed 2026-07-21).

### 2.6 Mapping duties to wayfinder tickets

Mapping against [`docs/WAYFINDER_PRODUCT_MAP_2026-07-20.md`](https://github.com/Singularityszn/pubmax/blob/ba58ab74eeb1dc70d7f1005e42e3133c86a4ba61/docs/WAYFINDER_PRODUCT_MAP_2026-07-20.md), Wave 6:

- **6.1 (Compliance floor):** the natural home for the OSA paperwork. Extend it beyond GDPR-style export/erase to hold: the illegal-content risk assessment, the children's access assessment, the age-assurance decision and its evidence, audited consent records, and app-wide record-keeping. 6.1's "app-wide proportionate 18+ assurance" line should be sharpened: self-attestation is not highly effective age assurance, so 6.1 must decide Route A vs Route B before it can be called done. 6.1 stays the **entry requirement** for opening social features.
- **6.5 (Blocking):** absorbs the user-safety / contact-control duty. Mutual invisibility, no-contact, and safe exit paths are exactly the user-empowerment measures Ofcom expects on a U2U service, so 6.5 is where the OSA "blocking and user controls" item lands.
- **6.9 (Ops console):** absorbs the operational-compliance duties. The "named individual responsible for compliance", the safety-escalation role, and the surfaces that hold record-keeping and evidence live here. 6.9's least-privilege roles (moderation, safety escalation, data stewardship) are the operational side of the OSA record-keeping and reporting duties.
- **6.10 (Moderation program):** absorbs the reporting, complaints, takedown, and appeals duties. Ofcom's "complaints tool plus a process", "review and take down quickly", confidential reporters, enforcement notices, and appeals map directly onto 6.10. Today only pint-drop reporting exists, so 6.10 must generalise reporting and complaints to DMs and the feed.
- (Adjacent: **6.8 DM hardening** carries the "restricted audited safety-evidence records" for messages, which supports the 6.10 complaints/takedown evidence trail. Not one of the four target tickets, noted for completeness.)

Sequencing consequence: because the assessments must exist **before** the public feed and DMs open, 6.1 (and the 6.10 reporting path and 6.5 blocking) are **hard pre-conditions** for the Wave 6 social surfaces, not parallel nice-to-haves. This matches the map's existing rule that 6.1 is the entry requirement for Wave 6.

---

## Ranked owner action list

Ranked by urgency and by cost-to-resolve (cheap, decisive actions first).

1. **Check the GoDaddy / Domains By Proxy account for pubmaxxing.co.uk (today, free).** If the owner already holds it, U1 largely dissolves and the "competitor" is a ghost. This is the single highest-leverage action in this memo.
2. **Run the free live IPO trade mark search** for "pubmaxx", "pubmaxxing", "pub maxxing", and "pubmax" at https://www.gov.uk/search-for-trademark, across the app/software and hospitality classes. Cost: nothing but time. Confirms the negative-evidence finding in 1.3.
3. **Decide the age-assurance route (Route A vs Route B in 2.4) before building the public feed or DMs.** This shapes 6.1 and everything downstream, and self-attestation alone will not satisfy the children's-access route. Route A (highly effective age assurance) is recommended for an alcohol product.
4. **File a UK trade mark for "PUBMAXX"** (word mark, plus a figurative fallback), subject to the clearance search in action 2, to secure priority the same-day domains cannot and to blunt the genericide risk. Confirm scope and classes with a trade mark attorney.
5. **Draft and document the two mandatory OSA assessments** (illegal-content risk assessment and children's access assessment) and keep them on file, before DMs and the feed open. Fold into ticket 6.1.
6. **Stand up the minimum OSA safety surface before launch of social features:** published terms, an in-service reporting and complaints tool with a handling process, swift takedown, a named responsible person, blocking, and record-keeping. Fold into 6.1, 6.5, 6.9, 6.10 per 2.6.
7. **Have a solicitor confirm the significant steps** (trade mark strategy, age-assurance design, and the OSA posture) before relying on them. This memo is a starting point, not the sign-off.

---

*Prepared 2026-07-21. Research and reasoning only; no legal advice. Confirm significant steps with a solicitor.*
