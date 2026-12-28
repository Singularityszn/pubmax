import { UK_BASE_ID_PREFIX } from "@/lib/cityVenueIds";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";

// Shard tuples save six repeated keys per pin. The optional fields are
// "bar" then "ie" for Irish bars, or "club" alone for a reviewed UK club.
type ShardRow = [string, string, string, number, number, string, ...string[]];

/** The generator's validation and viewport reader must agree on every row. */
export function isUkBaseRow(row: unknown): row is ShardRow {
  if (!Array.isArray(row) || row.length < 6 || row.length > 8) return false;
  const [ref, name, address, lat, lng, owner, flag, country] = row;
  if (typeof ref !== "string" || !ref || typeof name !== "string" || typeof address !== "string" ||
      !Number.isFinite(lat) || !Number.isFinite(lng) || typeof owner !== "string") return false;
  const reviewed = reviewedBaseClub(UK_BASE_ID_PREFIX + ref);
  if (reviewed || flag === "club") {
    return !!reviewed && flag === "club" && row.length === 7 && owner === "" &&
      name === reviewed.name && address === reviewed.address &&
      lat === Number(reviewed.lat.toFixed(5)) && lng === Number(reviewed.lng.toFixed(5));
  }
  if (row.length === 6) return true; // Includes unnamed pubs.
  if (flag === "ie") return row.length === 7;
  return flag === "bar" && name.length > 0 && (row.length === 7 || country === "ie");
}
