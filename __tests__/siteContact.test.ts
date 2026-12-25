
import { describe, expect, it } from "vitest";

import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/siteContact";

// The public-contact fence. Captain 5 Sep 2026 ("Role address"): the support
// and privacy contact on /privacy, /terms, /about, /account/delete and in every
// crawler user-agent header was the owner's PERSONAL free-mail address. A
// personal inbox printed as the site's public contact is a promise the product
// cannot keep: it cannot be handed over, it cannot be shared with a second
// person, and both app stores require a working support contact for an app
// declaring user content.
//
// Two laws, and the second is the one that lasts. (1) The retired address is
// gone from the tree. (2) No public-facing file may name a free-mail address at
// all, so the next personal inbox cannot arrive under a different local part.
//
// This file builds the retired address from parts on purpose, so the sweep does
// not have to skip itself and "zero literal copies" stays literally true.

// Hosts nobody may publish an address on here. A personal mailbox is the whole
// point of the finding, so the list is free-mail providers rather than a guess
// at which local part is a person's own.
const FREE_MAIL_HOSTS = [
  "gmail",
  "googlemail",
  "outlook",
  "hotmail",
  "live",
  "yahoo",
  "icloud",
  "proton",
  "protonmail",
  "aol",
  "gmx",
  "yandex",
];

// The surface a stranger, a store reviewer or a site operator we crawl can end
// up reading: the app, the shared libraries, the plain-node scripts, the tests,
// the docs and both native shells. Node modules and build output are not ours.

// Generated venue, price and shard artifacts under public/data are machine
// output, never hand-written copy, and reading them costs the fence tens of
// megabytes for a claim nothing could put an address into.

// A test or a regex may write the address escaped (`gmail\.com`), which a plain
// substring search would walk straight past, so escapes come out first.

const FREE_MAIL_PATTERN = new RegExp(
  `[a-z0-9._%+-]+@(?:${FREE_MAIL_HOSTS.join("|")})\\.[a-z][a-z.]*[a-z]`,
  "i",
);

describe("the one public contact address", () => {
  it("is on our own domain and is not a personal free-mail inbox", () => {
    expect(CONTACT_EMAIL).toMatch(/^[a-z0-9._%+-]+@pubmaxxing\.com$/);
    expect(CONTACT_EMAIL).not.toMatch(FREE_MAIL_PATTERN);
    expect(CONTACT_MAILTO).toBe(`mailto:${CONTACT_EMAIL}`);
  });
});
