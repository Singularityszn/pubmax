// The public profile payload must never carry private account identity:
// email, date of birth, age, gender, sex, or full name live only behind the
// owner-authenticated /api/identity/onboarding read. This walks the real
// stores: onboard an account with every private field, then read its public
// profile as an anonymous caller.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => false,
    requiresSupabaseStore: () => false,
  };
});

const authState = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return { ...actual, callerUserId: async () => authState.userId };
});

import { PATCH, POST } from "@/app/api/identity/onboarding/route";
import { GET as getContribution } from "@/app/api/pint-drops/[id]/route";
import { GET as getProfile } from "@/app/api/profiles/[handle]/route";
import { __resetMemoryIdentityHandles } from "@/lib/identityHandleStore";
import { pintDropAuthorityKey } from "@/lib/pintDropAuthority.server";
import { addPintDrop, __resetPintDrops, type PintDrop } from "@/lib/pintDrops";
import { memoryPintDropStore } from "@/lib/pintDropsStore";
import { __resetMemoryPrivateIdentities } from "@/lib/privateIdentityStore";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";

function onboardingRequest(method: string, body: unknown): Request {
  return new Request("http://localhost/api/identity/onboarding", {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  authState.userId = null;
  __resetMemoryProfiles();
  __resetMemoryIdentityHandles();
  __resetMemoryPrivateIdentities();
  __resetPintDrops();
});

describe("public profile privacy", () => {
  it("excludes every private identity field from the public payload", async () => {
    authState.userId = "user-1";
    const onboarded = await POST(
      onboardingRequest("POST", {
        handle: "night_person",
        dateOfBirth: "1990-01-01",
        fullName: "Private Name",
        sex: "female",
      }),
    );
    expect(onboarded.status).toBe(201);
    const saved = await PATCH(
      onboardingRequest("PATCH", {
        gender: "self_described",
        genderSelfDescribed: "genderfluid",
      }),
    );
    expect(saved.status).toBe(200);

    authState.userId = null;
    const response = await getProfile(
      new Request("http://localhost/api/profiles/night_person"),
      { params: Promise.resolve({ handle: "night_person" }) },
    );
    expect(response.status).toBe(200);
    const raw = await response.text();

    for (const leak of [
      "dateOfBirth",
      "date_of_birth",
      "1990-01-01",
      "gender",
      '"sex"',
      "genderfluid",
      "Private Name",
      "fullName",
      "email",
    ]) {
      expect(raw).not.toContain(leak);
    }
  });
});

it("publishes one badge at three independently confirmed pubs and follows moderation", async () => {
  authState.userId = "badge-owner";
  const handle = "badge_owner";
  expect((await POST(onboardingRequest("POST", { handle }))).status).toBe(201);
  authState.userId = null;
  const venues = ["venue-cnzol4", "venue-1vle947", "venue-16pnwmm"];
  const now = new Date().toISOString();

  function report(venueId: string, id: string, patch: Partial<PintDrop> = {}) {
    addPintDrop({
      id, venueId, handle, authorityKey: pintDropAuthorityKey(venueId, "badge-owner"),
      drink: "Lager", priceGbp: 5, priceEvidence: "unchecked", measure: "pint",
      passedDownNote: "", era: "", provenance: "contributor", status: "visible",
      visibility: "public", createdAt: now, ...patch,
    });
  }

  async function confirm(venueId: string, id: string, peer: Partial<PintDrop> = {}) {
    report(venueId, id);
    report(venueId, `${id}-peer`, {
      handle: "second_drinker",
      authorityKey: pintDropAuthorityKey(venueId, "other-account"),
      ...peer,
    });
    await memoryPintDropStore.confirm([id, `${id}-peer`], {
      confirmationId: id, confirmedAt: now, basis: "second_reporter", confirmingDropId: `${id}-peer`,
    });
  }

  async function publicProfile() {
    const response = await getProfile(new Request(`http://localhost/api/profiles/${handle}`), {
      params: Promise.resolve({ handle }),
    });
    expect(response.status).toBe(200);
    return response.json();
  }

  async function publicContribution(id: string) {
    const response = await getContribution(new Request(`http://localhost/api/pint-drops/${id}`), {
      params: Promise.resolve({ id }),
    });
    expect(response.status).toBe(200);
    return response.json();
  }

  await confirm(venues[0]!, "first-pair");
  await confirm(venues[0]!, "repeat-pair");
  await confirm("venue-7dqmn6", "alias-pair");
  await confirm(venues[1]!, "second-pair");
  report(venues[2]!, "unchecked-bill", { vibeTags: ["quiet pint"] });
  report(venues[2]!, "bill-match-without-independent-approval", { priceEvidence: "receipt" });
  await confirm(venues[2]!, "self-pair", { authorityKey: pintDropAuthorityKey(venues[2]!, "badge-owner") });
  await confirm(venues[2]!, "pending-pair", { status: "pending" });
  expect((await publicProfile()).profile.verifiedContributor).toBeUndefined();

  await confirm(venues[2]!, "third-pair", { visibility: "anonymous" });
  const earned = await publicProfile();
  expect(earned.profile.verifiedContributor).toBe(true);
  const contribution = await publicContribution("third-pair");
  expect(contribution.drop.verifiedContributor).toBe(true);
  expect((await publicContribution("third-pair-peer")).drop.verifiedContributor).toBeUndefined();
  for (const privateValue of ["third-pair", "second_drinker", "badge-owner", "authorityKey", "receiptPhotoKey"]) {
    expect(JSON.stringify(earned)).not.toContain(privateValue);
  }
  for (const privateValue of ["third-pair-peer", "second_drinker", "badge-owner", "authorityKey", "receiptPhotoKey"]) {
    expect(JSON.stringify(contribution)).not.toContain(privateValue);
  }

  await memoryPintDropStore.moderate("first-pair", "hidden");
  expect((await publicProfile()).profile.verifiedContributor).toBe(true);
  await memoryPintDropStore.moderate("third-pair-peer", "hidden");
  expect((await publicProfile()).profile.verifiedContributor).toBeUndefined();
  await memoryPintDropStore.moderate("third-pair-peer", "visible");
  expect((await publicProfile()).profile.verifiedContributor).toBe(true);
  await memoryProfileStore.update(handle, { visibility: "private" });
  expect((await publicProfile()).profile.verifiedContributor).toBeUndefined();
  expect((await publicContribution("third-pair")).drop.verifiedContributor).toBeUndefined();
});

it("reports a failed profile read separately from a missing profile", async () => {
  const read = vi.spyOn(memoryProfileStore, "getByHandle").mockRejectedValueOnce(new Error("offline"));
  try {
    const response = await getProfile(new Request("http://localhost/api/profiles/missing"), {
      params: Promise.resolve({ handle: "missing" }),
    });
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: "STORE_UNAVAILABLE", retryable: true });
  } finally {
    read.mockRestore();
  }
});
