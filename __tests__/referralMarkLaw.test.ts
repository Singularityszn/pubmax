// THE LAW: a referral milestone confers RECOGNITION and never a capability.
//
// This is the founding-member law applied to the second
// status the product hands out, and it exists because referrals used to work
// the other way. Migration 0060 and `lib/referrals.ts` built a capability-grant
// model: milestones 1, 3 and 5 each named a pro feature, the ledger could
// record a `feature_granted` event, and one flag (`REFERRAL_GRANT_GATE`, plus
// the session variable `pubmaxx.referral_grants_enabled`) held it shut. Nothing
// failed while that model sat there switched off, which is exactly why a fence
// is owed: a mute button reads as a decision right up until somebody flips it.
//
// Captain decision 2026-08-10 deleted the model. These cases hold the deletion.

import { describe, expect, it } from "vitest";

import { memoryReferralStore, __resetMemoryReferrals } from "@/lib/referralStore";

/** The vocabulary of a grant. None of it may describe a referral any more. */
const GRANT_WORDS =
  /feature_granted|grantedFeatures|grantsEnabled|REFERRAL_GRANT_GATE|referralFeaturesGrantedBy|referralFeatureForMilestone|collaborative_night_credit|continuing_memories|post_trial_collaboration|referral_grants_enabled|ReferralEarnedReward/;

describe("nothing in the product branches on referral status", () => {
  it("gives a five-referral account no field a caller could gate on", async () => {
    __resetMemoryReferrals();
    for (let index = 0; index < 5; index += 1) {
      await memoryReferralStore.recordEdge("inviter", `invitee-${index}`);
      await memoryReferralStore.qualify({
        inviteeUserId: `invitee-${index}`,
        contributionKind: "community_price",
        contributionId: `price-${index}`,
      });
    }
    const status = await memoryReferralStore.privateStatus("inviter");
    __resetMemoryReferrals();

    expect(Object.keys(status).sort()).toEqual([
      "attributedCount",
      "earned",
      "mark",
      "nextMilestone",
      "qualifiedCount",
    ]);
    // Every value is a count, a date or a sentence. Nothing is a boolean or a
    // key, which is the shape a capability check needs.
    expect(status.mark).toBe("Brought 5 friends in");
    expect(JSON.stringify(status)).not.toMatch(GRANT_WORDS);
    for (const row of status.earned) {
      expect(Object.keys(row).sort()).toEqual([
        "earnedAt",
        "event",
        "mark",
        "milestone",
        "permanent",
        "qualifiedCount",
      ]);
    }
  });
});
