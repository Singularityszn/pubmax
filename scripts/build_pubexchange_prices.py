"""Build data/uk_prices/pubexchange.json from saved The Pub Exchange pub pages.

Usage (repo root, after build:slim and build:uk-base):
  python3 -I scripts/build_pubexchange_prices.py <pages dir> <readAt ISO>

A page binds to one pin: an OSM pub or a curated venue whose name matches,
within a radius set by the page's coordinate precision. A same-postcode match
wins. Only the page's "Beer lineup" is read.

A page with no stated date carries the read day. Such a row is kept only for a
pub with no recorded pint and no menu read from its own site, so a read day
never displaces a dated price.
"""
import glob, html, json, math, os, re, sys, unicodedata

OUT = "data/uk_prices/pubexchange.json"
STOP = {"the", "pub", "bar", "inn", "tavern", "and", "of", "at", "london", "ye", "olde", "old", "kitchen", "house", "public"}
# The pint price is a beer's. A cider-only pub would hide its estimate.
NOT_A_PINT = re.compile(r"\b(bottle|bottled|can|cans|\d+ ?ml|0\.0|0%|alcohol[- ]free|low alcohol|beer unspecified|cold beer"
                        r"|cider|bulmers|strongbow|thatchers|aspall|old mout|rekorderlig|kopparberg|inches|inch's|magners)\b|0\.0%|0%", re.I)
# A pint under this outside a Wetherspoon is most likely a half, or a price
# from before the pub left Wetherspoon.
FLOOR_GBP = 3.5
# A row this far under the page's dearest pint is most likely a half.
HALF_RATIO = 0.6
MONTHS = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}


def parse(raw, url):
    body = re.sub(r"<script.*?</script>|<style.*?</style>", "", raw, flags=re.S)
    maps = re.search(r'href="(https://(?:www\.)?google\.[^"]*maps[^"]*)"', raw)
    text = re.sub(r"[ \t]+", " ", html.unescape(re.sub(r"<[^>]+>", "\n", body)))
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    h1 = re.search(r"<h1[^>]*>(.*?)</h1>", raw, re.S)
    name = re.sub(r"<[^>]+>", "", html.unescape(h1.group(1))).strip() if h1 else None
    pints = []
    if "Beer lineup" in lines:
        i = lines.index("Beer lineup") + 2
        while i + 1 < len(lines) and lines[i + 1].startswith("£"):
            pints.append({"drink": lines[i], "priceGbp": float(lines[i + 1][1:])})
            i += 2
    date = None
    for line in lines:
        m = re.match(r"(?:Prices? (?:checked|updated|reported|date)|Last (?:checked|updated))[: ]+(.*)", line, re.I)
        if m:
            date = m.group(1)
            break
    pc = re.search(r"\b([A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2})\b", " ".join(lines[:200]))
    return {"url": url, "name": name, "postcode": pc.group(1) if pc else None,
            "maps": html.unescape(maps.group(1)) if maps else None, "dateText": date, "pints": pints}


def norm(name):
    s = unicodedata.normalize("NFKD", re.sub(r"\([^)]*\)", " ", name or "")).encode("ascii", "ignore").decode().lower()
    return [t for t in re.sub(r"[^a-z0-9 ]+", " ", s.replace("&", " and ")).split() if t]


def same_name(a, b):
    ta, tb = norm(a), norm(b)
    if not ta or not tb:
        return False
    if "".join(t for t in ta if t != "the") == "".join(t for t in tb if t != "the"):
        return True
    ka = {t for t in ta if t not in STOP and len(t) > 2}
    kb = {t for t in tb if t not in STOP and len(t) > 2}
    return bool(ka and kb) and (ka <= kb or kb <= ka)


def parse_day(text):
    m = re.match(r"(\d{1,2}) ([A-Za-z]+) (20\d\d)$", (text or "").strip())
    month = MONTHS.get(m.group(2)[:3].lower()) if m else None
    return f"{m.group(3)}-{month:02d}-{int(m.group(1)):02d}" if month else None


def dist(a, b, c, d):
    p = math.pi / 180
    x = math.sin((c - a) * p / 2) ** 2 + math.cos(a * p) * math.cos(c * p) * math.sin((d - b) * p / 2) ** 2
    return 12742000 * math.asin(math.sqrt(x))


def pins():
    """Every London pin: (lat, lng, name, id, postcode, priced, wetherspoon)."""
    owner = {}
    for f in glob.glob("public/data/uk_base/packs/*/*.json"):
        for p in json.load(open(f))["pubs"]:
            if len(p) > 5 and p[5]:
                owner["venue-uk-" + p[0]] = p[5]
    priced = set()
    for r in json.load(open("public/data/uk_prices/rows.json")):
        # A pub whose own menu was read is its own authority, pint or not.
        if r.get("standing") != "estimate" and (r.get("category") == "beer" or r.get("lane") == "site-harvest"):
            priced.add(owner.get(r["venueId"], r["venueId"]))
    out = []
    for p in json.load(open("data/osm/uk/uk_osm_pubs.json"))["pubs"]:
        if 51.2 <= p["lat"] <= 51.75 and -0.6 <= p["lng"] <= 0.4 and p.get("name"):
            kind, num = p["osmId"].split("/")
            vid = "venue-uk-" + kind[0] + num
            out.append([p["lat"], p["lng"], p["name"], vid, (p.get("postcode") or "").replace(" ", "").upper()])
    for f in glob.glob("public/data/venues_slim.cell.*.json"):
        for r in json.load(open(f))["rows"]:
            if r.get("cheapestPrice") is not None:
                priced.add(r["id"])
    for r in json.load(open("public/data/venues_slim.json"))["rows"]:
        pc = re.search(r"\b([a-z]{1,2}\d[a-z\d]? ?\d[a-z]{2})\b", (r.get("filterHints") or {}).get("searchText", ""))
        out.append([r["lat"], r["lng"], r.get("sourceName") or r["name"], r["id"], pc.group(1).replace(" ", "").upper() if pc else ""])
    # A trading Wetherspoon is one in the chain's own directory, never an OSM tag.
    directory = [(p["latitude"], p["longitude"]) for p in json.load(open("public/data/wetherspoons/pubs.json"))["pubs"]
                 if "Open" in (p.get("statuses") or []) and p.get("latitude") is not None]
    for c in out:
        spoon = any(abs(c[0] - a) < 0.001 and dist(c[0], c[1], a, b) <= 80 for a, b in directory)
        c += [owner.get(c[3], c[3]) in priced, spoon]
    # One pub, one price: a same-name pin within 60 m shares its twin's standing.
    for c in out:
        for d in out:
            if d is not c and abs(c[0] - d[0]) < 0.001 and dist(c[0], c[1], d[0], d[1]) <= 60 and same_name(c[2], d[2]):
                c[5] = c[5] or d[5]
                c[6] = c[6] or d[6]
    return out


def main(pages_dir, read_at):
    read_day = read_at[:10]
    cands = pins()
    rows, seen = [], set()
    counts = {"pagesRead": 0, "pricedPages": 0, "bound": 0, "unbound": 0, "dated": 0,
              "droppedNotAPint": 0, "droppedLikelyHalf": 0, "droppedUndatedOnPricedPub": 0}
    for fn in sorted(os.listdir(pages_dir)):
        if not fn.endswith(".html"):
            continue
        counts["pagesRead"] += 1
        page = parse(open(os.path.join(pages_dir, fn), encoding="utf-8", errors="replace").read(),
                     f"https://thepubexchange.com/pubs/{fn[:-5]}")
        pints = [x for x in page["pints"] if 2 <= x["priceGbp"] <= 12]
        if not pints:
            continue
        counts["pricedPages"] += 1
        q = re.search(r"query=(-?\d+\.\d+),(-?\d+\.\d+)", page["maps"] or "")
        if not q:
            counts["unbound"] += 1
            continue
        lat, lng = float(q.group(1)), float(q.group(2))
        decimals = min(len(q.group(1).split(".")[1]), len(q.group(2).split(".")[1]))
        radius = {2: 1500, 3: 600, 4: 250}.get(decimals, 80)
        box = radius / 111000 + 0.001
        near = sorted((dist(lat, lng, c[0], c[1]), c) for c in cands if abs(c[0] - lat) < box and abs(c[1] - lng) < box * 1.6)
        named = [c for d, c in near if d <= radius and same_name(page["name"], c[2])]
        postcode = (page["postcode"] or "").replace(" ", "").upper()
        same_pc = [c for c in named if postcode and c[4] == postcode]
        hit = same_pc[0] if same_pc else (named[0] if named and (radius <= 250 or len({" ".join(norm(c[2])) for c in named}) == 1) else None)
        if not hit:
            counts["unbound"] += 1
            continue
        counts["bound"] += 1
        stated = parse_day(page["dateText"])
        observed = stated if stated and stated <= read_day else read_day
        if observed != read_day:
            counts["dated"] += 1
        elif hit[5]:
            counts["droppedUndatedOnPricedPub"] += len(pints)
            continue
        dearest = max(x["priceGbp"] for x in pints)
        for x in pints:
            if NOT_A_PINT.search(x["drink"]):
                counts["droppedNotAPint"] += 1
                continue
            if x["priceGbp"] < HALF_RATIO * dearest or (x["priceGbp"] < FLOOR_GBP and not hit[6]):
                counts["droppedLikelyHalf"] += 1
                continue
            key = (hit[3], x["drink"].lower(), x["priceGbp"])
            if key in seen:
                continue
            seen.add(key)
            rows.append({"venueId": hit[3], "sourceUrl": page["url"], "category": "beer", "drinkLabel": x["drink"],
                         "servingSize": "Pint", "priceGbp": x["priceGbp"], "observedAt": observed})
    counts["rows"] = len(rows)
    json.dump({"source": "The Pub Exchange", "sourceId": "pubexchange-uk", "readAt": read_at, "counts": counts, "rows": rows},
              open(OUT, "w"), indent=1)
    print(counts)


if __name__ == "__main__":
    main(*sys.argv[1:3])
