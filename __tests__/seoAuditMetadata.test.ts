import { describe, expect, it } from "vitest";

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

  it("gives the listed pubs their own title and address", async () => {
    const listed = await historicMetadata({ searchParams: Promise.resolve({ listed: "1", page: "2" }) });
    expect(listed.title).toBe("Listed pubs in London, page 2");
    expect(listed.alternates?.canonical).toBe("/historic?listed=1&page=2");
    const narrowed = await historicMetadata({ searchParams: Promise.resolve({ listed: "1", borough: "Camden" }) });
    expect(narrowed.alternates?.canonical).toBe("/historic?listed=1");
  });
});
