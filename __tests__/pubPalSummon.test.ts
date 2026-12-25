import { describe, expect, it } from "vitest";

import { cancelPalVoiceStart, palVoiceCallMounted, readPalVoiceHost, requestPalVoiceStart, revokePalVoiceCall } from "@/lib/palVoiceHost";

describe("the map chip", () => {
  it("drops an ask no call has taken when the person leaves the call's pages or the account changes", () => {
    revokePalVoiceCall();
    requestPalVoiceStart("owner-a", { palName: "Ripley" });
    cancelPalVoiceStart("/map/manchester", "owner-a");
    expect(readPalVoiceHost()).toMatchObject({ startPending: true, startOwner: "owner-a" });
    cancelPalVoiceStart("/profile", "owner-a");
    expect(readPalVoiceHost()).toMatchObject({ startPending: false, startOwner: null });
    expect(palVoiceCallMounted(readPalVoiceHost(), "/map")).toBe(false);

    requestPalVoiceStart("owner-a", { palName: "Ripley" });
    cancelPalVoiceStart("/map", "owner-b");
    expect(readPalVoiceHost().startPending).toBe(false);

    // A page put in the background drops the ask, even on the map for the same account.
    requestPalVoiceStart("owner-a", { palName: "Ripley" });
    cancelPalVoiceStart("/map", "owner-a", true);
    expect(readPalVoiceHost()).toMatchObject({ startPending: false, startOwner: null });
    revokePalVoiceCall();
  });
});
