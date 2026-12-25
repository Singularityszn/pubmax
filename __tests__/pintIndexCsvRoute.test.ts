import { describe, it, expect } from "vitest";

import { GET } from "@/app/pint-index/data.csv/route";

describe("GET /pint-index/data.csv", () => {
  it("returns a downloadable text/csv attachment", async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain(
      'filename="london-pint-index.csv"',
    );
    expect(res.headers.get("cache-control")).toContain("s-maxage");
  });
});
