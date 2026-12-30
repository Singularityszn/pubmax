export const SHIFT_HEADER = "x-pub-shift";

export const STAFF_ROLES = { bartender: "Bartender", manager: "Manager" } as const;
export type StaffRole = keyof typeof STAFF_ROLES;
export type Shift = { id: string; venueId: string; name: string; area: string; role: StaffRole; accepted: boolean };
export type StaffMember = Pick<Shift, "id" | "role" | "accepted"> & { handle: string | null };

export type StaffAction =
  | { action: "invite"; handle: string; role: StaffRole }
  | { action: "accept" | "leave" | "remove"; id: string };

export function staffAction(body: Record<string, unknown>): StaffAction | null {
  const { action, id, role, handle } = body;
  if (action === "invite" && typeof role === "string" && Object.hasOwn(STAFF_ROLES, role) && typeof handle === "string") {
    const target = handle.trim().replace(/^@/, "").toLowerCase();
    // A typo must not silently invite a different account.
    return /^[a-z0-9_]{1,30}$/.test(target) ? { action, role: role as StaffRole, handle: target } : null;
  }
  return (action === "accept" || action === "leave" || action === "remove")
    && typeof id === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? { action, id } : null;
}
