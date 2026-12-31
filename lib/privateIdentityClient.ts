import {
  accountBoundFetch,
  type AccountAuthSnapshot,
  type AccountBoundRequest,
} from "@/lib/accountBoundFetch";
import {
  PRIVATE_IDENTITY_GENDER_VALUES,
  PRIVATE_IDENTITY_SEX_VALUES,
  type PrivateIdentityGender,
  type PrivateIdentitySex,
} from "@/lib/privateIdentity";

type PrivateIdentityLoadResult =
  | {
      status: "ready";
      dateOfBirth: string;
      fullName: string;
      sex: "" | PrivateIdentitySex;
      gender: "" | PrivateIdentityGender;
      genderSelfDescribed: string;
    }
  | { status: "unavailable"; error: string };

export async function loadPrivateIdentity(
  auth: AccountAuthSnapshot,
  request: AccountBoundRequest = fetch,
  signal?: AbortSignal,
): Promise<PrivateIdentityLoadResult> {
  try {
    const response = await accountBoundFetch(
      auth,
      "/api/identity/onboarding",
      { cache: "no-store", signal },
      request,
    );
    const body = (await response.json().catch(() => ({}))) as {
      dateOfBirth?: unknown;
      fullName?: unknown;
      sex?: unknown;
      gender?: unknown;
      genderSelfDescribed?: unknown;
      error?: unknown;
    };
    if (!response.ok) {
      return {
        status: "unavailable",
        error:
          typeof body.error === "string"
            ? body.error
            : "Couldn't load private details. Try again.",
      };
    }
    return {
      status: "ready",
      dateOfBirth: typeof body.dateOfBirth === "string" ? body.dateOfBirth : "",
      fullName: typeof body.fullName === "string" ? body.fullName : "",
      sex:
        typeof body.sex === "string" &&
        PRIVATE_IDENTITY_SEX_VALUES.includes(body.sex as PrivateIdentitySex)
          ? (body.sex as PrivateIdentitySex)
          : "",
      gender:
        typeof body.gender === "string" &&
        PRIVATE_IDENTITY_GENDER_VALUES.includes(
          body.gender as PrivateIdentityGender,
        )
          ? (body.gender as PrivateIdentityGender)
          : "",
      genderSelfDescribed:
        typeof body.genderSelfDescribed === "string"
          ? body.genderSelfDescribed
          : "",
    };
  } catch (error) {
    return {
      status: "unavailable",
      error:
        (error as { name?: unknown })?.name === "AbortError"
          ? "Private details loading was interrupted."
          : "Couldn't load private details. Try again.",
    };
  }
}
