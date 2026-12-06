import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const email = /[\w.+%-]+@[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)*\.(?!jpg\b|jpeg\b|png\b|webp\b|svg\b)[A-Za-z]{2,}\b(?![\w-]|\.[A-Za-z0-9-])/i;

function datasets(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return datasets(path);
    return /\.(?:json|jsonl|geojson)$/i.test(entry.name) ? [path] : [];
  });
}

function hasPrivateText(value: unknown, field = ""): boolean {
  if (typeof value === "string") {
    return /drinker\s*:/i.test(value) || (/comment|note|description/i.test(field) && email.test(value));
  }
  if (Array.isArray(value)) return value.some((item) => hasPrivateText(item, field));
  if (value && typeof value === "object") {
    return Object.entries(value).some(([key, item]) => hasPrivateText(item, key));
  }
  return false;
}

it("does not publish emails in free text or imported drinker comments", () => {
  const root = join(process.cwd(), "public", "data");
  const leaks = datasets(root).filter((path) => {
    const contents = readFileSync(path, "utf8");
    const records: unknown = path.endsWith(".jsonl")
      ? contents.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line))
      : JSON.parse(contents);
    return hasPrivateText(records);
  });
  expect(leaks.map((path) => path.slice(root.length + 1))).toEqual([]);
});

it("scrubs free text and preserves venue contacts before export", async () => {
  const { spawnSync } = await import("node:child_process");
  const script = `
import csv, pathlib, sys, tempfile
sys.path.insert(0, "scripts")
from build_app_dataset import read_csv
from export_app_dataset_json import sanitize_record
with tempfile.TemporaryDirectory() as directory:
    path = pathlib.Path(directory) / "input.csv"
    with path.open("w", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=["comment", "price_gbp", "pub_url", "email", "description", "notes"])
        writer.writeheader()
        writer.writerow({"comment": "Drinker: someone@sample.org", "price_gbp": "4.50", "pub_url": "https://example.org/pub", "email": "booking@example.org", "description": "Ask person@example.org", "notes": "Contact person@example.org"})
    row = read_csv(path)[0]
    assert not row["comment"]
    assert row["price_gbp"] == "4.50"
    assert row["pub_url"] == "https://example.org/pub"
    assert row["email"] == "booking@example.org"
    assert row["description"] == "Ask "
    assert row["notes"] == "Contact "
record = sanitize_record({"comment": "Drinker: private", "email": "someone@sample.org", "pub_url": "https://example.org/pub"})
assert record == {"comment": "", "email": "someone@sample.org", "pub_url": "https://example.org/pub"}
record = sanitize_record({"comment": "dRinKer : private", "description": "Ask person@example.org", "data_quality_notes": "Contact person@example.org", "booking_link": "https://example.org/book?email=booking@example.org"})
assert record == {"comment": "", "description": "Ask ", "data_quality_notes": "Contact ", "booking_link": "https://example.org/book?email=booking@example.org"}
record = {"comment": "Good pint", "description": "Local pub", "email": "booking@example.org", "price_gbp": "4.50", "scraped_at": "2026-11-22", "pub_url": "https://example.org/pub"}
assert sanitize_record(dict(record)) == record
assert sanitize_record({"note": "Ask guest@example.org"}) == {"note": "Ask "}
record = sanitize_record({"description": "A pub in 1850. Give them a call at 020 7247 8933 to book. Open till 11.", "booking_link": "020 7247 8933"})
assert record == {"description": "A pub in 1850. Open till 11.", "booking_link": ""}
assert sanitize_record({"booking_link": "bookings@example.org"}) == {"booking_link": ""}
`;
  const result = spawnSync("python3", ["-c", script], { encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
});

it("splits a scraped contact line into phone, website, email and amenities", async () => {
  const { spawnSync } = await import("node:child_process");
  const script = `
import sys
sys.path.insert(0, "scripts")
from build_app_dataset import contact_values, first_nonblank, split_contact_line
parsed = split_contact_line("020 7987 4396 🌐 http://thegrapes.co.uk/ 🍽️ Food available ☀️ Beer garden available ⚽ Live sports shown ❓ Pub quiz available")
assert parsed["phone_number"] == "020 7987 4396"
assert parsed["website"] == "http://thegrapes.co.uk/"
assert parsed["food"] == parsed["beer_garden"] == parsed["live_sports"] == parsed["pub_quiz"] == "Yes"
assert "email" not in parsed
parsed = split_contact_line("📧 info@example.org 🌐 www.example-pub.co.uk 🎤 Karaoke nights")
assert parsed["phone_number"] == ""
assert parsed["email"] == "info@example.org"
assert parsed["website"] == "https://www.example-pub.co.uk"
assert parsed["karaoke"] == "Yes"
parsed = split_contact_line("🌐 https://example.co.uk 🍽️ Food available")
assert parsed["phone_number"] == ""
parsed = split_contact_line("🌐 no website 🍽️ Food available")
assert "website" not in parsed
assert parsed["food"] == "Yes"
row = {"email": "own@example.org", "website": "", "_contact_email": "parsed@example.org", "_contact_website": "https://parsed.example.org"}
assert first_nonblank(contact_values([row], "email")) == "own@example.org"
assert first_nonblank(contact_values([row], "website")) == "https://parsed.example.org"
`;
  const result = spawnSync("python3", ["-c", script], { encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
});

it("keeps the website and amenities from page_facts and never a phone or email", async () => {
  const { spawnSync } = await import("node:child_process");
  const script = `
import csv, re, sys
sys.path.insert(0, "scripts")
from build_app_dataset import assemble_records, prep
row = {"pub_name": "Test Arms", "address": "1 High St", "pint_name": "Lager", "price_gbp": "5.00", "latitude": "51.5", "longitude": "-0.1",
       "page_facts": "020 7987 4396 📧 info@example.org 🌐 www.example-pub.co.uk 🍽️ Food available"}
prepared = prep([row], "individual_pub_page")
assert prepared[0]["phone_number"] == ""
assert "_contact_email" not in prepared[0]
record = assemble_records(prepared)[0]
assert "phone_number" not in record and "email" not in record
assert record["website"] == "https://www.example-pub.co.uk"
assert record["food"] == "Yes"
assert "4396" not in str(record) and "info@example.org" not in str(record)
with open("data/pub_page_pint_prices.csv", newline="", encoding="utf-8") as handle:
    rows = list(csv.DictReader(handle))
assert "phone_number" not in rows[0] and "email" not in rows[0]
for facts in (r["page_facts"] for r in rows):
    assert "@" not in facts, facts
    assert not re.search(r"\\d[\\d\\s().-]{6,}\\d", facts.split("🌐")[0]), facts
`;
  const result = spawnSync("python3", ["-c", script], { encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
});
