// The reporter's own regular night rows (public.regular_night_reports,
// migration 0206), for the account export. Nothing writes these rows now.

import "server-only";

import { admin, createDualBackendStore, createFailSoftGuard } from "@/lib/storeBackend";
import {
  isRegularNightReportKind,
  isRegularNightReportStatus,
  readRegularNightWeekday,
  type RegularNightReportOwnerFields,
} from "@/lib/regularNightReports";

const TABLE = "regular_night_reports";

export type RegularNightReportsRead = {
  status: "ready" | "degraded";
  reports: RegularNightReportOwnerFields[];
};

type RegularNightReportsStore = {
  /** The reporter's own rows, newest first. Fail-soft (degraded, []). */
  listForOwner(reporterUserId: string, limit: number): Promise<RegularNightReportsRead>;
};

const memoryRegularNightReportsStore: RegularNightReportsStore = {
  async listForOwner() {
    return { status: "ready", reports: [] };
  },
};

const { guard } = createFailSoftGuard({
  tag: "regular-night-reports",
  tables: [TABLE],
  migrationHint: "apply migration 0206",
});

function readText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function fromRow(row: Record<string, unknown>): RegularNightReportOwnerFields | null {
  const id = readText(row.id);
  const venueId = readText(row.venue_id);
  const weekday = readRegularNightWeekday(row.weekday);
  const createdAt = readText(row.created_at);
  const expiresAt = readText(row.expires_at);
  if (!id || !venueId || weekday === null || !createdAt || !expiresAt) return null;
  if (!isRegularNightReportKind(row.kind) || !isRegularNightReportStatus(row.status)) return null;
  return {
    id,
    venueId,
    kind: row.kind,
    weekday,
    startTime: readText(row.start_time) || null,
    note: readText(row.note),
    status: row.status,
    createdAt,
    lastSeenAt: readText(row.last_seen_at) || createdAt,
    expiresAt,
  };
}

const supabaseRegularNightReportsStore: RegularNightReportsStore = {
  async listForOwner(reporterUserId, limit) {
    return guard({
      context: "list-owner",
      onSchemaMiss: () => memoryRegularNightReportsStore.listForOwner(reporterUserId, limit),
      onError: async () => ({ status: "degraded" as const, reports: [] }),
      message: "owner list failed",
      run: async () => {
        const { data, error } = await admin()
          .from(TABLE)
          .select("*")
          .eq("reporter_user_id", reporterUserId)
          .order("created_at", { ascending: false })
          .limit(Math.max(1, Math.floor(limit)));
        if (error) throw new Error(error.message);
        return {
          status: "ready" as const,
          reports: (data ?? [])
            .map((row) => fromRow(row as Record<string, unknown>))
            .filter((row): row is RegularNightReportOwnerFields => row !== null),
        };
      },
    });
  },
};

export const regularNightReportsStore = createDualBackendStore(
  memoryRegularNightReportsStore,
  supabaseRegularNightReportsStore,
);
