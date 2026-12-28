# Security Posture Register

Register of ACCEPTED risks and FIXED-this-wave security hardening (wave S1–S5, 2026-07-07 onwards). Future audits should reference this document to avoid re-flagging accepted trade-offs.

## Threat Model

Use this to decide how much defence a change needs. The sections below hold the detail and the evidence.

**What we protect, most important first:**

1. **Accounts and private content.** Handles, messages, private plans and hidden posts. A client never supplies its own identity. The server checks the session and the owner.
2. **Price authority.** Community price writes need a verified account with a claimed handle. Follow the [price rules](rules/lib-prices-trust-and-drinks.md) for corroboration, moderator confirmation and replacement of estimates.
3. **The production database and its keys.** Previews share the production database. Keep the service role key out of client bundles and logs. Follow the [invite storage rules](#invite-and-capability-codes-leagues-and-plan-invites) for league codes and Plan tokens.
4. **Paid capacity.** Rate limits on model calls and other metered routes reduce the risk of overspending. They do not cap total spend.

**Who we expect:** an anonymous script, a signed-in account that spams or probes other people's objects, and a person who holds a leaked invite code.

**What we accept:** a false "I'm here" tap, a Round code that works for anyone who has it, and other sites that embed our public map tiles and venue photos. Do not add friction, a permission prompt or a new sign-in step to stop these.

**When unsure:** fail closed for accounts, private content and price authority.

## Accepted Risks

### Image Proxy DNS-Rebinding Residual

**Risk:** The image proxy fetches HTTPS photo URLs through a dataset-derived hostname allowlist. It does not pin resolved IP addresses. A person who controls an allowed host's DNS could direct requests to an internal service, such as 127.0.0.1 or 169.254.169.254.

**Blast Radius:** Requests to allowed hosts, including a validated redirect target, can reach internal services through DNS rebinding. User input cannot add hosts.

**Mitigation:** `lib/venueImageHosts.server.ts` parses only photo fields from the committed JSON files named in `lib/venueImageHostFiles.mjs`. These fields are `image_url` in pint-price rows and `venues.<id>.categoryTiles[].imageUrl` in menu enrichment. The seed snapshot, link fields, and free text contribute no hosts. Missing or malformed files contribute no hosts.

`app/api/image-proxy/route.ts` checks the allowlist before the initial fetch and its one permitted redirect. Successful responses use only `image/jpeg`, `image/png`, `image/webp`, `image/gif`, or `image/avif`. The route normalises `image/jpg` to `image/jpeg` and permits media-type parameters, but rejects any content-type header that contains a comma. It sends `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'; sandbox`. These response protections do not prevent DNS rebinding. Regression coverage is in `__tests__/venueImageHosts.test.ts` and `__tests__/imageProxy.test.ts`.

**Decision:** Accepted. Future: IP pinning possible via DNS-over-HTTPS + local cache, but adds complexity for marginal risk reduction (attacker already controls one host's DNS).

---

### Presence Spoofing (Opt-in Tap, No GPS)

**Risk:** "I'm here" presence signal is an opt-in tap by the user, NOT GPS-backed. A user can claim presence at any venue without proof of location.

**Accepted Rationale:** Presence is BY DESIGN a social signal for discovery ("who's out now"), not a strict location service. Spoofing presence at a false venue is low-value attack:
- Community reputation (followers, Pint Passport badges) already requires authentic drops/activity history
- Venue staff and regulars will quickly spot fake "I'm here" taps
- No admin role or moderation capability is granted by presence alone
- Rate limiting caps abuse (see FIXED-this-wave)

**Decision:** Accepted. Presence verification via GPS would break the lightweight opt-in UX and add privacy/battery concerns.

---

### Code-is-Capability: Round Codes + Legacy Unlinked Handles

**Risk:** Round creation/share codes (6-char human-readable or 28-symbol
URL-safe alphanumeric) remain the Round trust boundary. Anyone with a round
code can join that group and record itemised diary lines, but only a verified
account with a claimed handle can promote its own lines to community prices. An
unowned handle retains only existing demo paths; it can never become account
authority or authorize current community price or venue-signal writes.

**Backstopped By:**
- Rate limits on round creation (S1–S3 phase): plan-card, citymcp+whats-on, rounds-GET each have per-IP/per-actor limits
- Capacity cap on Landlord LLM (durable Supabase limiter: prevents unpaid concierge from unbounded token burn)
- JWT-backed authorship gates for destructive actions (edit/delete crawls, modify profiles) — see `gateHandleAction` in `app/api/crawls/[slug]/route.ts`
- Atomic `claim_pubmaxx_handle` creates only absent handles with `user_id`
  already set. Every existing profile is taken, and unique constraints plus
  advisory locking prevent handle land-grab races.
- A Round code carries diary-write capability, not community-price identity. Itemised lines reach the community price store only for a verified account with a claimed public handle, then charge that stable profile actor's account budget. Anonymous lines stay in the Round diary. Each line persists its promotion state so failed writes can retry without claiming success. Map authority remains behind corroboration gates - boundary certified in `docs/WRITE_SURFACE_CERTIFICATION.md`

**Decision:** Accepted for foundation-first staging. Direct community price and
venue-signal writes now require Supabase Auth and an account-owned handle.
Round codes remain human-manageable capabilities for small-group coordination;
Visit Reports and Recommendations remain explicit identity follow-up. The
rate-limiting backstop prevents casual abuse on the remaining device-scoped
paths.

---

### Invite and Capability Codes: Leagues and Plan Invites

**Risk:** A league invite code and a Plan invite link are capabilities. Knowing one is access. The only defences are the size of the code space, the join rate limits and the scope of what a code opens.

**League invite codes:**
- **Format:** 8 characters from `INVITE_CODE_ALPHABET` in `lib/leagueInvite.ts`. That is 32 symbols with no 0, O, 1 or I. The space is 32^8 = 2^40, about 1.1 x 10^12 codes. `lib/leagues.server.ts` draws each character with `crypto.randomInt`. The `leagues_invite_code_check` constraint in migration 0239 holds the shape.
- **Storage:** Plaintext in `public.leagues.invite_code`, on purpose. Every member is shown the code to pass on. The table is service-role only, with RLS on and no browser grant. `sendLeagueInvite` also puts the join link, code included, into a direct-message body.
- **Join limit:** `app/api/leagues/join/route.ts` allows 10 attempts per 10 minutes per verified account, through `leagueDoor` in `lib/leagueHttp.server.ts`. A well-shaped code from a signed-out caller gets 401. A malformed code gets 400 before the door. One account can make about 1,440 guesses a day. With 10,000 live leagues, one account needs about 200 years on average for one hit. The limit is per account only, with no IP or global limit, so N accounts divide that time by N.
- **Limiter outage:** If the durable limiter cannot answer, `lib/pintDrops.ts` falls back to 3 attempts per window per server instance. `RATE_LIMIT_STRICT=1` refuses instead.
- **Blast radius:** One league only. A joiner sees the board: member handles, points and the district map. Blocks, mutes and private profiles still apply. The board does not disclose auth user ids or profile ids. A league holds at most 20 members and one account joins at most 10.
- **Repair:** The owner can issue a new code (`POST /api/leagues/[id]/code`). The old code stops working at once.

Plans have two different invite tokens. Do not treat one as the other.

**Classic Plan share links (`/invite/{token}`):**
- **Format:** 32 hex characters (`CLASSIC_PLAN_INVITE_TOKEN_PATTERN` in `lib/planCrewInviteUrl.ts`). The column default in migration 0081 makes the first token with `gen_random_bytes(16)`, and `mintInviteToken` in `lib/planStore.ts` makes rotated ones with `randomBytes(16)`. The space is 2^128.
- **Storage:** Plaintext in `plans.invite_token`, on purpose, so the host can read the same link back (migration 0081). `resolvePlanIdByInviteToken` matches it directly. Only the service role reads it.
- **Limits:** 30 requests per minute per IP on the rotate and RSVP routes. RSVPs also have a per-submitter limit and a per-token limit. The 2^128 space, not a limit, is what stops guessing.
- **Blast radius:** One Plan only. The link is multi-use and does not expire on its own. The host can rotate it (`POST /api/plans/[id]/invite-rotate`), and the old link stops working.

**One-use collaboration invites (#3597):**
- **Format:** 64 hex characters (`ONE_USE_PLAN_INVITE_TOKEN_PATTERN`). In the Supabase store, `createInvite` in `lib/planCollaborationStore.ts` derives it as SHA-256 of the salt, Plan id, host member id, host member token and idempotency key. It is not random bytes. It is unguessable only while the salt or the host member token is secret. The salt is `PLAN_INVITE_TOKEN_SALT`, then `ACTOR_HASH_SALT`, then the public literal `pubmax-plan-invite`. Production must set one of the two env salts. Only the memory store uses `randomBytes(32)`.
- **Storage:** Never plaintext. The app stores a salted SHA-256 digest (`PLAN_INVITE_TOKEN_SALT`) in `plan_invites`. Migration 0279 then HMACs that digest with a 32-byte salt in `pubmax_private.plan_invite_salt`, which no API role can read. 0279 also keeps each pre-HMAC digest in the owner-only `pubmax_private.plan_invite_rollback_digests`.
- **Limits:** 30 requests per minute per IP on the invite and redeem routes.
- **Blast radius:** One Plan only, and one redemption. The invite expires at the Plan's end or after its TTL (5 minutes to 7 days), whichever comes first.

**Plans saved with no account (`lib/guestPlan.ts`):**
- **Who may change one:** Only the browser that saved it. The host seat's secret is an HMAC of the server secret, the random id in the `pubmax_guest` cookie and the request key. The seat cookie and the id cookie are both HttpOnly, so no script, URL, log or page holds the secret. The share link is a different token and opens no host route. A save with no account that another site sends is refused with 403 (`isCrossSiteRequest` in `lib/guestPlanHost.server.ts`), and so is every write that rests on the seat cookie alone.
- **What that seat may do:** A seat with no account does only what `ACCOUNTLESS_SEAT_ROUTES` names (`lib/planSeatAccount.server.ts`), reads included. It reads its Plan (`GET /api/plans/[id]`), its own seat (`GET` and `POST /api/plans/[id]/session`), the entry hints for the Plan's pubs (`GET .../getin`) and the Plan's mystery setting (`GET .../presentation`). It edits the Plan (`PATCH /api/plans/[id]`) and makes a new link (`POST .../invite-rotate`). The Plan read carries each crew member's display name, status and usual drink, so the host sees who is in. It carries no account id, location or message. On every other route that seat's read gets the answer a stranger gets, and its write gets 401 `PLAN_ACCOUNT_REQUIRED`. So it never reads live locations, crew proposals and needs, crew Pals, group tastes, the table sign, the cover, the shortlist, the recap or the completion. A route added later gives that seat nothing, because `planSeatToken` refuses unless the route names itself in the list. The rule covers every seat with no account, including a seat left from before seats carried accounts.
- **Claim:** A verified account takes the seat and the Plan with `PUT /api/plans/[id]/session`, once. Everyone on one browser sends the same seat cookie, so the cookie proves the browser and never who asked. The server therefore gives the host seat of a Plan saved with no account only to a request that also names the Plan (`{ "keep": "<plan id>" }`, checked by `planClaimAsked`), and answers 428 `PLAN_ACCOUNT_CLAIM_ASK` to any other claim of that seat. The app sends the name only when the person asks: a sign-in that started at the Plan's own "Sign in" line and ended within 15 minutes, or the "Keep it" button for a person who is already signed in (`lib/guestPlanClaim.ts`). The automatic claim that runs when a signed-in person opens a Plan sends no name. For such a Plan it gets the 428, takes nothing and makes the page ask "Keep this plan with your account?", so a browser that lost its own list of saved Plans still asks. After the claim the cookie acts only with that account. An account on another browser has no cookie, reads the Plan as a stranger and gets 403 from the claim. A seat with no account on a Plan saved before 27 Dec 2026 is from before seats carried accounts. The automatic claim still takes it, as it did before this rule. A guest's seat carries no Plan with it, so the automatic claim takes that seat as before too.
- **Limits:** 5 new Plans a day for one browser, 20 an hour and 30 a day for one address, and 300 a day for the whole site (`lib/guestPlanHost.server.ts`), after the 8 saves a minute for one address. A cleared cookie resets the browser limit, so the address limits cap one person, and the site limit caps a flood from many addresses. One address can use a tenth of the site limit in a day, so it takes ten addresses to fill it. At the site limit a person reads "Too many plans saved with no account today. Sign in to save yours." Saves by an account are not counted.
- **Life:** A Plan that no account takes stops answering 3 days after its night (`lib/guestPlanExpiry.server.ts`). The state read, the seat lookup and the invite-link lookup all ask that module, so an expired Plan has no seat, no link and no claim. The row stays in the table until a later clean-up job. No job exists yet. This query counts the rows that wait:
  `select count(*) from plans where owner_user_id is null and created_at >= '2026-12-27' and least(greatest(start_time, created_at), created_at + interval '14 days') + interval '3 days' < now();`
- **Stored:** No name, email, address or account. The host seat is named "Your host". The limiter keeps salted hashes of the browser id and of the address. The browser keeps the Plan ids, names and end dates in its own storage. `/privacy` says so (`components/legal/PlanStorageNotes.tsx`).
- **Typed text:** A title and a note get the same checks with or without an account: control characters removed and a length cap (`lib/textClean.ts`). No word filter exists for anyone. The text reaches only people who hold the link, as escaped text on two pages that are not indexed. Link previews never carry it: their title is the meeting pub.
- **Blast radius:** One Plan. An unclaimed Plan is in no public list, earns nobody points and is not indexed.

**Tests:** `__tests__/planSaveAccountGate.test.ts` proves the browser rule, the claim that needs the Plan's name, the single claim by one of two accounts, the four limits, the cross-site refusal and the expiry at every door for a Plan saved with no account. It also walks every route under `app/api/plans/[id]` with such a seat, reads and writes, and expects the answer a stranger gets from all but the listed routes. `__tests__/permissionMatrixEffective.test.ts` ("private leagues (0239)") proves that an unknown code gets 404 `INVALID_CODE` and changes nothing. `__tests__/leaguesMigrationEffective.test.ts` proves the code shape and the membership limits. `__tests__/leagueInvites.test.ts` covers the 429 path of the shared league door. `__tests__/planInviteHardening.test.ts` proves that the IP limit runs before the invite lookup. No test pins the numbers 10 per 10 minutes on the league join route.

**Rule:** Do not shrink the alphabet, the code length, the token length or a join rate limit, and do not store a one-use collaboration invite token unhashed, without updating this section and its math.

**Decision:** Accepted. The code space and the per-account limit make guessing impractical, and a leak exposes one league or one Plan. A classic share link is plaintext and long-lived, so its 2^128 space and host rotation are its only defences.

---

### CSP `style-src 'unsafe-inline'`

**Risk:** Content-Security-Policy allows `style-src 'unsafe-inline'`. This is required because MapLibre GL injects inline styles at runtime (canvas controls, marker positioning). An XSS vulnerability could inject arbitrary CSS.

**Rationale:** MapLibre is a core dependency for the 3D map feature. No practical way to inline-hash all dynamically positioned styles without major refactor. Inline styles are namespace-scoped to map controls and do not expose sensitive data.

**Mitigation:** Script protections follow [S4](#s4-csp-script-nonce), including its cached-document exception. Style injection alone cannot access user data, craft auth tokens, or modify the page structure in ways that exfiltrate secrets.

**Decision:** Accepted. Revisit if/when MapLibre supports external stylesheets for dynamic values.

---

### No CORP / COEP Headers

**Risk:** Cross-Origin-Resource-Policy (CORP) and Cross-Origin-Embedder-Policy (COEP) are NOT set. Hostile cross-origin sites can embed map tiles and venue imagery from pubmaxxing.com.

**Rationale:** Map tiles (from OpenFreeMap, CARTO) are already public and meant to be embeddable. Venue photos are sourced from public URLs (Wikimedia Commons, S3 public buckets). Setting CORP: `cross-origin` or COEP would not meaningfully restrict access to already-public content, and would break tile embedding in embedded-map use cases (future feature).

**Decision:** Accepted. Tile + image embeddability is a feature, not a bug.

---

## Fixed This Wave

### S1–S3: Rate Limiters on Core Endpoints

**Fixed:**
- **Plan-card limiter:** Per-IP rate limit on `/api/rounds` create (prevents burst round spam)
- **CityMCP+whats-on limiter:** Per-IP rate limit on `/api/citymcp/*` endpoints (prevents unthrottled Landlord LLM usage)
- **Rounds-GET limiter:** Per-IP rate limit on round join/list (prevents enumeration attacks)

**PR Reference:** S1–S3 wave consolidated in commits `6691a27` (durable Supabase rate limiting), `0ff095a` (image proxy rate limit 120/min), and prior hardening merges via #52 / #67.

**Verification:** `lib/rateLimiter.ts` uses Supabase durable limiters when `RATE_LIMIT_SALT` is configured (production). Fallback: in-memory limiters are documented to fail open across serverless instances (acceptable for MVP, production must configure Supabase).

---

### S4: CSP Script Nonce

The [script CSP policy](rules/app-proxy-csp-caching-and-file-tracing.md#only-the-listed-documents-are-exempt-from-the-nonce-and-the-two-lists-are-the-fence)
owns nonce protection, the cached-document exception, and its content restrictions.
The [CSP and caching decision brief](https://github.com/Singularityszn/pubmax/blob/9ca837207f9bca5e8bba45dc967656d9d1bc7384/docs/evidence/csp-vs-caching.md)
records the alternatives and their security consequences.

---

### S5: HSTS Preload + Security Posture Register + Migration Ledger

**Fixed (This PR):**
- **HSTS preload:** Strict-Transport-Security header now includes `preload` directive, registering pubmaxxing.com for HSTS preload list (browsers enforce HTTPS-only from first load)
- **Migration ledger notes:** Documented duplicate migrations (0013, 0014, 0015) — each applied twice to production, files include re-application headers, bodies are idempotent
- **Security posture register:** This document, consolidating accepted risks and fixed items for future audit clarity

---

## Audit Trail

- **Full findings:** [docs/AUDIT_FINDINGS_2026-07-07.md](https://github.com/Singularityszn/pubmax/blob/ba58ab74eeb1dc70d7f1005e42e3133c86a4ba61/docs/AUDIT_FINDINGS_2026-07-07.md)
- **Hardening phases 0–6:** Detailed status in audit document § "Security hardening plan coverage"
- **Wave layout:** S1–S5 rolling security + feature hardening; concurrent features (whats-on, journey legs, etc.) in separate feature lanes (A, B)

---

## Migration Ledger Notes

### Duplicate Migration Pairs

Supabase remote ledger recorded three migrations twice due to CLI/MCP re-run on 2026-07-07. Local migration directory contains both versions. **Canonical (earlier) versions should be retained; re-application versions are for preview-branch GitHub integration only.**

#### 0013: comment_replies (Threaded replies on Pint Drop comments)

- **Canonical:** `20260707010745_0013_comment_replies.sql`
- **Re-application:** `20260707053307_0013_comment_replies.sql` (has re-application header)
- **Contents differ:** NO (re-application version only adds explanatory comment header)
- **Body idempotent:** YES (`add column if not exists`, `create index if not exists`)
- **Recommendation:** Retain canonical version (earlier timestamp). Re-application version exists only to satisfy GitHub preview-branch integration. If ledger is collapsed in Supabase remote, this file can be deleted.

#### 0014: realtime_publication (Supabase Realtime row-level broadcasts)

- **Canonical:** `20260707010750_0014_realtime_publication.sql`
- **Re-application:** `20260707053327_0014_realtime_publication.sql` (has re-application header)
- **Contents differ:** NO (re-application version only adds explanatory comment header)
- **Body idempotent:** YES (`do $$ ... if not exists ... $$`)
- **Recommendation:** Retain canonical version. Re-application version is for preview-branch integration only.

#### 0015: index_cleanup (Drop and recreate indexes for performance)

- **Canonical:** `20260707010941_0015_index_cleanup.sql`
- **Re-application:** `20260707053355_0015_index_cleanup.sql` (has re-application header)
- **Contents differ:** NO (re-application version only adds explanatory comment header)
- **Body idempotent:** YES (`do $$ ... drop ... $$`, `create index if not exists`)
- **Recommendation:** Retain canonical version. Re-application version is for preview-branch integration only.

**Note:** See `docs/RUNBOOK_SUPABASE_PREVIEW.md` for full ledger-collapse procedure if re-applications are removed from remote.
