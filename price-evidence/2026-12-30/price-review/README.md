# Review the prices saved through 30 December 2026

Each counted observation appears once in the twelve country files. Use these files to find the original amount, check the venue and see why the record was kept, linked or set aside. For original documents and source tables, see the [source archive](../README.md).

| File ending | UK including Northern Ireland | Republic of Ireland | Total | Review question |
| --- | ---: | ---: | ---: | --- |
| `menu` | 1,006,456 | 491 | 1,006,947 | Which readings share the listed menu key and amount? |
| `crosswalk` | 231,556 | 6,237 | 237,793 | Which earlier decisions or price PRs relate to this source position? |
| `earlier` | 208,923 | 9,502 | 218,425 | What earlier reading or menu edition does this preserve? |
| `conditions` | 83,069 | 1,930 | 84,999 | What dates, quantities, guest measures or purchase conditions apply? |
| `venue` | 91,605 | 10,573 | 102,178 | Which location owns this record without an assigned venue ID? |
| `product` | 77,196 | 1,452 | 78,648 | Which item, measure, amount or venue link needs a second look? |
| **Counted observations** | **1,698,805** | **30,185** | **1,728,990** | |

A pub can have multiple records for one drink. File counts cannot establish a count of distinct drinks, pubs or live prices. Two recorded charges are zero. These files stay outside the app and its deployment. Do not use them as inputs to current rankings.

## How to check a price

1. Use `ref` to find the source position. A UK row uses its original ID. Supplements use file and row references. A `later#` reference points to the same numbered data row of the additional Irish receipts.
2. Read `minor` as integer pence for GBP or cents for EUR. Check `item`, `serving`, `venueId`, `venue`, `source`, `url`, `observed` and `read`. Empty fields mean the source may lack that detail. Some venue names are leads.
3. Read the nonempty source fields in `fields` for printed sizes, assumptions, dates and terms. Check `earlier` and `conditional` even in menu matches. These flags reflect the export classification. Confirm terms in the original before publication.
4. Use `basis`, `match`, `keyHits`, `queue`, `relatedPRs` and `extra` to trace the decision. A review link can point to a closed PR whose changes moved into another PR. `6661-offers` identifies the offers in [#6661](https://github.com/Singularityszn/pubmax/pull/6661).

The comparison used [#6639](https://github.com/Singularityszn/pubmax/pull/6639) at `0b04e4409371` and [#6664](https://github.com/Singularityszn/pubmax/pull/6664) at `425303aa6749` in a local combined tree. That snapshot held 779,811 ordinary listings. No merge or release is implied.

A prior PR link takes precedence. The crosswalk includes 37,739 price links, three offer-only links and 200,051 earlier review matches. A `menu-key` match compares the market, venue ID, normalised label, serving, column, category and amount. A date, URL or offer can still differ. A `check-measure` hint only matches the venue ID, label and amount. A location hint means there was a listing at that ID in the comparison.

The remaining rows follow their earlier review queue, historical status or purchase conditions. The product files include 227 earlier matches to recheck against the revised menu. The conditions files include 34,781 combinations in the branch offer data, 17,748 extra guest amounts for [#6667](https://github.com/Singularityszn/pubmax/pull/6667) and 32,470 other records. A further 1,140 guest amounts already share a menu key. They stay in the menu file.

## Excluded references

The separate `excluded.jsonl.zst.age` file keeps 24,492 references outside the total. They include 567 UK and 34 Irish candidates, 15,857 repeated positions, 7,751 Northern Ireland rows already counted in the UK and 283 additional repeats. Use the pair of `basis` and `ref` as the key inside this file. Check `link` for supporting evidence or the retained position where available. Never add these references to the country totals.

## Read one file privately

Use Bash with `age`, `zstd` and `shasum`. Run from this directory. Set `PRICE_IDENTITY` to the path of the same local identity used for the original archive. Set `PRICE_WORK` to an access-controlled directory outside Git and web roots. Allow room for the uncompressed data. Keep the restored files there.

```bash
set -euo pipefail
umask 077
: "${PRICE_IDENTITY:?}" "${PRICE_WORK:?}"
shasum -a 256 -c SHA256SUMS
out="$(mktemp -d "$PRICE_WORK/price-review.XXXXXXXX")"
file=ie-venue
age -d -i "$PRICE_IDENTITY" "$file.jsonl.zst.age" | zstd -qdc > "$out/$file.jsonl"
wc -l "$out/$file.jsonl"
```

The example produces 10,573 lines. Each line is one JSON object. Use the country prefix `uk-` or `ie-` with the file ending in the table. Keep decrypted data out of issues, attachments and commits.
