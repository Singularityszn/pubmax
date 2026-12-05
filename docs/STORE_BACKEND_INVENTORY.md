# Store backend inventory

Companion to issue #727, "Spec: reduce store/review bloat without hiding
policy". This file is the review artefact for every `lib/*Store.ts` module.
The inventory is descriptive, not a runtime registry.

The `planBeaconStore` and `planPresentationStore` rows declare metadata only.
`__tests__/planNightStorePermissions.test.ts` exercises production refusal, current membership and host permissions.
The beacon and presentation route tests exercise their HTTP handlers.

## Backend selection

The [canonical inventory](#canonical-inventory) lists the current stores.
`__tests__/storeBackendInventory.test.ts` checks its store names and inline
backend references against the source. Classifications describe the backend
selection in each store.

`lib/storeBackend.ts` owns the narrow backend seam. `createDualBackendStore`
only curries `selectStore(memory, supabase)` into a zero-argument getter. It
does not catch errors, infer table names, create queries, or decide
authorization. Fail-soft guards, schema-miss warnings, identity rules,
moderation, and cache policy stay in each store.

## Classification

- **factory-ready** - memory and Supabase implementations use one shared
  selector. The store may still have domain validation, but backend selection
  is a single seam.
- **factory-eligible, policy-heavy** - one shared selector exists, but the
  store owns moderation, trust, identity, media, authorization, or multi-step
  write policy. Keep that policy visible before a factory migration.
- **legacy-exception** - backend checks remain inline or are spread across
  operations. Refactor the selector first.
- **not dual-backend** - the store is file-backed, static plus live, or
  Supabase-only. The memory-or-Supabase factory does not apply.

## Canonical inventory

Every row below maps to one current `lib/*Store.ts` file. The test
`__tests__/storeBackendInventory.test.ts` compares these names with the
directory, so a new store or a removed store cannot leave this document
silently stale.

| Store | Classification | Notes |
|---|---|---|
| adultSelfAssertionStore | factory-ready | Account assertion read and record; see [the adult policy](rules/lib-identity-accounts-and-sessions.md#everybody-who-joins-is-taken-to-be-an-adult-on-one-recorded-tap). |
| analyticsReceiptStore | legacy-exception | Inline Supabase configuration checks; needs one selector seam. |
| areaDemandStore | factory-ready | Demand signal with shared backend selection. |
| billCheckStore | factory-ready | Observation verdicts and moderation. See the [bill check rule](rules/lib-prices-trust-and-drinks.md#a-bill-earns-receipt-only-when-it-shows-the-price). |
| checkInStore | factory-ready | Check-in rows with shared backend selection. |
| commentsStore | factory-eligible, policy-heavy | Comment moderation and report flow. |
| communityPriceStore | factory-eligible, policy-heavy | Moderation, corroboration, venue signals, and Round source ownership. |
| contributorLeaderboardStore | legacy-exception | Inline Supabase configuration check; durable aggregate read. |
| crawlAdmissionStore | not dual-backend | Admission RPC adapter injected by `socialCrewStore`, with no memory implementation. |
| crawlStoryStore | legacy-exception | Multiple inline Supabase configuration checks. |
| dealPriceStore | factory-eligible, policy-heavy | Shared selector with alias-aware ownership and revision-checked moderation. See the [timed-deal contract](rules/lib-prices-trust-and-drinks.md#timed-deal-prices). |
| diaryStore | factory-ready | Owner-scoped private Diary entries with shared backend selection. |
| feedFreshnessStore | factory-ready | Pilot store; durable or memory freshness stamp. |
| followStore | factory-ready | Directed follow graph with shared backend selection. |
| harvestOverlayStore | factory-ready | Fold-written UK harvest overlays; one shared selector, with a `requireDurable` guard for the non-dry fold CLI. |
| identityHandleStore | factory-eligible, policy-heavy | Handle ownership, rename, reservation, and tombstone policy. |
| importNotesStore | not dual-backend | JSON-file store with memory fallback when the filesystem is unavailable. |
| kitchenReportsStore | factory-ready | "Still serving" and "Kitchen closed" taps on a pub's food row: 90 minute read window, one confirmation by another account. |
| leagueStore | factory-ready | Private leagues and their members (migration 0239). The member and league limits live in the create and join functions. A missing table reads as "not open yet", never as memory. |
| messageNotificationStore | factory-eligible, policy-heavy | Shared backend selection for message alert preferences, session-bound subscriptions, chat mutes, presence, and delivery claims. |
| messagesStore | factory-eligible, policy-heavy | Conversation identity, membership, and message policy. |
| nearbyVisitStore | factory-ready | Nearby visit proof with shared backend selection. See the [permission matrix](security/PERMISSION_MATRIX.md#nearby-been-proof-migration-0240). |
| nightMemoryStore | legacy-exception | Multiple inline Supabase configuration checks around private memory policy. |
| nightProfileStore | factory-ready | Night Profile preference rows with shared backend selection. |
| notificationsStore | factory-ready | Notification rows with shared backend selection. |
| occupancyStore | factory-eligible, policy-heavy | Time window, retake, reporting, and moderation policy. |
| openCrawlArrivalStore | not dual-backend | Supabase Plan-seat reads and mark-Here writes for open crawls. |
| operatorFactsStore | factory-ready | What a moderator's acceptance of an operator proposal publishes: one fact per proposal, withdrawn by a later decline, read by the venue sheet and Tonight. |
| operatorProposalsStore | factory-ready | Operator proposal state has one backend selector. |
| paydayPintStore | factory-eligible, policy-heavy | Shared backend selection for confirmation requests, consent withdrawal, active subscribers, and weekly delivery claims. |
| pendingPlanRecapStore | factory-ready | Small pending-plan recap store. |
| pintDropsStore | legacy-exception | Inline Supabase configuration branch around Pint Drop and Storage work. |
| pintDropWithTagsStore | legacy-exception | "With" handle tags on a Pint Drop. See the [tag contract](WRITE_SURFACE_CERTIFICATION.md#appapisocialtagswith---verified-pint-drop-with-tags). Inline Supabase configuration checks around the drop read and the block check. |
| planCollaborationStore | factory-ready | Shared selector with `globalThis` memory state. |
| planBeaconStore | factory-eligible, policy-heavy | Private, expiring arrival signs with live membership and route checks. |
| planPresentationStore | factory-eligible, policy-heavy | Host-controlled mystery settings with private member reads and route revision checks. |
| planGroupPrefsStore | factory-ready | Shared selector with `globalThis` memory state. |
| planInviteRsvpStore | factory-ready | Shared selector with `globalThis` memory state. |
| planLiveLocationStore | factory-eligible, policy-heavy | Member-only live positions with opt-in, Stop revocation, and night expiry. |
| planShortlistStore | legacy-exception | Inline backend selection for shortlist reads and atomic mutations. See the [shortlist API contract](API_CONTRACTS_THE_LOCAL.md#group-night-shortlists). |
| planStore | legacy-exception | Multiple inline Supabase configuration checks and plan policy. |
| presenceStore | factory-ready | Presence rows with shared backend selection. |
| priceAlertStore | factory-eligible, policy-heavy | Account-bound price alert preferences and delivery claims with shared backend selection. See the [push runbook](WEB_PUSH.md#price-alerts). |
| priceTrustEventStore | factory-eligible, policy-heavy | Append-only trust events, reversals, and account credits. |
| privateIdentityStore | factory-ready | Private account identity rows with owner policy at its boundary. |
| profileCoverPhotoStore | factory-eligible, policy-heavy | Cover rotation, media generations, and moderation policy. |
| profileStore | factory-ready | Public profile projection and account-owned profile rows. |
| pubPalStore | legacy-exception | Multiple inline Supabase configuration checks around private Pub Pal state. |
| pubPalToolTurnStore | factory-ready | Ephemeral ElevenLabs tool-turn correlation rows (service role only). |
| pushTokenStore | factory-ready | Device push registration rows. |
| ratingsStore | factory-ready | Drink and venue rating rows with shared backend selection; public reads expose summaries, not venue leaderboards. |
| reactionsStore | factory-ready | Pint Drop reactions with shared backend selection. |
| referralStore | factory-eligible, policy-heavy | Referral identity, milestone, and proof-expiry policy. |
| regularNightReportsStore | factory-ready | Regular nights a drinker adds with a board photo: 90-day expiry, once-per-account "still on", moderator confirm or hide. |
| roundsStore | factory-eligible, policy-heavy | Round membership, spend-line provenance, and promotion policy. |
| savedPubsStore | legacy-exception | Inline Supabase configuration branch keyed by existing profile rows; needs its own selector refactor. |
| socialConnectionStore | factory-ready | Connected provider rows with one backend selector. |
| socialCrewStore | not dual-backend | Supabase-only Crew RPCs and open-crawl arrival operations. |
| socialInteractionStore | factory-eligible, policy-heavy | Social relationship, block, and interaction policy. |
| socialPostConsentStore | not dual-backend | Supabase-only RPC store. |
| socialPostExtraPhotoStore | factory-eligible, policy-heavy | Photos 2 to 4: owner and first-photo checks. See the [image rules](rules/lib-images-uploads-and-photo-walls.md#social-image-checks). |
| socialPostReviewStore | factory-eligible, policy-heavy | Own-post, named-venue and half-step score policy. |
| socialPostStore | factory-eligible, policy-heavy | Publication, visibility, tag state and relationship policy. |
| socialPostVideoStore | factory-eligible, policy-heavy | Upload intents, immediate publication and signed playback. |
| socialPubRankingStore | factory-eligible, policy-heavy | Adjacent-neighbour placement and stale-list refusal (0186). |
| socialSafetyModerationStore | not dual-backend | Service-role RPCs for moderator report queues, reported-content and flagged-message evidence, reviews and audited suspension decisions. No memory implementation. |
| stepOutNudgeStore | factory-ready | Nudge preference and send-stamp rows with shared backend selection. |
| tableRequestsStore | factory-ready | Group table requests. See the [table request rules](rules/lib-shared-seams-stores-http-freshness-brand.md#a-table-request-is-a-message-to-a-pub-and-only-a-send-counts-as-sent) for delivery, retries and visibility. |
| venueCorrectionsStore | factory-ready | "That's wrong" notes about a pub (shut, hours, other) and the moderator's resolve or dismiss. |
| venueOperatorsStore | factory-eligible, policy-heavy | Venue claim ownership and operator moderation policy. |
| venuePhotoStore | factory-eligible, policy-heavy | Photo cap, author projection, reports, and moderation policy. |
| venueSubmissionStore | factory-ready | Pubs a drinker proposes, with their menu files; pending cap and moderator verdicts. |
| visitReportsStore | factory-eligible, policy-heavy | Dated Visit Reports, flags, and moderator lanes. |
| walkRouteStore | factory-ready | Routed-leg cache; TTL calculation stays in the store. |
| wantedStore | factory-ready | Owner-scoped Wanted rows with shared backend selection. |
| weatherRecommendationStore | factory-eligible, policy-heavy | Authored Recommendation policy with `globalThis` memory state. |
| weatherSnapshotStore | factory-ready | Cron weather snapshot cache. |
| whatsOnListingStore | factory-ready | Cron What's-On listing rows and per-kind generation watermarks. |
| whatsOnStore | not dual-backend | Static bundle plus injectable live-fetch merge. |

## Exception list

The following stores intentionally stay outside the factory-ready path:

- **legacy-exception:** `analyticsReceiptStore`, `contributorLeaderboardStore`,
  `crawlStoryStore`, `nightMemoryStore`, `pintDropsStore`, `pintDropWithTagsStore`, `planShortlistStore`, `planStore`,
  `pubPalStore`, and `savedPubsStore`. Each needs a separate selector
  refactor before a factory wrapper can preserve its behavior. Owner: the
  next issue #727 store wave.
- **not dual-backend:** `crawlAdmissionStore`, `importNotesStore`, `openCrawlArrivalStore`, `socialCrewStore`,
  `socialPostConsentStore`, `socialSafetyModerationStore`, and `whatsOnStore`. Their storage premise is not
  memory-or-Supabase. Owner: not applicable for this factory.
- **policy-heavy:** `commentsStore`, `communityPriceStore`, `dealPriceStore`,
  `planBeaconStore`, `planPresentationStore`, `planLiveLocationStore`,
  `identityHandleStore`, `messageNotificationStore`, `messagesStore`, `occupancyStore`, `paydayPintStore`,
  `priceAlertStore`, `priceTrustEventStore`, `profileCoverPhotoStore`, `referralStore`,
  `roundsStore`, `socialInteractionStore`, `socialPostExtraPhotoStore`,
  `socialPostReviewStore`,
  `socialPostStore`, `socialPostVideoStore`, `socialPubRankingStore`,
  `venueOperatorsStore`,
  `venuePhotoStore`, `visitReportsStore`, and
  `weatherRecommendationStore`. Their explicit policy is the reason to defer
  migration, not a claim that the selector is impossible to simplify later.

## Inline backend references

Every production file with an inline `selectStore` or `isSupabaseConfigured` branch is listed here. This includes non-store modules such as `lib/messageAuth.ts`. The test compares this list with repository search results.

`lib/openCrawlInvite.server.ts` checks Supabase inline because keyless development holds no crews, so its crawl lookups return none without Supabase.

<!-- inline-backend-references:start -->
```json
{
  "inlineBackendReferences": [
    "app/add/[handle]/page.tsx",
    "app/api/account/route.ts",
    "app/api/admin/profile-avatars/route.ts",
    "app/api/ask/route.ts",
    "app/api/auth/handle-password/route.ts",
    "app/api/check-ins/route.ts",
    "app/api/cron/cheap-pint-ping/route.ts",
    "app/api/cron/step-out-nudge/route.ts",
    "app/api/founding-members/route.ts",
    "app/api/identity/handle/claim/route.ts",
    "app/api/identity/handle/rename/route.ts",
    "app/api/me/night-profile/route.ts",
    "app/api/me/pending-plan-recaps/route.ts",
    "app/api/pint-drops/route.ts",
    "app/api/profiles/[handle]/follow/route.ts",
    "app/api/profiles/[handle]/route.ts",
    "app/api/profiles/directory/route.ts",
    "app/api/profiles/search/route.ts",
    "app/api/pub-pal/voice-token/route.ts",
    "app/api/saved-pubs/list-follows/route.ts",
    "app/api/saved-pubs/route.ts",
    "app/api/social/crews/[crewId]/public/route.ts",
    "app/api/starter-packs/[slug]/follow/route.ts",
    "app/api/starter-packs/route.ts",
    "app/bar-tab/[id]/opengraph-image.tsx",
    "lib/accountExport.server.ts",
    "lib/accountPublicAccess.server.ts",
    "lib/analyticsReceiptStore.ts",
    "lib/areaDemandStore.ts",
    "lib/cheapPintPingDispatch.server.ts",
    "lib/checkInStore.ts",
    "lib/cityEnrichmentCheckpointStore.server.ts",
    "lib/commentsStore.ts",
    "lib/communityPriceStore.ts",
    "lib/contributorLeaderboardStore.ts",
    "lib/crawlStoryStore.ts",
    "lib/creatorListDiscoveryRoute.server.ts",
    "lib/crewFriendEdges.ts",
    "lib/crewJoinNotice.server.ts",
    "lib/dealPriceStore.ts",
    "lib/dutyCensusStore.server.ts",
    "lib/emailProvider.ts",
    "lib/followActivity.server.ts",
    "lib/followStore.ts",
    "lib/followWrite.server.ts",
    "lib/freshnessStoreOverlay.ts",
    "lib/handlePasswordSignIn.ts",
    "lib/harvestOverlayStore.ts",
    "lib/identityHandleStore.ts",
    "lib/leagues.server.ts",
    "lib/ledgerLog.server.ts",
    "lib/mapSearchEvents.server.ts",
    "lib/matesActivity.server.ts",
    "lib/messageAuth.ts",
    "lib/messageNotificationStore.ts",
    "lib/messagePhotoMedia.server.ts",
    "lib/messageSafety.server.ts",
    "lib/messagesStore.ts",
    "lib/nearbyVisitStore.ts",
    "lib/nightMemoryStore.ts",
    "lib/nightMomentMedia.ts",
    "lib/nightProfileStore.ts",
    "lib/nightSignalStore.server.ts",
    "lib/notificationsStore.ts",
    "lib/openCrawlInvite.server.ts",
    "lib/operatorAccountAddress.server.ts",
    "lib/operatorProposalsStore.ts",
    "lib/paydayPintStore.ts",
    "lib/pendingPlanRecapStore.ts",
    "lib/peopleYouMayKnow.server.ts",
    "lib/pintDropLookup.ts",
    "lib/pintDropWithTagsStore.ts",
    "lib/pintDrops.ts",
    "lib/pintDropsStore.ts",
    "lib/planBeaconStore.ts",
    "lib/planCollaborationStore.ts",
    "lib/planCrewIdentity.ts",
    "lib/planGroupPrefsStore.ts",
    "lib/planInviteRsvpStore.ts",
    "lib/planLiveLocationStore.ts",
    "lib/planPoints.server.ts",
    "lib/planPresentationStore.ts",
    "lib/planShortlistStore.ts",
    "lib/planStore.ts",
    "lib/presenceStore.ts",
    "lib/priceAlertSnapshotJob.server.ts",
    "lib/priceAlertStore.ts",
    "lib/privateIdentityStore.ts",
    "lib/profileCoverCleanup.server.ts",
    "lib/profileCoverPhotoRoute.server.ts",
    "lib/profileCoverPhotoStore.ts",
    "lib/profileImageMedia.server.ts",
    "lib/profileImageRoute.server.ts",
    "lib/profileImageServe.server.ts",
    "lib/profilePassport.server.ts",
    "lib/profileStore.ts",
    "lib/pubPalStore.ts",
    "lib/pushTokenStore.ts",
    "lib/ratingsStore.ts",
    "lib/reactionsStore.ts",
    "lib/referralStore.ts",
    "lib/regularNightReportMedia.server.ts",
    "lib/roundPriceBudget.ts",
    "lib/roundsStore.ts",
    "lib/savedPlans.server.ts",
    "lib/savedPubsStore.ts",
    "lib/serverEnv.ts",
    "lib/socialConnectionStore.ts",
    "lib/socialInteractionStore.ts",
    "lib/socialMutual.server.ts",
    "lib/socialOAuth.ts",
    "lib/socialPostConsentStore.ts",
    "lib/socialPostCreateRequest.server.ts",
    "lib/socialPostExtraPhotoStore.ts",
    "lib/socialPostMedia.server.ts",
    "lib/socialPostReviewStore.ts",
    "lib/socialPostStore.ts",
    "lib/socialPostVideoStore.ts",
    "lib/socialPubRankingStore.ts",
    "lib/socialStoryStore.server.ts",
    "lib/stepOutNudgeDispatch.server.ts",
    "lib/stepOutNudgeSelect.server.ts",
    "lib/storeBackend.ts",
    "lib/supabase.ts",
    "lib/tonightPubActivity.server.ts",
    "lib/trustedSigningKey.server.ts",
    "lib/uploadedImage.server.ts",
    "lib/venueOperatorsStore.ts",
    "lib/venuePhotoMedia.server.ts",
    "lib/venuePhotoServe.server.ts",
    "lib/venuePhotoStore.ts",
    "lib/venueSubmissionMedia.server.ts",
    "lib/verifiedContributorStore.server.ts",
    "lib/visitReportsStore.ts",
    "lib/wantedPromotion.server.ts",
    "lib/weatherRecommendationStore.ts",
    "lib/weatherSnapshotStore.ts",
    "lib/whatsOnListingStore.ts",
    "scripts/build_pint_index_snapshot.mjs",
    "scripts/push/sendDailyBrief.mjs",
    "scripts/push/sendStepOutNudge.mjs"
  ]
}
```
<!-- inline-backend-references:end -->

## Existing pilot

`feedFreshnessStore` was the first low-risk pilot. Its callers use the same
zero-argument selector before and after the factory wrapper, and its memory
and Supabase implementations keep their existing fail-soft behavior.

The current branch also has `createDualBackendStore` in
`adultSelfAssertionStore`, `billCheckStore`, `diaryStore`, `feedFreshnessStore`,
`harvestOverlayStore`, `kitchenReportsStore`, `leagueStore`, `occupancyStore`, `operatorFactsStore`, `priceTrustEventStore`,
`pubPalToolTurnStore`, `regularNightReportsStore`, `stepOutNudgeStore`, `tableRequestsStore`, `venueCorrectionsStore`, `venueSubmissionStore`,
`walkRouteStore` and `wantedStore`. This inventory records that current state; it does not require
other stores to migrate.

## Review-scope guard

`scripts/check_review_scope.mjs` reports changed source, migration, generated,
evidence, test, configuration, documentation, skill-pack, and other paths.
It warns when a review crosses more than two runtime domains or more
than 150 files. Its failing checks are owned by
`docs/rules/scripts-ci-gates-and-audits.md`.
Migration files remain in their own category and do not add a runtime domain.
CI passes the pull request base and head SHAs to the script, so the report
matches the reviewed diff rather than the checkout's default range.
