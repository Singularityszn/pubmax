import "server-only";

import { publicApiError } from "@/lib/apiError";
import { openToNewPeopleStore } from "@/lib/openToNewPeopleStore.server";
import { requireVerifiedSocialActor } from "@/lib/socialAccessServer";
import { socialCrewActor, socialCrewBody, socialCrewPrivateJson } from "@/lib/socialCrewHttp";

export async function openToNewPeoplePreference(request: Request, write: boolean): Promise<Response> {
  const authority = await socialCrewActor(await requireVerifiedSocialActor(request), write);
  if (!authority.ok) return authority.response;
  try {
    const store = openToNewPeopleStore();
    if (write) {
      const input = await socialCrewBody(request);
      if (!input.ok) return input.response;
      if (Object.keys(input.body).length !== 1 || typeof input.body.openToNewPeople !== "boolean") {
        return publicApiError("Choose whether you’re open to new people.", "INVALID_PREFERENCE", 422);
      }
      await store.set(authority.actor.accountId, input.body.openToNewPeople);
      return socialCrewPrivateJson({ openToNewPeople: input.body.openToNewPeople });
    }
    return socialCrewPrivateJson({ openToNewPeople: await store.get(authority.actor.accountId) });
  } catch {
    return publicApiError(write ? "We couldn't save that. Try again." : "We couldn't load that. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
