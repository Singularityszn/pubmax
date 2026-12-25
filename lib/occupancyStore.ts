// Crowd occupancy store — dual backend (memory + Supabase).
//
// One table, trust derived on READ: `readNow` only answers from reports
// inside 90 minutes. A re-tap by the same account at the same pub inside
// 15 minutes updates that row. Service-role writes; the browser never
// touches the table.

import "server-only";

import { randomUUID } from "crypto";

import { trimVenueId } from "@/lib/cleanVenueId";
import { storedVenueIds } from "@/lib/venueAliases";
import {
  admin,
  createDualBackendStore,
  createFailSoftGuard,
  whereVenueIdIn,
} from "@/lib/storeBackend";
import {
  OCCUPANCY_SOURCE,
  occupancyLevelFromSql,
  occupancyLevelToSql,
  occupancyNowFromReports,
  occupancyRetakeOpen,
  type OccupancyLevel,
  type OccupancyNowAnswer,
  type OccupancyReport,
  type OccupancySource,
} from "@/lib/occupancy";

const TABLE = "venue_occupancy_reports";
const STORE_TAG = "venue-occupancy";

type OccupancyStoredReport = OccupancyReport & {
  id: string;
  hiddenAt: string | null;
  reportCount: number;
  reporters: Set<string>;
  reportReason?: string;
};

type OccupancyWriteInput = {
  venueId: string;
  level: OccupancyLevel;
  reporterUserId: string;
  now?: number;
};

export type OccupancyStore = {
  report(input: OccupancyWriteInput): Promise<OccupancyStoredReport>;
  readNow(venueId: string, now?: number): Promise<OccupancyNowAnswer>;
  /**
   * Every crowd report this account made, newest first, at most `limit`, a
   * moderator's hidden rows included: the reading is still the account's own.
   * `degraded` is a read that could not run, never "no reports".
   */
  listForReporter(
    reporterUserId: string,
    limit: number,
  ): Promise<{ degraded: boolean; reports: OccupancyStoredReport[] }>;
  flag(id: string, reason?: string, actorHash?: string): Promise<boolean>;
  moderate(id: string, hidden: boolean, note?: string): Promise<boolean>;
};

function cleanUserId(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

const memoryReports: OccupancyStoredReport[] = [];

function stamp(
  input: OccupancyWriteInput,
  nowMs: number,
  id = randomUUID(),
): OccupancyStoredReport {
  return {
    id,
    venueId: trimVenueId(input.venueId),
    level: input.level,
    reportedAt: new Date(nowMs).toISOString(),
    reporterUserId: cleanUserId(input.reporterUserId),
    source: OCCUPANCY_SOURCE,
    hiddenAt: null,
    reportCount: 0,
    reporters: new Set<string>(),
  };
}

function cleanReason(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 200) : "";
}

function findMemoryRow(id: string): OccupancyStoredReport | undefined {
  return memoryReports.find((row) => row.id === id);
}

/**
 * report_count is a count of DISTINCT reporters. Two flags nobody can tell
 * apart are one reporter, so an unattributed flag takes one sentinel rather
 * than a fresh identity, and the count can never be inflated by omission.
 */
const ANONYMOUS_OCCUPANCY_FLAG_ACTOR = "anonymous";

function flagActor(actorHash: string | undefined): string {
  const cleaned = typeof actorHash === "string" ? actorHash.trim() : "";
  return cleaned === "" ? ANONYMOUS_OCCUPANCY_FLAG_ACTOR : cleaned;
}

export const memoryOccupancyStore: OccupancyStore = {
  async report(input) {
    const venueId = trimVenueId(input.venueId);
    const reporterUserId = cleanUserId(input.reporterUserId);
    if (!venueId) throw new Error("A venue is required.");
    if (!reporterUserId) throw new Error("A signed-in account is required.");
    const nowMs = input.now ?? Date.now();
    const venueIds = await storedVenueIds(venueId);
    // A hidden row is never the retake target: reusing one would launder a
    // moderator hide into the account's next honest reading.
    const open = memoryReports.find(
      (row) =>
        venueIds.includes(row.venueId) &&
        row.reporterUserId === reporterUserId &&
        !row.hiddenAt &&
        occupancyRetakeOpen(row.reportedAt, nowMs),
    );
    if (open) {
      open.level = input.level;
      open.reportedAt = new Date(nowMs).toISOString();
      return open;
    }
    const row = stamp({ ...input, venueId, reporterUserId }, nowMs);
    memoryReports.push(row);
    return row;
  },

  async readNow(venueId, now) {
    const venueIds = await storedVenueIds(trimVenueId(venueId));
    return occupancyNowFromReports(
      memoryReports.filter((row) => venueIds.includes(row.venueId)),
      now ?? Date.now(),
    );
  },

  async listForReporter(reporterUserId, limit) {
    const owner = cleanUserId(reporterUserId);
    const reports = owner
      ? memoryReports
          .filter((row) => row.reporterUserId === owner)
          .sort((a, b) => b.reportedAt.localeCompare(a.reportedAt))
          .slice(0, limit)
      : [];
    return { degraded: false, reports };
  },

  async flag(id, reason, actorHash) {
    const row = findMemoryRow(id);
    if (!row) return false;
    const reporter = flagActor(actorHash);
    if (row.reporters.has(reporter)) return true;
    row.reporters.add(reporter);
    row.reportCount += 1;
    const cleaned = cleanReason(reason);
    if (cleaned) row.reportReason = cleaned;
    return true;
  },

  async moderate(id, hidden) {
    const row = findMemoryRow(id);
    if (!row) return false;
    row.hiddenAt = hidden ? new Date().toISOString() : null;
    return true;
  },
};

const { guard } = createFailSoftGuard({ tag: STORE_TAG });

type OccupancyRow = {
  id?: unknown;
  venue_id?: unknown;
  reported_at?: unknown;
  level?: unknown;
  reporter_user_id?: unknown;
  source?: unknown;
  hidden_at?: unknown;
  report_count?: unknown;
  report_reason?: unknown;
};

const SELECT =
  "id, venue_id, reported_at, level, reporter_user_id, source, hidden_at, report_count, report_reason";

function throwPostgrest(error: { message: string } | null): never {
  throw Object.assign(new Error(error?.message ?? "occupancy query failed"), error ?? {});
}

function fromRow(row: OccupancyRow): OccupancyStoredReport | null {
  const id = typeof row.id === "string" ? row.id : "";
  const venueId = trimVenueId(row.venue_id);
  const level = occupancyLevelFromSql(row.level);
  const reportedAt =
    typeof row.reported_at === "string" ? row.reported_at : "";
  const reporterUserId = cleanUserId(row.reporter_user_id);
  // The table CHECKs source = 'crowd'; anything else is a row this layer does
  // not speak for, so it is dropped rather than relabelled.
  if (row.source !== OCCUPANCY_SOURCE) return null;
  const source: OccupancySource = OCCUPANCY_SOURCE;
  if (!id || !venueId || !level || !reportedAt || !reporterUserId) return null;
  const hiddenAt =
    typeof row.hidden_at === "string" && row.hidden_at !== ""
      ? row.hidden_at
      : null;
  const reportCount =
    typeof row.report_count === "number" && Number.isFinite(row.report_count)
      ? Math.max(0, Math.floor(row.report_count))
      : 0;
  const reportReason =
    typeof row.report_reason === "string" ? row.report_reason : undefined;
  return {
    id,
    venueId,
    level,
    reportedAt,
    reporterUserId,
    source,
    hiddenAt,
    reportCount,
    reporters: new Set<string>(),
    reportReason,
  };
}

export const supabaseOccupancyStore: OccupancyStore = {
  async report(input) {
    const venueId = trimVenueId(input.venueId);
    const reporterUserId = cleanUserId(input.reporterUserId);
    if (!venueId) throw new Error("A venue is required.");
    if (!reporterUserId) throw new Error("A signed-in account is required.");
    const nowMs = input.now ?? Date.now();
    return guard({
      context: "report",
      run: async () => {
        const since = new Date(nowMs - 15 * 60 * 1000).toISOString();
        const { data: openRows, error: openError } = await whereVenueIdIn(
          admin().from(TABLE).select(SELECT),
          await storedVenueIds(venueId),
        )
          .eq("reporter_user_id", reporterUserId)
          .is("hidden_at", null)
          .gte("reported_at", since)
          .order("reported_at", { ascending: false })
          .limit(1);
        if (openError) throwPostgrest(openError);
        const open = fromRow(((openRows ?? [])[0] ?? {}) as OccupancyRow);
        if (open && !open.hiddenAt && occupancyRetakeOpen(open.reportedAt, nowMs)) {
          const { data, error } = await admin()
            .from(TABLE)
            .update({
              level: occupancyLevelToSql(input.level),
              reported_at: new Date(nowMs).toISOString(),
            })
            .eq("id", open.id)
            .select(SELECT)
            .limit(1);
          if (error) throwPostgrest(error);
          const updated = fromRow(((data ?? [])[0] ?? {}) as OccupancyRow);
          if (!updated) throw new Error("The occupancy report did not persist.");
          return updated;
        }
        const row = stamp({ ...input, venueId, reporterUserId }, nowMs);
        const { data, error } = await admin()
          .from(TABLE)
          .insert({
            id: row.id,
            venue_id: row.venueId,
            reported_at: row.reportedAt,
            level: occupancyLevelToSql(row.level),
            reporter_user_id: row.reporterUserId,
            source: row.source,
          })
          .select(SELECT)
          .limit(1);
        if (error) throwPostgrest(error);
        const stored = fromRow(((data ?? [])[0] ?? {}) as OccupancyRow);
        if (!stored) throw new Error("The occupancy report did not persist.");
        return stored;
      },
    });
  },

  async readNow(venueId, now) {
    const id = trimVenueId(venueId);
    if (!id) {
      return occupancyNowFromReports([], now ?? Date.now());
    }
    return guard({
      context: "readNow",
      onError: () => occupancyNowFromReports([], now ?? Date.now(), { degraded: true }),
      message: "occupancy read failed",
      run: async () => {
        // The row cap is a window over rows a reader may actually see, so a
        // hidden row may never spend one of the 200.
        const { data, error } = await whereVenueIdIn(
          admin().from(TABLE).select(SELECT),
          await storedVenueIds(id),
        )
          .is("hidden_at", null)
          .order("reported_at", { ascending: false })
          .limit(200);
        if (error) throwPostgrest(error);
        const reports = (data ?? [])
          .map((row) => fromRow(row as OccupancyRow))
          .filter((row): row is OccupancyStoredReport => row !== null);
        return occupancyNowFromReports(reports, now ?? Date.now());
      },
    });
  },

  async listForReporter(reporterUserId, limit) {
    const owner = cleanUserId(reporterUserId);
    if (!owner) return { degraded: false, reports: [] };
    return guard<{ degraded: boolean; reports: OccupancyStoredReport[] }>({
      context: "listForReporter",
      onError: () => ({ degraded: true, reports: [] }),
      message: "occupancy owner read failed",
      run: async () => {
        const { data, error } = await admin()
          .from(TABLE)
          .select(SELECT)
          .eq("reporter_user_id", owner)
          .order("reported_at", { ascending: false })
          .limit(limit);
        if (error) throwPostgrest(error);
        return {
          degraded: false,
          reports: (data ?? [])
            .map((row) => fromRow(row as OccupancyRow))
            .filter((row): row is OccupancyStoredReport => row !== null),
        };
      },
    });
  },

  async flag(id, reason, actorHash) {
    const reportId = typeof id === "string" ? id.trim() : "";
    if (!reportId) return false;
    const { data, error } = await admin().rpc("report_occupancy_report", {
      p_id: reportId,
      p_actor_hash: actorHash ?? "",
      p_reason: cleanReason(reason),
    });
    if (error) throwPostgrest(error);
    return data === true;
  },

  async moderate(id, hidden) {
    const reportId = typeof id === "string" ? id.trim() : "";
    if (!reportId) return false;
    const { data, error } = await admin()
      .from(TABLE)
      .update({ hidden_at: hidden ? new Date().toISOString() : null })
      .eq("id", reportId)
      .select("id")
      .limit(1);
    if (error) throwPostgrest(error);
    return Boolean(data?.[0]);
  },
};

export const occupancyStore = createDualBackendStore(
  memoryOccupancyStore,
  supabaseOccupancyStore,
);

export function __resetMemoryOccupancyReports(): void {
  memoryReports.length = 0;
}
