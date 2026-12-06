export const KEYSET_PAGE = 1000;

/** Reads every page of an id-ordered query, so no history is cut off. */
export async function everyIdPage<R extends { id: string }>(
  page: (cursor: string | null) => PromiseLike<{ data: R[] | null; error: { message: string } | null }>,
): Promise<R[]> {
  const rows: R[] = [];
  for (let cursor: string | null = null; ;) {
    const { data, error } = await page(cursor);
    if (error) throw new Error(error.message);
    const batch = data ?? [];
    rows.push(...batch);
    const last = batch[batch.length - 1];
    if (batch.length < KEYSET_PAGE || !last) return rows;
    cursor = last.id;
  }
}
