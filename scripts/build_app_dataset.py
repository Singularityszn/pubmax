#!/usr/bin/env python3
"""Build one deduped, app-ready CSV from the extracted Pint Prices files."""

from __future__ import annotations

import csv
import hashlib
import json
import math
import re
import subprocess
import sys
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable
from urllib.parse import quote

from price_privacy import sanitize_record


DATA = Path("data")
ANOMALY_BOROUGHS = {"Havering", "Hillingdon", "Redbridge"}
LONDON_LAT_MIN, LONDON_LAT_MAX = 51.26, 51.72
LONDON_LON_MIN, LONDON_LON_MAX = -0.55, 0.30
DECISION_SCRIPT = Path(__file__).resolve().with_name(
    "resolve_postcode_coordinate_decisions.mjs"
)
DECISION_INPUT_FILES = [
    DATA / "pint_prices_canonical_enriched.csv",
    DATA / "borough_embedded_pint_prices.csv",
    DATA / "pub_page_pint_prices.csv",
    DATA / "osm" / "uk" / "uk_osm_pubs.json",
    DATA / "postcode_coordinate_corrections.json",
    DATA / "postcode_coordinate_quarantine.json",
    DATA / "postcode_coordinate_exceptions.json",
    DATA / "pint_price_rereads.jsonl",
]
DECISION_REPORT = DATA / "postcode_coordinate_build_report.json"
PRICE_REREADS_FILE = DATA / "pint_price_rereads.jsonl"
PRICED_INDEX_EXCLUSIONS_FILE = DATA / "priced_index_excluded_venues.json"
EXPECTED_COLUMNS = [
    "borough",
    "rank",
    "pub_key",
    "pub_name",
    "name",
    "address",
    "pint_name",
    "price_text",
    "price_gbp",
    "pint_position_for_pub",
    "pub_url",
    "constructed_pub_url",
    "borough_url",
    "estimated_average_price_text",
    "latitude",
    "longitude",
    "distance",
    "phone_number",
    "email",
    "website",
    "booking_link",
    "image_url",
    "description",
    "comment",
    "food",
    "cocktails",
    "beer_garden",
    "live_sports",
    "live_music",
    "pub_quiz",
    "darts",
    "pool",
    "happy_hour",
    "karaoke",
    "cool",
    "locality",
    "scraped_at",
]
CSV_MISSING_VALUES = {
    "",
    "#N/A",
    "#N/A N/A",
    "#NA",
    "-1.#IND",
    "-1.#QNAN",
    "-NaN",
    "-nan",
    "1.#IND",
    "1.#QNAN",
    "<NA>",
    "N/A",
    "NA",
    "NULL",
    "NaN",
    "None",
    "n/a",
    "nan",
    "null",
}


def clean(value: object) -> str:
    if value is None or (
        isinstance(value, float) and math.isnan(value)
    ):
        return ""
    return " ".join(str(value).split()).strip()


def first_nonblank(values: Iterable[object]) -> object:
    for value in values:
        text = clean(value)
        if text:
            return value if isinstance(value, (int, float)) else text
    return ""


def join_unique(values: Iterable[object]) -> str:
    output: list[str] = []
    seen: set[str] = set()
    for value in values:
        text = clean(value)
        if not text or text.lower() == "nan" or text in seen:
            continue
        seen.add(text)
        output.append(text)
    return "|".join(output)


# The individual pub-page extract keeps the rest of the scraped contact line
# in `page_facts`: a `🌐` website and amenity segments, with the phone and
# email already removed. `split_contact_line` gives each real column its part.
# The parsed website and amenity flags merge as fallbacks only - a row's own
# column value always wins. A public file never carries a phone or email.
_CONTACT_SEGMENT_COLUMNS = {
    "🌐": "website",
    "📧": "email",
    "🍽": "food",
    "🍹": "cocktails",
    "☀": "beer_garden",
    "⚽": "live_sports",
    "🎸": "live_music",
    "❓": "pub_quiz",
    "🎯": "darts",
    "🎱": "pool",
    "⏰": "happy_hour",
    "🎤": "karaoke",
    "😎": "cool",
}
_CONTACT_SEGMENT_PATTERN = re.compile(
    r"(["
    + "".join(_CONTACT_SEGMENT_COLUMNS)
    + r"])\ufe0f?\s*(.*?)(?=\s*["
    + "".join(_CONTACT_SEGMENT_COLUMNS)
    + r"]|\s*$)"
)
_CONTACT_PHONE_PATTERN = re.compile(r"^\s*([+\d][\d\s().\-]*\d)\s*")
_CHAIN_HOMEPAGE_PATTERN = re.compile(r"^https?://(www\.)?greeneking\.co\.uk/?$")
_BARE_DOMAIN_PATTERN = re.compile(r"^[a-zA-Z0-9][a-zA-Z0-9.\-]*\.[a-zA-Z]{2,}(/.*)?$")


def website_value(value: object) -> str:
    """A website column holds a link or nothing. A bare domain is dead to
    `firstHttp`; give it the scheme the link needs to publish. Anything else
    (`no website`, prose) is not a website, and a chain's homepage is no one
    pub's own link."""
    text = clean(value)
    if "://" not in text:
        text = f"https://{text}" if _BARE_DOMAIN_PATTERN.match(text) else ""
    return "" if _CHAIN_HOMEPAGE_PATTERN.match(text) else text


def split_contact_line(value: str) -> dict[str, str]:
    """Split a scraped contact line into the columns it claims."""
    parsed: dict[str, str] = {"phone_number": ""}
    remaining = value
    phone = _CONTACT_PHONE_PATTERN.match(remaining)
    if phone and sum(char.isdigit() for char in phone.group(1)) >= 7:
        parsed["phone_number"] = phone.group(1).strip()
        remaining = remaining[phone.end() :]
    for match in _CONTACT_SEGMENT_PATTERN.finditer(remaining):
        column = _CONTACT_SEGMENT_COLUMNS[match.group(1)]
        text = match.group(2).strip()
        if column == "website":
            text = website_value(text)
            if text:
                parsed.setdefault(column, text)
        elif column == "email":
            parsed.setdefault(column, text)
        else:
            parsed[column] = "Yes"
    return parsed


def contact_values(rows: Iterable[dict[str, object]], field: str) -> list[object]:
    """A column's own values first, then the values its contact-line blob parsed out."""
    return [*values(rows, field), *values(rows, f"_contact_{field}")]


def price_num(value: object) -> float | None:
    try:
        parsed = float(str(value).replace("£", "").strip())
        return round(parsed, 2) if math.isfinite(parsed) else None
    except (TypeError, ValueError):
        return None


def pub_url_from_fields(address: str, pub_name: str) -> str:
    if not address or not pub_name:
        return ""
    return (
        f"https://www.pint-prices.com/pub/"
        f"{quote(address, safe='')}/{quote(pub_name, safe='')}"
    )


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_csv(
    path: Path,
    *,
    numeric_fields: set[str] | None = None,
) -> list[dict[str, object]]:
    with path.open("r", encoding="utf-8", newline="") as handle:
        rows: list[dict[str, object]] = [sanitize_record(dict(row)) for row in csv.DictReader(handle)]
    for row in rows:
        for field, raw_value in row.items():
            if clean(raw_value) in CSV_MISSING_VALUES:
                row[field] = None
        for field in numeric_fields or set():
            value = clean(row.get(field))
            try:
                row[field] = float(value) if value else None
            except ValueError:
                row[field] = value
    return rows


def prep(
    rows: Iterable[dict[str, object]],
    source: str,
) -> list[dict[str, object]]:
    prepared: list[dict[str, object]] = []
    for original in rows:
        row = dict(original)
        for column in EXPECTED_COLUMNS:
            row.setdefault(column, "")

        row["source_dataset"] = source
        row["price_gbp_num"] = price_num(row["price_gbp"])
        row["pub_name_clean"] = clean(row["pub_name"]) or clean(row["name"])
        row["address_clean"] = clean(row["address"])
        row["pint_name_clean"] = clean(row["pint_name"])
        row["latitude_clean"] = clean(row["latitude"])
        row["longitude_clean"] = clean(row["longitude"])
        row["dedupe_key"] = (
            str(row["pub_name_clean"]).lower(),
            str(row["address_clean"]).lower(),
            row["latitude_clean"],
            row["longitude_clean"],
            str(row["pint_name_clean"]).lower(),
            row["price_gbp_num"],
        )
        for column, text in split_contact_line(clean(row.get("page_facts"))).items():
            if column not in ("phone_number", "email") and text:
                row[f"_contact_{column}"] = text
        prepared.append(row)
    return prepared


def values(rows: Iterable[dict[str, object]], field: str) -> list[object]:
    return [row.get(field, "") for row in rows]


def assemble_records(
    prepared_rows: Iterable[dict[str, object]],
) -> list[dict[str, object]]:
    groups: dict[tuple[object, ...], list[dict[str, object]]] = defaultdict(list)
    for row in prepared_rows:
        groups[row["dedupe_key"]].append(row)

    records: list[dict[str, object]] = []
    for group in groups.values():
        visible = [
            row
            for row in group
            if row["source_dataset"]
            == "canonical_borough_leaderboard_enriched"
        ]
        raw = [
            row
            for row in group
            if row["source_dataset"] == "borough_embedded_map_data_raw"
        ]
        pub = [
            row
            for row in group
            if row["source_dataset"] == "individual_pub_page"
        ]
        preferred = [*visible, *raw, *pub]

        boroughs_visible = join_unique(values(visible, "borough"))
        raw_boroughs = {
            clean(value)
            for value in values(raw, "borough")
            if clean(value)
        }
        anomaly_hits = sorted(raw_boroughs & ANOMALY_BOROUGHS)
        non_anomaly_raw = [
            row for row in raw if row["borough"] not in ANOMALY_BOROUGHS
        ]
        quality_notes: list[str] = []
        if anomaly_hits:
            quality_notes.append("raw_embedded_includes_site_anomaly_borough")
        if not visible:
            quality_notes.append("not_visible_in_borough_leaderboard")
        if not pub:
            quality_notes.append("not_found_on_individual_pub_page_extract")
        if not first_nonblank(
            values(preferred, "latitude_clean")
        ) or not first_nonblank(values(preferred, "longitude_clean")):
            quality_notes.append("missing_coordinates")

        pub_name = clean(first_nonblank(values(preferred, "pub_name_clean")))
        address = clean(first_nonblank(values(preferred, "address_clean")))
        constructed_pub_url = clean(
            first_nonblank(values(preferred, "constructed_pub_url"))
        ) or pub_url_from_fields(address, pub_name)
        trusted_group_boroughs = [
            row["borough"]
            for row in group
            if row["borough"] not in ANOMALY_BOROUGHS
        ]

        records.append(
            {
                "app_price_id": f"app_price_{len(records) + 1:06d}",
                "pub_name": pub_name,
                "pint_name": first_nonblank(
                    values(preferred, "pint_name_clean")
                ),
                "price_gbp": first_nonblank(
                    values(preferred, "price_gbp_num")
                ),
                "price_text": first_nonblank(
                    values(preferred, "price_text")
                ),
                "address": address,
                "latitude": first_nonblank(
                    values(preferred, "latitude_clean")
                ),
                "longitude": first_nonblank(
                    values(preferred, "longitude_clean")
                ),
                "boroughs_visible": boroughs_visible,
                "boroughs_raw_embedded": join_unique(
                    values(raw, "borough")
                ),
                "boroughs_raw_embedded_non_anomaly": join_unique(
                    values(non_anomaly_raw, "borough")
                ),
                "boroughs_raw_embedded_site_anomaly": "|".join(
                    anomaly_hits
                ),
                "boroughs_all_sources": join_unique(
                    values(group, "borough")
                ),
                # Embedded source glitches stamped hundreds of unrelated pubs
                # with anomaly boroughs. Leave the field blank when no trusted
                # source exists; geometric export assigns the true borough.
                "primary_borough": first_nonblank(
                    values(visible, "borough")
                )
                or first_nonblank(values(non_anomaly_raw, "borough"))
                or first_nonblank(trusted_group_boroughs),
                "rank_visible_borough": first_nonblank(
                    values(visible, "rank")
                ),
                "estimated_average_price_text": first_nonblank(
                    values(visible, "estimated_average_price_text")
                ),
                "pub_url": first_nonblank(
                    values(preferred, "pub_url")
                )
                or constructed_pub_url,
                "constructed_pub_url": constructed_pub_url,
                "borough_urls": join_unique(
                    values(preferred, "borough_url")
                ),
                "pub_key": first_nonblank(values(preferred, "pub_key")),
                "pint_position_for_pub": first_nonblank(
                    values(preferred, "pint_position_for_pub")
                ),
                "website": first_nonblank(
                    website_value(v)
                    for v in contact_values(preferred, "website")
                ),
                "booking_link": first_nonblank(
                    values(preferred, "booking_link")
                ),
                "image_url": first_nonblank(
                    values(preferred, "image_url")
                ),
                "description": first_nonblank(
                    values(preferred, "description")
                ),
                "comment": first_nonblank(values(preferred, "comment")),
                "food": first_nonblank(contact_values(preferred, "food")),
                "cocktails": first_nonblank(
                    contact_values(preferred, "cocktails")
                ),
                "beer_garden": first_nonblank(
                    contact_values(preferred, "beer_garden")
                ),
                "live_sports": first_nonblank(
                    contact_values(preferred, "live_sports")
                ),
                "live_music": first_nonblank(
                    contact_values(preferred, "live_music")
                ),
                "pub_quiz": first_nonblank(
                    contact_values(preferred, "pub_quiz")
                ),
                "darts": first_nonblank(contact_values(preferred, "darts")),
                "pool": first_nonblank(contact_values(preferred, "pool")),
                "happy_hour": first_nonblank(
                    contact_values(preferred, "happy_hour")
                ),
                "karaoke": first_nonblank(contact_values(preferred, "karaoke")),
                "cool": first_nonblank(contact_values(preferred, "cool")),
                "locality": first_nonblank(values(preferred, "locality")),
                "source_datasets": join_unique(
                    values(group, "source_dataset")
                ),
                "source_row_count": len(group),
                "visible_borough_source_row_count": len(visible),
                "raw_embedded_source_row_count": len(raw),
                "individual_pub_page_source_row_count": len(pub),
                "has_visible_borough_row": bool(visible),
                "has_raw_embedded_map_row": bool(raw),
                "has_individual_pub_page_row": bool(pub),
                "is_clean_canonical_app_row": bool(visible)
                and bool(first_nonblank(values(preferred, "latitude_clean")))
                and bool(
                    first_nonblank(values(preferred, "longitude_clean"))
                ),
                "data_quality_notes": "|".join(quality_notes),
                "scraped_at_values": join_unique(
                    values(preferred, "scraped_at")
                ),
            }
        )
    return records


def record_sort_key(record: dict[str, object]) -> tuple[object, ...]:
    price = record["price_gbp"]
    return (
        not bool(record["is_clean_canonical_app_row"]),
        str(record["primary_borough"]),
        str(record["pub_name"]),
        str(record["pint_name"]),
        price is None or price == "",
        0 if price is None or price == "" else float(price),
    )


def in_london_bounds(row: dict[str, object]) -> bool:
    try:
        latitude = float(str(row["latitude"]))
        longitude = float(str(row["longitude"]))
    except (TypeError, ValueError):
        return False
    return (
        LONDON_LAT_MIN <= latitude <= LONDON_LAT_MAX
        and LONDON_LON_MIN <= longitude <= LONDON_LON_MAX
    )


def _priced_index_exclusion_key(name: object, address: object) -> tuple[str, str]:
    return (
        str(name if name is not None else "").strip().lower(),
        str(address if address is not None else "").strip().lower(),
    )


def drop_priced_index_exclusions(
    app: list[dict[str, object]],
) -> list[dict[str, object]]:
    """Drop rows a proven non-drinking venue (see #1463): a hand-curated,
    name+address denylist a scraped price source cannot tell apart from a
    real pub. scripts/lib/pricedIndexExclusions.mjs is the JS mirror of the
    same rule over the same file, applied to the already-built dataset by
    scripts/validate-data.mjs.
    """
    if not PRICED_INDEX_EXCLUSIONS_FILE.exists():
        return app
    exclusions = json.loads(PRICED_INDEX_EXCLUSIONS_FILE.read_text(encoding="utf-8"))
    excluded_keys = {
        _priced_index_exclusion_key(entry.get("name"), entry.get("address"))
        for entry in exclusions
    }
    return [
        row
        for row in app
        if _priced_index_exclusion_key(row.get("pub_name"), row.get("address"))
        not in excluded_keys
    ]


def latest_read(value: object) -> datetime | None:
    """The newest instant in a row's `scraped_at_values`, or None."""
    instants = []
    for part in clean(value).split("|"):
        try:
            instant = datetime.fromisoformat(part.replace("Z", "+00:00"))
        except ValueError:
            continue
        instants.append(instant if instant.tzinfo else instant.replace(tzinfo=timezone.utc))
    return max(instants, default=None)


def apply_price_rereads(app: list[dict[str, object]]) -> None:
    """Apply what scripts/refresh_pint_price_observations.mjs read after the
    extracts. A read belongs to the listing, drink and extract price it names,
    never to a row number, so its day and its moved price cannot reach a row
    nobody read. An extract row that is newer than the read keeps its own figure
    and day."""
    rows_by_read: dict[tuple[object, ...], list[dict[str, object]]] = defaultdict(list)
    for row in app:
        rows_by_read[(row["pub_url"], row["pint_name"], row["price_gbp"])].append(row)
    for line in PRICE_REREADS_FILE.read_text(encoding="utf-8").splitlines():
        read = json.loads(line)
        rows = rows_by_read.get((read["pubUrl"], read["pint"], read["extractPrice"]))
        if not rows:
            raise RuntimeError(
                f"{PRICE_REREADS_FILE}: the extracts no longer hold {read['pint']} "
                f"at £{read['extractPrice']:.2f} for {read['pubUrl']}, which was read "
                f"on {read['readAt']}. Delete that line, then build again."
            )
        read_at = latest_read(read["readAt"])
        if read_at is None:
            raise RuntimeError(f"{PRICE_REREADS_FILE}: {read['readAt']} is not a date")
        for row in rows:
            extracted_at = latest_read(row["scraped_at_values"])
            if extracted_at and extracted_at > read_at:
                continue
            row["scraped_at_values"] = read["readAt"]
            if "price" in read:
                row["price_gbp"] = float(read["price"])
                row["price_text"] = f"£{read['price']:.2f}"


def apply_postcode_coordinate_decisions(
    app: list[dict[str, object]],
) -> tuple[list[dict[str, object]], dict[str, object]]:
    product_candidates = [row for row in app if in_london_bounds(row)]
    result = subprocess.run(
        ["node", str(DECISION_SCRIPT)],
        input=json.dumps(product_candidates, ensure_ascii=False),
        text=True,
        capture_output=True,
        check=False,
    )
    if result.returncode != 0:
        if result.stderr:
            print(result.stderr.rstrip(), file=sys.stderr)
        raise SystemExit(result.returncode)

    decisions = json.loads(result.stdout)
    rows_by_id = {
        str(row["app_price_id"]): row
        for row in app
    }
    for correction in decisions["appliedCorrections"]:
        app_price_id = correction["appPriceId"]
        row = rows_by_id.get(app_price_id)
        if row is None:
            raise RuntimeError(
                f"validated correction {app_price_id} no longer matches one row"
            )
        for field, value in correction["changes"].items():
            row[field] = str(value) if field in {"latitude", "longitude"} else value
        notes = [
            note
            for note in clean(row["data_quality_notes"]).split("|")
            if note
        ]
        if correction["dataQualityNote"] not in notes:
            notes.append(correction["dataQualityNote"])
        row["data_quality_notes"] = "|".join(notes)

    quarantined_ids: set[str] = set()
    for quarantine in decisions["appliedQuarantines"]:
        app_price_id = quarantine["appPriceId"]
        quarantined_ids.add(app_price_id)
        print(
            "[postcode-coordinate quarantine] "
            f"{app_price_id} {quarantine['pubName']} {quarantine['postcode']} "
            f"@ {quarantine['latitude']},{quarantine['longitude']}: "
            f"{quarantine['reason']}"
        )

    report = {
        "inputs": {
            str(path): {"sha256": sha256_file(path)}
            for path in DECISION_INPUT_FILES
        },
        "checkedRows": decisions["checkedRows"],
        "outwardCodeReferences": decisions["referenceCount"],
        "corrections": decisions["appliedCorrections"],
        "quarantines": decisions["appliedQuarantines"],
    }
    return (
        [
            row
            for row in app
            if str(row["app_price_id"]) not in quarantined_ids
        ],
        report,
    )


def write_csv(path: Path, rows: list[dict[str, object]]) -> None:
    if not rows:
        raise RuntimeError("app dataset cannot be empty")
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(
            handle,
            fieldnames=list(rows[0]),
            extrasaction="ignore",
        )
        writer.writeheader()
        writer.writerows(rows)


def extract_rows() -> list[dict[str, object]]:
    """The app rows as the three extracts state them, before any later read."""
    all_rows = [
        *prep(
            read_csv(
                DATA / "pint_prices_canonical_enriched.csv",
                numeric_fields={"latitude", "longitude"},
            ),
            "canonical_borough_leaderboard_enriched",
        ),
        *prep(
            read_csv(
                DATA / "borough_embedded_pint_prices.csv",
                numeric_fields={"latitude", "longitude", "price_text"},
            ),
            "borough_embedded_map_data_raw",
        ),
        *prep(
            read_csv(
                DATA / "pub_page_pint_prices.csv",
                numeric_fields={"latitude", "longitude"},
            ),
            "individual_pub_page",
        ),
    ]
    app = sorted(assemble_records(all_rows), key=record_sort_key)
    for index, row in enumerate(app, start=1):
        row["app_price_id"] = f"app_price_{index:06d}"
    return app


def main() -> None:
    app = extract_rows()
    if "--print-extract-reads" in sys.argv[1:]:
        # What the refresh script reads each listing against.
        json.dump(
            [
                {
                    "pubUrl": row["pub_url"],
                    "pint": row["pint_name"],
                    "extractPrice": row["price_gbp"],
                    "readAt": row["scraped_at_values"],
                }
                for row in app
                if isinstance(row["price_gbp"], float)
            ],
            sys.stdout,
            ensure_ascii=False,
        )
        return

    apply_price_rereads(app)

    # Applied AFTER ids are assigned, mirroring the postcode-coordinate
    # quarantine below: dropping a row here never renumbers any other row, so
    # the id-keyed decision registries (quarantine/correction/exception) stay
    # untouched by an exclusion decided independently of them.
    app = drop_priced_index_exclusions(app)

    app, decision_report = apply_postcode_coordinate_decisions(app)
    output_path = DATA / "pint_prices_app_dataset.csv"
    write_csv(output_path, app)
    decision_report["output"] = {
        "path": str(output_path),
        "sha256": sha256_file(output_path),
        "rows": len(app),
    }
    DECISION_REPORT.write_text(
        json.dumps(decision_report, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )

    summary_path = DATA / "summary.json"
    summary = json.loads(summary_path.read_text(encoding="utf-8"))
    summary.update(
        {
            "pint_prices_app_dataset_rows": len(app),
            "pint_prices_app_dataset_columns": len(app[0]),
            "app_dataset_rows_with_coordinates": sum(
                bool(clean(row["latitude"])) and bool(clean(row["longitude"]))
                for row in app
            ),
            "app_dataset_clean_canonical_rows": sum(
                bool(row["is_clean_canonical_app_row"]) for row in app
            ),
            "app_dataset_rows_with_visible_borough": sum(
                bool(row["has_visible_borough_row"]) for row in app
            ),
            "app_dataset_rows_with_pub_page": sum(
                bool(row["has_individual_pub_page_row"]) for row in app
            ),
            "app_dataset_visible_borough_source_rows_represented": sum(
                int(row["visible_borough_source_row_count"]) for row in app
            ),
            "app_dataset_raw_embedded_source_rows_represented": sum(
                int(row["raw_embedded_source_row_count"]) for row in app
            ),
            "app_dataset_individual_pub_page_source_rows_represented": sum(
                int(row["individual_pub_page_source_row_count"]) for row in app
            ),
            "app_dataset_rows_raw_only": sum(
                not bool(row["has_visible_borough_row"])
                and bool(row["has_raw_embedded_map_row"])
                and not bool(row["has_individual_pub_page_row"])
                for row in app
            ),
        }
    )
    summary_path.write_text(
        json.dumps(summary, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    print(f"wrote {output_path}")
    print(f"rows={len(app)} columns={len(app[0])}")


if __name__ == "__main__":
    main()
