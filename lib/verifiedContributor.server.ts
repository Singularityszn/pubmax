import "server-only";

import { dropWithdrawnAuthors, profilePublicPresence } from "@/lib/accountPublicAccess.server";
import { accountIsPrivate } from "@/lib/accountVisibility";
import { measureIsPint } from "@/lib/drinkMeasure";
import { identityHandleStore } from "@/lib/identityHandleStore";
import { log } from "@/lib/log";
import { pintDropsAgree } from "@/lib/pintDropAgreement";
import { pintDropAuthorityKey } from "@/lib/pintDropAuthority.server";
import { isPubliclyReadableDrop, visibilityOf, type PintDrop } from "@/lib/pintDrops";
import { profileStore, type ProfileRecord } from "@/lib/profileStore";
import { normalizeHandle } from "@/lib/profiles";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { resolveStoredVenue } from "@/lib/venueIndex";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { readContributorConfirmationRows } from "@/lib/verifiedContributorStore.server";

const REQUIRED_PUBS = 3;
const CONFIRMATIONS_PER_READ = 40;
const CONTRIBUTOR_READ_CONCURRENCY = 8;

function canSupportConfirmation(drop: PintDrop): boolean {
  // Bill matches and moderator confirmations carry no independent reporter.
  return isPubliclyReadableDrop(drop) && !drop.authorRetiredAt
    && drop.provenance === "contributor" && measureIsPint(drop.measure)
    && typeof drop.priceGbp === "number" && Number.isFinite(drop.priceGbp) && drop.priceGbp > 0
    && Boolean(drop.authorityKey) && drop.confirmation?.basis === "second_reporter";
}

export async function hasVerifiedContributorBadge(profile: ProfileRecord | null): Promise<boolean> {
  const accountId = profile?.userId;
  if (!accountId || !profile || accountIsPrivate(profile.visibility)) return false;
  try {
    if (await profilePublicPresence(profile) !== "visible") return false;
    const windows = await identityHandleStore().claimWindows(profile.id);
    const handles = new Set([profile.handle, ...windows.map(({ handle }) => handle)]);
    const aliases = await loadVenueAliasResolver();
    if (aliases.status !== "ready") return false;
    const isAttributed = (drop: PintDrop) =>
      visibilityOf(drop) === "public" && handles.has(drop.handle)
      && drop.authorityKey === pintDropAuthorityKey(drop.venueId, accountId);
    const candidateRows = await readContributorConfirmationRows({ handles: [...handles] });
    const candidates = candidateRows.filter((drop) => canSupportConfirmation(drop) && isAttributed(drop));
    if (new Set(candidates.map((drop) => aliases.canonical(drop.venueId))).size < REQUIRED_PUBS) return false;
    const counted = new Set<string>();
    for (let start = 0; start < candidates.length; start += CONFIRMATIONS_PER_READ) {
      const batch = candidates.slice(start, start + CONFIRMATIONS_PER_READ);
      const confirmationIds = [...new Set(batch.map((drop) => drop.confirmation!.confirmationId))];
      const venueIds = [...new Set(batch.flatMap((drop) => aliases.storedIds(drop.venueId)))];
      // Read both sides again in the same query. A discovery row could have
      // been hidden or re-confirmed before this read.
      const rows = await readContributorConfirmationRows({ confirmationIds, venueIds });
      const accepted = await dropWithdrawnAuthors(rows.filter(canSupportConfirmation), (drop) => drop.handle);
      const byId = new Map(accepted.map((drop) => [drop.id, drop]));
      const byConfirmation = Map.groupBy(accepted, (drop) => drop.confirmation!.confirmationId);
      for (const candidate of batch) {
        const own = byId.get(candidate.id);
        if (!own || !isAttributed(own) || !own.confirmation) continue;
        const canonicalId = aliases.canonical(own.venueId);
        if (counted.has(canonicalId)) continue;
        const pair = byConfirmation.get(own.confirmation.confirmationId);
        if (pair?.length !== 2) continue;
        const peer = pair.find((drop) => drop.id !== own.id);
        if (!peer?.confirmation || handles.has(peer.handle)) continue;
        if (peer.authorityKey === own.authorityKey || aliases.storedIds(canonicalId).some(
          (id) => pintDropAuthorityKey(id, accountId) === peer.authorityKey,
        )) continue;
        if (aliases.canonical(peer.venueId) !== canonicalId || !pintDropsAgree(own, peer)) continue;
        const anchor = own.confirmation.confirmingDropId;
        if ((anchor !== own.id && anchor !== peer.id) ||
          anchor !== peer.confirmation.confirmingDropId ||
          own.confirmation.confirmedAt !== peer.confirmation.confirmedAt) continue;
        const venue = await resolveStoredVenue(canonicalId);
        if (!venue || !isPubVenueKind(venue.kind)) continue;
        counted.add(canonicalId);
        if (counted.size >= REQUIRED_PUBS) return true;
      }
    }
  } catch (error) {
    log("warn", "verified_contributor.read_failed", { message: error instanceof Error ? error.message : String(error) });
  }
  return false;
}

type PublicPrice = Pick<PintDrop, "id" | "handle" | "visibility" | "priceGbp" | "venueId" | "authorityKey">
  & { provenance: string };

function publicPriceAuthor(drop: PublicPrice): string {
  return drop.priceGbp !== null && drop.provenance === "contributor" &&
    drop.authorityKey && visibilityOf(drop) === "public" ? normalizeHandle(drop.handle) : "";
}

async function verifiedPublicPriceIds(handle: string, drops: PublicPrice[]): Promise<string[]> {
  try {
    const profiles = profileStore();
    let profile = await profiles.getByHandle(handle);
    if (!profile) {
      const resolution = await identityHandleStore().resolve(handle);
      if (resolution?.status !== "live") return [];
      profile = await profiles.getById(resolution.profileId);
    }
    const attributed = drops.filter((drop) =>
      drop.authorityKey === pintDropAuthorityKey(drop.venueId, profile?.userId),
    );
    return attributed.length > 0 && await hasVerifiedContributorBadge(profile)
      ? attributed.map((drop) => drop.id)
      : [];
  } catch (error) {
    log("warn", "verified_contributor.profile_lookup_failed", { message: error instanceof Error ? error.message : String(error) });
    return [];
  }
}

export async function hasPublicPriceContributorBadge(drop: PublicPrice): Promise<boolean> {
  const handle = publicPriceAuthor(drop);
  return Boolean(handle && (await verifiedPublicPriceIds(handle, [drop])).length);
}

export async function verifiedPublicContributionIds(drops: readonly PublicPrice[]): Promise<Set<string>> {
  const authors = Map.groupBy(drops, publicPriceAuthor);
  authors.delete("");
  const groups = [...authors];
  const ids = new Set<string>();
  for (let start = 0; start < groups.length; start += CONTRIBUTOR_READ_CONCURRENCY) {
    const matches = await Promise.all(
      groups.slice(start, start + CONTRIBUTOR_READ_CONCURRENCY)
        .map(([handle, reports]) => verifiedPublicPriceIds(handle, reports)),
    );
    for (const id of matches.flat()) ids.add(id);
  }
  return ids;
}
