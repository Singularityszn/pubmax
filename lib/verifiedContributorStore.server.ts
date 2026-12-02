import "server-only";

import { listConfirmedPintDrops, visibilityOf, type PintDrop } from "@/lib/pintDrops";
import { pintDropFromRow, MAX_PUBLIC_DROPS } from "@/lib/pintDropsStore";
import { PINT_DROPS_TABLE } from "@/lib/pintDropTable";
import { admin, selectStore } from "@/lib/storeBackend";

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

export function readContributorConfirmationRows(scope: ConfirmedContributorScope): Promise<PintDrop[]> {
  return selectStore(readMemoryContributorConfirmationRows, readSupabaseContributorConfirmationRows)(scope);
}
