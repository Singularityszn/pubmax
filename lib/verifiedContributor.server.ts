import "server-only";

import { dropWithdrawnAuthors, filterProfilesWithdrawnFromPublic } from "@/lib/accountPublicAccess.server";
import { accountIsPrivate } from "@/lib/accountVisibility";
import { measureIsPint } from "@/lib/drinkMeasure";
import { log } from "@/lib/log";
import { pintDropsAgree } from "@/lib/pintDropAgreement";
import { pintDropAuthorityKey } from "@/lib/pintDropAuthority.server";
import { isPubliclyReadableDrop, visibilityOf, type PintDrop } from "@/lib/pintDrops";
import { normalizeHandle } from "@/lib/profiles";
import { contributorHasRetired } from "@/lib/retiredContributor";
import { loadVenueAliasResolver, requireVenueAliasResolver } from "@/lib/venueAliases";
import { resolveStoredVenue } from "@/lib/storedVenue.server";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import {
  readContributorConfirmationRows,
  readContributorHandles,
  readContributorProfiles,
  type ContributorProfile,
} from "@/lib/verifiedContributorStore.server";

const REQUIRED_PUBS = 3;
const CONFIRMATIONS_PER_READ = 40;

function canSupportConfirmation(drop: PintDrop): boolean {
  return isPubliclyReadableDrop(drop)
    && drop.provenance === "contributor" && measureIsPint(drop.measure)
    && typeof drop.priceGbp === "number" && Number.isFinite(drop.priceGbp) && drop.priceGbp > 0
    && Boolean(drop.authorityKey) && drop.confirmation?.basis === "second_reporter";
}

async function verifiedContributorAccounts(profiles: ContributorProfile[]): Promise<Map<string, string>> {
  const publicProfiles = profiles.filter((profile) =>
    profile.userId && !profile.tombstonedAt && !accountIsPrivate(profile.visibility),
  );
  const eligible = await filterProfilesWithdrawnFromPublic(publicProfiles);
  if (eligible.length === 0) return new Map();
  const [wornHandles, aliases] = await Promise.all([
    readContributorHandles(eligible.map((profile) => profile.id)),
    loadVenueAliasResolver(),
  ]);
  if (aliases.status !== "ready") return new Map();
  const byHandle = new Map<string, ContributorProfile>();
  for (const profile of eligible) {
    for (const handle of [profile.handle, ...(wornHandles.get(profile.id) ?? [])]) byHandle.set(handle, profile);
  }
  const authorOf = (drop: PintDrop) => {
    const profile = byHandle.get(drop.handle);
    return !contributorHasRetired(drop.authorRetiredAt) && visibilityOf(drop) === "public" && profile?.userId
      && drop.authorityKey === pintDropAuthorityKey(drop.venueId, profile.userId) ? profile : undefined;
  };
  const candidateRows = await readContributorConfirmationRows({ handles: [...byHandle.keys()] });
  const attributed = candidateRows.filter((drop) => canSupportConfirmation(drop) && authorOf(drop));
  const byProfile = Map.groupBy(attributed, (drop) => authorOf(drop)!.id);
  const candidates = [...byProfile.values()].filter((drops) =>
    new Set(drops.map((drop) => aliases.canonical(drop.venueId))).size >= REQUIRED_PUBS,
  ).flat();
  const counted = new Map<string, Set<string>>();
  const venues = new Map<string, ReturnType<typeof resolveStoredVenue>>();
  for (let start = 0; start < candidates.length; start += CONFIRMATIONS_PER_READ) {
    const batch = candidates.slice(start, start + CONFIRMATIONS_PER_READ).filter((drop) =>
      (counted.get(authorOf(drop)!.id)?.size ?? 0) < REQUIRED_PUBS,
    );
    if (batch.length === 0) continue;
    const confirmationIds = [...new Set(batch.map((drop) => drop.confirmation!.confirmationId))];
    const venueIds = [...new Set(batch.flatMap((drop) => aliases.storedIds(drop.venueId)))];
    const rows = await readContributorConfirmationRows({ confirmationIds, venueIds });
    const accepted = await dropWithdrawnAuthors(rows.filter(canSupportConfirmation), (drop) => drop.handle);
    const byId = new Map(accepted.map((drop) => [drop.id, drop]));
    const byConfirmation = Map.groupBy(accepted, (drop) => drop.confirmation!.confirmationId);
    for (const candidate of batch) {
      const own = byId.get(candidate.id);
      const profile = own && authorOf(own);
      if (!own?.confirmation || !profile?.userId) continue;
      const pubs = counted.get(profile.id) ?? new Set<string>();
      const canonicalId = aliases.canonical(own.venueId);
      if (pubs.size >= REQUIRED_PUBS || pubs.has(canonicalId)) continue;
      const pair = byConfirmation.get(own.confirmation.confirmationId);
      if (pair?.length !== 2) continue;
      const peer = pair.find((drop) => drop.id !== own.id);
      if (!peer?.confirmation || byHandle.get(peer.handle)?.id === profile.id) continue;
      if (peer.authorityKey === own.authorityKey || aliases.storedIds(canonicalId).some(
        (id) => pintDropAuthorityKey(id, profile.userId) === peer.authorityKey,
      )) continue;
      if (aliases.canonical(peer.venueId) !== canonicalId || !pintDropsAgree(own, peer)) continue;
      const anchor = own.confirmation.confirmingDropId;
      if ((anchor !== own.id && anchor !== peer.id) ||
        anchor !== peer.confirmation.confirmingDropId ||
        own.confirmation.confirmedAt !== peer.confirmation.confirmedAt) continue;
      if (!venues.has(canonicalId)) venues.set(canonicalId, resolveStoredVenue(canonicalId));
      const venue = await venues.get(canonicalId);
      if (!venue || !isPubVenueKind(venue.kind)) continue;
      pubs.add(canonicalId);
      counted.set(profile.id, pubs);
    }
  }
  return new Map([...byHandle].flatMap(([handle, profile]) =>
    (counted.get(profile.id)?.size ?? 0) >= REQUIRED_PUBS ? [[handle, profile.userId!] as const] : [],
  ));
}

export async function hasVerifiedContributorBadge(profile: ContributorProfile | null): Promise<boolean> {
  if (!profile) return false;
  try {
    return (await verifiedContributorAccounts([profile])).size > 0;
  } catch (error) {
    log("warn", "verified_contributor.read_failed", { message: error instanceof Error ? error.message : String(error) });
    return false;
  }
}

type PublicPrice = Pick<PintDrop, "id" | "handle" | "visibility" | "priceGbp" | "menuPrices" | "venueId" | "authorityKey" | "authorRetiredAt">
  & { provenance: string };

function publicPriceAuthor(drop: PublicPrice): string {
  return !contributorHasRetired(drop.authorRetiredAt) &&
    (drop.priceGbp !== null || Boolean(drop.menuPrices?.length)) && drop.provenance === "contributor" &&
    drop.authorityKey && visibilityOf(drop) === "public" ? normalizeHandle(drop.handle) : "";
}

export async function hasPublicPriceContributorBadge(drop: PublicPrice): Promise<boolean> {
  return (await verifiedPublicContributionIds([drop])).has(drop.id);
}

export async function verifiedPublicContributionIds(drops: readonly PublicPrice[]): Promise<Set<string>> {
  const handles = [...new Set(drops.map(publicPriceAuthor).filter(Boolean))];
  if (handles.length === 0) return new Set();
  try {
    const [profiles, aliases] = await Promise.all([readContributorProfiles(handles), requireVenueAliasResolver()]);
    const verified = await verifiedContributorAccounts(profiles);
    return new Set(drops.filter((drop) => {
      const accountId = verified.get(publicPriceAuthor(drop));
      // The key can be the one of another id of the same pub (lib/oneKeyPerAccount.server.ts).
      return accountId && aliases.storedIds(drop.venueId).some((id) => drop.authorityKey === pintDropAuthorityKey(id, accountId));
    }).map((drop) => drop.id));
  } catch (error) {
    log("warn", "verified_contributor.read_failed", { message: error instanceof Error ? error.message : String(error) });
    return new Set();
  }
}
