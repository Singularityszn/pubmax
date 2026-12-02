# Images, uploads and photo walls

Moved from [`lib/AGENTS.md`](../../lib/AGENTS.md). Authoritative policy detail lives here; the area index stays short.

<a id="photo-orientation-and-metadata"></a>

- **Photo orientation survives metadata removal.** Pint Drop and shared owned-image uploads preserve EXIF orientation from the original JPEG, PNG or WebP bytes.
  `readUprightTransform` in `lib/imageSafety.ts` reads the rotation and mirroring without changing the original bytes.
  `stripImageMetadata` must still remove privacy-sensitive metadata before sharp decodes the image.
  `preparePhoto` and `prepareUploadedImage` apply the saved transform to the stripped pixels before resizing and JPEG encoding.
  A missing, invalid or unsupported orientation tag leaves the decoded pixels unchanged.
  A metadata-strip failure still rejects the upload. No path falls back to the original bytes.

  Regression coverage: `__tests__/photoOrientation.test.ts` and `__tests__/imageSafety.test.ts`.

<a id="a-profile-owns-two-images-and-one-pipeline-and-its-card-fields-are-public-by-cho"></a>

- **A profile owns TWO images and ONE pipeline, and its card fields are public by choice.** `lib/profileImageSlots.ts` holds the closed slot set (`avatar` | `cover`) and everything that differs between them, so a slot is a table row, never a second pipeline: shared journey in `lib/profileImageMedia.server.ts`, owner and flag lanes in `lib/profileImageRoute.server.ts`, serving in `lib/profileImageServe.server.ts` under the [account privacy rule](lib-identity-accounts-and-sessions.md#an-account-is-public-or-private-and-that-is-a-visible-choice-rather-than-a-prope), thin route files under `app/api/profiles/[handle]/{avatar,cover}` and `app/api/{avatar,cover}`, and `lib/profileStore.ts` mirroring the shape. `__tests__/profilesRoutePrivacy.test.ts` checks that public responses exclude private identity fields. What crosses the wire is `PublicProfile` (`lib/profiles.ts`), never `ProfileRecord`, and every image write returns the WHOLE public profile through the ONE projection (`toPublicProfile`, wired by `publicProfileFromRecord`), because a second copy of that field list dropped a founding member's number off an image write. `downloadUploadedImageObject` (`lib/uploadedImage.server.ts`) is the ONE reader behind the avatar, the cover and a wall photo, and `readUploadedImageObject` separates "we could not LOOK" from "this is not an image". Every serve refusal answers the reader the same `Photo not found.`, so each gate names itself once in the log (`profile_image.serve_refused`, `uploaded_image.object_unreadable`). Migration `0096` + rollback. Pins: `__tests__/profileCoverRoute.test.ts`, `__tests__/profileCardFields.test.ts`, `__tests__/profileRichRender.test.ts`, `__tests__/profileImageServeJourney.test.ts`.

<a id="a-backdrop-is-five-photos-on-one-rotation-and-cover-1-is-still-the-cover"></a>

- **A backdrop is FIVE photos on one rotation, and cover #1 is still the cover.** Pure policy in `lib/profileCovers.ts` (cap, hold, order, `moveCoverPosition`, `profileCoverUrls`, `coverCarouselRotates`); rows in `profile_cover_photos` (migration `0100` + rollback, apply before deploying) behind `lib/profileCoverPhotoStore.ts`; handlers in `lib/profileCoverPhotoRoute.server.ts` under `app/api/profiles/[handle]/covers`, reusing the entire cover pipeline per photo. FOUR rules: `profiles.cover_*` stays the back-compat mirror of position 1; only `generation_mismatch` and `image_absent` may ask the rotation for another generation through `ProfileImageServeDeps.extraServingKey` (`ROTATION_MAY_ANSWER` in `lib/profileImageServe.server.ts`), every other refusal being terminal and a profile-level hide covering all five; `PublicProfile.coverUrls` absent means "not asked", never "no covers"; reduced motion means NO rotation, and the other four are never fetched. `lib/profileCoverModeration.server.ts` is the ONE place a cover decision crosses both stores, and a RESTORE with no mirror image refuses. A reorder upserts id, profile and position ALONE (`toReorderRow`), because replaying held rows resurrected covers a moderator had hidden, and a reorder whose owner guard reads `unavailable` after the write hides the rotation before it rethrows. `Remove cover` picks its lane ONCE (`profileCoverRemoveLane`) over a FOUR-WAY read (`ProfileCoverReadState`) shared by the card, the status line and the control, so "empty" and "could not read" cannot merge; the editor's held covers are DERIVED from the profile prop, never state; an image write reports through `onProfileChanged`, never `onSaved`, which closes the editor. The band's display aspect equals the cropper's (`profileImageSlotSpec.cover.aspectRatio`), and the crop styling is `components/profile/profileImageCropper.css`, imported by `ProfileImageCropper`; `app/u/[handle]/profile.css` keeps only the face's square, its mask and one zoom-slider override. Pins: `__tests__/profileCovers.test.ts`, `__tests__/profileCoverTakedown.test.ts`, `__tests__/profileCoverPhotosRoute.test.ts`, `__tests__/profileCoverCarousel.test.ts`, `__tests__/profileCoverEditorLanes.test.ts`, `__tests__/profileEditorHeldCovers.test.ts`, `e2e/profile-hero-desktop.spec.ts`, `e2e/profile-photo-crop.spec.ts`.

<a id="storage-takes-a-blob-and-a-write-proves-itself"></a>

- **Storage takes a Blob, and a write checks its stored bytes.** `uploadUploadedImageObject` in `lib/uploadedImage.server.ts` wraps image bytes in a Blob so the Storage SDK sends multipart data. Profile images, wall photos, feed photos and Pint Drop photos use this writer, including Round bills through `uploadPreparedPhoto`. A raw Buffer can suffer text conversion despite a successful upload response. Never pass a Buffer directly to the Storage SDK upload method. The writer replaces existing objects by default. `uploadPreparedPhoto` passes `upsert: false` to preserve its refusal to replace an existing object.

  Each `uploadPreparedPhoto` call generates a unique key, `${venueId}/${dropId}/${slot}-${uuid}.jpg`, including Round receipts.
  Concurrent requests never share uploaded objects. A duplicate drop insert returns the stored drop and removes only the losing request's uploads.
  The stored drop retains the creator's photo keys. A confirmed insert failure also requests cleanup of that request's uploads.

  After promotion, a failed venue-photo or Drink Wall insert requests deletion only when a cleanup read confirms no row exists.
  A saved row or failed cleanup read retains the object. Cleanup remains best effort, and the original store error is returned.
  Regression coverage: `__tests__/venuePhotosRoute.test.ts` and `__tests__/drinkWallRoute.test.ts`.

  `proveUploadedImageWrite` reads the stored JPEG through the shared reader and compares its SHA-256 hash with the prepared bytes. Its result is `verified`, `corrupt` or `unproven`. A confirmed byte mismatch is `corrupt`. Profile and wall promotion request object deletion and return `PROCESSING_FAILED`. Round receipts follow the [bill rule](#a-new-price-comes-with-the-bill-and-the-pint-photo-is-the-fun-one). A failed read is `unproven` and does not reject or delete the uploaded photo.

  Pins: `__tests__/profileImageServeJourney.test.ts`, `__tests__/roundsReceiptStore.test.ts`. The Round regression uses the real store, Storage SDK and JPEG reader with a fake bucket at the fetch boundary. It fully decodes the returned JPEG and checks its white pixel. It does not prove HTTP wire serialisation or hosted Storage behaviour. Hosted and physical-device acceptance remain UNKNOWN without separate evidence.

<a id="a-new-price-comes-with-the-bill-and-the-pint-photo-is-the-fun-one"></a>

- **A bill photo is optional.** Signed-in drinkers can report a price without a photo. A priced Pint Drop starts as `unchecked`. Only a bill check that matches the reported price grants `receipt`. The upload limits and image checks also apply to optional photos.

<a id="a-photo-on-the-wire-weighs-at-most-4-mb-and-the-composer-fits-it-there"></a>

- **A PHOTO ON THE WIRE WEIGHS AT MOST 4 MB, AND THE COMPOSER FITS IT THERE.** Every upload route is a Vercel function, and the platform refuses a body over 4.5 MB with a plain-text 413 FUNCTION_PAYLOAD_TOO_LARGE before any handler runs, so a server cap of 10 MB was a promise no route could keep (contribution battle test D02, 5 Sep 2026: an 8 MB phone JPEG answered 413 on the Moment and wall routes alike). `lib/uploadBodyLimit.ts` is the ONE number, a pure leaf the browser and the server both read; `UPLOADED_IMAGE_MAX_BYTES` and `MOMENT_MAX_PHOTO_BYTES` read it, and `__tests__/uploadBodyLimit.test.ts` holds the figure under the platform's limit and checks that the browser (`photoRefusal`) and the store (`validatePhoto`) both take a photo at the cap and refuse one a byte over it. `uploadPhotoSizeLabel` joins the figure to its unit with a no-break space, so a wrap never parts them. The Moment composer's intake is `lib/momentPhotoIntake.ts` (pure) plus `lib/momentPhotoFit.ts` (the canvas): a file is admitted by its LEADING BYTES, never its name (D05: a text file with a jpg extension arrives typed as a JPEG), a JPEG, PNG or WebP under the cap goes up byte for byte, and anything heavier or any HEIC is decoded and re-encoded down a ladder with the editor's own encoder until it fits. The Moment picker is swept by `__tests__/profilePhotoPicker.test.ts` like every other picker (D03: it carried `capture` and no HEIC). A refused Moment write keeps the draft's Memory id unless the route answers `NIGHT_MEMORY_REFUSED` or 404 (`keepServerMemoryAfterRefusal`), because every 400 used to mint a fresh Memory per retry. Pins: `__tests__/momentPhotoIntake.test.ts`, `__tests__/momentPhotoFit.test.ts`, `__tests__/momentCaptureIntake.test.tsx`; proof docs/proof/photo-upload-limits/ (git history).

<a id="choosing-a-profile-photo-is-two-beats-and-the-first-one-is-a-picker-never-a-came"></a>

- **Choosing a profile photo is TWO BEATS, and the first one is a PICKER, never a camera.** `capture` on a file input instructs iOS to open the camera and leave Photo Library out of the sheet, so no file input under `components/profile` or `app/u` may carry it. No browser test reproduces that, so the fence is the source: `__tests__/profilePhotoPicker.test.ts`. `lib/profileImagePicker.ts` owns the rest and is pure: the ONE `accept` both slots share, which must name HEIC and HEIF; the crop geometry, because it decides which pixels leave a person's phone; and the friction copy. The second beat is `components/profile/ProfileImageCropper.tsx`, whose JPEG is what makes an iPhone's HEIC uploadable, so widening the picker never widens `ALLOWED_TYPES` in `lib/profileImageMedia.server.ts`. A browser that cannot decode the file says where to go and sends nothing. The upload routes, the multipart `photo` field and the safety scan are untouched by design. The hidden input stays a 1px transparent box, never `display: none`. Pins: `__tests__/profileImagePicker.test.ts`, `e2e/profile-photo-crop.spec.ts` (also on the Safari engine under `PW_WEBKIT_PROFILE_PHOTO_CROP=1`).

<a id="the-safety-scan-on-an-owned-image-is-advisory-and-the-moderator-lane-is-the-net"></a>

- **The safety scan on an owned image is ADVISORY, and the moderator lane is the net.** `lib/uploadedImageScan.server.ts` is the ONE policy every owned-image surface shares. A VERDICT is honoured, so refused bytes never reach a serving key. Every other outcome is a fact about US rather than about the photo, so the upload PROCEEDS as `approved` and the skip is one quiet `uploaded_image.scan_skipped` warn line naming the surface and the reason. Captain decision 2026-08-10, after a provider fault made every avatar, cover and wall upload answer 503: `MODERATION_UNAVAILABLE` is gone from these routes, and do not reintroduce a 503 for an unreachable scanner. Reporting and hiding take a bad image down and are untouched. The Claude avatar adapter uses the shared model setting (`PUB_PAL_CLAUDE_MODEL`), and a wrong model id makes every scan a 4xx. Pins: `__tests__/uploadedImageScan.test.ts`, `__tests__/profileAvatarRoute.test.ts`, `__tests__/profileCoverRoute.test.ts`, `__tests__/venuePhotosRoute.test.ts`.

  The OpenAI image adapter and the OpenAI Social adapter share `lib/moderationTransport.ts`.
  The request deadline remains active through `response.json()`, and `discardBody` cancels unread HTTP error bodies.
  The Claude avatar adapter uses `lib/claudeJson.server.ts`, whose deadline also covers the body.
  Timeouts and HTTP 408, 429 and 5xx failures remain retryable.
  Completed malformed JSON remains non-retryable.
  Social checks follow the [Social image rules](#social-image-checks).
  Regression coverage: `__tests__/profileAvatarModeration.test.ts` and `__tests__/socialPostModeration.test.ts`.

<a id="social-image-checks"></a>

- **Social images use a synchronous check.** `checkSocialImage` in `lib/socialPostModeration.ts` checks prepared JPEG bytes before Social post, carousel or story publication.
  It sends a data URL to OpenAI with no text, caption or account identifier.
  Only the `sexual` and `violence/graphic` categories refuse an image.
  A refusal returns `IMAGE_REFUSED`. A missing key, failed request or unusable response returns `IMAGE_CHECK_UNAVAILABLE`.
  Neither outcome publishes the photo. Accepted photos publish immediately.
  Videos receive no automatic content check or staff approval.
  Text, captions, comments and tags receive no content screening. There is no scheduled Social moderation queue.

  The [permission matrix](../security/PERMISSION_MATRIX.md) owns reported-content access and removal authority.
  Regression coverage: `__tests__/socialPostModeration.test.ts` and `__tests__/socialPostsRoute.test.ts`.

<a id="a-pub-photo-wall-is-a-photo-wall-and-a-crosspost-is-a-promise"></a>

- **A pub photo wall is a photo wall, and a crosspost is a promise.** Every venue carries a community wall, and `lib/venuePhotos.ts` owns the policy: the per-account per-venue cap, an optional tag from the one drink taxonomy, an optional caption, portrait crop. It is never a price lane: nothing on a wall reaches `mergeCommunityPriceSignals`, pin colour, cheapest buckets or the Pint Index. The bytes take the SAME journey the owned profile images take, extracted to `lib/uploadedImage.server.ts` so the asserted EXIF strip cannot drift between them: staging, signed URL, the scan adapter, and promotion unless the scan REFUSED. The cap counts LIVE rows, so a moderator hide gives the slot back; reporting queues and never hides; hiding never deletes and keeps its own lane. The author is stored as the stable `profile:{uuid}` actor and printed through the ONE public projection (`publicProfileFromRecord`), so a handle rename never strands a photo. "Also share to your feed" answers on a three-way scale (`VenuePhotoCrosspostState`), never a boolean: the feed write goes through the existing Social post machinery behind `requireVerifiedSocialActor`, so the wall buys no lane around Social's own gate, and a feed failure is reported rather than failing the wall the photo already reached. Migration `0098` repeats the object-key shape, the taxonomy and the actor binding, and extends the tombstone trigger to take an author's wall photos and their bytes with them. The city Drink Wall (`/wall`, policy in `lib/drinkWall.ts`) is the same `venue_photos` row with a wall category (`pint`, `pub`, `london`) and an optional pub link (migration `0158`), so one hide or delete takes a photo off every wall it is on; its boundaries are its entry in `docs/WRITE_SURFACE_CERTIFICATION.md`. Pins: `__tests__/venuePhotos*.test.ts`, `__tests__/drinkWall*`, `e2e/venue-photo-wall.spec.ts`, `e2e/drink-wall.spec.ts`.
