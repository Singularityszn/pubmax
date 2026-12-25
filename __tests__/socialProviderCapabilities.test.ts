import { describe, expect, it } from "vitest";

import { SOCIAL_PROVIDERS } from "@/lib/socialConnections";
import {
  readProviderCapabilities,
} from "@/lib/socialProviderCapabilities";

const CLOSED = {
  manual_link: false,
  oauth_identity: false,
  read_selected_content: false,
  publish: false,
};

describe("reading provider availability off the wire", () => {
  it("keeps what the server granted and grants nothing it did not say with a literal true", () => {
    const read = readProviderCapabilities({
      instagram: { manual_link: true, oauth_identity: "true", publish: 1 },
      website: { manual_link: true },
    });
    expect(read.instagram).toEqual({ ...CLOSED, manual_link: true });
    expect(read.website).toEqual({ ...CLOSED, manual_link: true });
    expect(read.x).toEqual(CLOSED);
  });

  it("closes every provider for a missing or malformed answer", () => {
    for (const value of [null, undefined, "providers", 7, []]) {
      const read = readProviderCapabilities(value);
      for (const provider of SOCIAL_PROVIDERS) expect(read[provider]).toEqual(CLOSED);
    }
  });
});
