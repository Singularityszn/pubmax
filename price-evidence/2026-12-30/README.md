# UK and Irish price records, 30 December 2026

This directory preserves the saved price tables for offline reconciliation. Only the owner can open them with the recipient identity. The public repository contains encrypted files. The app does not read or serve this directory.

## Coverage

The seven exports and the reconciliation supplement contain 587 files. Another 68 files preserve menu and offer evidence. Those files overlap the exports and do not add to the count.

| Source observations | UK including Northern Ireland | Republic of Ireland | Total |
| --- | ---: | ---: | ---: |
| December records | 1,714,187 | 30,141 | 1,744,328 |
| Earlier records and recovered labels | 475 | 44 | 519 |
| Repeated receipt positions removed from count | 15,857 | 0 | 15,857 |
| Counted observations | 1,698,805 | 30,185 | 1,728,990 |
| Further candidates held for review | 567 | 34 | 601 |

An observation is one recorded amount. Several observations can describe the same drink. The count includes historical prices, conditional offers, packages and two zero charges. More overlaps may exist. The files retain the repeated positions, the 7,751 Northern Ireland references already counted in the UK and the 283 excluded repeats. The count excludes the 601 review candidates.

The five UK price parts contain 1,710,651 rows before the regional supplements and reconciliation. The remaining parts preserve the reference tables, regional exports, reconciliation and supporting evidence. Read the reconciliation notes before combining any tables.

## Recovery

Use an access-controlled directory outside this checkout. You need `age`, `zstd`, `tar` and the owner's existing Ed25519 identity. Keep the identity and all restored files outside Git and web roots.

From this directory, run the commands in Bash. Set `PRICE_IDENTITY` to the local path of the identity file. Each part restores into its own new directory.

```bash
set -euo pipefail
umask 077
: "${PRICE_IDENTITY:?Set the local path of the age recipient identity}"
shasum -a 256 -c SHA256SUMS
destination=$(mktemp -d "${TMPDIR:-/tmp}/price-records.XXXXXXXX")
for part in *.tar.zst.age; do
  folder="$destination/${part%.tar.zst.age}"
  mkdir "$folder"
  age --decrypt -i "$PRICE_IDENTITY" "$part" | zstd -qdc --long=27 | tar -xf - -C "$folder"
done
printf '%s\n' "$destination"
```

Each `CONTENTS.json` maps a relative filename to its original byte count and SHA-256 digest. The tables retain their original contents and paths under the export name. The ZIP container metadata is omitted.

To publish a menu, confirm the venue, serving and applicable conditions in the source. Use the normal price or offer import and review it separately. Do not load these tables directly into ordinary prices, map pins or rankings.
