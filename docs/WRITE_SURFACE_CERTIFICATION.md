# Mutating API surface certification

The Plan beacon, presentation, live location and open-crawl arrival entries declare the handler inventory.
The Plan route tests and `__tests__/planNightStorePermissions.test.ts` exercise beacon and presentation permissions.
The live-location route and store tests exercise live-location permissions.
`__tests__/permissionMatrixEffective.test.ts` exercises open-crawl arrival permissions.
Source names and syntax do not establish their runtime protection.


Wave 0 treats every exported `POST`, `PUT`, `PATCH`, or `DELETE` handler as a
reviewed surface—even when a POST is semantically read-only. Review each new
handler against this inventory. The route's own test proves its authority and abuse
boundary.

> Each exported
> `POST`, `PUT`, `PATCH`, or `DELETE` is one reviewed surface. A file with two
> mutation methods contributes two entries. Read-only handlers do not enter this
> inventory.

## Certified mutation handlers

The list below records the reviewed handlers. Source-token checks include only
local helpers each handler calls. Protection in a sibling method cannot certify another method.

<!-- mutation-handler-inventory:start -->
- `DELETE app/api/[[...unmatched]]`
- `PATCH app/api/[[...unmatched]]`
- `POST app/api/[[...unmatched]]`
- `PUT app/api/[[...unmatched]]`
- `DELETE app/api/account`
- `DELETE app/api/admin/session`
- `DELETE app/api/auth/session`
- `DELETE app/api/business/areas`
- `PATCH app/api/business/areas`
- `POST app/api/business/areas`
- `DELETE app/api/business/costs`
- `PATCH app/api/business/costs`
- `POST app/api/business/costs`
- `POST app/api/business/costs/read`
- `POST app/api/business/code`
- `PATCH app/api/business/holds`
- `DELETE app/api/business/nights`
- `PATCH app/api/business/orders`
- `POST app/api/business/orders`
- `DELETE app/api/business/stock`
- `PATCH app/api/business/stock`
- `POST app/api/business/stock`
- `POST app/api/business/import`
- `PATCH app/api/business/tabs`
- `POST app/api/business/tabs`
- `DELETE app/api/business/rewards`
- `POST app/api/business/rewards`
- `DELETE app/api/check-ins`
- `DELETE app/api/crawls/[slug]`
- `DELETE app/api/leagues/[id]`
- `DELETE app/api/message-notifications`
- `DELETE app/api/night-stories/[id]/contributors`
- `DELETE app/api/plans/[id]/group-prefs`
- `DELETE app/api/plans/[id]/beacon`
- `PUT app/api/plans/[id]/beacon`
- `PUT app/api/plans/[id]/presentation`
- `DELETE app/api/plans/[id]/live-location`
- `PUT app/api/plans/[id]/live-location`
- `DELETE app/api/plans/[id]/invite-rsvp`
- `DELETE app/api/plans/[id]/invites/[inviteId]`
- `DELETE app/api/presence`
- `DELETE app/api/profiles/[handle]`
- `DELETE app/api/profiles/[handle]/avatar`
- `DELETE app/api/profiles/[handle]/cover`
- `DELETE app/api/profiles/[handle]/covers/[coverId]`
- `DELETE app/api/pub-pal`
- `DELETE app/api/pub-pal/memories/[memoryId]`
- `POST app/api/pub-rewards`
- `DELETE app/api/social-connections/[provider]`
- `DELETE app/api/social/crews/[crewId]/invitations/[invitationId]`
- `DELETE app/api/night-memories/[id]`
- `DELETE app/api/night-moments/[id]`
- `DELETE app/api/social/crews/[crewId]/join-requests`
- `DELETE app/api/social/crews/[crewId]/members/[memberId]`
- `DELETE app/api/social/interactions`
- `DELETE app/api/social/rankings`
- `PATCH app/api/admin/venue-corrections`
- `PATCH app/api/crawls/[slug]`
- `PATCH app/api/profiles/[handle]/covers/[coverId]`
- `PATCH app/api/identity/onboarding`
- `PATCH app/api/night-moments/[id]/alt-text`
- `PATCH app/api/night-stories/[id]`
- `PATCH app/api/night-stories/[id]/contributors`
- `PATCH app/api/plans/[id]`
- `PATCH app/api/plans/[id]/session`
- `PATCH app/api/profiles/[handle]`
- `PATCH app/api/pub-pal`
- `PATCH app/api/pub-pal/memories/[memoryId]`
- `PATCH app/api/social/crews/[crewId]`
- `PATCH app/api/social/crews/[crewId]/invitations/[invitationId]`
- `PATCH app/api/social/crews/[crewId]/join-requests/[requestId]`
- `PATCH app/api/social/crews/[crewId]/members/[memberId]`
- `PATCH app/api/social/posts/[postId]`
- `POST app/api/admin/bill-checks`
- `POST app/api/admin/comments`
- `POST app/api/admin/community-prices`
- `POST app/api/admin/profile-avatars`
- `POST app/api/admin/session`
- `POST app/api/admin/social-safety`
- `POST app/api/admin/social-videos`
- `POST app/api/admin/venue-submissions`
- `POST app/api/area-demand`
- `POST app/api/auth/session`
- `POST app/api/auth/change-password/verify`
- `POST app/api/auth/handle-password`
- `POST app/api/auth/password-recovery`
- `POST app/api/ask`
- `POST app/api/board-reads`
- `POST app/api/cheap-pint-ping`
- `POST app/api/client-error`
- `POST app/api/check-ins`
- `POST app/api/citymcp/journey`
- `POST app/api/crawls`
- `POST app/api/diary`
- `POST app/api/drink-wall`
- `POST app/api/events`
- `POST app/api/heritage`
- `POST app/api/identity/handle/claim`
- `POST app/api/identity/handle/rename`
- `POST app/api/identity/onboarding`
- `POST app/api/invite/[token]/rsvp`
- `POST app/api/invite/[token]/vote`
- `POST app/api/leagues`
- `POST app/api/leagues/[id]/code`
- `POST app/api/leagues/[id]/invite`
- `POST app/api/leagues/[id]/leave`
- `POST app/api/leagues/join`
- `POST app/api/me/pending-plan-recaps`
- `POST app/api/message-notifications`
- `POST app/api/messages`
- `POST app/api/messages/[id]`
- `POST app/api/night-memories`
- `POST app/api/night-memories/[id]/moments`
- `POST app/api/night-stories`
- `POST app/api/night-stories/[id]/consents`
- `POST app/api/night-stories/[id]/contributors`
- `POST app/api/night-stories/[id]/moments`
- `POST app/api/night-stories/[id]/publish-confirmations`
- `POST app/api/night-stories/[id]/publish-proposals`
- `POST app/api/notifications`
- `POST app/api/operator-proposals`
- `POST app/api/pint-drops`
- `POST app/api/pint-drops/comments`
- `POST app/api/pint-drops/reactions`
- `POST app/api/plans`
- `POST app/api/plans/[id]/actions`
- `POST app/api/plans/[id]/complete`
- `POST app/api/plans/[id]/constraints`
- `POST app/api/plans/[id]/constraints/[constraintId]/resolve`
- `POST app/api/plans/[id]/group-prefs`
- `POST app/api/plans/[id]/invite-rsvp`
- `POST app/api/plans/[id]/invite-rotate`
- `POST app/api/plans/[id]/invites`
- `POST app/api/plans/[id]/invites/redeem`
- `POST app/api/plans/[id]/join`
- `POST app/api/plans/[id]/open-crew`
- `POST app/api/plans/[id]/presence`
- `POST app/api/plans/[id]/proposals`
- `POST app/api/plans/[id]/proposals/[proposalId]/decision`
- `POST app/api/plans/[id]/proposals/[proposalId]/votes`
- `POST app/api/plans/[id]/recap`
- `POST app/api/plans/[id]/session`
- `POST app/api/plans/[id]/usual-drink`
- `POST app/api/plans/[id]/vibe-votes`
- `POST app/api/plans/[id]/shortlist`
- `POST app/api/mcp`
- `POST app/api/plans/generate`
- `POST app/api/presence`
- `POST app/api/price-alert`
- `POST app/api/price-submit`
- `POST app/api/profiles/[handle]/follow`
- `POST app/api/profiles/[handle]/avatar`
- `POST app/api/profiles/[handle]/avatar/report`
- `POST app/api/profiles/[handle]/cover`
- `POST app/api/profiles/[handle]/covers`
- `POST app/api/profiles/[handle]/cover/report`
- `POST app/api/profiles/[handle]/covers/[coverId]/report`
- `POST app/api/pub-pal`
- `POST app/api/pub-pal/chat`
- `POST app/api/pub-pal/memories`
- `POST app/api/pub-pal/tool-turn`
- `POST app/api/pub-pal/tools/[toolName]`
- `POST app/api/pub-pal/voice-token`
- `POST app/api/pub-list-import`
- `POST app/api/pub-comparison`
- `POST app/api/push-tokens`
- `DELETE app/api/push-tokens`
- `POST app/api/social/crews/[crewId]/attendance`
- `POST app/api/social/crews/[crewId]/attendance/report`
- `POST app/api/social/crews/[crewId]/see-again`
- `POST app/api/step-out-nudge`
- `DELETE app/api/step-out-nudge`
- `POST app/api/ratings`
- `POST app/api/referrals/claim-attribution`
- `POST app/api/referrals/invite-link`
- `POST app/api/rounds`
- `POST app/api/rounds/[code]`
- `POST app/api/saved-pubs`
- `POST app/api/saved-pubs/list-follows`
- `POST app/api/social-connections/[provider]`
- `POST app/api/social/crews`
- `POST app/api/social/crews/[crewId]/invitations`
- `POST app/api/social/crews/[crewId]/join-requests`
- `POST app/api/social/crews/[crewId]/leave`
- `POST app/api/social/crews/[crewId]/arrival`
- `POST app/api/social/interactions`
- `POST app/api/social/posts`
- `POST app/api/social/posts/[postId]/photos`
- `POST app/api/social/rankings`
- `POST app/api/social/tags`
- `POST app/api/social/tags/with`
- `POST app/api/social/stories`
- `POST app/api/social/videos/uploads`
- `POST app/api/starter-packs/[slug]/follow`
- `POST app/api/summon`
- `PATCH app/api/table-requests`
- `POST app/api/table-requests`
- `POST app/api/venue-corrections`
- `POST app/api/kitchen-reports`
- `POST app/api/venue-operators/claim`
- `POST app/api/venue-photos`
- `POST app/api/venue-submissions`
- `POST app/api/venues/[id]/occupancy`
- `POST app/api/visit-reports`
- `POST app/api/wanted`
- `POST app/api/wanted/resolve`
- `POST app/api/weather-recommendations`
- `PUT app/api/message-notifications`
- `PUT app/api/me/night-profile`
- `PUT app/api/me/pending-plan-recaps`
- `PUT app/api/plans/[id]/session`
- `PUT app/api/profiles/[handle]`
- `PUT app/api/social/interactions`
- `PUT app/api/social/videos/uploads/[uploadId]`
- `POST app/api/admin/deal-prices`
- `POST app/api/deal-prices`
<!-- mutation-handler-inventory:end -->

## `app/api/[[...unmatched]]`: the API tree's 404, a refusal and no boundary

The one certified route with no authority or abuse boundary, and the reason is
that it writes nothing at all. It exists because Next treats a form-encoded or
multipart POST to a path no route handler claims as a Server Action invocation:
verification scout verify-preview-4 (section 7.3) measured a mistyped multipart
`POST /api/avatar` answering a 500 HTML page rather than a 404 in the house
envelope, so the CONTENT TYPE decided what an unknown address said. An optional
catch-all now claims every unmatched path under `/api`, below every real route,
and answers one `publicApiError(..., 404)` whatever the method.

Its four mutation methods enter the inventory because every exported `POST`,
`PUT`, `PATCH` or `DELETE` is a reviewed surface. They take no boundary: there
is no write for one to stand in front of, and spending a durable rate-limit read
on an unknown address would make a typo cost more than a real request. The route
imports nothing but `@/lib/apiError`. The day it reads a store or resolves an
identity, it needs a boundary of its own.

## Boundary classes

| Boundary | Purpose | Representative surfaces |
|---|---|---|
| Durable rate limit | Public/keyless abuse and provider-cost control | Events, discovery proxies, Pint Drops, crawl contributions, Plan creation, area-demand requests |
| Account | Supabase-authenticated ownership | Night Memories/Stories, Pub Pal, profiles, social connections |
| Capability | Narrow possession-based authority plus server validation | Plan actions, completion, invites, constraints, proposals, recap |
| Moderator | Staff-only operational mutation | Moderation |
| Confirmation | One-use confirmation for a consequential proposal | Night Story publication |
| Session revocation | Safe removal of caller-held authority | Admin session cookie removal |

These boundaries compose. For example, Plan creation is rate-limited and fails
closed when durable enforcement is unavailable; later lifecycle writes require a
Plan member capability and use idempotency keys or atomic store operations.

Referral writes are account-bound. `POST /api/referrals/invite-link` derives the
inviter from the verified JWT. `POST /api/referrals/claim-attribution` derives
the new account and its creation time from the same verified identity, then
resolves only an opaque invite code from its body. Neither route accepts an
account ID in its body, and neither returns either side of an invite edge.
Following the public invite route writes nothing. Auth callback code claims are
accepted only for newly created accounts in the same sign-in journey.

Social access is Supabase-only. `GET /api/social/access` calls
`resolveSocialAccess`, which accepts the caller's verified Supabase bearer or
resume cookie and reads the server-owned product account and profile. It accepts no account ID, handle, or email from a
request body. When `PUBMAX_SOCIAL_FRIENDS_LAUNCH=0`, it returns preview before
session or account work. There is no Social access POST,
Yoti migration, or account migration RPC in this path.

Social post and Crew writes use one account boundary. Their routes call
`requireVerifiedSocialActor`, which returns the server-held product account ID,
stable profile ID, and current handle after it verifies the Supabase session,
active product ownership, and a claimed handle. No account ID, profile ID,
handle, moderation state, revision, or timestamp is accepted from request
bodies.

## Failure posture

- Paid-provider admission follows the
  [paid-spend rules](rules/lib-shared-seams-stores-http-freshness-brand.md#a-limiter-keyed-on-an-address-the-caller-chooses-guards-nothing-and-four-routes-).
  Those rules own limiter failures and fallback behaviour.
- Keyless local development remains usable through the bounded process-local
  limiter when Supabase is not configured.
- Public community contribution paths use durable limits in production and a
  tightened degraded budget on transient limiter failures.
- Account, moderator, and Plan-capability routes reject missing authority before
  persistence. Confirmation-protected publication requires a separate one-use
  token.
- Read-only discovery remains available with caching and abuse controls; it never
  receives a write capability merely because the HTTP verb is POST.

## Route additions since the Wave 0 inventory

The [message notification permission matrix](security/PERMISSION_MATRIX.md)
owns the access rules for `POST`, `PUT`, and `DELETE /api/message-notifications`.

### `app/api/social/posts` - verified Social post creation (route 76)

- **Route / method:** `POST app/api/social/posts/route.ts`.
- **Authority:** `requireVerifiedSocialActor` derives the verified Social actor.
  The stable profile ID owns the row. The product account ID never enters the
  response or post table.
- **Abuse control:** Durable create and feed-read limiters use the shared salted
  digest of the stable profile ID, never the raw profile ID, handle or account
  ID. Feed reads partition budgets by lane and listed nearby area.
- **Validation:** Kind, visibility, text, listed area, hashtags and comment
  policy use `validateSocialPostCreate`. Public posts may tag a venue.
  Only the author and mutual friends receive its exact venue fields on reads
  (`exactVenueAllowed` in `lib/socialPostStore.ts`). Raw object keys and every
  client-supplied ownership, timestamp, revision or moderation field are
  rejected. Photo references use the ownership-checked upload path.
  Video submissions use the [video upload contract](#appapisocialvideosuploads---social-video-upload-intents-route-96).
- **Publication:** Text, photos and video publish as soon as the write succeeds.
  They receive no automatic content screening.
- **Freeze:** The Social freeze guard runs before identity, limiter or storage
  work and pauses creation while reads stay available.
- **Failure:** Invalid input returns 400, unavailable photo upload returns 409,
  unavailable identity or durable storage fails closed, and no fake success is
  returned.

### `app/api/social/posts/[postId]` - verified Social post editing (route 77)

- **Route / method:** `PATCH app/api/social/posts/[postId]/route.ts`.
- **Shared read:** `GET` on the same route with `?view=shared` requires
  verified Social access and normal post-read permission. It returns only
  approved public or friends-only posts, with the feed's media, consent,
  author and venue projections. It never falls back to the owner's held or
  private content.
- **Gallery read:** `GET` with `?view=gallery` requires verified Social access
  and applies the same projections. It also permits the owner's held or
  private posts through `readOwned`. Other readers retain normal post-read
  restrictions.
- **Read limits:** Shared and gallery reads share a limit of 60 requests per
  minute per salted profile digest and return `private, no-store`. Access
  refusals retain `details.gate` when supplied, so the page can guide the account
  through sign-in or handle setup.
- **Authority:** `requireVerifiedSocialActor` supplies the verified Social actor,
  and the store matches the row against that stable profile ID. No
  account ID or author field is accepted from the body.
- **Abuse control:** Edit and recoverable removal share a durable limiter keyed
  to the shared salted digest of the stable profile ID.
- **Validation:** Strict edit validation rejects status, revision, timestamp,
  moderation and raw storage fields. A transactional RPC advances private
  `mutation_version` for every successful edit and uses it for compare-and-swap,
  so a stale edit cannot overwrite newer visibility or comment choices. Content
  edits retain the revision audit. Photo and text edits publish immediately.
  Existing video attachments allow an empty caption. A new photo cannot be
  attached to a video post. Legacy posts with both media types retain their
  existing attachments during edits.
- **Removal:** `{ action: "remove" }` changes status to `removed`. It is a
  recoverable state change, never a delete, and removed content is excluded from
  direct reads and every feed.
- **Freeze:** The Social freeze guard runs before identity, limiter or storage
  work for edits and removals.
- **Failure:** A post outside stable profile ownership returns 403 or 404. A
  hidden or removed post never appears through the item read.

### `app/api/plans/[id]/group-prefs` - shared Plan group preferences (route 78)

- **Route / method:** `POST` and `DELETE` on
  `app/api/plans/[id]/group-prefs/route.ts` (Lane D shared group prefs). The
  route also exports a member-capability `GET` (list + merged hard constraints)
  which is NOT a mutating verb and is not counted.
- **Validation:** `parseGroupPrefWriteInput` (`lib/groupPrefs.ts`) requires a
  closed budget band (`under6` | `standard` | `flexible`) and atmosphere chip
  (`cosy` | `chatty` | `lively` | `music` | `food`); boolean must-haves are
  `zeroProof`, `accessibilityRequired`, and `weatherShelterRequired`. Invalid
  bodies 400 before the store is touched. The store and migration CHECKs
  re-validate.
- **Rate limit (boundary):** durable per-plan + hashed-IP `isLimited` with keys
  `plan-group-prefs:${id}:${hashIp(...)}` (POST) and
  `plan-group-prefs-clear:${id}:${hashIp(...)}` (DELETE). Raw IP never keyed.
- **Auth stance:** member-capability bound via `planMemberCapability`. The store
  admits only the host or a collaboration-authorized guest. Rows are keyed by
  `(plan_id, member_id)`; a token for plan A cannot read or write plan B.
- **Hard constraints:** `overlapGroupPrefs` merges the strictest budget and any
  zero-proof / step-free / covered-shelter ask into `hardConstraints` /
  `mustHaveLabels`. These must-haves are never silently relaxed when a looser
  mate joins.
- **Rollback / kill:** durable rows live in `public.plan_member_group_prefs` +
  `public.plan_member_group_pref_requests` (migration **0076**, RLS on,
  anon/authenticated revoked, service_role only). Forward:
  `supabase/migrations/20260806160000_0076_plan_member_group_prefs.sql`.
  Rollback:
  `supabase/migrations/rollback/20260806160000_0076_plan_member_group_prefs_rollback.sql`.

### `app/api/social/interactions` - verified Social interactions and governance (route 80)

- **Route / methods:** `GET`, `PUT`, `POST`, and `DELETE` share one reviewed
  route. GET reads bounded interaction pages. PUT and DELETE set Cheers,
  private saves, reposts, comment policy, blocks and mutes to explicit desired state.
  POST publishes comments, replies and quotes immediately, removes owned comments,
  queues reports, changes owned notification state, appends feature-request
  history, or performs named staff moderation.
- **Authority:** `requireVerifiedSocialActor` derives the verified Social actor,
  product account and stable profile. Request bodies accept no account, profile
  or handle ownership. Database RPCs re-check current post visibility, mutual
  friendship, block state and authorship in the same transaction that mutates.
- **Abuse and retries:** the route uses a durable limiter keyed by the salted
  stable profile digest. Desired-state writes are naturally idempotent.
  Immediate threat and doxxing reports bypass that ordinary budget so reporting
  cannot be stopped during an incident; report identity and target deduplication
  still apply.
  Comments, quotes and feature updates require an idempotency header; only its
  salted hash and a payload digest reach durable storage, so retries return one
  result and key reuse with different content is rejected.
- **Comment threads:** `GET ?view=comments&postId=<id>` pages root comments.
  Add `parentId=<rootId>` to page that root's replies. Each comment includes
  `parentId` and `ownedByViewer`. `POST { action: "comment", postId, body,
  parentId? }` publishes a root or reply and returns 202. The reply's parent ID
  participates in its payload digest. `POST { action: "remove_comment", id }`
  removes an owned comment and returns `{ ok: true }`, including on retry.
  The [comment permissions](security/PERMISSION_MATRIX.md#social-comments)
  own audience, parent eligibility and removal authority.
- **Privacy and visibility:** private saves have neither a public count nor a
  notification. Cursors are viewer and collection scoped, including the post
  and root comment for reply pages. Reposts, quotes,
  counts and notifications re-authorise their source and apply block reductions
  on every read. Feeds stay chronological and engagement never enters map,
  venue, price or popularity ranking.
- **Moderation and governance:** the [Social usage guide](../README.md#features)
  owns comment and quote moderation outcomes. Reports never auto-hide.
  Staff hide and restore actions require an active named staff role and append an audit row.
  Named moderators read the private report queue and explicitly resolve each
  report, retaining staff-role provenance.
  Feature-request staff history is append-only, and staff actions use the same
  private identity. Status and response derive from the latest staff update,
  ordered by creation time and ID. Without an update, the status is `submitted`
  and the response is null. Changing a post to standard clears its displayed
  feature metadata. Changing it back restores the latest update from history.
- **Failure and rollback:** the [Social freeze policy](OPS_FREEZE_RUNBOOK.md#what-stays-up-deliberately)
  owns the exceptions. Safety floors stay open: verified reports, removal of
  owned root comments and replies, named staff moderation and report resolution,
  and private block/mute controls bypass the freeze. Exempt writes retain
  authentication and target/authority checks. Rate limits still apply, except
  for immediate threat and doxxing reports as described above. Frozen writes
  stop before identity, limiter or storage work.
  Deployed production selects the durable store and fails closed when
  required migrations are unavailable. Migration 0073 supplies the original
  interaction tables and RPCs. Migration 0285 adds comment threads and removal.
  Its rollback removes reply text and thread links while preserving root
  comments and author removals. The original 0073 rollback removes its
  interaction tables and RPCs, leaving Social posts, profiles and follows intact.

### `app/api/social/tags` - verified photo-tag removal (route 81)

- **Route / method:** `POST app/api/social/tags/route.ts`.
- **Authority:** `requireVerifiedSocialActor` derives stable profile authority.
  Proposal IDs do not grant authority. Tags appear immediately without recipient
  approval. The tagged person can withdraw a tag. The photo author can cancel it.
- **Visibility:** identity appears while the tag is active and the current block
  graph permits the author-target edge. Each state change appends an immutable
  consent event.
- **Failure:** malformed requests return 400. Wrong actors, blocked edges and
  invalid state transitions use one denied response without exposing proposal
  state.

### `app/api/social/tags/with` - verified Pint Drop "With" tags

- **Route / method:** `POST app/api/social/tags/with/route.ts`; the same
  `POST app/api/social/tags` door removes them with `kind: "with"`.
- **Authority:** `requireVerifiedSocialActor` derives stable profile authority.
  Only the drop's author may add tags, and an anonymous drop takes no tags. A
  tag needs a live claimed handle. The tag appears immediately. The person
  tagged can remove it. The author can cancel it. A block prevents publication.
- **Failure:** malformed requests return 400; a caller who is not the author
  is 403; wrong actors and invalid transitions share one denied response.

### `app/api/admin/social-safety` - Social safety moderation (0224)

- **Route / method:** `GET` and `POST app/api/admin/social-safety/route.ts`.
- **Authority:** both methods require `isModerator` and a named staff role.
  Each service-role RPC checks that the staff role is an active moderator.
- **Abuse control:** POST uses the `admin-social-safety` hashed-IP limiter,
  with a limit of 60 requests per window, before the moderator check.
- **Moderation:** POST closes reports or removes reported content. It also
  reviews flagged messages, suspends or reinstates accounts, and reads evidence. The
  [permission matrix](security/PERMISSION_MATRIX.md) owns the evidence scope,
  audit requirements and media access limits.
- **Failure:** malformed input returns 400, missing moderator access returns
  403, missing evidence or accounts return 404, and deleted accounts return 409.
  Unavailable staff authority, storage or database reads return 503.
  Queue and evidence responses are private and no-store.

### Social Crew authority routes (routes 81-89)

All nine route files resolve a verified Social actor before parameter, header,
or bounded JSON reads. No body can assert account ownership, role authority, or
an owner. JSON objects use exact keys, so unknown keys fail. Every mutation
except the mark-Here arrival write requires a header-only `Idempotency-Key` of 16 to 128 trimmed characters. Body
fallback is not supported. A salted stable-profile budget limits writes to 30
per minute. Every success and failure is `private, no-store` JSON. Statuses are
stable: 401 for sign-in, 403 for Social policy, 404 for unknown or protected
denial, 409 for write conflict, 422 for invalid input, 429 for the write budget,
and 503 for unavailable authority or storage. Store transactions re-check
the operation's membership, relationship, block, role, state, and revision rules.
The [permission matrix](security/PERMISSION_MATRIX.md#cells-added-for-the-wider-roles)
owns crawl visibility and admission authority.

With migration `0232` applied, becoming an active member closes pending invitations to that Crew.
Unexpired invitations become accepted, and expired invitations become expired.
Leaving or removal revokes pending invitations and ends the linked Plan seat by setting `membership_revoked_at` and rotating its capability token.
Reactivating an existing inactive membership clears that revocation and resets the seat status to `in`.
Activation of an already active member preserves the seat status, including `here`.

The migration also closes pending invitations for existing active members.
For inactive memberships, it revokes pending invitations created before the membership ended and ends any linked Plan seat that remains live.
The [rollback header](../supabase/migrations/rollback/20261110140000_0232_crew_membership_closes_leftovers_rollback.sql) describes what rollback preserves and restores.

#### `app/api/social/crews` (route 81)

`POST` binds one existing Planned Night. Creation alone reads the one-time
legacy host capability from the `x-plan-host-capability` header, while
`Authorization` carries the account access token. Body accepts
only Plan ID and Crew visibility. Capability is never returned or stored.

#### `app/api/social/crews/[crewId]` (route 82)

`PATCH` accepts separate payloads for visibility, admission settings, the group chat link, or the host's meeting note.
Admission settings use exactly `acceptsRequests`, `capacity`, and `expectedAuthorityRevision`.
The admission revision is an integer from 1 to 2147483647.
Visibility uses an expected authority revision from 0 to 2147483647.
Sibling `GET` returns the projected Crew DTO and is not a mutating route.
It accepts the optional `share` and `invitation` query parameters for admission previews.

#### `app/api/social/crews/[crewId]/invitations` (route 83)

`POST` invites one stable target profile. It accepts no target account ID or
caller role.

#### `app/api/social/crews/[crewId]/invitations/[invitationId]` (route 84)

`PATCH` lets target accept or decline. `DELETE` lets current owner or cohost
revoke a pending invitation. Neither method reads legacy host capability.

#### `app/api/social/crews/[crewId]/join-requests` (route 85)

`POST` requests membership for verified actor. `DELETE` cancels that actor's
pending request. Neither body accepts another requester.
The optional `share` query parameter carries the current Plan invite token.
The optional `invitation` parameter carries a pending, unexpired invitation ID for the named actor.
These credentials permit a request, not automatic membership.
A closed intake returns 409 with reason `requests_closed`.
Approval at capacity returns 409 with reason `full`.

#### `app/api/social/crews/[crewId]/join-requests/[requestId]` (route 86)

`PATCH` accepts or declines one scoped Join Request. Durable authority decides
whether actor is current owner or cohost.

#### `app/api/social/crews/[crewId]/members/[memberId]` (route 87)

`PATCH` changes cohost or member role, or transfers ownership. `DELETE` removes
one non-owner. Path uses scoped Crew member ID, never account ID. The one
exception is a reserved Going seat: `DELETE` takes its Plan member ID, ends the
seat and frees its place.

#### `app/api/social/crews/[crewId]/leave` (route 88)

`POST` leaves as verified actor. Self-leave stays available after friendship
loss or a block; owner leave remains a durable conflict until ownership moves.

#### `app/api/social/crews/[crewId]/arrival` (route 89)

`POST` accepts only `{ here: true }`. Other bodies, including `{ here: false }`, return 422.
A verified actor must be an active
member of the named open crew. The server derives the Plan and seat from that
membership and updates only the seat bound to that account. It reads authority
again before minting the existing arrival receipts. Private and friends crews
return 404. No Plan capability or account ID is returned. Arrival opens at London
midnight on the scheduled date and closes 12 hours after the start.
The [crew-status contract](API_CONTRACTS_THE_LOCAL.md#crew-status) also applies at the database write.
Within these guards, marking Here is idempotent without a receipt key. The endpoint cannot undo an arrival.
The [arrival metric](analytics/METRICS.md#33-the-host-loop-and-hosted-night-arrivals)
owns receipt counting and deduplication rules.

### `app/api/cheap-pint-ping` - weekday push preference

- **Authority:** `resolveContributionIdentity` derives the stable profile actor
  from the authenticated account. The request cannot choose an account, actor,
  or public handle.
- **Validation:** `action` is limited to `qualify`, `opt-in`, or `decline`.
  Opt-in also requires a decoded browser PushSubscription that passes the shared
  web push token and endpoint allowlist.
- **Abuse boundary:** durable `isLimited` keys each action by stable actor and a
  salted IP hash. The raw IP is never stored or used as a key.
- **Storage and failure:** preference writes and push-token registration use
  server stores. Store failure returns the flat 503 public error. Responses are
  no-store so another browser cannot reuse private preference state.

### `app/api/push-tokens` — native/web push registration (route 61)

- **Route / method:** `POST app/api/push-tokens/route.ts` (Capacitor shell via
  `lib/nativePush.ts`; supported web browser via the explicitly-invoked
  `lib/webPush.ts`, never on boot). Browser requirements live in
  [the web push runbook](WEB_PUSH.md#step-out-weekly-nudge).
- **Validation:** `validatePushToken` (`lib/pushTokenStore.ts`) — trimmed
  non-empty `token` ≤ 2048 chars, `platform` ∈ {`ios`, `android`, `web`}; web
  values must decode to a PushSubscription with bounded browser-generated
  `p256dh`/`auth` keys. Its network destination must match the maintained
  HTTPS host/path allowlist in `docs/WEB_PUSH.md` on the default TLS port; IP
  literals, localhost, arbitrary/lookalike hosts, and
  custom ports are rejected again at provider send time. Native platforms
  cannot smuggle a web subscription; malformed or
  invalid payloads return 400 in the flat public envelope after address admission
  and bounded body decoding, before the registration budgets or store are touched.
- **Rate limit (dual boundary):** durable per-IP `isLimited` with key
  `push-tokens:${hashIp(clientIp(request))}` (raw IP never keyed), budget
  10/hour — a device registers once per boot — PLUS a route-wide global
  backstop (`push-tokens:global`, 300/hour across all callers). The per-IP key
  derives from forwarding headers an attacker can rotate per-request where the
  edge doesn't overwrite them; the global ceiling makes key rotation pointless
  and is the table-growth bound. Either exceed → 429
  `{ error, code: "RATE_LIMITED", retryable: true }`. Fail-open on limiter
  outage (no anonymous paid spend behind this route).
- **Auth stance:** deliberately anonymous — native registration happens
  pre-sign-in, and a row carries no identity (only "this device/browser can
  receive public pushes"). Web registration is invoked only after a real user
  action and granted browser permission. Upsert on token keeps re-registration
  idempotent, so table
  growth is bounded by distinct tokens × the IP budget.
- **Rollback / kill:** remove VAPID/APNs provider credentials to select the
  transport-specific loud no-ops, or 503 the registration route. Both client
  seams degrade fail-soft. Durable rows live in `public.push_tokens`
  (migrations 0039 + 0046, RLS on, anon/authenticated revoked);
  `truncate public.push_tokens` is a safe reset — devices re-register on next
  boot.

### `app/api/check-ins` — "we're out" check-in, including the out-tonight beacon (route 63)

- **Route / method:** `POST app/api/check-ins/route.ts` (Social Loop v1,
  `feat/social-loop-v1`) creates a check-in; `DELETE app/api/check-ins/route.ts`
  (`fm/out-tonight-beacon`) ends every check-in the caller authored ("turn off").
  The route also exports a read-only `GET` (the "Your lot" / area read) which is
  NOT a mutating verb and is not counted.
- **The out-tonight beacon is this same check-in, not a new table.** A beacon is
  a check-in with no note and visibility `friends` — the You-page toggle
  (`components/profile/OutTonightToggle.tsx`) is a thin POST/DELETE surface over
  this route, and the crew line (`components/profile/OutTonightCrewLine.tsx`)
  reads it back through a bearer-authenticated `GET`. The `viewer` query does
  not select the reader. Two tables both answering "is this
  handle out" would be two sources of truth.
- **Validation:** `validateCheckInInput` (`lib/checkIn.ts`) — a normalised handle,
  an OPTIONAL area (a blank area normalises to `null`, a plain "out tonight"
  signal; a named area must be a known night-area slug — area-level location
  only, never a coordinate, and an unknown area is rejected, never coerced), an
  optional trimmed venue tag, a cleaned/capped note, and a visibility from the
  `{friends, area}` allowlist (defaults to `friends`). Malformed bodies 400
  before the store is touched.
- **Rate limit (boundary):** durable per-handle + hashed-IP `isLimited` with key
  `check-in:${handle}:${hashIp(clientIp(request))}` (raw IP never keyed) — 429 on
  exceed, on both POST and DELETE. This is the certification boundary
  (rate_limit class).
- **Auth stance:** the author is the self-asserted handle resolved through
  `resolveMessageHandle` (JWT-linked handle wins when signed in) and gated by
  `gateHandleAction` — the same demo identity boundary as a pint drop, on both
  POST and DELETE. An anonymous POST may only author as a handle whose profile
  row already exists; for a handle nobody holds it is 401 `UNAUTHENTICATED`
  ("Sign in to check in."). It never mints a row, because an unowned row
  freezes that handle against the account that later claims it. A follow
  no longer shares it: both follow lanes refuse a caller with no bearer (401
  `UNAUTHENTICATED`), because an add link needs an account.
  POST asks no age question.
- **DELETE stance:** deliberately skips `socialFreezeResponse()` — turning off is
  safety-reducing, so a solo-operator emergency freeze of social writes must
  never block it. It hard-deletes every check-in the caller authored
  (`deleteForHandle`); a check-in is single-purpose (one "we're out" state per
  handle), so no extra scoping is needed. Idempotent:
  deleting with no active check-in still returns 200.
- **Privacy:** the [privacy notice](../app/privacy/page.tsx) owns the audience
  and expiry promise. The default GET requires `requireVerifiedSocialActor`
  from an Authorization bearer. Cookies and an asserted `viewer` cannot admit
  a reader. A refusal or read failure returns an empty list.
  `lib/socialFeed.ts` scopes rows through `presenceHandlesForViewer`.
  `GET ?scope=area` remains a separate public read of `visibility: area` rows
  and cannot return friends-only rows.
  `lib/checkIn.ts` takes its expiry window from `PRESENCE_TTL_MS` in
  `lib/nightWindows.ts`. Reads also cap legacy rows at that window from
  `createdAt`, even when their stored `expires_at` is later.
  Durable rows live in `public.check_ins` (migration 0043; `area_slug` made
  nullable by migration 0083, RLS on, anon/authenticated revoked);
  `truncate public.check_ins` is a safe reset.
- **Related privacy change (same migration):** 0043 drops the `follows_public_read`
  policy so the follow graph is service-role-only — follow edges are private to the
  two parties and no follower counts are public.

### `app/api/presence` - mark a pub or leave

- **Methods:** POST marks the caller at a pub. DELETE removes the caller's marks
  across venues. The venue sheet's Leave control uses DELETE.
- **Authority:** both methods use `resolveMessageHandle` and `gateHandleAction`.
  Neither method asks an age question. DELETE has no social freeze check.
- **Rate limit:** both methods use `isPresenceLimited`, which calls `isLimited`
  with the handle and a durable handle-plus-hashed-IP key. A refusal returns 429.
- **Deletion:** `leavePresence` removes rows by the caller's actor hash and owned
  handle in both store backends. This also removes marks under an earlier handle.
  DELETE returns 200 even when the caller has no mark. A storage failure returns
  a retryable 503.
  The actor hash uses the account user ID, or the handle for an unlinked demo.
- **Coverage:** `__tests__/presenceRoute.test.ts` and
  `__tests__/presenceStoreAudience.test.ts` cover ownership and deletion.

### `app/api/plans/[id]/vibe-votes` — crew vibe vote (route 64)

- **Route / method:** `POST app/api/plans/[id]/vibe-votes/route.ts` (Vibe Layer
  share loop, `feat/vibe-votes`, docs/VIBE_LAYER_SPEC_2026-07-19.md surface 3).
  The route also exports a read-only `GET` (the aggregate tally: counts + top
  vibe) which is NOT a mutating verb and is not counted.
- **Validation:** `isVibeChipId` (`lib/vibeChips.ts`) — the vote must be one of
  the seven owner-locked chip ids (`bender`, `lit`, `quiet`, `cheeky`, `match`,
  `quiz`, `date`); anything else 400s before the store is touched. The store
  re-validates (defence in depth) and the migration's `check` constraint plus the
  RPC guard reject a bad value at the durable layer too.
- **Rate limit (boundary):** durable per-plan + hashed-IP `isLimited` with key
  `plan-vibe-vote:${id}:${hashIp(clientIp(request))}` (raw IP never keyed) — 429
  `{ retryable: true }` on exceed. This is the certification boundary (rate_limit
  class); the route also carries the Plan member capability (see below).
- **Auth stance:** member-capability bound — `planMemberCapability` resolves the
  private member token (Authorization bearer, path-scoped cookie, or body
  fallback) and the store admits only the host or a collaboration-authorized
  guest, the same authority as a route proposal vote. Upsert on (plan, member)
  keeps a revote idempotent and table growth bounded by crew size.
- **Read stance:** the `GET` tally is tokenless — counts only, no member
  identity — so the public share card (`app/api/plan-card`) and the read endpoint
  can render the crew tally without a capability, consistent with the plan card
  already being publicly renderable from its unguessable id.
- **Rollback / kill:** durable rows live in `public.plan_vibe_votes` +
  `public.plan_vibe_vote_requests` (migration 0044, RLS on, anon/authenticated
  revoked, service_role only); `truncate` both is a safe reset. Until the owner
  applies 0044 the durable write 503s and the tally read drops the share-card
  line (the card still renders) — no crash, no fake success.

### `app/api/area-demand` — unsupported-area demand capture (route 65)

- **Route / method:** `POST app/api/area-demand/route.ts` (Wayfinder 3.2,
  `lane/area-demand-capture`). Backs the demand ask on the honest unsupported-
  area preview (`components/coverage/UnsupportedAreaPreview`), which always shows
  the nearest supported patch as a live alternative BEFORE the ask (value first,
  never a form-wall — taste doctrine).
- **Validation:** `parseAreaDemandInput` (`lib/areaDemand.ts`) — `area` is
  REQUIRED (normalised, whitespace-collapsed, ≤ 80 chars) or 400 `INVALID_AREA`;
  `email` is OPTIONAL and, when a non-empty value is offered, must pass
  `parseEmail` or 400 `INVALID_EMAIL`. A blank/absent email is valid: demand is
  captured WITHOUT contact. `source` is coerced to the
  `{near-empty, area-picker, map-miss}` allowlist; `matchedPatchId` is re-derived
  server-side (an arbitrary body match is never trusted). No coordinates are
  ever accepted or stored. The address and global budgets run before bounded
  body decoding and validation. An exhausted budget returns 429 before body errors.
- **Rate limit (boundary):** durable per-IP `isLimited` with key
  `area-demand:ip:${hashIp(clientIp(request))}` (raw IP never keyed), budget
  8/min — a genuine user registers a handful of areas — PLUS a route-wide global
  circuit breaker (`area-demand:global`, 200/min across all callers) that bounds
  table growth against a distributed flood. Either exceed → 429
  `{ error, code: "RATE_LIMITED", retryable: true }`. This is the certification
  boundary (rate_limit class). Public contribution posture: NOT fail-closed — a
  transient limiter outage degrades to a tighter in-memory budget rather than
  refusing genuine signals (no anonymous paid spend behind this route).
- **Auth stance:** deliberately anonymous. Demand is a keyless community signal;
  a row carries no identity beyond an optional self-offered email. There is no
  account or capability gate by design — requiring sign-in to say "cover my area"
  would be exactly the form-wall the doctrine forbids.
- **Rollback / kill:** durable rows live in `public.area_demand` (migration 0045,
  RLS on, anon/authenticated revoked, service_role only); `truncate
  public.area_demand` is a safe reset. A failed durable write answers
  503 `STORE_UNAVAILABLE` rather than a fake success. Disabling is
  consequence-free: delete/503 the route and the preview's capture button fails
  soft to a quiet retry line while the alternative (nearest patch) still renders.

### `app/api/diary` — the private Diary (Phase 1)

- **Route / method:** `POST app/api/diary/route.ts` logs one visit: a pub, a
  London calendar day, an optional half-star rating and an optional review of
  at most 280 characters. The same `POST` carries two owner-only actions on an
  entry the account already wrote: `action: "update"` corrects its day, stars or
  review (`validateDiaryEntryEdit`, the same bounds as logging it) and
  `action: "delete"` removes it. Both find the row by its id AND the session's
  account, so another account's entry answers 404 exactly as a missing one
  does, and a correction that lands on a pub and day already logged answers 409
  `DIARY_ENTRY_EXISTS`. The route also exports an owner-only `GET` list, which
  is not a mutating verb, and which answers an unmet handle gate as
  `{ status, error }` at 200 rather than a 409. Entries are PRIVATE: the only
  visibility is `private`, and no route reads another account's entries.
- **Validation:** `validateDiaryEntryCreate` (`lib/diary.ts`). The venue name
  is the canonical name the server resolves for the id, never a typed one. The
  day is a bare `YYYY-MM-DD` that must be a real day, not in the future and
  not before 2000. The rating is a half star from 1 to 5. A review is the
  owner's private words: C0 and C1 control characters are stripped (tab and
  newline stay) and the ends are trimmed, and nothing else changes. No copy filter
  runs, and angle brackets and inner spacing are kept. Length is counted in
  code points (`diaryReviewLength`), the same count the composer and the
  CHECK's `length(review)` use, so an emoji is one character. A review over 280
  characters answers 400, never a silent cut. An outage of the venue index
  answers a retryable 503 `STORE_UNAVAILABLE`, never a 400 that reads as a bad
  pub. The migration's CHECK
  constraints (0174) hold the rating, review-length and earliest-day bounds.
  The future-day bound is checked only by the route.
- **Rate limit (boundary):** durable per-profile + hashed-IP `isLimited` with
  key `diary:${owner.actor}:${ipHash}` - 429 `RATE_LIMITED` on exceed. Logging,
  correcting and removing an entry share this one budget.
- **Auth stance:** `resolveContributionIdentity` derives the owner from the
  session, and the owner is the account's auth user id. A body owner or handle
  is ignored. The row keys to `auth.users` with ON DELETE CASCADE, so deleting
  the account deletes its diary. A second log of the same pub on
  the same day answers 409 `DIARY_ENTRY_EXISTS`. A hard store failure answers
  503, never a fake success.

### `app/api/venue-submissions` and `app/api/admin/venue-submissions` - Add a pub (Phase 1)

- **Route / method:** `POST app/api/venue-submissions/route.ts` takes two
  shapes. JSON proposes one pub the map does not have: a name, a street
  address, an optional postcode and map position, an optional website and menu
  link, opening hours and a note as free text, and up to 20 prices the drinker
  saw. Multipart `{ submission, file }` attaches ONE menu photo to the
  account's own pending submission, up to three. The route also exports an
  owner-only `GET` list, which is not a mutating verb and answers an unmet age
  or handle gate as `{ status, error }` at 200. `POST
  app/api/admin/venue-submissions/route.ts` is the moderator verdict:
  `accept`, `decline` or `duplicate` (naming the existing venue id) on a
  pending submission, once; its `GET` is the review queue with five-minute
  signed file links and no submitter.
- **What it never writes:** a venue, a pin, a search row or a price lane. A
  submission is a proposal; an accepted one reaches the packs through the
  offline rebuild. The website and menu link are provenance and are never
  fetched by the app.
- **Validation:** `validateVenueSubmission` (`lib/venueSubmissions.ts`), shared
  with the form. Free text is `cleanText`-capped; a postcode must parse as a UK
  postcode; a position must sit inside Great Britain, both halves or neither; a
  link must be https with no credentials; a price must be a drink in the closed
  vocabulary inside the community price envelope. Before storing, the route
  asks the curated and UK base indexes for the same name and answers 409
  `POSSIBLE_MATCH` with the candidates until the drinker sends `confirmNew`.
  A file is a JPEG, PNG or WebP photo, at most 4 MB. `prepareUploadedImage`
  checks its magic bytes, strips its metadata and re-encodes it as JPEG. It is
  keyed under `venue-submissions/<owner>/<submission>/`, which migration 0189's
  CHECK holds. A PDF is refused with 400 `INVALID_TYPE` and nothing is stored,
  until a PDF sanitiser exists (owner decision, 18 Oct 2026). The 0189 kind
  CHECK names `image` alone, so taking PDFs back is a migration. A row
  refused after its bytes landed takes the bytes back out.
- **Rate limit (boundary):** durable `isLimited` per profile + hashed IP
  (`venue-submission:${actor}:${ipHash}`) on every write, then six proposals
  (`venue-submission-create:${actor}`) and twenty files
  (`venue-submission-file:${actor}`) per hour. An account holds at most ten
  pending proposals. The moderator verdict is metered at 60 a minute per
  hashed IP.
- **Auth stance:** `resolveContributionIdentity` derives the owner from the
  session; a body owner is ignored. Both 0189 tables key to `auth.users` with
  ON DELETE CASCADE and no browser grant, and account deletion walks the
  owner's menu folder (`lib/accountOwnedObjects.ts`). The verdict route is
  `isModerator`-gated on both verbs. A hard store failure answers 503, never a
  fake success.

### `app/api/venue-corrections` and `app/api/admin/venue-corrections` - "That's wrong"

- **Route / method:** `POST app/api/venue-corrections/route.ts` takes one
  note about a listed pub: `{ venueId, kind, note? }`, where `kind` is
  `closed`, `hours` or `other` and the note is one line of up to 200
  characters. `kind: "price"` stores nothing and answers 200
  `{ stored: false, next: "price_log" }`, because a new price goes through the
  existing log flow with its bill. `PATCH app/api/admin/venue-corrections/route.ts`
  is the moderator verdict, `resolved` or `dismissed`, on an open note, once
  (a second tap is 409); its `GET` is the queue, newest first, with the pub's
  name and no reporter.
- **What it never writes:** a venue, a pin, opening hours or a price lane. A
  note is for a person; a moderator fixes the fact through the offline pack
  rebuild and then resolves the note.
- **Validation:** `validateVenueCorrection` (`lib/venueCorrections.ts`),
  shared with the sheet's form. The kind is a closed set; a note over 200
  characters is refused, never trimmed. The venue resolves through
  `resolveWritableVenueId`, so it must be in the curated index or the UK base.
  Migration 0203's CHECKs hold the kind, the note length and the
  open-or-stamped resolution shape.
- **Rate limit (boundary):** durable `isLimited` per profile + hashed IP
  (`venue-correction:${actor}:${ipHash}`) on every write, then ten notes an
  hour per account (`venue-correction-actor:${actor}`). The moderator verdict
  is metered at 60 a minute per hashed IP.
- **Auth stance:** `resolveContributionIdentity` derives the owner from the
  session (sign_in_required and onboarding_required
  first); a body owner is ignored. The 0203 table keys to `auth.users` with ON
  DELETE CASCADE and no browser grant. Both admin verbs are `isModerator`-gated,
  and `resolved_by` records the named moderator role or `admin`. A hard store
  failure answers 503, never a fake success.

### `app/api/kitchen-reports` - a drinker says whether the kitchen is serving

- **Route / method:** `POST app/api/kitchen-reports/route.ts` takes one JSON
  tap: `venueId` and `state`, which is `open` ("Still serving") or `closed`
  ("Kitchen closed") and nothing else. A tap with no fresh report at the pub,
  or with the other word, starts a report. A different account's matching tap
  inside 90 minutes confirms the newest report, once: the reporter's own
  matching tap is 409 and a tap on a report one other has already confirmed is
  409. The public `GET app/api/kitchen-reports?venueId=` returns the newest
  report inside 90 minutes with the reporter's current handle, read at answer
  time, and no account id.
- **What it never writes:** a venue, a pin, opening hours, a kitchen time or a
  price lane. A report is one drinker's dated word, printed as "Kitchen open,
  said @handle 20 min ago", and the read prints nothing once 90 minutes pass.
- **Validation:** `parseKitchenState` (`lib/kitchenReports.ts`) takes exactly
  `open` or `closed`; any other word is 400. The venue resolves through
  `resolveWritableVenueId`. The body is capped at 1 KB. Migration 0209's
  CHECKs hold the word, the venue id length, and a confirmer who is not the
  reporter.
- **Rate limit (boundary):** durable `isLimited` per profile + hashed IP
  (`kitchen-report:${actor}:${ipHash}`) on every tap, then twenty taps an hour
  per account (`kitchen-report-actor:${actor}`). The public read is metered at
  60 a minute per hashed IP.
- **Auth stance:** `resolveContributionIdentity` derives the reporter from the
  session (sign_in_required and onboarding_required
  first); a body owner is ignored. The 0209 table keys the reporter to
  `auth.users` with ON DELETE CASCADE and the confirmer with ON DELETE SET
  NULL, and has no browser grant. A hard store failure answers 503, never a
  fake success. No admin verb: a report is two fixed words and no free text.

### `app/api/summon` - invite mates to a pub

`POST app/api/summon/route.ts` accepts `{ venueId, time, mates }`.
The [summon usage guide](../README.md#features) owns the reader journey.
`requireVerifiedSocialActor` derives the sender from the session.
Access refusals preserve the error code and include `details.gate` when available.
The dialog uses that gate to offer sign-in or account setup.
GET and POST use separate profile-based `isLimited` budgets and private, no-store responses.
POST also honours `socialFreezeResponse`.
`lib/summonMates.server.ts` checks every candidate's current eligibility before delivery starts.
Unavailable relationship or mute reads return retryable `503 UNAVAILABLE`, without sending any messages.
Definite eligibility refusals are omitted without identifying which side blocked or muted.
Successful sends return `201` with `sent` and `failed` handles.
If every attempted delivery fails, the route returns `503 UNAVAILABLE`.
Regression coverage lives in `__tests__/summonRoute.test.ts`.

### `app/api/business/nights` - a pub ends its own quiz, match or deal

- **Route / method:** `DELETE app/api/business/nights` takes `{ venueId, id, reason }`.
  `GET` reads what the pub sent and where each stands.
- **What it writes:** the same decline a moderator makes
  (`decide_operator_proposal`), so a published fact is withdrawn in the same
  transaction and leaves every reader at once. The note keeps the pub's reason
  as `pub:` and a key from the closed list in `lib/businessNights.ts`. It never
  accepts, publishes or edits anything.
- **Validation:** only an event or an offer that is waiting or showing, stored
  under one of this pub's ids. A reason must fit the kind. Another pub's row, a
  price correction, a closed row and an unknown id get the same 404.
- **Rate limit (boundary):** `isLimited` per account, 20 a minute.
- **Auth stance:** the account comes from the session. The operator check is
  `isVerifiedOperator` through `operatedPub`.

### `app/api/pub-rewards`, `app/api/business/code` and `app/api/business/rewards` - visits a pub confirms

- **Routes / methods:** `POST app/api/pub-rewards` makes the caller a code for
  one pub, good for 15 minutes. `POST app/api/business/code` lets that pub's
  verified operator use it once. `POST` and `DELETE app/api/business/rewards`
  change what the pub gives.
- **What they write:** one visit a London day for each guest and pub, points
  spent at that pub alone, and a reward chosen from a closed list. Nothing
  records what a guest drank. Nothing here ranks, colours or orders a venue.
- **Validation:** `lib/pubRewards.ts` owns the list, the limits and the code's
  shape. `use_pub_visit_code` (0327) uses a code once and spends points under
  one lock. The same check sent again reads its first answer. An unknown code, an expired one and another pub's code get the same
  404. An operator's own visits do not count at their pub.
- **Rate limit (boundary):** `isLimited` per account: 10 codes a minute and 30
  checks a minute, both failing CLOSED, and 20 reward changes a minute.
- **Auth stance:** the account comes from the session and never from the body.
  The operator check is `isVerifiedOperator`. The operator's answer carries a
  total and never says who the guest is.

### `app/api/business/areas` - the parts of a pub and their state

- **Route / methods:** `POST` names an area, `PATCH` sets it to free, held or
  full, and `DELETE` removes it. `GET ?venueId=` lists them.
- **What they write:** a name, an optional seat count and one of three states
  for a part of one pub. Nothing names a guest. Nothing here ranks, colours or
  orders a venue.
- **Validation:** `lib/venueAreas.ts` owns the states, the limits and the
  transition. `add_venue_area` (0336) keeps twelve areas and one of each name
  under one lock. `set_venue_area_state` changes a state only from the state
  and revision the caller saw, so the second of two taps answers 409.
- **Rate limit (boundary):** `isLimited` per account: 60 changes a minute.
- **Auth stance:** the account comes from the session and never from the body.
  The operator check is `isVerifiedOperator` for the pub in the request.

### `app/api/business/holds` - the area a pub keeps for a table

- **Route / method:** `PATCH` keeps one of the pub's areas for a table request,
  moves it to another area, or lets it go with `to: null`.
- **What it writes:** the id of one of the pub's own areas on one table request.
  It stores no end time: `lib/tableHolds.ts` works out the stay (120 minutes,
  180 on a night the pub shows a match) each time it is read. It sends the guest
  nothing, takes no deposit and no card, and is not in the guest's export.
- **Validation:** `hold_table_request` (0339) changes the area only on a request
  this pub was sent and still expects (accepted or came), only to an area of
  this pub, and only from the area the caller saw. Anything else answers 409.
- **Rate limit (boundary):** `isLimited` per account: 60 changes a minute.
- **Auth stance:** the account comes from the session and never from the body.
  The operator check is `isVerifiedOperator` for the pub in the request.

### `app/api/business/costs` and `app/api/business/costs/read` - what a pub pays for its drinks

- **Routes / methods:** `POST app/api/business/costs/read` reads one photo of
  a supplier invoice and answers proposed lines. `POST app/api/business/costs`
  saves the lines the operator confirmed. `PATCH` links a drink to a cost,
  sets the ingredients of a mixed drink, or sets the draught waste or the
  spirit measure. `DELETE` removes one line.
- **What they write:** the read writes nothing and keeps no photo. The other
  three write one pub's private cost rows (0332) and the ingredients of its
  mixed drinks (0343). Each row records the operator account that wrote it
  and names no other person. A pub reads a row only while that account is one
  of its verified operators (`lib/pubRows.server.ts`). The rows an account
  wrote leave with that account (ON DELETE CASCADE). No cost reaches the
  map, a public page, an export, analytics or another pub.
- **Validation:** `lib/pubCosts.ts` owns the limits. `cleanCostLine` refuses a
  line with a missing part or a pack `lib/packMaths.ts` cannot read, and one
  bad line refuses the whole save. A link must name a cost the pub confirmed
  and a drink on its list. `cleanSpecParts` refuses ingredients with a
  missing measure or one product twice. Each ingredient must be a cost the
  pub confirmed, and the drink must be on its list. A pub holds at most 3,000
  lines, 500 links and the ingredients of 500 drinks.
- **Rate limit (boundary):** `isLimited` per account: 30 changes a minute, and
  6 reads a minute plus 20 an hour, both read limits failing CLOSED. The paid
  ceiling, lane `invoice-read`, is spent last.
- **Auth stance:** the account comes from the session. `operatedPub` refuses
  everyone but the pub's verified operator with one 403, for a real pub and
  for an id that names nothing.

### `app/api/business/stock` - what a pub keeps in stock

- **Route / methods:** `POST app/api/business/stock` adds one line, starts
  the list from the pub's confirmed invoice products, or records a delivery or
  waste for one line. `PATCH` saves a count or changes a line. `DELETE`
  removes one line.
- **What they write:** one pub's private stock rows (0333) and the record of
  its stock changes (0344). A move is never changed: the server role holds
  no insert, update or delete grant on `pub_stock_moves`, a count and its
  move save in one function, and a move is added only for a line the pub
  reads. A move is removed with its line, and when an edit makes the line
  another product or pack: the line then starts its record again, as it
  starts its count again. A move names a line and no drinker. Each line records
  the operator account that wrote it, names no other person and holds no
  supplier's contact. A pub reads a line only while that account is one of its
  verified operators (`lib/pubRows.server.ts`), and reads a move while it
  reads the move's line. So the pub's current staff read the whole record of
  each line that one of them keeps, whoever wrote an entry, with its note. A
  new operator reads none of it only when no keeper of the line still runs
  the pub. No read gives a screen the account that wrote a move. The lines an
  account keeps leave with that account (ON DELETE CASCADE), with the moves
  on them. A move on another person's line stays when its writer leaves the
  pub, and loses only the writer's account when that account is deleted
  (ON DELETE SET NULL), so no figure changes.
  The app drafts an order in the browser and the pub sends it. No route
  contacts a supplier or takes money.
- **Repeats and stale screens:** a delivery or waste carries `key`, which
  names the attempt. A line books one move for a key, so the same request
  sent twice answers 201 twice and is booked once. A count may carry `seen`,
  the line's newest move as the screen read it. When the line has a later
  move that is not a sale, the count is not saved and the answer is 409
  `STOCK_CHANGED` with the line as it is now. A sale never refuses a count:
  a busy line takes one after each drink, and a count books over the sales
  before it. A sale above zero is a returned sale, a drink that came off a
  tab. No route books a sale: the hand move is a delivery or waste. A count, a delivery and waste each carry the line's
  product and pack as the screen showed it. When the line is another product
  or pack now, the answer is 400 and nothing is saved: the function matches
  the key under the line's lock. A saved count, a refused count and a saved
  move each answer the line as it is now, read after the write. The screen
  shows that line, works out no figure itself, and sends a count again only
  when the person asks. A count carries `attempt`, a key for the attempt, and
  a line books a count once for each key: the same key sent again saves
  nothing and answers 200 with the line as it is now, before the stale check.
  So 409 always means that nothing was saved. Before 0344 no key is held, and
  a count sent again is saved again. Each function that adds a move locks the
  line's row first. A count is saved only by `count_pub_stock_line`: a trigger raises on
  a direct update of a count, and a server that cannot find the function
  answers 503 `STOCK_NOT_READY`.
- **Validation:** `lib/pubStock.ts` owns the limits. `cleanStockLine` refuses
  a line with a missing part. A par and a count are whole tenths of a pack. A
  second line for the same product and pack answers 409. A pub holds at most
  150 lines: `add_pub_stock_lines` (0333) counts and inserts under one lock
  for each pub, so two requests at once cannot pass the limit. `handStockMove`
  takes a delivery or waste in whole tenths with a key, and refuses every
  other kind and a key that starts `order:`, `tab:` or `count:`.
  `cleanCountAttempt` takes a count's key: `count:` and 8 or more letters,
  digits and `._-`. The table CHECK holds the sign of each kind, and that a
  `count:` key is a count's and no other move's.
- **Rate limit (boundary):** `isLimited` per account: 120 changes a minute,
  because a count saves once for each pause in the tapping.
- **Auth stance:** the account comes from the session. `operatedPub` refuses
  everyone but the pub's verified operator with one 403. A line id from
  another pub changes nothing.

### `app/api/business/orders` - a pub's orders to its suppliers

- **Route / methods:** `POST app/api/business/orders` saves a draft order for
  one supplier from lines of the pub's stock list. `PATCH` marks an order
  sent or cancelled, or receives it with the packs that arrived for each line.
- **What they write:** one pub's private order rows (0346), and on a receive
  one `delivery` move for each line in the stock record (0344). An order
  names products, a supplier's name and the operator account that wrote it.
  It holds no supplier contact and names no drinker. A pub reads an order
  only while its writer is one of its verified operators, and an order leaves
  with that account (ON DELETE CASCADE). The deliveries it added belong to
  their stock lines: a delivery stays while another account keeps its stock
  line, and leaves with a stock line the deleted account kept itself. No route contacts a supplier or takes
  money: the pub sends each order itself.
- **Validation:** `lib/pubOrders.ts` owns the limits and the table of status
  moves. An order holds 1 to 60 lines, each a line of the pub's stock list
  once, in whole packs. The table checks the same for every line
  (`pub_supplier_order_lines_ok`), so a call that passes the route by holds
  no other field. An order
  that names two stock lines of one product answers 400 as one product
  twice. A pub cannot add an order with 20 or more open. `add_pub_supplier_order` counts
  and inserts under a lock on every id the pub has had, taken in one order,
  and refuses an account outside the pub's operators. A receive locks the
  row of each stock line, and delivers to the line of a product counted last.
  `move_pub_supplier_order` checks the status and the revision the caller
  read under a row lock, so a stale change answers 409 and an order is
  received once. A receive must give a whole number of packs for every line.
  A revision outside 1 to 2,147,483,647 answers 400.
- **Repeats:** a save carries a key for its attempt, 8 to 120 letters,
  digits and `:._-`. The same key sent again answers the same order. The
  route looks the attempt up before it reads the stock list, so a retry
  still answers the saved order after one of its stock lines is removed. A status
  change or a receive sent again after its own success answers that success:
  the order is in that status one revision on, with the same amounts. A
  receive with other amounts answers 409, and the stock takes nothing more.
- **Rate limit (boundary):** `isLimited` per account: 30 changes a minute.
- **Auth stance:** the account comes from the session. `operatedPub` refuses
  everyone but the pub's verified operator with one 403. An order id from
  another pub changes nothing.

### `app/api/business/import` - a pub brings its stock list or its costs in

- **Route / methods:** `POST app/api/business/import` reads cells pasted from
  a spreadsheet, or the text of a CSV file, as a stock list or as supplier
  costs. For stock, without `confirm` it answers what the sheet reads as and
  writes nothing. With `confirm: true` it reads the sheet again and writes
  the rows that read. For costs it has one call, described below.
  `GET app/api/business/export` gives the same operator each list back as a
  CSV file.
- **What it writes:** the same private stock rows (0333) as the stock route
  above, through `pubStockStore`, so the limit, the one line for each product
  and the account that wrote a row hold as they do there. A count from the
  sheet is saved by `pubStockStore().count` as a first count only, with its
  `count` move (0344), and only on a line nothing has moved on. A line the pub
  holds is never changed. Only the fields in `lib/pubImport.ts` leave the
  sheet. A column with no field, such as customer names, is dropped before
  any store is called, and the sheet's text is not kept or logged. It writes
  no drink price, no sale and no customer.
- **Costs: a cost is never stored from an inference.** With `kind: "costs"`
  the request carries every answer, and the route refuses it with
  `ANSWER_NEEDED` when one is absent: how the cells are split, the first cost
  row, the column of the product and the cost by position, the column of the
  pack, the number in a pack, the supplier, the number of packs and the date
  or `null` for each, the pack, the supplier and the date of every row when
  there is no such column, what the cost is for (one pack, one single unit,
  or all the packs on the row, which needs the number of packs), whether VAT
  is in the figure, with its rate, and what a comma in a figure is when a
  cost or a number of packs holds one. Every figure on a sheet is read the
  one way. `lib/costSheet.ts` reads no heading. It works each line out from
  those answers, and the screen runs the same function to show the lines.
  The screen starts with no answer chosen for what the cost is for, VAT or
  the comma, and it takes the first two back when their column changes. The
  number in a pack comes from its own column, from the count the pack writes
  or, for a pack that names one keg or bottle, is one. A row that gives none
  is left out when the cost is for one single unit. The request also carries
  `shown`, the London day, line count and sum of the preview. The route stores
  nothing when its own reading differs. `key` names the attempt.
  `reserveRateLimit` holds it for ten minutes, so the same attempt writes
  once, and a fault before any line is stored gives the key back. A second
  reservation lets one sheet write at a time for a pub, so two sheets at one
  moment cannot both add a line (`IMPORT_BUSY`). When a configured shared
  reservation is unavailable, the import returns 503 before writing. The lines go through
  `addCostLines` into the same private cost lines (0332) as the costs route.
  A line from a sheet is new when the pub holds no line with its day, cost,
  quantity, product, pack and supplier. Only the six parts of a cost line
  leave the sheet.
- **Validation:** `lib/pubImport.ts` returns a row that does not read with
  its reason and never guesses one. When two columns could be one part of a
  line, that part goes in `missing` and no row is read until the operator
  names the column. A line then passes `cleanStockLine`, the stock form's own
  rule. A sheet holds at most 200,000 characters and 500 rows.
- **Rate limit (boundary):** `isLimited` per account: 20 a minute, for the
  previews an operator makes while correcting a column.
- **Auth stance:** the account comes from the session. `operatedPub` refuses
  everyone but the pub's verified operator with one 403, on the import and on
  the export.

### `app/api/business/tabs` - what each table and the bar has ordered

- **Route / methods:** `POST app/api/business/tabs` opens a tab for a place in
  the pub. `PATCH` adds a round, changes a quantity, removes a line, closes
  the tab or voids it.
- **What they write:** one pub's private tab rows (0345). A tab's label is
  free text of 24 characters for a place ("Table 4", "Bar"). The screen asks
  for a table or a place and nothing checks the words. The table has no
  column for a guest's name, phone, email or account. No row holds a payment
  or a card, and no route takes money. Each row records the operator account that opened it and names no
  other person. A pub reads a row only while that account is one of its
  verified operators (`lib/pubRows.server.ts`). The tabs an account opened
  leave with that account (ON DELETE CASCADE).
- **Stock:** a drink leaves the pub's stock when it goes on a tab (0347).
  `change_pub_tab_stock` is `change_pub_tab` and the stock moves of that
  change in one transaction, under the tab's row lock: a `sale` for each round
  that goes on, by the pub's recipes at that moment, and a returned sale (a
  `sale` above zero) of what its own round booked for each drink that comes
  off or is voided, newest round first. The put-back is read from the booked
  moves, never from a recipe. SERVING WINS: a tab change whose stock cannot
  be booked, or whose stock line stays locked for more than one second, is
  saved with no stock move, and a repeat changes nothing. A move names a
  product, the staff account that made the change and the tab by its id. It
  names no drinker and no payment. A close and a read book nothing. A sale is
  the pour alone, with no draught loss. Before 0347 a tab changes through
  `change_pub_tab` and books no stock.
- **Validation:** `lib/pubTabs.ts` owns the limits and the one transition.
  A label is 24 characters or fewer. A line is a drink, a quantity from 1 to
  999 and a unit price in whole pence, kept as it was when the line was added.
  A tab holds at most 60 lines. A pub keeps at most 80 tabs open:
  `open_pub_tab` (0345) counts and inserts under one lock for each pub. The
  server role cannot write the table. `change_pub_tab` (0345) is the one way a
  tab changes: it checks the tab is open at the revision the caller read. A
  caller with an old revision gets 409 `TAB_CHANGED` and the tab as it stands.
  `closed` and `void` are final. The table checks each line again
  (`pub_tab_lines_valid`): exactly a drink, a name, a whole quantity and a
  price in pence within the same limits, and no other key.
- **Idempotency:** every `POST` and `PATCH` carries `key`, a uuid the phone
  makes once for each attempt and sends again on every retry. A tab keeps the
  key that opened it and the keys of its latest 32 changes. A key the pub
  already took answers the tab as it stands and writes nothing, also when
  another phone changed the tab between the two sends. A request with no key
  answers 400 `INVALID_TAB_KEY`. Each stock move of a change carries the tab,
  the tab line and the key of the attempt, and a stock line books one move for
  a key, so an attempt that arrives twice books its stock once.
- **Rate limit (boundary):** `isLimited` per account: 120 changes a minute,
  because several staff can share one account on a busy night.
- **Auth stance:** the account comes from the session. `operatedPub` refuses
  everyone but the pub's verified operator with one 403. A tab id from another
  pub answers 404, like an id that names nothing.
- **The day book is a read:** `GET app/api/business/day` answers one trading
  day of the pub in totals, from the tabs, the stock record, the table
  requests and what the pub sent. It is read-only and is not counted. It
  writes no row, adds no table and names no person. `operatedPub` refuses
  everyone but the pub's verified operator, and `isLimited` allows 60 reads a
  minute for each account.

### `app/api/table-requests` - a crew asks a pub for a table

- **Route / method:** The POST checks below apply only when
  `POST app/api/table-requests/route.ts` accepts new requests.
  The [table request rules](rules/lib-shared-seams-stores-http-freshness-brand.md#a-table-request-is-a-message-to-a-pub-and-only-a-send-counts-as-sent)
  define the switch, disabled response, delivery outcomes, retry keys, retention and manual-contact fallback.
  The `GET ?venueId=` read lists that pub's emailed requests to a verified
  operator of that pub alone (401 signed out, 403 anybody else), without the
  requester's account id.
- **Route / method:** `PATCH app/api/table-requests/route.ts` records that
  operator's answer: accepted, declined, came or missed. `answer_table_request`
  (0326) refuses another pub, a stale screen and a visit before the day. The
  pub tells the guest itself, so an answer sends nothing. Metered at 30 a
  minute per account.
- **What it never writes:** a booking, a hold, a fee, a payment, a venue, a pin,
  a price or an order. A fee per seated group is a later decision under
  ADR 0011 and the 0219 table has no column for one. The answer never echoes a
  contact: neither the operator's address nor the person's own.
- **Validation:** `validateTableRequest` (`lib/tableRequests.ts`), shared with
  the form: a cleaned name, an integer party of 6 to 20, a real London day from
  today to 120 days ahead, an HH:MM time, a note of at most 300 characters,
  and a contact that parses as an email (`lib/emailAddress.ts`) or a telephone
  number (`parsePhoneNumber`). For today, the time must be later than the
  current minute in London (GMT or BST). The venue must be a curated pub in the index.
  The body is capped at 2 KB. The [table request schema rules](rules/supabase-migrations-and-rls.md)
  describe the database constraints and access.
- **Rate limit (boundary):** durable `isLimited` per profile + hashed IP
  (`table-request:${actor}:${ipHash}`) on every request, then four an hour and
  ten a day per account, both failing CLOSED, then twenty an hour per pub. The
  operator read is metered at 30 a minute per account.
- **Auth stance:** `resolveContributionIdentity` derives the requester from the
  session (sign_in_required and onboarding_required
  first, in the house envelope with their `status`); a body owner is ignored.
  The operator is found through `venueOperatorsStore().verifiedOperatorAccountIds`
  and their address is read from Supabase Auth on the service role
  (`lib/operatorAccountAddress.server.ts`), never from a body or a venue
  record. The 0219 table keys the requester to `auth.users` with ON DELETE
  CASCADE and has no browser grant. The requester's account export carries
  their own requests (the `tableRequests` lane), and nothing about the operator.

### `app/api/visit-reports` — structured Visit Reports (route 66)

- **Route / method:** `POST app/api/visit-reports/route.ts` (Wayfinder 3.4,
  `lane/visit-reports`). An individual account of one dated visit: observed
  busyness, noise, seating, bar wait, and an optional short note. The route also
  exports read-only `GET` paths for newest-first venue rows and exact visible
  counts by contributor. Neither read carries a score, average, or aggregate
  verdict, and neither is counted as a mutating verb.
- **Validation:** `validateVisitReport` (`lib/visitReports.ts`) requires the
  venue plus the handle derived from the authenticated account; body handles
  are ignored. Every structured field is coerced to a fixed allowlist (unknown
  → null, mirrored by the DB CHECK constraints in migrations 0046 and 0058);
  the note is cleaned, capped at 140 chars, and **slop-filtered at write time**
  (`lib/nightOutPlaceContract.mjs`); `visitedAt` resolves to a London day key (a bare
  `YYYY-MM-DD` is taken verbatim and must be a real calendar day; a full
  timestamp folds through the London "evening date", so pre-dawn hours belong to
  the night before), and a date later than today in London or older than
  `MAX_VISIT_AGE_DAYS` (90 calendar days, both ends inclusive) is rejected —
  the date is authority-bearing because the public
  lane sorts on it, so the window is enforced HERE and the composer's `min`/`max`
  only mirror it; at least ONE signal must survive or the body 400s
  (`INVALID_REPORT`) before the creation budget or store is touched.
  Address admission runs before bounded body decoding and validation.
- **Rate limit (boundary):** durable per-profile + hashed-IP `isLimited` with key
  `visit-report:${contributor.actor}:${ipHash}` (raw IP never keyed) —
  429 `{ code: "RATE_LIMITED", retryable: true }` on exceed. The public `report`
  action carries the same two-axis flood cap as Pint Drops (per-target + a
  per-actor budget of 1). This is the certification boundary (rate_limit class).
- **Moderation (boundary):** the `restore` / `hide` actions require the admin
  token (`isModerator` — moderator class). A public `report` records a
  per-actor-deduped flag but never changes visibility; this prevents an
  anonymous flag from becoming a one-tap eraser. Flagged, undecided rows surface
  in the admin moderation queue (`GET ?status=reported`), where a moderator can
  keep one visible or hide it without deleting its provenance. A hide is
  reversible from the same surface that made it: hidden rows keep their own
  moderator lane (`GET ?status=hidden`), carrying the identity a `restore` needs
  to put the account back on public reads.
- **Auth stance:** creation requires `resolveContributionIdentity`, which
  derives public attribution and the private actor from the authenticated
  account's immutable profile id. Missing or expired auth returns
  `sign_in_required`; incomplete profile setup returns `onboarding_required`.
  Creation pauses under the solo-operator social freeze; reporting and
  moderation stay open. Historic unlinked rows keep their stored attribution.
  One report per handle per venue per night: the store upserts on
  `(venue_id, handle, visited_at)`.
- **Rollback / kill:** durable rows live in `public.structured_visit_reports`
  (migrations 0046 + 0058, RLS on, anon/authenticated revoked, service_role only
  — a NEW table, distinct from the Pint Drop `visit_reports` table); `truncate` is
  a safe reset. A failed durable write answers 503
  `STORE_UNAVAILABLE` rather than a fake success. The public `report` action
  appends its actor only through the service-role RPC `append_visit_report_report_actor`
  (migration 0175). An RPC error, a missing RPC or a malformed result answers
  retryable 503 `STORE_UNAVAILABLE` and never writes to process-memory. The
  keyless in-memory store is unchanged. Disabling is consequence-free:
  delete/503 the route and the venue-sheet panel says it could not check rather
  than claiming no visits exist.
- **V1 moderation gap:** the queue is manual and reactive. It has no automated
  text classification, appeals, bulk actions, moderator assignment, or response
  target. The storage and public flag seam preserve all information needed to
  add those workflows later.

### `app/api/night-moments/[id]/alt-text` — author-confirmed alt text (route 67)

- **Route / method:** `PATCH app/api/night-moments/[id]/alt-text/route.ts`
  (Wayfinder 5.6, `lane/alt-text-authoring`). The author confirms (or clears) the
  alt-text description on their OWN photo Moment — the act that unblocks that
  photo for publication. A private authoring write, never itself a publication.
- **Validation:** body `altText` normalised by `cleanText(..., 200)` in
  `setMomentAltText` (`lib/nightMemoryStore.ts`); an over-long pre-normalisation
  payload 400s early. A non-empty description gains a fresh server-stamped
  `altTextConfirmedAt`; an empty one clears the stamp (and re-blocks the photo).
- **Auth stance (boundary):** `callerUserId` (account class). `setMomentAltText`
  additionally refuses unless the caller OWNS the Moment AND it carries media —
  a non-owner or a non-photo Moment answers 403. No account/memory identifiers
  are returned (mirrors the other Night surfaces).
- **Publication gate (belt & braces):** the description feeds the single publish
  choke — `proposeNightStoryPublication` / `confirmNightStoryPublication` refuse
  any selected photo Moment lacking author-confirmed alt text (naming it via
  `findPublishAltTextGap`), and `getPublishedRecapSource` never emits an
  UNCONFIRMED description as author text — composed AFTER the 5.5 redaction belt
  (departed contributors' media is dropped first; the alt-text belt then only
  touches surviving media). Private Memory saves never consult it.
- **Grandfathering:** already-published Stories are never retroactively
  unpublished; a pre-gate photo simply reports "no confirmed description" and its
  media still emits (the recap belt only nulls the unconfirmed text, not the
  photo). The gate applies to publishes going forward.
- **Rollback / kill:** durable in the additive `night_moments.alt_text` /
  `alt_text_confirmed_at` columns (migration 0047 — additive, idempotent, length
  CHECK ≤ 200; the OWNER applies with this release). Reads tolerate the columns'
  absence (report null); a Moment saved without a description never references
  them, so private capture keeps working pre-apply. Disabling is
  consequence-free: 503/remove the route and photos simply can't be described
  (and so can't be published) until it returns.

### `app/api/night-memories/[id]` and `app/api/night-moments/[id]` — taking a private night back (routes 68 and 69)

- **Route / method:** `DELETE app/api/night-memories/[id]/route.ts` removes a
  Memory with the Moments inside it; `DELETE app/api/night-moments/[id]/route.ts`
  removes one Moment. Added after the contribution battle test of 5 September
  2026 found no removal door anywhere under `app/api/night-*`, so a private
  Memory, a private Moment and their photos could only ever accumulate.
- **Validation:** the path id alone. There is no body, so there is nothing to
  normalise and nothing a caller can assert about what they own.
- **Auth stance (boundary):** `callerUserId` (account class), then ownership AT
  THE TABLE: `removeNightMemory` / `removeNightMoment`
  (`lib/nightMemoryStore.ts`) carry the owner id on the delete statement, so a
  row that is not the caller's is never matched. A Memory or Moment belonging to
  somebody else answers the same 404 an unknown id answers, so the door
  discloses nothing. Both routes spend the shared per-IP `isLimited` budget.
- **Refusals that protect another person's work:** a Memory a published Story
  stands on, and a Moment inside one, are refused 409 and keep the path they
  have (consent withdrawal takes the Moment out of the Story first). A Memory
  holding a contributor's Moment is refused 409 as well, because the row cascade
  would take their Moment with it.
- **Storage:** the store returns the object keys of the photos it removed and
  the route deletes the bytes through `removeNightMomentPhoto`, the same split
  the Moment POST uses when it uploads them. A storage failure is the storage
  seam's own and never turns a completed removal into a refusal.
- **Rollback / kill:** 503 or remove either route. Nothing else reads the two
  store functions, and no migration ships with them: the delete rides the
  existing `on delete cascade` from migration 0028.

## Internal cron routes (excluded from the mutating-verb inventory)

The Vercel cron freshness plane schedules routes under `app/api/cron/*`
(inventory: `vercel.json`; runbook: `docs/CRON_PLANE_RUNBOOK.md`). They
are **mutating by effect** (weather writes to the durable `weather_snapshots`
store; What's-On stamps `feed_freshness`) but are deliberately **NOT counted in
the mutating-route inventory** (see the count at the top of this document):

- **They are `GET` handlers.** Vercel Cron dispatches `GET` (its dispatcher also
  accepts `POST`); the inventory scans for public `POST/PUT/PATCH/DELETE`
  handlers (`MUTATION_EXPORT`), which these do not export. The structural count
  is therefore unchanged by them.
- **They are internal, `CRON_SECRET`-gated schedulers, not a public surface.**
  Authority is `Authorization: Bearer $CRON_SECRET` enforced twice — by Vercel's
  cron dispatcher and again inside each handler (`lib/cronAuth.ts`,
  constant-time compare; unset secret in production ⇒ `401`, refuses to run).
  This is the certification boundary for these routes (an internal-secret gate,
  analogous to the moderator token) even though they are not part of the
  public mutating-verb tally.
- **Failure posture is no-fake-success:** provider outage ⇒ `502` with nothing
  written; durable write failure ⇒ `503`; per-area contract failures are skipped
  and reported. See `docs/CRON_PLANE_RUNBOOK.md`.

If a cron route is ever converted to a `POST` (or a public mutating verb is added
under `app/api/cron/*`), it MUST be folded into the inventory count in the same
commit.

### `app/api/venue-operators/claim` — venue operator claim (route 68)

- **Route / method:** `POST app/api/venue-operators/claim/route.ts` (Wayfinder
  3.5, `lane/operator-rail`). A signed-in account claims to run a venue and
  records HOW it can be verified (an email on the venue domain, a phone behind the
  bar, a document). v1 only RECORDS the claim; the OWNER verifies it manually in
  the admin queue. The route also exports a read-only `GET` (the caller's OWN
  claim state, or the moderator review queue) which is NOT a mutating verb and is
  not counted.
- **Validation:** `validateOperatorClaim` (`lib/venueOperators.ts`) — `venueId`
  required (≤ 120 chars), `evidenceKind` ∈ {`email-domain`, `phone`, `document`},
  a cleaned/capped (≤ 500) non-empty `evidenceNote`. Malformed bodies 400
  (`INVALID_CLAIM`) before the account claim budget or store is touched.
  Address admission runs before bounded body decoding and validation.
  The DB CHECK constraints in migration 0048 mirror the allowlists.
- **Auth stance (ACCOUNT — the CREATE boundary):** `account_id` is the VERIFIED
  Supabase uid from the bearer JWT (`callerAuthIdentity`), never a body value; an
  anonymous caller is 401. The [`VenueOperatorStore.claim` contract](../lib/venueOperatorsStore.ts)
  owns claim uniqueness and re-claim behaviour.
- **Rate limit (boundary):** durable per-account + hashed-IP `isLimited` with key
  `venue-operator-claim:${accountId}:${hashIp(clientIp)}` (raw IP never keyed),
  budget 10 — an operator may run a few pubs. 429 `{ code: "RATE_LIMITED",
  retryable: true }` on exceed. This is the certification boundary (rate_limit
  class).
- **Moderation (boundary):** The queue and `verify`, `reject` and `revoke` share
  `claimReviewer`. The console uses its configured moderator credential.
  Business requests use the live Supabase bearer identity. Its UUID must match
  the server-only `BUSINESS_ADMIN_ACCOUNT_ID`. Missing or invalid settings grant
  no account access. The store checks the claim ID, evidence timestamp and
  prior state together. It excludes the reviewer's own claims from account
  approvals. The role grants no other moderation or operator rights.
- **Freeze stance:** deliberately NOT wired to the solo-operator SOCIAL freeze — a
  venue operator asking to be verified is venue-BUSINESS content, not a social
  post. The freeze seam is intentionally absent (documented exemption).
- **Rollback / kill:** durable rows live in `public.venue_operators` (migration
  0048, RLS on, anon/authenticated revoked, service_role only); `truncate` is a
  safe reset. A failed durable write answers 503
  `STORE_UNAVAILABLE`, never a fake success.

### `app/api/operator-proposals` — reviewed operator proposals (route 69)

- **Route / method:** `POST app/api/operator-proposals/route.ts` (Wayfinder 3.5,
  `lane/operator-rail`). A VERIFIED operator proposes an attributed, structured
  update (`correction` / `event` / `offer` / `response`) that routes through
  REVIEW. The route also exports a read-only `GET` (the moderator review queue by
  status) which is NOT a mutating verb and is not counted.
- **Validation:** `validateOperatorProposal` (`lib/operatorProposals.ts`) —
  `venueId` + `type` required; the flat structured payload (title/body/field/
  startsAt) is cleaned/capped and must carry the type's required fields
  (correction → field+body, event → title+startsAt, offer → title+body, response
  → body) or 400 `INVALID_PROPOSAL`.
- **Auth stance (ACCOUNT + CAPABILITY — the CREATE boundary):** `account_id` is
  the VERIFIED uid (`callerAuthIdentity`; anonymous → 401), AND the caller must
  ALREADY be a VERIFIED operator of the venue
  (`venueOperatorsStore().isVerifiedOperator`) or the proposal is 403
  `NOT_VERIFIED_OPERATOR`. The verification check fails CLOSED on a storage wobble
  (returns false), so no proposal slips through unverified.
- **Rate limit (boundary):** durable per-account + hashed-IP `isLimited` with key
  `operator-proposal:${accountId}:${hashIp(clientIp)}`, budget 20 — 429
  `{ retryable: true }` on exceed. This is the rate_limit-class boundary; the
  route also carries the moderator class (accept/decline).
- **Moderation:** `accept` and `decline` require the admin token (`isModerator`).
  `operatorProposalsStore().decide` accepts only a `pending` proposal.
  It declines a `pending` or `accepted` proposal, so a moderator can undo acceptance.
  Other transitions return 409 `CONFLICT` without changing the proposal or its fact.
  A missing proposal returns 404 `NOT_FOUND`.
- **A pub's own dated deal shows at once:** a deal with `onDate`
  is accepted in the create request, by the same `decide` a moderator calls,
  with the note `pub:published` (`publishesAtOnce` in `lib/operatorProposals.ts`;
  ADR 0011, 27 December 2026 amendment). It publishes one operator fact and
  nothing else: no price row, no pin, no ranking. A price, a correction, a
  response, an event, a table or room opening and a deal with no day still wait for review. If the
  publication fails, the proposal stays `pending`. The pending queue also lists
  each such deal that is on now or to come, and a moderator's decline takes it
  down. The pub takes it down itself through `DELETE app/api/business/nights`.
- **Approved price:** a decision on a drink price also saves or hides the pub's
  own row in the community price store (`lib/savePubPint.server.ts`). That write
  follows the decision and is not in its transaction. If it fails, the route
  returns a retryable 503, and the same decision sent again finishes it with 200.
- **Atomic publication:** the durable store calls `decide_operator_proposal`
  (migration 0235). The function locks the proposal row and checks its status.
  It publishes one operator fact on acceptance, or withdraws the fact on decline,
  and stamps the decision in the same transaction.
  A failed publication, withdrawal or status write rolls back the transaction.
  Concurrent decisions cannot withdraw a winning acceptance as compensation.
  The memory backend performs the decision without yielding between the guard and writes.
  Regression coverage is in `__tests__/operatorProposalsRoute.test.ts` and
  `__tests__/operatorFactsMigrationEffective.test.ts`.
- **Trusted evidence:** the acceptance route converts the accepted payload through
  `factClaims.acceptedProposalFactSource` into authority `operator` (rank 0).
  This is attributed evidence. A disagreement with observed data appears as a conflict.
  The proposal module and store cannot import trusted venue-data modules
  (an ESLint rule in `lib/operatorFactsLint.mjs`). The store can import operator-fact storage.
  [The operator-fact display rule](rules/lib-venues-areas-listings-and-nights.md)
  owns placement and ranking constraints.
- **Freeze stance:** NOT under the SOCIAL freeze (venue-business content), same
  exemption as route 68.
- **Storage and rollback:** proposals live in `public.operator_proposals` (0048).
  Published facts live in `public.operator_facts` (0217).
  [The permission matrix](security/PERMISSION_MATRIX.md) owns browser and service-role access.
  A keyless process uses memory. With Supabase configured, a failed creation or
  moderator decision returns retryable 503 `STORE_UNAVAILABLE`. If the automatic decision fails after creation, the route returns 201 with the pending proposal.
  The 0235 rollback removes only the function and preserves proposals and facts.
  Moderation then remains unavailable until the function returns or compatible code is deployed.
  The 0217 rollback drops the fact table and preserves proposal review statuses.

### `app/api/price-submit` - community price and venue-signal submissions (route 70)

- **Route / method:** `POST app/api/price-submit/route.ts` (`fm/price-submission`).
  A drinker standing in the pub logs tonight's price for one drink category; it
  shows on the venue sheet at once, and the pin/card restamp only after the
  trust gate (second independent submitter - policy in
  `lib/communityPrice.ts`). It is where a figure first enters the map from the
  community. The anonymous `POST /api/price-confirm` that used to sit beside it,
  counting vouches for an already-displayed figure, was RETIRED by contribution
  battle test L03: an IP-keyed tally cannot say how many people stood behind a
  price. It is no longer the only door: a Round's itemised
  drink lines (`POST /api/rounds/[code] { action: "recordSpend" }`) reach
  `submitCommunityPrice` only when the writer passes the same authenticated
  account and public-handle boundary. The [bill rule](rules/lib-images-uploads-and-photo-walls.md#a-new-price-comes-with-the-bill-and-the-pint-photo-is-the-fun-one)
  governs evidence for both price writers. Anonymous lines remain in the private
  Round diary. Direct and Round price
  writes use the account's stable profile actor. The same POST also carries the
  community VENUE SIGNAL shape (`{ kind: "venue-signal", venueId, signalKey,
  signalValue }` → 201 `{ ok, signal }`): a categorical observation of
  character, step-free entrance, step-free toilets, door policy or whether people are eating
  (`lib/communityVenueSignals.ts`). It is a second shape, not a second route -
  deliberately, so it inherits this route's identity, limiter and moderation
  boundaries rather than growing a parallel set. The route also exports
  read-only `GET` branches - the freshest community prices AND venue signals
  for a venue (`?venueId=` answers `{ prices, signals }`, with `degraded: true`
  when either read could not be trusted, so "could not check" never reads as
  "none"), the cross-venue no-alcohol lens index (`?lens=no-alcohol`), and
  `?scope=provisional-base`, which answers which of up to
  `MAX_BASE_VENUE_IDS_PER_REQUEST` on-screen `venue-uk-*` pins carry a fresh
  uncorroborated pint report. The answer comes from the beer index that
  `?drinkCategory=beer` serves, held for 60 seconds, so neither branch reads the
  store or the rate limiter per request. A moderator hide can take 60 seconds to
  clear a mark on another instance. Every id on that branch is validated as a stable
  salted base id server-side and the answer carries ids only, never a figure,
  so viewport visibility cannot reach the price merge. None of the three is a
  mutating verb and none is counted.
- **Validation:** `parsePriceSubmitPostBody` (`lib/priceSubmitPostBody.server.ts`)
  accepts a JSON object or multipart form data. Malformed JSON, `null`, arrays,
  and scalars return `400 MALFORMED_REQUEST` before action dispatch or identity resolution.
  Field validation uses `validateCommunityPrice` (`lib/communityPrice.ts`), the SAME
  browser-safe validator the submit UI runs, so client and server can never
  drift - `venueId` cleaned/capped at 64 chars, `drinkCategory` restricted to the
  closed `DRINK_CATEGORIES` union, and `priceGbp` held to the plausible envelope
  £1 - £30. Out-of-envelope or malformed input 400s with reader-facing copy before
  the limiter or store is touched; the store re-checks the penny envelope and
  migration 0054 adds the same CHECK, so three layers agree. The `venueId` must
  also exist in the slim venue index (`getVenueIndex`), or - for a `venue-uk-*`
  id - in the UK base id index (`lib/ukBaseIndex.ts`); an unknown id 400s
  without storing anything, and when the index itself is unavailable (its
  documented degraded mode is an empty map) the route answers 503 (retryable),
  never a 400 and never a stored row. The venue-signal shape runs the same venue
  resolution (pub kinds and `venue-uk-*` ids only, same 400/503 split) behind
  `validateCommunityVenueSignal`, whose `signalKey`/`signalValue` pairs are a
  CLOSED vocabulary the browser and the server share and migration 0060 repeats
  as a CHECK, so an off-vocabulary answer cannot be stored by any door.
- **Auth stance:** price and venue-signal writes require a verified account,
  account-owned public handle, and completed private profile. Both public
  attribution and the private `profile:<profile-id>` actor are derived on the
  server. Body-supplied handles, actors, `submittedAt`, and `source` are
  ignored. This stable profile actor is the de-duplication and corroboration
  key and never leaves the store. The reader-report branch stays public and
  uses its separate abuse-controlled actor because reporting an existing row
  is not a contribution.
- **Rate limit (boundary):** two durable `isLimited` tiers on the POST. An
  account-wide cap keyed `price-submit-actor:profile:<profile-id>` (30/hour)
  stops one account spraying observations across the whole map by rotating
  `venueId`; then `price-submit:profile:<profile-id>:${venueId}` stops the same
  account churning one pub's figure. Exceed either → 429. Both tiers are one
  helper (`communityWriteIsLimited`) and a venue-signal write charges the SAME
  two keys, so signals cannot buy extra budget or spray one pub. An authorised
  Round's drink lines use the same account-actor key namespace and cap, charged
  one unit per line before a saved pending line becomes ready for promotion
  (`lib/roundPriceBudget.ts` owns that budget and its degraded allowance, which
  answers 503 with `Retry-After` rather than 429, because a spent degraded
  allowance is our limiter being unreachable, not the drinker's doing). The
  `?scope=provisional-base` READ carries its own durable tier keyed
  `provisional-base:${actor ?? "anon"}` (120 groups per minute, refused with
  `Retry-After`): unlike the other two GET branches it pages the durable store
  per request, so a scripted sweep of the country is budgeted while a session
  of panning - which asks only for ids it has not already read - sits well
  inside it.
- **Provenance (the honesty boundary):** the route only ever APPENDS to
  `community_prices`. It touches NOTHING in the versioned venue dataset, the
  scraped price CSV, or `visit_reports` - a submission cannot overwrite a scraped
  or sourced price. The venue sheet keeps community prices separate from the
  price on record. The [price copy rule](VOICE.md#the-mission-said-plainly)
  owns attribution display. A venue
  signal is held to the same line: it is an OBSERVATION, never a venue fact, so
  it never edits the dataset's amenity, access or character fields and the sheet
  words it as drinkers' reports (`lib/communityVenueSignals.ts` owns that copy
  and the `unknown` | `reported` | `established` trust states a surface may read).
  The only row a signal write can touch is this account's own earlier answer to
  the same question, which it replaces.
- **Rollback / kill:** durable rows live in `public.community_prices` (migration
  0054, with optional contributor attribution and retained quality stamps added
  by migration 0059; RLS on, no anon/authenticated policy, service_role only).
  `truncate` is a safe reset and cannot damage dataset prices. Migration 0060
  widens that one table to hold venue signals too - nullable
  `drink_category`/`price_pennies` plus `signal_key`/`signal_value`, a CHECK that
  a row is exactly one shape, and a unique `(venue_id, signal_key, actor)` so
  one actor answers each question once. Its revoked
  `public.community_contributor_counts` view remains an internal actor-key
  roll-up and does not feed the public contributor record. Dropping the two
  signal columns reverts that surface without touching a price. Keyless dev
  uses process-memory. A failed durable write answers 503, never a fake success.

<a id="timed-deal-api"></a>

### `app/api/deal-prices` - timed deal submissions and reports

- **Read:** `GET` requires a venue ID and returns public deal fields only. It allows 120 requests per derived reader per minute. There is no cross-venue index. Store failures return retryable 503, without an empty deals array. [Timed-deal rules](rules/lib-prices-trust-and-drinks.md#timed-deal-prices) own timing, aliases and price authority.
- **Submission:** `POST` uses `resolveContributionIdentity` for account and handle checks. It validates the deal and rejects a past end date. `resolveWritableVenueId` admits only a known writable pub. The account-derived contribution actor receives 30 submissions per hour. The store derives a private venue-specific owner key from the verified account ID. Request fields cannot set ownership or moderation state.
- **Reporting:** `POST { action: "report", id }` uses a reader actor derived from the request IP and allows 30 reports per hour. The actor contains no raw IP address. Sign-in is not required for this action. Reports are deduplicated per deal and actor until review. Reporting never auto-hides a deal.
- **Storage:** Migration `0254` adds `deal_prices`, `deal_price_reports` and their report and moderation functions. Browser roles have no table grants or function execution rights. The service-role path handles reads and writes. Missing storage fails rather than selecting memory in production.
- **Export:** `lib/accountExport.ts` owns the `deals` lane. `listForAccount` verifies ownership using the stored venue ID and the requesting account ID. It exposes no private actor key.

### `app/api/vibes/nights` - hosted events

- **Route and method** `POST app/api/vibes/nights/route.ts`
- **Boundary** The route rejects cross-site requests and requires JSON. It allows 120 requests per minute per hashed IP in separate event and unsubscribe buckets. In account mode a limiter outage refuses the request. The body limit is 16 KiB for account events except photo uploads, which allow 3 MB.
- **Authority** The server resolves the account. Public calendar reads can omit it. Private invitations, attendance, host tools, staff scans and subscriber actions check the permitted actor and event. A recipient can unsubscribe with their link while hosting is disabled. Local development and keyless tests can use temporary guest sessions.
- **Evidence** `accountOutingsMigrationEffective.test.ts`, `hostedOutings.test.ts`, `organiserAudience.test.ts` and `helpers/accountOutingPermissionCases.ts` cover the permissions and state changes.

### `app/api/vibes/offers` - local timed deals

The public GET requires one known area, destination or city and a UK date in the next seven days. It returns up to 100 recent visible reports with matching hours and public venue details. It accepts no device coordinates. The response excludes owner, actor, moderation and report identifiers. It uses no-store and allows 60 reads per minute per derived reader. This route has no write method.

### `app/api/admin/deal-prices` - timed deal moderation

- **Authority:** Both `GET` and `POST` require `isModerator` and allow 60 requests per hashed IP per minute. The queue includes hidden deals and reports newer than their last review.
- **Actions:** `hide`, `restore` and `keep` require a deal ID and the reviewed revision. A changed revision returns 409 and requires another review. A decision advances the revision and review timestamp. A later report can reopen review.
- **Evidence:** `__tests__/dealPriceRoute.test.ts` covers report and moderation requests. `__tests__/permissionMatrixEffective.test.ts` covers browser denial, report deduplication and revision matching on PostgreSQL.

### `app/api/admin/community-prices` - community observation moderation (route 71)

- **Route / method:** `POST app/api/admin/community-prices/route.ts`
  (`fm/trust-quickfixes`), actions `hide` and `restore` on ONE community
  observation. The receiving side of route 70: until this existed, a wrong or
  malicious community price had no moderator removal path, and the only
  remediation was hand-written SQL. The route also exports a
  read-only `GET` (the reported/hidden review queue) which is NOT a mutating verb
  and is not counted. ONE queue, TWO shapes: each queue row says which it is
  (`kind`), so a wrong character or step-free claim is removed here rather than
  through a second console or a second API.
- **Auth stance:** moderator-gated by `isModerator` (`lib/adminAuth.ts`) on BOTH
  verbs - the `x-admin-token` header or the httpOnly admin session cookie, never
  a query-string token; with `ADMIN_TOKEN` unset the gate opens only in dev/test,
  so a preview deploy is never wide open. Same gate as the Pint Drop and comment
  queues.
- **Validation:** `action` restricted to `hide` | `restore` (anything else 400s,
  and there is deliberately no `delete`), `id` required (400 when missing, 404
  when unknown), and the free-text `note` is control-char-stripped and capped at
  280 chars in the store.
- **Reader-side flag (no new route):** readers complain through the existing
  `POST /api/price-submit { action: "report", id }` - the id of EITHER shape,
  carried on the venue read - which is durably
  one-report-per-actor (`community_price_reports`' unique pair) plus two
  `isLimited` tiers. Reporting NEVER auto-hides - unlike Pint Drops, whose
  threshold auto-hide is safe because a drop is one person's post; a community
  price is the figure the map is made of, and an anonymous threshold here would
  be a one-tap eraser for any price a griefer disliked.
- **Hide, never delete (the honesty boundary):** `hide` stamps `hidden_at`; the
  observation, its answer, its date and its report metadata all survive, so a
  wrong call is one `restore` away and the audit trail is intact. Each shape is
  filtered in ONE place in `lib/communityPriceStore.ts` (`freshestPerCategory`
  for prices, `freshestVenueSignals` for venue signals), so a hidden price leaves
  the venue sheet, the corroboration count, and the map candidate together, and a
  hidden signal leaves the sheet, the corroboration count and the established
  answer together - there is no second place that can remember either.
- **Rollback / kill:** the columns and the report ledger live in migration 0055
  (`community_prices.hidden_at` et al. + `public.community_price_reports`, RLS
  on, no anon/authenticated policy, service_role only), and cover venue signals
  unchanged because 0060 keeps them in the same table. Clearing `hidden_at`
  restores everything. An unavailable durable read answers an empty queue marked
  `degraded`, rather than 500.

### `app/api/weather-recommendations` - authored weather Recommendations (route 72)

- **Route / method:** `POST app/api/weather-recommendations/route.ts`
  (`fm/weather-recommendations`) creates or updates one Pubmaxxer's opinion for
  one venue and condition. The same POST accepts moderator-only `hide` and
  `restore` actions for one row. Its `GET ?venueId=...` is read-only and is not
  counted.
- **Validation:** `validateWeatherRecommendation`
  (`lib/weatherRecommendations.ts`) is shared by client and server. It requires
  a canonical venue, normalized Pubmaxx handle, 8 to 160 character plain
  reason, and exactly one closed condition from `warm`, `clear`, `raining`,
  `cold`, or `windy`. The database repeats those bounds. Unknown venues and
  off-vocabulary conditions are rejected before persistence.
- **Identity and attribution:** creation requires
  `resolveContributionIdentity`, which derives the public handle and a
  profile-based actor (`profile:${profile.id}`) from the authenticated account's
  immutable profile id. Body handles are ignored. Missing or expired auth
  returns `sign_in_required`; incomplete profile setup returns
  `onboarding_required`. Historic unlinked rows keep their stored attribution.
  The handle is public authorship; the actor never leaves the store and is never
  accepted from the body.
- **Rate limit (boundary):** an actor-wide durable `isLimited` budget keyed by
  the profile-based actor allows 30 writes per hour across venues. A second
  per-actor, per-venue budget allows five per hour. One natural row per
  `(venue, condition, contributor_handle)` means edits under the same handle
  replace the author's earlier reason rather than increasing their contribution
  count.
- **Moderation (boundary):** `hide` and `restore` require `isModerator`; a
  reader cannot hide a Recommendation. Hiding is reversible, keeps authorship
  and moderation provenance, removes the row from venue reads and contributor
  counts together, and never deletes it.
- **Weather and read honesty:** the GET uses only the existing store-first
  Open-Meteo snapshot and nearest Night Area. Known current conditions filter
  human-authored rows. Missing, future, or expired weather returns
  `weatherStatus: "unavailable"` and surfaces authored rows unconditionally, so
  "we could not check" never becomes "nobody recommended this". Weather never
  authors, verifies, scores, or ranks a Recommendation.
- **Payload and contributor-record seam:** venue reads start from at most 20 newest
  rows and enforce an 8 KiB serialized response ceiling, reporting `truncated`
  if the runtime ceiling removes any. `countForContributor` derives the visible
  count for profile surfaces, while the public contributor record combines
  visible Recommendations with its other identity-backed lanes. Neither count
  nor any aggregate score or venue rank appears in this venue API response or
  the venue UI.
- **Rollback / kill:** durable rows live in
  `public.weather_recommendations` (migration 0058, with moderation fields and
  the contributor-record aggregate added by 0059; RLS on, anon/authenticated
  revoked, service-role only). A failed durable write answers 503. Reads carry `degraded`
  when durable storage cannot answer. Truncating this table removes authored
  Recommendations and their contributor counts, but cannot change weather,
  reviews, prices, Night Signals, or venue data.

### Contributor identity onboarding

- **Routes / methods:** `POST` on `app/api/identity/onboarding/route.ts`
  claims an account-owned handle. `PATCH` saves private account details.
  `PATCH` also saves an optional private date of birth that the owner can set,
  change or clear. No route reads it for access. Its sibling GET is read-only.
- **Authority:** every method derives the account from a verified Supabase JWT
  through `callerUserId`. Missing authority returns 401 before any read or
  write. Handle ownership is enforced transactionally by
  `claim_pubmaxx_handle`; reserved handles are rejected by shared code policy.
- **Privacy:** private identity fields stay in the private account table and
  are not returned by public profile routes. The [privacy notice](../app/privacy/page.tsx)
  owns retention and use of these fields.
- **Save policy:** the
  [identity policy](rules/lib-identity-accounts-and-sessions.md#everybody-who-joins-is-taken-to-be-an-adult-on-one-recorded-tap)
  owns how a details save creates or updates the row.

### `app/api/invite/[token]/rsvp`, `app/api/plans/[id]/invite-rsvp`, and `app/api/plans/[id]/invite-rotate` - Plan public invite RSVP and link rotation (route 89)

- **Route / method:** `POST` on `app/api/invite/[token]/rsvp/route.ts`,
  host-only `DELETE` on `app/api/plans/[id]/invite-rsvp/route.ts`, and host-only `POST`
  on `app/api/plans/[id]/invite-rotate/route.ts`. Public guest writes stay on
  the invite bearer URL; host removal and rotation live under
  `/api/plans/[id]/…` so the path-scoped HttpOnly member cookie can authorize
  after a hard `/invite/[token]` open.
- **Identity is a signed-in account with a handle:** both RSVP POSTs call
  `inviteRsvpAccount` (`lib/planInviteRsvpAccount.server.ts`). No verified
  bearer is 401 `UNAUTHENTICATED`, an account with no claimed handle is 403
  `HANDLE_REQUIRED`, and a sign-in check or handle read that cannot answer is a
  retryable 503. The row is keyed by `hashActor("account:" + userId)` and
  named by the account's handle. A body display name or device id is ignored.
  A unique `(plan_id, submitter_hash)` row means one account holds one reply
  per Plan on every device. Rows written by device guests before this rule
  stay readable and are not linked to an account. The member-bound POST
  carries the account bearer in Authorization, so it reads the member
  capability from the cookie or the body only.
- **Token boundary:** public invite writes resolve the token through
  `resolveClassicInvitePlan` (`lib/planInviteResolve.ts`), which requires the
  classic-plan `planStateResult` gate. Crew-bound plans return 404 for these
  writes. The public write route does not accept a plan id from the client.
- **Closed nights:** both RSVP `POST`s, `POST` on `/api/plans/[id]/join`, and the pub vote
  `POST` on `/api/invite/[token]/vote` return 409 `PLAN_CLOSED` when the night has ended or its scheduled end has passed
  (`isNightOver`, `lib/planStopsAhead.ts`). An unconfirmed pub vote or an open time vote keeps the night open
  (`nightTakesNoReplies`, `lib/planNightOver.server.ts`).
- **Text hygiene (boundary):** an RSVP shows the account's normalized handle.
  No typed name reaches the row.
- **Rate limit (boundary):** `isLimited` (`lib/pintDrops.ts`) allows 8 RSVP
  writes per account hash and 32 per invite-token hash per 60 seconds.
- **Freeze gate:** mutating invite routes call `socialFreezeResponse`
  (`lib/opsFreeze.ts`) first, the same ops-freeze posture as every other social write.
- **Host-only removal:** RSVP `DELETE` on `/api/plans/[id]/invite-rsvp`
  requires a valid plan-member session resolved through
  `planMemberCapability`/`planMemberIdentity` and rejects a guest member with
  403. Only the host may remove another guest's RSVP.
- **Host-only link rotation:** `POST` on `/api/plans/[id]/invite-rotate`
  requires the same `planMemberCapability`/`planMemberIdentity` host check and
  rejects a guest or missing capability with 403. A successful rotation mints
  a fresh `invite_token` (`rotateInviteToken`, `lib/planStore.ts`) and
  overwrites the plan's stored token, so the old `/invite/[token]` link 404s
  on its very next use through `resolveClassicInvitePlan`.
- **Guest-list cap:** the invite page lists every reply. `RSVP_PLAN_CEILING`
  (200, `lib/planInvite.ts`) is a hard write-side limit enforced in both `PlanInviteRsvpStore`
  implementations: a brand-new guest is refused with `RsvpCapExceededError`,
  surfaced as a 409, once a plan already holds that many RSVP rows; an
  existing guest may still change Going/Maybe at the ceiling.
- **Rollback / kill:** durable rows live in `plan_invite_rsvps` (migration 0081).
  `plan_invite_reactions` from the same migration has no reader or writer
  since invite reactions were removed; closing a Plan still clears it. RLS denies
  `anon`/`authenticated` outright; every access is service-role only, the same
  posture as the Social interaction tables. A failed durable write is refused. Truncating
  these tables removes only RSVPs and reactions, never the Plan itself.

### `app/api/auth/change-password/verify` - caller-owned password proof

- **What it writes:** nothing. The route uses the caller's verified Supabase
  email to run `signInWithEmailPassword` and discards the temporary grant.
  Password replacement stays in the signed-in browser through GoTrue's
  owner-bound `updateUser` call.
- **Boundaries:** same-origin only, verified bearer required, and eight
  attempts per hashed IP per 15 minutes with fail-closed durable limiting.
  A current password GoTrue itself refuses (`invalid_credentials`) answers
  401 `CURRENT_PASSWORD_WRONG`, so the signed-in owner is told which field is
  wrong. A missing or short password, no session, a ban and any upstream
  failure share one generic 401 `INVALID_CREDENTIALS` response.
- **Rollback / kill:** remove the route and make the password form use the
  create flow only. Existing password creation remains signed-in and
  owner-bound.

### `app/api/auth/password-recovery` - recovery email request

The [password recovery contract](rules/app-auth-and-account-routes.md#password-recovery) owns this route's authority and abuse boundaries.
`__tests__/passwordRecoveryRoute.test.ts` covers its request refusals and account-independent responses.

### `app/api/auth/session` - durable sign-in resume cookie

- **What it writes:** an HttpOnly, SameSite=Lax, 399-day first-party cookie
  holding the caller's Supabase refresh token and verified account email
  (`lib/authSessionResume.ts`). No database row is written; the cookie is the
  only state. The page writes one more cookie at sign-out, `pubmax_signed_out=1`
  (`lib/signOutMark.ts`). It can only make this route refuse the sign-in
  cookies. The DELETE answer removes it, and so does the page after a save.
- **Boundaries:** every mutating action consults `isLimited` per hashed IP
  (`persist`/`clear` 60/hour, `redeem` 60/hour, `resume` 6 per 15 minutes -
  `resume` sends a magic-link email, so it mirrors the manual form's budget).
  Mutating methods refuse plainly cross-site callers via `Sec-Fetch-Site` /
  `Origin` on top of SameSite=Lax. `persist` requires a bearer token that
  passes `verifyCallerAuth` whenever verification is available and refuses a
  token that fails it; `redeem` exchanges the cookie's refresh token at
  Supabase Auth server-side, so a forged cookie yields nothing. `resume` only
  accepts a same-origin `/auth/callback` redirect target.
- **Rollback / kill:** delete the route; cookies die at Max-Age. Sessions fall
  back to localStorage-only persistence (the pre-cookie behaviour).

## Certification command

```bash
npx vitest run __tests__/rateLimit.test.ts
```

## Production evidence — 17 July 2026

- The production `check_rate_limit` RPC returned `false`, `false`, then `true` for
  three sequential hits against a limit of two. The disposable certification row
  was removed immediately afterward.
- Both Vercel production projects, `chengdu` and `pubmax`, contain the required
  `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `RATE_LIMIT_SALT`, and `ADMIN_TOKEN`
  variable definitions. Values are sensitive and are never printed or committed.
- Route and limiter tests prove the fail-closed option returns the documented 429
  path before a Plan or paid-provider request proceeds.

### `app/api/venue-photos` - pub photo walls (route 73)

- **Route / method:** `POST app/api/venue-photos/route.ts`
  (`fm/feature-pub-photo-walls`) adds one community photo to a venue's wall from
  a multipart body carrying the photo and its details. The same POST accepts a
  public `report` action, the author's own `delete` on an approved row, and
  moderator-only `hide` and `restore` actions for one row. Its `GET ?venueId=...`
  wall page and the moderator `?status=` lanes are
  read-only and are not counted. The public serve route
  `GET app/api/venue-photo/[venueId]/[photoId]/route.ts` is read-only too.
- **Validation:** `validateVenuePhotoSubmission` (`lib/venuePhotos.ts`) requires
  a venue id narrow enough to be a storage key segment, takes an optional tag
  from the one closed drink taxonomy (`lib/drinks.ts`, repeated by the database
  CHECK in migration 0098) and an optional caption cleaned and capped at 140
  characters. An off-taxonomy tag is rejected rather than quietly dropped,
  because a silently untagged photo reads to its author as one that took.
  The route resolves the venue through `resolveWritableVenueId` before counting
  or staging. The resolver canonicalises aliases and refuses identities with
  current closure evidence.
- **Identity and attribution:** creation requires `resolveContributionIdentity`,
  which derives the public handle and a profile-based actor
  (`profile:${profile.id}`) from the authenticated account's immutable profile
  id. Posting asks no age question. Body handles are ignored. The stored row
  carries the stable actor, so a public handle rename never strands a photo; the
  public wall projects the handle, avatar and founding number through the ONE
  shared projection (`publicProfileFromRecord`), never a second field list.
- **Rate limit (boundary):** every upload costs one paid safety scan, so the
  per-account durable `isLimited` budget is `failClosed` - a limiter that cannot
  be reached refuses rather than handing the provider bill to whoever asks. The
  budget and the per-account-per-venue cap are both counted BEFORE any bytes are
  prepared, staged or scanned. Reporting carries its own per-target and
  per-actor budgets, with the reporter actor derived from the request origin.
- **Cap (boundary):** 100 photos per account per venue, counted in
  `venuePhotoStore().countForAuthorAtVenue` against that account's own live rows
  for that venue. A moderator hide gives the slot back, because a removal is not
  a spent slot. The composer hides its button at the cap as a courtesy; the
  route is the fence.
- **Media path:** `prepareUploadedImage` in `lib/uploadedImage.server.ts`
  prepares the photo inside the wall's portrait box. The
  [photo orientation and metadata policy](rules/lib-images-uploads-and-photo-walls.md#photo-orientation-and-metadata)
  owns orientation preservation and metadata removal.
  Bytes are staged privately and signed for a short window.
  Publication follows the [photo policy](rules/lib-images-uploads-and-photo-walls.md#social-image-checks).
  Failed inserts after promotion follow the shared
  [storage cleanup rule](rules/lib-images-uploads-and-photo-walls.md#storage-takes-a-blob-and-a-write-proves-itself).
- **Moderation (boundary):** `report` records a per-actor-deduped flag for the
  human queue and never hides; `hide` and `restore` require `isModerator`.
  Hiding is reversible, keeps the row, its bytes and its report provenance, and
  removes the photo from the wall, the pages and the author's cap count
  together. A flag after a keep re-opens a still-visible row. With a durable
  store configured, `report` appends its actor only through the service-role
  RPC `append_venue_photo_report_actor` (migration 0175). An RPC error, a
  missing RPC or a malformed result answers retryable 503 `STORE_UNAVAILABLE`
  and never writes to process-memory. The keyless in-memory store is unchanged.
- **Crosspost honesty:** "Also share to your feed" is a request, never a
  guarantee. The feed write uses the existing Social post flow through
  `requireVerifiedSocialActor` and retains Social's account, audience, block
  checks. The reply carries a three-state
  `crosspost` answer (`off`, `posted`, `unavailable`); a feed failure is
  reported and never fails the wall, because the photo is already approved and
  stored by then.
- **Drink Wall honesty:** an approved pub-wall row also appears on the city
  Drink Wall (`listDrinkWall`). The author's `delete` removes the row and its
  bytes everywhere that row was shown, including `/wall` and any linked pub
  wall; a failed Storage remove after the row delete still answers 200 and logs
  orphaned keys for operator cleanup.
- **Read honesty:** a wall page carries the store's own `status`. A failed
  author-profile or withdrawal lookup makes the page `degraded` and withholds
  that author's photos. Confirmed withdrawal can leave a `ready` page empty.
  Author filtering follows pagination, so an empty page with `nextCursor`
  does not establish that the wall is empty. A tile whose author has
  been tombstoned is dropped from the page and its serve route answers 404; the
  tombstone trigger in migration 0098 deletes both the rows and their Storage
  objects when an account leaves.

### `app/api/drink-wall` - the city Drink Wall (route 95)

- **Route / method:** `POST app/api/drink-wall/route.ts`
  (`fm/pubmax-drink-wall`) adds one photo to the city-wide Drink Wall from a
  multipart body carrying the photo and its details: a pint, a pub front or a
  London view, with or without a linked pub. Its `GET` wall page (`?category=`,
  `?scope=all|near`, `?cursor=`) is read-only and is not counted, and so is the
  serve route `GET app/api/drink-wall-photo/[photoId]/route.ts`. Reports and the
  author's own delete go through `POST app/api/venue-photos`, which takes any
  `venue_photos` row by id, city rows included.
- **Validation:** `validateDrinkWallSubmission` (`lib/drinkWall.ts`) requires a
  wall category from the closed set (`pint`, `pub`, `london`), takes an optional
  venue id narrow enough to be a storage key segment, an optional place label
  and caption, each cleaned and capped, and an optional drink tag from the one
  closed drink taxonomy. Migration 0158 repeats the category and key rules as
  database CHECKs.
  A linked venue follows the pub wall's venue-resolution rule above. An unlinked
  city photo needs no venue lookup.
- **Identity and attribution:** the same as the pub walls:
  `resolveContributionIdentity` derives the handle and the profile-based actor
  from the authenticated account before any bytes are read. Posting asks no age
  question. Body handles are ignored.
- **Rate limit (boundary):** the pub walls' own per-account durable budget
  (`venue-photo:${actor}`), `failClosed`, so the two walls share one limit.
  It is counted before any bytes are prepared or staged.
  The GET listing also takes address admission before querying the wall store.
- **Cap (boundary):** a city photo (no pub) counts against 100 city photos per
  account (`countCityPhotosForAuthor`); a pub-linked photo counts against that
  pub's own 100 (`countForAuthorAtVenue`). Both are counted before staging.
- **Media path:** the pub walls' journey: bytes are prepared, staged privately
  under `drink-wall/` or the venue's prefix and signed for a short window.
  Publication follows the [photo policy](rules/lib-images-uploads-and-photo-walls.md#social-image-checks).
- **Moderation and removal:** new rows join the one admin photo queue.
  Reports, moderator hides and author deletes follow the
  [shared wall policy](rules/lib-images-uploads-and-photo-walls.md#a-pub-photo-wall-is-a-photo-wall-and-a-crosspost-is-a-promise).
  Account removal deletes the rows and
  removes the `drink-wall/` bytes with the rest of the account's photos.

### `app/api/starter-packs/[slug]/follow` - follow a whole starter pack (route 90)

- **Route / method:** `POST app/api/starter-packs/[slug]/follow/route.ts`.
- **Actor (boundary):** the same seam as the single follow, and the same law.
  `resolveMessageHandle` prefers the JWT-linked handle over anything in the
  body, a caller with no bearer is refused (401 `UNAUTHENTICATED`) whatever
  handle the body names, and `gateHandleAction` then refuses a signed-in caller
  acting as a handle another account owns. Both follow lanes state one rule: a
  follow needs an account, so an unlinked handle plus no bearer writes no edge
  here and none through `POST /api/profiles/[handle]/follow`.
- **Rate limit (boundary):** ONE per-actor plus hashed-IP `isLimited` spend for
  the whole pack, not one per member, because the drinker made one decision. The
  budget is deliberately small (6 per minute): a pack follow is a considered act.
- **Idempotence:** a follow edge is idempotent, so a second tap answers 200 with
  every member reported `already`. No edge is written twice and no notification
  is emitted twice - `followOnce` (`lib/followWrite.server.ts`) is the one edge
  write both this route and the single follow go through.
- **Honesty:** the reply carries a per-member outcome (`followed`, `already`,
  `self`, `unavailable`, `failed`) and a summary that names the number that did
  not go through. A member the write refused because they are gone is
  `unavailable`, its own word, because rounding a permanent refusal into
  `failed` reads as a fault the drinker could retry. One member's storage
  failure never fails the eleven beside it and is never rounded up into a
  success. Membership itself is `lib/starterPacks.ts`: claimed,
  live accounts placed by their own public location or holding a founding
  number, never a seeded or invented member.
- **Scope:** a pack below the member floor answers the same 404 as an unknown
  slug, so the refusal discloses nothing about who is in it. The pack list in
  `GET app/api/starter-packs` is public and `no-store`; an optional viewer makes
  the response personalised and returns that viewer's follow count tri-state,
  so a failed count is never read as "follows nobody".

### `app/api/venues/[id]/occupancy` - crowd occupancy readings (route 91)

- **Route / method:** `POST app/api/venues/[id]/occupancy/route.ts` writes one
  now reading of seats for a venue. The same POST accepts a public `report`
  action and moderator-only `hide` and `restore` actions for one reading. Its
  `GET` is public, read-only, and not counted.
- **Validation:** `parseOccupancyLevel` (`lib/occupancy.ts`) takes one of the
  three closed levels (empty / some seats / full); anything else is refused.
  The venue id is trimmed to a storage-key-sized segment.
- **Identity (boundary):** a reading requires `callerUserId`, and the stored
  `reporter_user_id` is the authenticated account. The browser sends no actor.
  Writes are idempotent per account per pub per 15 minutes, and the printed
  corroboration figure counts DISTINCT accounts rather than rows, so one
  drinker's retakes never read as agreement nobody gave.
- **Rate limit (boundary):** a reading spends a per-account durable `isLimited`
  budget. A reader flag spends its own per-target and per-actor budgets, with
  the actor derived from the request origin (`hashActor` over `hashIp`), never
  from the body.
- **Write target:** `resolveWritableVenueId` (`lib/venueWriteTarget.server.ts`)
  is the one resolver every community write shares, so an alias cannot split
  one pub's readings across two keys. The public GET canonicalises through
  `resolveCanonicalVenueId` alone, because the writable resolver would refuse
  an unknown id on a read that is allowed to answer "no reports".
- **Moderation (boundary):** the same shape community prices and pub photo
  walls already use. `report` records a per-actor-deduped flag through
  `report_occupancy_report` (migration 0109) and never hides; `hide` and
  `restore` require `isModerator`. Hiding is reversible and keeps the row and
  its flag provenance, and a hidden reading leaves the now answer, the printed
  age and the reporter count together. `venue_occupancy_flags.actor_hash` is
  NOT NULL with an `anonymous` sentinel, because NULLs never conflict and every
  unattributed flag would otherwise insert a fresh row and inflate the count.
  The flag stamp is `flagged_at`; `reported_at` stays the observation time, so
  a complaint can never promote a stale reading into the live now window.
- **Deploy order:** either order is safe. The store asks for 0109's columns and
  drops to 0107's for the life of the process on a PostgREST 42703 (the table
  is there, the column is not), rather than degrading every venue sheet.
- **Read honesty:** the read carries its own state (`fresh`, `stale`, `none`,
  `degraded`), so a failed lookup is never worded as a pub nobody has reported.
  A write that landed still thanks the tap when the read-back degrades.

### `app/api/plans/[id]/session` PUT and PATCH - Plan account claim and recovery (route 92)

- **Route / method:** `PUT app/api/plans/[id]/session/route.ts` binds a
  guest-created Plan membership to the signed-in account. `PATCH` restores a
  lost member capability from the account's stamped seat. The existing `POST`
  capability exchange is unchanged, and `GET` stays read-only and uncounted.
- **Identity (boundary):** both handlers require `verifyCallerAuth` to answer
  `verified`; an unavailable verifier is a retryable 503, never a quiet 401.
  The claim additionally requires the path-scoped HttpOnly member cookie
  (`planMemberCookieCapability`), so a bearer alone cannot claim a seat it
  never held, and a cookie alone cannot bind a seat to nobody.
- **Rate limit (boundary):** the claim spends a per-IP `isLimited` budget; the
  recovery spends a global per-IP ceiling plus a per-IP/account/Plan budget and
  requires an idempotency key. Server-side account/Plan idempotency derives the
  stable rotated member token, so concurrent recovery requests converge.
- **Write:** one RPC each (`claim_plan_membership`,
  `recover_plan_account_membership_atomic`), so a partial claim can never leave
  a Plan attached to two accounts and a recovery can never mint a second seat.
  Claiming a reserved Going seat on an open crawl also makes the account an
  active crawl member, even when requests are closed.
  A membership held by a different account is an honest 409. The missing-function
  fallbacks preserve keyless and development parity after identity verification
  when the current Plan schema is present; a genuine write failure remains a
  refusal.
- **Browser coverage:** `e2e/plan-capability-recovery.spec.ts` runs in the
  `law-pins` job. Its signed-out case checks that a lost capability does not
  trigger a recovery PATCH. The signed-in cases use the
  [disposable Plan recovery runner](testing/signed-in-review.md#disposable-plan-recovery).
  That guide owns the setup requirements and coverage limits.

### `app/api/social/videos/uploads` - Social video upload intents (route 96)

- **Route / method:** `POST app/api/social/videos/uploads/route.ts` opens one
  intent; `PUT app/api/social/videos/uploads/[uploadId]/route.ts` is the
  keyless stand-in for the Storage upload URL and answers 404 whenever
  Storage is configured.
- **Authority:** `requireVerifiedSocialActor` derives the verified Social actor.
  The stable profile ID owns the intent; the account ID never enters a row.
- **Abuse control:** ten intents an hour per salted profile digest, at most
  five open intents per profile (enforced in `create_social_video_upload`),
  and the Social freeze runs first. The keyless PUT shares the intent's owner
  check and size ceiling. Intents marked `source_cleanup_due` do not count
  towards the five-intent limit and cannot attach to another post or story.
- **Validation:** the [Social video guide](../README.md#social-video-posts)
  owns supported formats and limits. `lib/socialPostVideos.ts` defines the
  shared upload rules. The database creates the source object key.
  Before publication, `prepareSocialVideo` in
  `lib/socialVideoPreparation.server.ts` parses the stored container and measures
  its duration. It requires one supported video track and at most one audio
  track. The server bounds the source read by the declared size and upload cap.
  It copies the accepted tracks into a fast-start MP4 with empty container tags.
- **Publication:** `POST app/api/social/posts` requires multipart `post` JSON
  with `videoUploadId` and a `poster` file. The cover passes through
  `prepareSocialPhoto`. The server stores the derived `clip.mp4` and
  `poster.jpg` under the upload's directory before creating the post.
  `create_social_short_video_post` binds the clip, creates the post and records
  its idempotency receipt in one transaction. The request digest includes the
  upload ID. Short-video publication requires migration `0286`, which the
  captain applies separately. It backfills existing video attachments and
  enforces media exclusivity for new attachments.
- **Access:** videos publish immediately. Playback and cover reads use
  `/api/social/videos/:postId`, with `?asset=poster` selecting the cover.
  Both require post-read permission for the post’s audience.
- **Cleanup:** the upload sweep removes a claimed source marked
  `source_cleanup_due` only after its upload URL expires, with an additional
  hour of grace. Unclaimed uploads, including consumed story sources, lose their
  source, derived clip and cover before their intent row is removed.
  Account deletion includes all three objects.

### `app/api/admin/social-videos` - reported stories

- GET lists published stories with open reports. A story ID returns its media
  while the report remains open.
- POST requires a story ID and the report revision. Staff can close the report
  or remove the story. An outdated revision returns 409.
- Both methods require moderator access. POST also uses the hashed IP limiter.

### `app/api/social/stories` - Social story publication and actions

- **Route / method:** `POST app/api/social/stories/route.ts` accepts multipart
  publication or JSON actions. Stories require migration `0288`, which the
  captain applies separately.
  Stories use Supabase without an in-memory fallback.
- **Authority:** every request requires a verified Social actor. The
  [story permission matrix](security/PERMISSION_MATRIX.md#social-stories) owns
  audience, moderation, and author-only permissions.
- **Publication:** multipart fields are a UUID `id`, an optional caption of up
  to 180 characters, an optional `venueId`, and exactly one `photo` or `uploadId`.
  The server resolves the pub and prepares the media before publication.
  Photos and videos publish immediately without automatic content screening.
  The [story guide](../README.md#social-stories) owns the user instructions.
- **Retries:** the author and request ID identify one reservation.
  A digest binds the media, caption, and pub. Changed content returns
  `409 IDEMPOTENCY_CONFLICT`. A completed request returns its existing story.
  Video completion marks its upload intent `source_cleanup_due` atomically.
  The [video upload sweep](#appapisocialvideosuploads---social-video-upload-intents-route-96)
  removes that unclaimed source and intent after expiry and the grace period.
- **Actions:** JSON accepts a UUID `id` and `action` of `seen`, `hide`, `report`,
  or `delete`. Reporting also hides the story for that reader.
  The Social freeze stops publication but leaves these actions available.
- **Limits:** each profile digest allows eight publication attempts per minute,
  120 seen actions per minute, and 12 actions per minute for each other action.
  Reads allow 240 requests per minute.
- **Reads:** `GET` lists stories. `?story=<id>&asset=media` streams authorised
  bytes with `private, no-store`, without exposing a signed Storage URL.
  `asset=viewers` returns viewer handles and view times to the author.
  Missing and inaccessible story IDs answer 404.
- **Replies:** `POST /api/messages` with `action: "send"` and `storyId` rechecks
  story access and the intended recipient before the existing messaging write.
  Only another author's approved story qualifies. The saved text starts with
  `Reply to your story:`. This sends no story attachment.
- **Removal:** account deletion collects story media keys before deleting the
  account. The [cron runbook](CRON_PLANE_RUNBOOK.md#failure-posture-never-fake-success)
  owns scheduled story cleanup.

### `app/api/social/posts/[postId]/photos` - Social photos 2 to 4 (route 98)

- **Route / method:** `POST app/api/social/posts/[postId]/photos/route.ts`,
  multipart `photo`, `altText` and `slot`, one photo a request.
- **Authority:** `requireVerifiedSocialActor`; the route reads the post through
  the owner's own outbox read and refuses a post that is not the caller's or
  has no first photo, and `attach_social_post_extra_photo` refuses the same.
- **Abuse control:** forty photos an hour per salted profile digest, after the
  Social freeze.
- **Validation:** the same `prepareSocialPhoto` pipeline as the first photo
  (type from bytes, size and pixel ceilings, re-encoded to a 1200px JPEG with
  metadata dropped), a description of 1 to 300 characters, and a slot of 2, 3
  or 4 that is not already taken.
- **Publication:** Photos publish immediately without automated content screening.
  There is no pending queue or scheduled moderation job.

### `app/api/social/rankings` - your pubs in your own order (route 99)

- **Route / method:** `POST` and `DELETE app/api/social/rankings/route.ts`
  (plus a `GET` read).
- **Authority:** `requireVerifiedSocialActor`; every row is keyed to the
  stable profile ID, and no call reads or writes another account's list.
- **Abuse control:** sixty changes an hour per salted profile digest, after the
  Social freeze.
- **Validation:** a pub the venue index resolves, one of three bands, and the
  two neighbours the comparisons landed between. `place_social_pub_ranking`
  refuses neighbours that are no longer adjacent in that band (409, the
  browser asks again), so two tabs cannot interleave a wrong order.
- **Effect:** the person's own order only; no venue rating, price, map layer or
  feed reads it (ADR 0017).

The structural scan, live atomic-limiter check, and deployment configuration must
all remain green. A future route added without a reviewed boundary fails the closed
inventory count and boundary assertions in CI.

### `app/api/mcp` - anonymous ChatGPT planning tools

POST is a stateless MCP transport. It accepts no account credentials or plan writes.
Each request passes origin checks, a 32 KiB body limit and the hashed-address rate limit.
Generation delegates to the existing plan route and follows the [paid-spend rules](rules/lib-shared-seams-stores-http-freshness-brand.md#a-limiter-keyed-on-an-address-the-caller-chooses-guards-nothing-and-four-routes-).
Tool errors use the MCP result contract. HTTP errors use the public API envelope.
The anonymous paid-route probe checks generation with every paid-spend ceiling closed and rejects any paid provider call.

### `app/api/pub-list-import` - signed-in pub list matching

POST requires an account checked by `verifyCallerAuth`, including revocation.
The address budget allows 30 attempts per minute before the account check.
The verified account budget allows 10 attempts per minute across addresses.
Both budgets use salted hashes and refuse requests when the configured durable limiter cannot answer.
The server reads at most 48,000 bytes, then accepts up to 4,000 text characters and an optional source link.
Unknown fields are refused. The source link carries attribution only and is never fetched.
The response contains a temporary import ID and ordered match states with `Cache-Control: no-store`.
The endpoint discards pasted text after matching. Short prose can use the bounded model fallback.
The cluster action resolves selected IDs again and excludes closed and national pubs from London crawls.
The save action stores matched IDs and attribution as an owner-only Planned Night draft. It stores no pasted text or creator claims.
The resume action and GET read only the verified account's drafts. Missing storage refuses a save without a memory fallback.
Invalid input answers 400, missing sign-in answers 401, and a spent budget answers 429.
An oversized body answers 413. Unavailable account checks or catalogues answer a retryable 503.
`__tests__/pubListImportRoute.test.ts` exercises these responses through the real import entry point.

### `app/api/plans/[id]/open-crew` - "Open it up", a plan becomes an open crawl

- **Route / method:** `POST app/api/plans/[id]/open-crew/route.ts` (launch review
  4.5, E1). Turns a locked plan into an Open Crew that carries it, with a
  capacity (4 to 20), a meeting pub that is one of the plan's own stops, and the
  host's one line (140 characters at most).
- **Authority (two, both required):** the verified Social actor
  (`requireVerifiedSocialActor`), who will own the crew, AND the plan's host seat
  (`memberToken` in the body, else the path-scoped member cookie; never the
  Authorization header, which carries the account). The route refuses any seat
  that is not the host with the same 404 as a missing plan, and the database
  checks the seat again inside `open_social_crew_with_plan_atomic` (0208).
- **Rate limit (boundary):** `socialCrewActor(access, true)`, the per-profile
  Social Crew write budget (30 a minute).
- **Validation:** `validateOpenCrawlInput` (`lib/openCrawl.ts`): the capacity
  bounds, the meeting pub among the plan's stops, and the one line, which
  carries no link, email address, phone number or handle and none of the words
  that sell quantity. The meeting pub must also resolve as a listed pub.
- **Idempotency:** `Idempotency-Key` header (16 to 128 characters) under the
  crew write receipts, the same key as `create_social_crew_atomic`.
- **Effect:** the same as `POST app/api/social/crews` with visibility open, plus
  the three facts, in one transaction: the plan becomes social-owned, every seat
  keeps its token and open plan invites are revoked. A seat whose guest replied
  Going holds a reserved place
  (`supabase/migrations/20261203085000_0296_open_crawl_invite_seats.sql`).
  Reserved places count toward capacity. When they and the host exceed it, the
  route answers 409 with reason `too_many_going`.

### `app/api/admin/bill-checks` - the bill check's moderation queue

The [bill check rule](rules/lib-prices-trust-and-drinks.md#a-bill-earns-receipt-only-when-it-shows-the-price) owns background reads and verdicts.
This route reviews `mismatch` verdicts.
`GET` lists unreviewed mismatches with the submitted price, extracted lines and pub.
It resolves the original bill photo from the named Pint Drop or Round spend when available.
A Round photo also requires the recorded venue and line price to match.
`GET` is not a mutating verb and is not counted.
`POST` takes `{ id, decision, note? }`, where `decision` is `kept` or `hidden`. Any other decision answers 400. There is no `delete`.
The caller must pass `isModerator` (`lib/adminAuth.ts`), the same gate as every other queue. Writes are limited to 60 a minute for each address.
`kept` stamps the check and leaves the price unchanged. It grants no receipt evidence.
`hidden` hides the checked Pint Drop through `moderate`. It hides a matching current community observation through `moderateWithState` and reconciles its trust. A conditional update claims the pending check before either decision changes a price. A losing request answers 404 and changes nothing. A failed hide answers 503 and attempts to release the review claim so a moderator can retry. Any completed hide remains in place. A community hide also checks the submitted date, price and Round source line, so a correction survives an older bill review.
When a newer community observation supersedes the checked one, the route completes the review with 200 after hiding any checked drop.
It leaves the newer price unchanged and does not reconcile its trust.
An unknown id, a completed review or a result other than `mismatch` answers 404.
Nothing is deleted: the check row (`public.price_bill_checks`, migration 0220, service role only), the drop and the community price all survive either decision.
`__tests__/billChecksAdminRoute.test.ts` exercises these responses through the real entry point.

### `app/api/board-reads` - the board reader's proposal read (review item A4)

POST takes one multipart body: a venue ID and one photo of a pub's price board.
It is a read, not a write. It stores no photo and no price.
The caller must pass the shared contribution gate (`resolveContributionIdentity`): a signed-in account with a claimed handle.
The route refuses a keyless deployment with `BOARD_READ_KEYLESS_LINE` from `lib/boardRead.ts` before any budget is spent.
`boardReaderKeyed` in `lib/boardRead.server.ts` logs missing configuration for operators. The response omits configuration details.
The address budget allows 20 reads an hour and the account budget allows 6 reads an hour. Both refuse when the durable limiter cannot answer.
The photo takes the shared owned-image journey (`prepareUploadedImage`), so metadata is stripped and the image is re-encoded before the model sees it.
The venue must be a pub the price write accepts. The deployment-wide paid ceiling, lane `board-read`, is spent last, after every refusal.
The answer lists proposed drink lines (name, category, measure from the closed set, price in pence, a confidence word) and food lines kept out.
A row with no price, a price outside the community envelope, an unknown measure or an unknown category is dropped.
Nothing lands from this answer. The page sends each row the person confirms through `POST app/api/price-submit`, one by one, with the board photo as its bill.
Missing sign-in answers 401, a spent budget answers 429, a keyless deployment or a failed read answers 503, and a bad photo answers 400 or 413.
`__tests__/boardReadsRoute.test.ts` exercises these responses through the real entry point.

### `app/api/pub-comparison` - read-only pub order comparison

POST calculates an order without creating a price report, Round, plan or poll.
This public calculation uses hashed-address rate limiting without requiring an account.
The [pub comparison contract](PUB_COMPARISON.md#read-contract) owns request limits,
response caching and input restrictions. Its [price and walking rules](PUB_COMPARISON.md#price-and-walking-rules)
own evidence eligibility and routing constraints.
`__tests__/pubComparison.route.test.ts` covers the public HTTP boundary.
