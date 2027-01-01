import "server-only";

import { identityHandleStore } from "@/lib/identityHandleStore";
import {
  MAX_GENDER_SELF_DESCRIBED,
  PRIVATE_IDENTITY_GENDER_VALUES,
  PRIVATE_IDENTITY_SEX_VALUES,
  type PrivateIdentityGender,
  type PrivateIdentitySex,
} from "@/lib/privateIdentity";
import { assessPubmaxxHandle } from "@/lib/pubmaxxIdentity";
import { profileStore } from "@/lib/profileStore";
import type { Database } from "@/types/database";
import { requireSupabaseAdmin } from "@/lib/supabase";
import { selectStore } from "@/lib/storeBackend";
import { cleanText } from "@/lib/textClean";

type PrivateIdentityRecord = {
  dateOfBirth?: string;
  fullName?: string;
  sex?: PrivateIdentitySex;
  gender?: PrivateIdentityGender;
  genderSelfDescribed?: string;
  createdAt: string;
  updatedAt: string;
};

type PrivateIdentityDetailsInput = {
  dateOfBirth?: string | null;
  fullName?: unknown;
  sex?: unknown;
  gender?: unknown;
  genderSelfDescribed?: unknown;
};

type CompleteOnboardingInput = {
  userId: string;
  handle: string;
};

type CompleteOnboardingResult =
  | {
      ok: true;
      profileId: string;
      handle: string;
      /** Granted by the claim underneath, when the first hundred had room. */
      foundingMemberNumber?: number;
    }
  | {
      ok: false;
      code:
        | "invalid"
        | "reserved"
        | "taken"
        | "already_has_handle"
        | "storage";
      error: string;
    };

type PrivateIdentityStore = {
  read(userId: string, now?: number): Promise<PrivateIdentityRecord | null>;
  erase(userId: string): Promise<void>;
  updateDetails(
    userId: string,
    details: PrivateIdentityDetailsInput,
  ): Promise<PrivateIdentityRecord | null>;
  completeOnboarding(
    input: CompleteOnboardingInput,
  ): Promise<CompleteOnboardingResult>;
};

const TABLE = "private_account_identities";
const MAX_FULL_NAME = 100;
const sexValues = new Set<string>(PRIVATE_IDENTITY_SEX_VALUES);

function cleanUserId(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanFullName(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return cleanText(value, MAX_FULL_NAME) || undefined;
}

function cleanSex(value: unknown): PrivateIdentitySex | undefined {
  return typeof value === "string" && sexValues.has(value)
    ? (value as PrivateIdentitySex)
    : undefined;
}

const genderValues = new Set<string>(PRIVATE_IDENTITY_GENDER_VALUES);

function cleanGender(value: unknown): PrivateIdentityGender | undefined {
  return typeof value === "string" && genderValues.has(value)
    ? (value as PrivateIdentityGender)
    : undefined;
}

// The self-described line only exists beside gender = "self_described"; the
// database CHECK enforces the same pairing.
function cleanGenderSelfDescribed(
  gender: PrivateIdentityGender | undefined,
  value: unknown,
): string | undefined {
  if (gender !== "self_described" || typeof value !== "string") return undefined;
  return cleanText(value, MAX_GENDER_SELF_DESCRIBED) || undefined;
}

function fromRow(row: Record<string, unknown>): PrivateIdentityRecord {
  return {
    ...(typeof row.date_of_birth === "string" && row.date_of_birth
      ? { dateOfBirth: row.date_of_birth }
      : {}),
    ...(typeof row.full_name === "string" && row.full_name
      ? { fullName: row.full_name }
      : {}),
    ...(typeof row.sex === "string" && sexValues.has(row.sex)
      ? { sex: row.sex as PrivateIdentitySex }
      : {}),
    ...(typeof row.gender === "string" && genderValues.has(row.gender)
      ? { gender: row.gender as PrivateIdentityGender }
      : {}),
    ...(typeof row.gender_self_described === "string" && row.gender_self_described
      ? { genderSelfDescribed: row.gender_self_described }
      : {}),
    createdAt:
      typeof row.created_at === "string" ? row.created_at : new Date(0).toISOString(),
    updatedAt:
      typeof row.updated_at === "string" ? row.updated_at : new Date(0).toISOString(),
  };
}

function claimError(
  code: unknown,
  error: unknown,
): Extract<CompleteOnboardingResult, { ok: false }> {
  const known =
    code === "invalid" ||
    code === "reserved" ||
    code === "taken" ||
    code === "already_has_handle"
      ? code
      : "storage";
  return {
    ok: false,
    code: known,
    error:
      typeof error === "string" && error
        ? error
        : "Something went wrong. Try again.",
  };
}

/** Onboarding is the handle claim. It asks nothing else. */
async function claimHandle(
  input: CompleteOnboardingInput,
): Promise<CompleteOnboardingResult> {
  const userId = cleanUserId(input.userId);
  if (!userId) return claimError("storage", null);
  const assessment = assessPubmaxxHandle(input.handle);
  if (!assessment.ok) return claimError(assessment.reason, assessment.error);
  const claimed = await identityHandleStore().claim(userId, assessment.handle);
  if (!claimed.ok) return claimError(claimed.code, claimed.error);
  return {
    ok: true,
    profileId: claimed.profileId,
    handle: claimed.handle,
    ...(claimed.foundingMemberNumber === undefined
      ? {}
      : { foundingMemberNumber: claimed.foundingMemberNumber }),
  };
}

const memoryPrivateIdentities = new Map<string, PrivateIdentityRecord>();

export const memoryPrivateIdentityStore: PrivateIdentityStore = {
  async read(userId) {
    const key = cleanUserId(userId);
    return memoryPrivateIdentities.get(key) ?? null;
  },

  async erase(userId) {
    const key = cleanUserId(userId);
    if (key) memoryPrivateIdentities.delete(key);
  },

  async updateDetails(userId, details) {
    const key = cleanUserId(userId);
    const profile = key ? await profileStore().getByUserId(key) : null;
    const previous = (key ? memoryPrivateIdentities.get(key) : null) ?? null;
    if (!profile) return null;
    const now = new Date().toISOString();
    const record: PrivateIdentityRecord = {
      ...(previous ?? {}),
      createdAt: previous?.createdAt ?? now,
      updatedAt: now,
    };
    if ("dateOfBirth" in details) {
      if (details.dateOfBirth) record.dateOfBirth = details.dateOfBirth;
      else delete record.dateOfBirth;
    }
    if ("fullName" in details) {
      const fullName = cleanFullName(details.fullName);
      if (fullName) record.fullName = fullName;
      else delete record.fullName;
    }
    if ("sex" in details) {
      const sex = cleanSex(details.sex);
      if (sex) record.sex = sex;
      else delete record.sex;
    }
    if ("gender" in details) {
      const gender = cleanGender(details.gender);
      if (gender) record.gender = gender;
      else delete record.gender;
      const selfDescribed = cleanGenderSelfDescribed(
        gender,
        details.genderSelfDescribed,
      );
      if (selfDescribed) record.genderSelfDescribed = selfDescribed;
      else delete record.genderSelfDescribed;
    }
    memoryPrivateIdentities.set(key, record);
    return record;
  },

  completeOnboarding: claimHandle,
};

export const supabasePrivateIdentityStore: PrivateIdentityStore = {
  async read(userId) {
    const key = cleanUserId(userId);
    if (!key) return null;
    const { data, error } = await requireSupabaseAdmin()
      .from(TABLE)
      .select("*")
      .eq("user_id", key)
      .limit(1);
    if (error) throw new Error(error.message);
    const row = (data ?? [])[0];
    return row ? fromRow(row as Record<string, unknown>) : null;
  },

  async erase(userId) {
    const key = cleanUserId(userId);
    if (!key) return;
    const { error } = await requireSupabaseAdmin()
      .from(TABLE)
      .delete()
      .eq("user_id", key);
    if (error) throw new Error(error.message);
  },

  async updateDetails(userId, details) {
    const key = cleanUserId(userId);
    if (!key) return null;
    const profile = await profileStore().getByUserId(key);
    if (!profile) return null;
    const current = await this.read(key);
    const row: Database["public"]["Tables"]["private_account_identities"]["Insert"] = {
      user_id: key,
      updated_at: new Date().toISOString(),
    };
    if ("dateOfBirth" in details) row.date_of_birth = details.dateOfBirth ?? null;
    if ("fullName" in details) {
      row.full_name = cleanFullName(details.fullName) ?? null;
    }
    if ("sex" in details) {
      row.sex = cleanSex(details.sex) ?? null;
    }
    if ("gender" in details) {
      const gender = cleanGender(details.gender);
      row.gender = gender ?? null;
      row.gender_self_described =
        cleanGenderSelfDescribed(gender, details.genderSelfDescribed) ?? null;
    }
    const table = requireSupabaseAdmin().from(TABLE);
    const write = current
      ? table.update(row).eq("user_id", key)
      : table.insert(row);
    const { data, error } = await write.select("*").limit(1);
    if (error) throw new Error(error.message);
    const updated = (data ?? [])[0];
    if (!updated) throw new Error("We couldn't save your details. Try again.");
    return fromRow(updated as Record<string, unknown>);
  },

  completeOnboarding: claimHandle,
};

export function privateIdentityStore(): PrivateIdentityStore {
  return selectStore(
    memoryPrivateIdentityStore,
    supabasePrivateIdentityStore,
  );
}

export function __resetMemoryPrivateIdentities(): void {
  memoryPrivateIdentities.clear();
}
