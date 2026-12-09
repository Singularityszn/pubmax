import "server-only";

import { randomUUID } from "node:crypto";

import { isPlanId } from "@/lib/plan";
import {
  PLAN_COVER_OUTPUT_WIDTH,
  planCoverIdFromKey,
  planCoverObjectKey,
  type PlanCoverFailure,
  type PlanCoverResult,
  type PlanCoverState,
} from "@/lib/planCover";
import {
  hashPlanMemberToken,
  planMemberIdentityResult,
  resolvePlanIdByInviteToken,
} from "@/lib/planStore";
import { isMissingDatabaseFunction, selectStore } from "@/lib/storeBackend";
import { requireSupabaseAdmin, STORAGE_BUCKET } from "@/lib/supabase";
import {
  downloadUploadedImageObject,
  prepareUploadedImage,
  proveUploadedImageWrite,
  readUploadedImageObject,
  uploadUploadedImageObject,
  type PreparedImage,
} from "@/lib/uploadedImage.server";

/** Who is asking: a member seat, or the Plan's current invite link. */
export type PlanCoverReader = { memberToken?: unknown; inviteToken?: unknown };
export type PlanCoverBytesResult =
  | { ok: true; coverId: string; bytes: Buffer }
  | { ok: false; error: PlanCoverFailure };

type Failure = { ok: false; error: PlanCoverFailure; message?: string };
type Backend = {
  /** The stored cover id, or `missing` while the column does not exist yet. */
  coverId(planId: string): Promise<string | null | "missing">;
  bytes(planId: string, coverId: string): Promise<Buffer | null>;
  /** Stores the photo and points the Plan at it. Returns the new cover id. */
  put(planId: string, token: string, image: PreparedImage): Promise<string | Failure>;
  clear(planId: string, token: string): Promise<true | Failure>;
};

class PlanCoverImageError extends Error {}

const fail = (error: PlanCoverFailure, message?: string): Failure => ({ ok: false, error, message });

type Role = "host" | "reader" | null;

async function roleOf(planId: string, reader: PlanCoverReader): Promise<Role | "error"> {
  const identity = await planMemberIdentityResult(planId, reader.memberToken);
  if (!identity.ok) return "error";
  if (identity.identity) return identity.identity.role === "host" ? "host" : "reader";
  if (typeof reader.inviteToken !== "string" || !reader.inviteToken) return null;
  const invited = await resolvePlanIdByInviteToken(reader.inviteToken);
  if (!invited.ok) return "error";
  return invited.planId === planId ? "reader" : null;
}

const memoryCovers = ((globalThis as typeof globalThis & {
  __pubmaxPlanCovers?: Map<string, { coverId: string; bytes: Buffer }>;
}).__pubmaxPlanCovers ??= new Map());

const memory: Backend = {
  coverId: async (planId) => memoryCovers.get(planId)?.coverId ?? null,
  bytes: async (planId, coverId) => {
    const cover = memoryCovers.get(planId);
    return cover?.coverId === coverId ? cover.bytes : null;
  },
  put: async (planId, _token, image) => {
    const coverId = randomUUID();
    memoryCovers.set(planId, { coverId, bytes: image.bytes });
    return coverId;
  },
  clear: async (planId) => {
    memoryCovers.delete(planId);
    return true;
  },
};

function isMissingCoverColumn(error: { code?: string; message?: string }): boolean {
  return error.code === "42703" || error.code === "PGRST204"
    || /cover_object_key/.test(error.message ?? "");
}

async function removeObject(key: string | null): Promise<void> {
  if (!key) return;
  await requireSupabaseAdmin().storage.from(STORAGE_BUCKET).remove([key]).catch(() => null);
}

/** Runs the host-only write. Returns the key the Plan named before, or the refusal. */
async function pointPlanAt(planId: string, token: string, key: string | null): Promise<{ previous: string | null } | Failure> {
  const { data, error } = await requireSupabaseAdmin().rpc("set_plan_cover", {
    p_plan_id: planId,
    p_token_hash: hashPlanMemberToken(token),
    p_cover_object_key: key,
  });
  if (error) return fail(isMissingDatabaseFunction(error) ? "unavailable" : "error");
  const row = data && typeof data === "object" && !Array.isArray(data) ? data : {};
  if (row.error === "forbidden" || row.error === "invalid") return fail(row.error);
  if (row.error) return fail("error");
  return { previous: typeof row.previousObjectKey === "string" ? row.previousObjectKey : null };
}

const database: Backend = {
  coverId: async (planId) => {
    const { data, error } = await requireSupabaseAdmin().from("plans")
      .select("cover_object_key").eq("id", planId).maybeSingle();
    if (error) {
      if (isMissingCoverColumn(error)) return "missing";
      throw new Error(error.message);
    }
    return planCoverIdFromKey(planId, data?.cover_object_key);
  },
  bytes: async (planId, coverId) =>
    (await downloadUploadedImageObject(planCoverObjectKey(planId, coverId)))?.bytes ?? null,
  put: async (planId, token, image) => {
    const coverId = randomUUID();
    const key = planCoverObjectKey(planId, coverId);
    if (await uploadUploadedImageObject(key, image.bytes, image.contentType, { upsert: false })) return fail("error");
    if ((await proveUploadedImageWrite(key, image, readUploadedImageObject)) === "corrupt") {
      await removeObject(key);
      return fail("error");
    }
    const pointed = await pointPlanAt(planId, token, key);
    if ("ok" in pointed) {
      await removeObject(key);
      return pointed;
    }
    await removeObject(pointed.previous);
    return coverId;
  },
  clear: async (planId, token) => {
    const pointed = await pointPlanAt(planId, token, null);
    if ("ok" in pointed) return pointed;
    await removeObject(pointed.previous);
    return true;
  },
};

const backend = (): Backend => selectStore(memory, database);

async function guarded<T extends { ok: boolean }>(run: () => Promise<T | Failure>): Promise<T | Failure> {
  try {
    return await run();
  } catch (error) {
    return error instanceof PlanCoverImageError ? fail("invalid", error.message) : fail("error");
  }
}

async function stateFor(planId: string, role: Exclude<Role, null>): Promise<PlanCoverResult> {
  const coverId = await backend().coverId(planId);
  const state: PlanCoverState = coverId === "missing"
    ? { available: false, coverId: null, canEdit: false }
    : { available: true, coverId, canEdit: role === "host" };
  return { ok: true, ...state };
}

/** What a reader may know about the cover. A stranger and an unknown Plan answer alike. */
export async function readPlanCover(planId: string, reader: PlanCoverReader): Promise<PlanCoverResult> {
  if (!isPlanId(planId)) return fail("invalid");
  return guarded(async () => {
    const role = await roleOf(planId, reader);
    if (role === "error") return fail("error");
    return role ? stateFor(planId, role) : fail("forbidden");
  });
}

export async function readPlanCoverBytes(planId: string, reader: PlanCoverReader): Promise<PlanCoverBytesResult> {
  if (!isPlanId(planId)) return fail("invalid");
  return guarded<PlanCoverBytesResult>(async () => {
    const role = await roleOf(planId, reader);
    if (role === "error") return fail("error");
    if (!role) return fail("forbidden");
    const coverId = await backend().coverId(planId);
    if (!coverId || coverId === "missing") return fail("not_found");
    const bytes = await backend().bytes(planId, coverId);
    return bytes ? { ok: true, coverId, bytes } : fail("not_found");
  });
}

async function hostOnly(planId: string, token: unknown): Promise<string | Failure> {
  if (!isPlanId(planId)) return fail("invalid");
  if (typeof token !== "string" || !token.trim()) return fail("forbidden");
  const role = await roleOf(planId, { memberToken: token });
  if (role === "error") return fail("error");
  if (role !== "host") return fail("forbidden");
  return (await backend().coverId(planId)) === "missing" ? fail("unavailable") : token.trim();
}

/** The host sets the cover. The stored bytes are a metadata-free JPEG, never the upload. */
export async function setPlanCover(planId: string, token: unknown, file: unknown): Promise<PlanCoverResult> {
  return guarded(async () => {
    const host = await hostOnly(planId, token);
    if (typeof host !== "string") return host;
    if (!(file instanceof File)) return fail("invalid", "Choose a photo for the cover.");
    const image = await prepareUploadedImage(file, {
      outputWidth: PLAN_COVER_OUTPUT_WIDTH,
      outputHeight: null,
      noun: "Cover photo",
      fail: (_code, message) => new PlanCoverImageError(message),
    });
    const coverId = await backend().put(planId, host, image);
    return typeof coverId === "string" ? { ok: true, available: true, coverId, canEdit: true } : coverId;
  });
}

export async function removePlanCover(planId: string, token: unknown): Promise<PlanCoverResult> {
  return guarded(async () => {
    const host = await hostOnly(planId, token);
    if (typeof host !== "string") return host;
    const cleared = await backend().clear(planId, host);
    return cleared === true ? { ok: true, available: true, coverId: null, canEdit: true } : cleared;
  });
}

export function __resetMemoryPlanCovers(): void {
  memoryCovers.clear();
}
