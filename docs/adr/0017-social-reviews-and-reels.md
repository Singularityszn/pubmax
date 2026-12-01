# ADR 0017: Pub reviews, photo-first posts and reels in Social

## Status

Accepted

## Context

The captain asked for Social to work like the photo and video apps people
already use: people review pubs, post photos, and post reels, with Beli
(a ranked list of the places you have been) and OpenTable (venue pages built
from photos and reviews) as the references.

Social already had most of the graph and safety work this needs: verified-adult
access, a chronological feed in three lanes, one moderated photo per post,
consent-gated photo tags, and a full interactions API (cheers, saves, comments,
reports) that the post card never showed. What it did not have was a score, a
video, or a card that looked like a photo app.

Three rules this tree already holds bear on the design, and they stay:

- **The feed is chronological.** No count, score or engagement moves a post
  (`PLG_STRATEGY.md` anti-goals, the Social beta contract).
- **A post never becomes venue or price authority.** A venue's rating and its
  prices come from their own lanes (`docs/adr/0010-community-price-trust.md`).
- **Exact pub details follow the reader's authority.** The
  [Social post route contract](../WRITE_SURFACE_CERTIFICATION.md) owns the
  visibility and venue-projection rules.

## Decision

### 1. A review is one person's score on their own post

A post that names a pub may carry its author's score, 1 to 5 in half stars
(`social_post_reviews`, migration `0182`). The score reads the post's own
`venue_id`, so it always means the pub the post names today; a post edited off
its venue carries no score.

Nothing adds scores across people. There is no venue average, no "top rated"
list and no score on the map. That is the line between this and the venue
ratings the beta contract keeps out: a review here is a sentence someone wrote
with a number in it, shown to the people who can read the post.

### 2. Your pubs, ranked, and your lot's

`read_own_social_pub_ranking` answers one row per pub the author has scored
(the newest score), best first.

The captain then asked for the friends' ranking (17 Oct 2026), and
`read_lot_social_pub_ranking` (migration `0184`) is the ONE aggregate this
ADR allows. For one reader it averages each mutual friend's newest score per
pub, best first, over posts that reader may already read, never their own
score, never a blocked author. It is answered to that reader alone, writes
nothing, and no venue rating, price, map layer or feed order reads it. A
city-wide or public "top rated" list stays out.

### 3. One video per post, held until a person watches it

Video uploads go directly to Storage because phone clips can exceed the
serverless request-body limit. The server validates and remuxes each clip
before publication. Copying the accepted tracks avoids transcoding and removes
container metadata from the published MP4.

Human review remains necessary because the text and photo moderation pipeline
does not screen the whole clip. Moderators inspect both the cover and the clip.

The [video upload contract](../WRITE_SURFACE_CERTIFICATION.md#appapisocialvideosuploads---social-video-upload-intents-route-96)
owns validation, publication, access and cleanup rules. The
[Social video guide](../../README.md#social-video-posts) owns supported formats,
limits and composer and playback instructions.

### 3a. Which did you prefer?

A person can also build their own order the way Beli does (migration
`0186`). They put a pub in a band (loved it, it was fine, not for me), then
answer "which did you prefer?" against pubs already in that band. The
questions are a binary search in the browser, so a band of n pubs takes
about log2(n) taps. Only the result is stored: the band and an ordering key.
The server places the pub between the two neighbours the answers found and
refuses if they are no longer adjacent, so a second tab cannot interleave a
wrong order. The 0-10 figure beside each pub comes from its band and place
on every read (`lib/socialPubRankings.ts`) and is never stored.

Once a person has compared any pub, "Yours" shows this order; until then it
shows their star scores. Like the star ranking, it is theirs alone: no venue
rating, price, map or feed reads it, and it rides the account export as its
own lane.

### 4. Up to four photos, each screened on its own

The first photo keeps every rule 0074 gave it. Photos 2 to 4 live in
`social_post_extra_photos` (migration `0185`): one request each (so none
nears a serverless body limit), the same normalising pipeline, and their own
model check drained by the Social post cron. A pending or flagged photo is
shown to its author only; the post and its other photos stay up.

### 5. The card is photo-first, the feed is not ranked

The card shows the author, permitted place details, time, and audience before
the media. The score, words, and hashtags precede Cheers, comments, save, and
report. The [Social video guide](../../README.md#social-video-posts) describes
reel playback. The feed stays newest first in the same three lanes.

### 6. A pub's own page, laid out like a booking app

The [venue page guide](../../README.md#venue-page) owns the current sections
and venue addresses. The page shows the photo, the name, the area and the
cheapest listed pint, then the pub details and contributions. Every line is
a fact the venue record already holds. A fact it does not hold prints nothing. The filled action is "Book a table" only
when the pub publishes a booking page, and it links out to that page: nothing
is booked or paid for here. Otherwise it opens the pub on the map. "Rank it"
starts the which-did-you-prefer flow on this pub. The page is reached from a
post's pub name (like a location tag), a reel's pub name, a row in Your pubs,
ranked, and "See the full page" on the map's pub sheet.

"Your lot on this pub" (migration `0187`) is the lot ranking narrowed to one
pub and opened to the posts: mutual friends' scored posts the reader may
already read, newest first, with each friend's newest score averaged. It is
read for one reader and never shown to anyone signed out, so it is still not
a public rating.

## Consequences

- The original Social media and ranking migrations are `0182` to `0187`, each with a
  rollback. The [video upload contract](../WRITE_SURFACE_CERTIFICATION.md#appapisocialvideosuploads---social-video-upload-intents-route-96)
  lists the additional migration for short-video publication. Migrations need
  the captain's separate approval.
- The video lane adds a moderation queue someone has to watch. Until they do,
  a video stays with its author, which is the safe failure.
- Signed playback URLs live for two minutes. A copied URL outlives a block or
  an audience change by at most that long; photos keep their stricter
  same-origin byte path.
- Not built here: booking or payment inside PUBMAXX, and any aggregate beyond
  a reader's own lot. Either needs this ADR changed first.
- Removing a post keeps its extra photos' objects in Storage, as the first
  photo's detach lifecycle does not yet cover them; a sweep of
  `social-extra/` for removed posts is follow-up work.
