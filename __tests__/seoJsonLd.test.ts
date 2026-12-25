import { describe, it, expect } from "vitest";

import { serializeJsonLd } from "@/components/seo/JsonLd";

// Wave S1.3 — the JSON-LD serializer must be safe to inline inside an HTML
// <script>: HTML-significant characters escape to \uXXXX, and the result stays
// valid JSON that round-trips back to the original data.

describe("serializeJsonLd", () => {
  it("escapes < > & so markup can't break out of the script element", () => {
    const out = serializeJsonLd({ name: "The Dog <script> & Duck > pub" });
    expect(out).not.toContain("<");
    expect(out).not.toContain(">");
    expect(out).not.toContain("&"); // raw ampersand is always escaped
    expect(out).toContain("\\u003c");
    expect(out).toContain("\\u003e");
    expect(out).toContain("\\u0026");
    // A literal closing </script> can never appear in the output.
    expect(out.toLowerCase()).not.toContain("</script>");
  });
});
