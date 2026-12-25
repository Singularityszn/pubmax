import { describe, expect, it } from "vitest";

import { safePriceSourceHref } from "@/lib/priceSourceLink";

const HOSTILE = [
  "javascript:alert(1)",
  " JavaScript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:msgbox(1)",
  "/pubs/evil",
  "//evil.example/pint",
  "pint-prices.com/pub/1",
  "https://user:pass@evil.example/pint",
  "https://pint-prices.com@evil.example/pint",
  "ftp://pint-prices.com/pub",
  "",
] as const;

describe("the price source owner", () => {
  it.each(HOSTILE)("refuses %j as a link", (url) => {
    expect(safePriceSourceHref(url)).toBeNull();
  });
});
