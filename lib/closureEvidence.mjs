/** @param {unknown} date */
export function currentClosure(date, now = Date.now()) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const observed = Date.parse(`${date}T00:00:00Z`);
  const age = now - observed;
  return Number.isFinite(observed) && age >= 0 && age < 365 * 24 * 60 * 60 * 1000;
}

/**
 * A sourced closure record still in force. A temporary closure names the day
 * its source expects the pub back (`reopensBy`), and ends after that day. A
 * pub that cannot come back (`goneForGood` says why: the building is gone, or
 * it is homes or a hotel now) never ends.
 * @param {{ observedAt?: unknown, reopensBy?: unknown, goneForGood?: unknown }} record
 */
export function currentClosureRecord(record, now = Date.now()) {
  if (typeof record.goneForGood === "string" && record.goneForGood) return true;
  if (!currentClosure(record.observedAt, now)) return false;
  if (record.reopensBy === undefined) return true;
  if (typeof record.reopensBy !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(record.reopensBy)) return false;
  return now < Date.parse(`${record.reopensBy}T00:00:00Z`) + 24 * 60 * 60 * 1000;
}
