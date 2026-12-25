import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/profile/PubmaxxAccountHub", () => ({
  default: () => createElement("div", null, "account hub"),
}));
vi.mock("@/components/wanted/WantedList", () => ({
  default: () => createElement("div", null, "wanted list"),
}));

import {
  generateMetadata as peopleMetadata,
} from "@/app/u/[handle]/people/[relation]/page";

describe("the people pages under /u", () => {
  it("keeps every people list out of search", async () => {
    for (const handle of ["you", "handle", "alice"]) {
      const metadata = await peopleMetadata({
        params: Promise.resolve({ handle, relation: "followers" }),
      });
      expect(metadata.robots).toEqual({ index: false, follow: false });
      expect(metadata.alternates?.canonical).toBeUndefined();
    }
  });
});
