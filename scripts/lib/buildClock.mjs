export function buildClock() {
  const epoch = process.env.SOURCE_DATE_EPOCH;
  if (epoch === undefined) return new Date(Math.floor(Date.now() / 1000) * 1000);
  if (!/^\d+$/.test(epoch)) throw new Error("SOURCE_DATE_EPOCH must be a non-negative integer");
  const date = new Date(Number(epoch) * 1000);
  if (!Number.isFinite(date.getTime())) throw new Error("SOURCE_DATE_EPOCH is outside the supported date range");
  return date;
}
