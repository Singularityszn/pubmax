/**
 * THE CLOSED LIST OF SUITES THAT NEED A REAL POSTGRESQL CLUSTER.
 *
 * One list, read three ways, because a proof owned by nobody is a proof that
 * runs nowhere: `npm run test:rls` runs exactly these, `npm run coverage --
 * --without-postgres` excludes exactly these (the CI unit shards install no
 * cluster, and `npm run verify` runs them in `npm run test:rls`), and
 * `__tests__/postgresSuiteInventory.test.ts` fails when a suite starts a
 * cluster without joining the list. That fence is the fix for the day three
 * migration proofs landed in a job with no PostgreSQL and reported themselves
 * skipped while the job stayed green.
 *
 * Membership is not a judgement: a suite belongs here exactly when it imports
 * `__tests__/helpers/postgres` or `scripts/rls/session-harness.mjs`.
 */
export const POSTGRES_BACKED_SUITES = Object.freeze([
  "__tests__/accountActiveDaysMigrationEffective.test.ts",
  "__tests__/accountDeletionStoryRedactionEffective.test.ts",
  "__tests__/accountHasPasswordEffective.test.ts",
  "__tests__/accountOutingsMigrationEffective.test.ts",
  "__tests__/accountPasswordChangeProofEffective.test.ts",
  "__tests__/browserRoleGrantFence.test.ts",
  "__tests__/communityPriceReportEffective.test.ts",
  "__tests__/crawlJoinRequestsMigrationEffective.test.ts",
  "__tests__/crewPlacesAndMeetingNoteMigrationEffective.test.ts",
  "__tests__/crewSeeAgainMigrationEffective.test.ts",
  "__tests__/diaryEntriesMigrationEffective.test.ts",
  "__tests__/foreignKeyIndexCoverageEffective.test.ts",
  "__tests__/friendAvailabilityMigrationEffective.test.ts",
  "__tests__/leaguesMigrationEffective.test.ts",
  "__tests__/nearbyVisitsMigrationEffective.test.ts",
  "__tests__/offPlatformBackupEffective.test.ts",
  "__tests__/openCrawlShareCardMigrationEffective.test.ts",
  "__tests__/openCrawlVibesMigrationEffective.test.ts",
  "__tests__/operatorFactsMigrationEffective.test.ts",
  "__tests__/outingTablesMigrationEffective.test.ts",
  "__tests__/permissionMatrixEffective.test.ts",
  "__tests__/pintDropAuthorPrivacyEffective.test.ts",
  "__tests__/pintDropsTableDoorMigrationEffective.test.ts",
  "__tests__/planBeaconLocationParityEffective.test.ts",
  "__tests__/planBeaconMigrationEffective.test.ts",
  "__tests__/planLiveLocationMigrationEffective.test.ts",
  "__tests__/planSelectedDrinkEvidenceProposalMigrationEffective.test.ts",
  "__tests__/planTimeVotesMigrationEffective.test.ts",
  "__tests__/planTransitionParityEffective.test.ts",
  "__tests__/priceAlertMigrationEffective.test.ts",
  "__tests__/priceBillChecksMigrationEffective.test.ts",
  "__tests__/priceTrustEventsMigrationEffective.test.ts",
  "__tests__/profileDemoLaneReservedHandlesEffective.test.ts",
  "__tests__/pubCostsMigrationEffective.test.ts",
  "__tests__/pubPalVoiceGrantsMigrationEffective.test.ts",
  "__tests__/pubRewardsMigrationEffective.test.ts",
  "__tests__/pubStaffMigrationEffective.test.ts",
  "__tests__/pubStockMigrationEffective.test.ts",
  "__tests__/pubTabStockMigrationEffective.test.ts",
  "__tests__/pubTabsMigrationEffective.test.ts",
  "__tests__/pubTillMigrationEffective.test.ts",
  "__tests__/rateLimitRefundMigrationEffective.test.ts",
  "__tests__/referralRpcsEffective.test.ts",
  "__tests__/renamePubmaxxHandleEffective.test.ts",
  "__tests__/roundPriceLinesEffective.test.ts",
  "__tests__/roundSpendCloseRaceEffective.test.ts",
  "__tests__/socialCommentThreadsMigrationEffective.test.ts",
  "__tests__/socialCrewLegacyRoutesRls.test.ts",
  "__tests__/socialDirectPublicationMigrationEffective.test.ts",
  "__tests__/socialDirectPublicationTagEditsEffective.test.ts",
  "__tests__/socialFeedOnePageMigrationEffective.test.ts",
  "__tests__/socialGalleryFeedsEffective.test.ts",
  "__tests__/socialLotFriendsEffective.test.ts",
  "__tests__/socialLotPubRankingMigrationEffective.test.ts",
  "__tests__/socialLotVenueReviewsMigrationEffective.test.ts",
  "__tests__/socialPostExtraPhotosMigrationEffective.test.ts",
  "__tests__/socialPostModerationChangeParityEffective.test.ts",
  "__tests__/socialPostReviewsMigrationEffective.test.ts",
  "__tests__/socialPostVideosMigrationEffective.test.ts",
  "__tests__/socialPubRankingsMigrationEffective.test.ts",
  "__tests__/socialSafetyModerationMigrationEffective.test.ts",
  "__tests__/socialStoriesMigrationEffective.test.ts",
  "__tests__/socialVenueMediaMigrationEffective.test.ts",
  "__tests__/statusTimestampPairsMigrationEffective.test.ts",
  "__tests__/tableRequestsMigrationEffective.test.ts",
  "__tests__/venueAreasMigrationEffective.test.ts",
  "__tests__/venueDailyCountsMigrationEffective.test.ts",
  "__tests__/venueSubmissionsMigrationEffective.test.ts",
]);
