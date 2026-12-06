import "server-only";

import { parseAccountVisibility } from "@/lib/accountVisibility";
import { identityHandleStore } from "@/lib/identityHandleStore";
import { listConfirmedPintDrops, visibilityOf, type PintDrop } from "@/lib/pintDrops";
import { pintDropFromRow, MAX_PUBLIC_DROPS } from "@/lib/pintDropsStore";
import { PINT_DROPS_TABLE } from "@/lib/pintDropTable";
import { profileStore, type ProfileRecord } from "@/lib/profileStore";
import { admin, selectStore } from "@/lib/storeBackend";

const AUTHORS_PER_READ = 100;
const PROFILE_COLUMNS = "id,handle,user_id,visibility,tombstoned_at";

export type ContributorProfile = Pick<ProfileRecord, "id" | "handle" | "userId" | "visibility" | "tombstonedAt">;

async function readIdentityRows(
  table: "profiles" | "profile_handle_aliases",
  key: "id" | "handle" | "profile_id",
  values: string[],
) {
  const batches: Promise<Record<string, unknown>[]>[] = [];
  for (let start = 0; start < values.length; start += AUTHORS_PER_READ) {
    const chunk = values.slice(start, start + AUTHORS_PER_READ);
    batches.push((async () => {
      const rows: Record<string, unknown>[] = [];
      for (let offset = 0; ; offset += MAX_PUBLIC_DROPS) {
        const query = table === "profiles"
          ? admin().from(table).select(PROFILE_COLUMNS)
          : admin().from(table).select("id,handle,profile_id");
        const { data, error } = await query.in(key, chunk).order("id")
          .range(offset, offset + MAX_PUBLIC_DROPS - 1);
        if (error) throw new Error(error.message);
        rows.push(...(data ?? []));
        if ((data ?? []).length < MAX_PUBLIC_DROPS) return rows;
      }
    })());
  }
  return (await Promise.all(batches)).flat();
}

export function readContributorProfiles(handles: string[]): Promise<ContributorProfile[]> {
  return selectStore(async () => {
    const profiles = new Map<string, ContributorProfile>();
    for (const handle of handles) {
      let profile = await profileStore().getByHandle(handle);
      if (!profile) {
        const resolved = await identityHandleStore().resolve(handle);
        if (resolved?.status === "live") profile = await profileStore().getById(resolved.profileId);
      }
      if (profile) profiles.set(profile.id, profile);
    }
    return [...profiles.values()];
  }, async () => {
    const [current, aliases] = await Promise.all([
      readIdentityRows("profiles", "handle", handles),
      readIdentityRows("profile_handle_aliases", "handle", handles),
    ]);
    const known = new Set(current.map((row) => row.id));
    const missing = [...new Set(aliases.map((row) => String(row.profile_id)).filter((id) => !known.has(id)))];
    const previous = await readIdentityRows("profiles", "id", missing);
    return [...current, ...previous].map((row) => ({
      id: String(row.id), handle: String(row.handle),
      userId: row.user_id ? String(row.user_id) : undefined,
      visibility: parseAccountVisibility(row.visibility),
      tombstonedAt: row.tombstoned_at ? String(row.tombstoned_at) : undefined,
    }));
  })();
}

export function readContributorHandles(profileIds: string[]): Promise<Map<string, string[]>> {
  return selectStore(async () => new Map(await Promise.all(profileIds.map(async (id) => [
    id, (await identityHandleStore().claimWindows(id)).map((row) => row.handle),
  ] as const))), async () => {
    const rows = await readIdentityRows("profile_handle_aliases", "profile_id", profileIds);
    const grouped = Map.groupBy(rows, (row) => String(row.profile_id));
    return new Map([...grouped].map(([id, aliases]) => [id, aliases.map((row) => String(row.handle))]));
  })();
}

type ConfirmedContributorScope =
  | { handles: string[] }
  | { confirmationIds: string[]; venueIds: string[] };

async function readMemoryContributorConfirmationRows(
  scope: ConfirmedContributorScope,
): Promise<PintDrop[]> {
  return listConfirmedPintDrops().filter((drop) =>
    drop.confirmation?.basis === "second_reporter" && (
      "handles" in scope
        ? visibilityOf(drop) === "public" && scope.handles.includes(drop.handle)
        : scope.confirmationIds.includes(drop.confirmation.confirmationId)
    ),
  );
}

async function readSupabaseContributorConfirmationRows(
  scope: ConfirmedContributorScope,
): Promise<PintDrop[]> {
  const rows: PintDrop[] = [];
  let afterId: string | undefined;
  for (;;) {
    const selected = admin().from(PINT_DROPS_TABLE)
      .select("id,venue_id,handle,authority_key,visibility,status,author_retired_at,drink,measure,price_gbp,provenance,confirmation_id,confirmation_basis,confirmed_at,confirming_drop_id")
      .eq("status", "visible")
      .eq("confirmation_basis", "second_reporter")
      .not("confirmation_id", "is", null);
    const scoped = "handles" in scope
      ? selected.in("handle", scope.handles).eq("visibility", "public")
      : selected.in("confirmation_id", scope.confirmationIds).in("venue_id", scope.venueIds)
        .in("visibility", ["public", "anonymous"]);
    const page = scoped.order("id").limit(MAX_PUBLIC_DROPS);
    const { data, error } = await (afterId ? page.gt("id", afterId) : page);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []).map(pintDropFromRow));
    if ((data ?? []).length < MAX_PUBLIC_DROPS) return rows;
    const nextId = data?.at(-1)?.id;
    if (!nextId || (afterId && nextId <= afterId)) {
      throw new Error("Contributor confirmation pagination did not advance.");
    }
    afterId = nextId;
  }
}

export async function readContributorConfirmationRows(scope: ConfirmedContributorScope): Promise<PintDrop[]> {
  const read = selectStore(readMemoryContributorConfirmationRows, readSupabaseContributorConfirmationRows);
  if (!("handles" in scope)) return read(scope);
  const batches: Promise<PintDrop[]>[] = [];
  for (let start = 0; start < scope.handles.length; start += AUTHORS_PER_READ) {
    batches.push(read({ handles: scope.handles.slice(start, start + AUTHORS_PER_READ) }));
  }
  return (await Promise.all(batches)).flat();
}
