import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CONTACT_MAILTO } from "@/lib/siteContact";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

function readFields(): Map<string, string> {
  const source = readFileSync(join(process.cwd(), "public/.well-known/security.txt"), "utf8");
  const fields = new Map<string, string>();
  for (const line of source.split(/\r?\n/)) {
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf(":");
    expect(separator, line).toBeGreaterThan(0);
    fields.set(line.slice(0, separator), line.slice(separator + 1).trim());
  }
  return fields;
}

describe("security.txt", () => {
  const fields = readFields();

  it("names the one public contact address and the canonical URL", () => {
    expect(fields.get("Contact")).toBe(CONTACT_MAILTO);
    expect(fields.get("Canonical")).toBe(`${PRODUCTION_SITE_ORIGIN}/.well-known/security.txt`);
  });

  it("carries an unexpired RFC 9116 Expires timestamp", () => {
    const expires = Date.parse(fields.get("Expires") ?? "");
    expect(Number.isFinite(expires)).toBe(true);
    expect(expires).toBeGreaterThan(Date.now());
  });
});
