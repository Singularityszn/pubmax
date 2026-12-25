import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { generateMetadata as historicMetadata } from "@/app/historic/page";

// The committed public snapshot is a genuine empty read. A populated fixture
// is exercised by the admission tests, independently of this display wording.
describe("the public discovery metadata", () => {
  it("keeps the unfiltered historic register crawlable past page one", async () => {
    const page = await historicMetadata({ searchParams: Promise.resolve({ page: "2", pm_entry: "uk" }) });
    expect(page.alternates?.canonical).toBe("/historic?page=2");
    expect(page.openGraph?.url).toBe("https://pubmaxxing.com/historic?page=2");
    const sorted = await historicMetadata({ searchParams: Promise.resolve({ page: "2", sort: "az" }) });
    expect(sorted.alternates?.canonical).toBe("/historic");
  });
});
