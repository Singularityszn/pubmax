/**
 * A Postgres timestamp to the microsecond, so a stored `created_at` and a
 * legacy delete mark compare exactly. `Date.parse` stops at the millisecond.
 * A message 400 microseconds after a legacy mark must not read as before it.
 */
function stampMicros(stamp: string): number {
  const fraction = /\.(\d+)/.exec(stamp)?.[1] ?? "";
  const millis = Date.parse(stamp.replace(/\.\d+/, ""));
  if (!Number.isFinite(millis)) return Number.NaN;
  return millis * 1000 + Number(`${fraction}000000`.slice(0, 6));
}

/**
 * True when `createdAt` is after a delete mark, or there is no mark. A stamp
 * that will not parse is shown: hiding it could hide a message nobody deleted.
 */
export function afterDeleteMark(createdAt: unknown, mark: string | undefined): boolean {
  if (!mark) return true;
  const at = stampMicros(String(createdAt ?? ""));
  const cut = stampMicros(mark);
  if (!Number.isFinite(at) || !Number.isFinite(cut)) return true;
  return at > cut;
}

export function afterVisibility(sequence: unknown, mark: string | undefined, createdAt?: unknown): boolean {
  if (mark === undefined) return true;
  if (mark.startsWith("t:")) return afterDeleteMark(createdAt, mark.slice(2));
  const value = String(sequence ?? "");
  if (!/^\d+$/.test(value) || !/^\d+$/.test(mark)) return false;
  return BigInt(value) > BigInt(mark);
}

/**
 * Whether a group seat's read mark reaches a message. A message row has ONE
 * `read_at` for everybody, which is right for a DM and wrong for a group: the
 * first member to read would clear every other member's unread. So in a group
 * each seat keeps its own mark, and a `read_at` already on a group row is
 * history from before seats had marks, still read so nothing old turns unread.
 */
export function seatCovers(createdAt: unknown, seatMark: string | null): boolean {
  return seatMark !== null && !afterDeleteMark(createdAt, seatMark);
}

