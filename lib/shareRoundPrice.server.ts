import "server-only";

import { publicApiError } from "@/lib/apiError";
import { signedUuid } from "@/lib/clientRequestKey.server";
import type { ContributionIdentityResolution } from "@/lib/contributionIdentity.server";
import { cleanDrinkMeasureLabel, drinkMeasureName, statedDrinkMeasure } from "@/lib/drinkMeasure";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isLimited } from "@/lib/pintDrops";
import { ROUND_PRICE_ACTOR_LIMIT, ROUND_PRICE_WINDOW_MS, roundPriceActorKey } from "@/lib/roundPriceBudget";
import { pintDropAuthorityKey } from "@/lib/pintDropAuthority.server";
import { runSecondReporterPass } from "@/lib/pintDropConfirm.server";
import { signalPintDropLanded } from "@/lib/pintDropsBroadcast.server";
import { isPintDropDailyCapError, PintDropReplayConflictError, pintDropsStore } from "@/lib/pintDropsStore";
import type { RoundState } from "@/lib/rounds";
import type { RoundsStore } from "@/lib/roundsStore";

export async function shareRoundPrice(
  store: RoundsStore, state: RoundState | null, memberHandle: string,
  contributor: Extract<ContributionIdentityResolution, { ok: true }>, body: Record<string, unknown>,
): Promise<Response | RoundState> {
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;
  const spend = state?.spends.find((row) => row.id === body.spendId);
  if (!state || !spend || spend.recordedByHandle !== memberHandle) {
    return publicApiError("Choose a drink you logged in this Round.", "FORBIDDEN", 403);
  }
  const index = body.lineIndex;
  const measure = statedDrinkMeasure(body.measure);
  const label = measure === "other" ? cleanDrinkMeasureLabel(body.measureLabel) : "";
  const item = typeof index === "number" && Number.isSafeInteger(index) ? spend.items[index] : null;
  if (typeof index !== "number" || !item || item.source !== "round" || !measure || (measure === "other" && !label)) {
    return publicApiError("Choose a drink and its serving size.", "INVALID_REQUEST", 400);
  }
  if (!item.canShare) return publicApiError("This diary entry has no verified sharing owner.", "FORBIDDEN", 403);
  const owner = await store.claimSpendPromotionOwner(state.round.code, spend.clientRef, contributor.actor);
  if (!owner.ok) {
    return owner.error === "error"
      ? publicApiError("Could not check who logged that drink.", "UNAVAILABLE", 503, { retryable: true })
      : publicApiError("Only the account that logged this drink can share it.", "FORBIDDEN", 403);
  }
  if (item.promotionStatus === "promoted") return state;
  if (item.promotionStatus !== "diary_only" && item.promotionStatus !== "share_requested") return publicApiError("This price already has a sharing record.", "CONFLICT", 409);

  const budgetKey = roundPriceActorKey(contributor.actor);
  if (await isLimited(budgetKey, budgetKey, ROUND_PRICE_ACTOR_LIMIT, ROUND_PRICE_WINDOW_MS)) {
    return publicApiError("Too many price logs, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }
  const serving = drinkMeasureName(measure, label);
  // Only beer can enter the pint-price index. Other drinks still display their actual serving.
  const storedMeasure = measure === "pint" && item.drinkCategory !== "beer" ? "other" : measure;
  if (item.sharedServing && item.sharedServing !== serving) {
    return publicApiError(`Retry with the original serving, ${item.sharedServing}.`, "CONFLICT", 409);
  }
  const requested = await store.markSharedLine(state.round.code, spend, index, contributor.actor, serving, "share_requested");
  if (!requested.ok) return publicApiError("Could not save your sharing choice. Try again.", "UNAVAILABLE", 503, { retryable: true });
  const authorityKey = pintDropAuthorityKey(spend.venueId, contributor.accountId);
  try {
    const drop = await pintDropsStore().create({
      id: signedUuid(`round-price:${spend.id}:${index}`),
      venueId: spend.venueId, handle: contributor.handle, drink: item.drinkName,
      priceGbp: item.pricePence / 100, measure: storedMeasure,
      ...(storedMeasure === "other" ? { measureLabel: serving } : {}),
      createdAt: spend.recordedAt, authorityKey, status: "visible", visibility: "public",
      provenance: "contributor", era: "", passedDownNote: "",
    }, { pint: null, venue: null, receipt: null }, { underDailyPriceCap: true });
    if (drop.created) {
      signalPintDropLanded();
      await runSecondReporterPass(spend.venueId, Date.now(), authorityKey, drop.id);
    }
    const marked = await store.markSharedLine(state.round.code, spend, index, contributor.actor, serving, "promoted");
    if (marked.ok) return marked.state;
  } catch (error) {
    if (isPintDropDailyCapError(error)) {
      await store.markSharedLine(state.round.code, spend, index, contributor.actor, serving, "diary_only");
      return publicApiError("You already reported a price at this pub that day.", "CONFLICT", 409);
    }
    if (error instanceof PintDropReplayConflictError) return publicApiError("This drink was already shared with another serving.", "CONFLICT", 409);
  }
  return publicApiError("Could not finish sharing this price. Try again.", "UNAVAILABLE", 503, { retryable: true });
}
