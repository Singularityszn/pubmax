# PUBMAXXING

**Every pint has a story.** A **price-aware, story-led London night-out map and pub-crawl planner**, with a pint-price hunt across covered UK cities. Pubs show listed pint prices; hand-curated bars, late-food institutions, and iconic restaurants use anchors for the item actually priced. Three layers share one living 3-D map: **price**, **setting**, and **story**. Heritage citations distinguish history from legend. Price display follows the [price copy rule](docs/VOICE.md#the-mission-said-plainly).

Pick a crawl style, filter, and either accept a **Suggested Crawl** or **Build your own** by tapping pubs, or load a curated **Featured route**. Any crawl is captured in the URL and shareable. Tap a pub to open **The Landlord**. See [Features](#features) for its pub-history answers.

## Features

- **Price alert** - sign in and open the avatar in **Nearby**, then **Account settings**. Under **Price alert**, choose a London area, then select **Turn alert on**. Alerts use a fixed £5 threshold. Allow browser notifications.

  Alert controls stay hidden until your saved setting loads. If loading fails, select **Try again** before changing the alert.

  Alerts cover new confirmations from two independent drinkers and newly discovered listed pint prices under £5.
  Matches must be within an estimated ten-minute walk of your chosen area centre. The estimate uses straight-line distance.

  Each account has one alert for one browser subscription. Enabling it in another browser replaces the previous subscription. Enabling the same subscription for another account turns off the previous account's alert.

  A new alert or area change can show **Alerts start shortly.** Delivery starts after the server prepares the current price baseline.

  You can receive at most one alert per area per London calendar day. Each alert shows the price and opens the pub on the map. **Turn off** stops future price alerts. See the [privacy notice](https://pubmaxxing.com/privacy) for stored data and the [push runbook](docs/WEB_PUSH.md#price-alerts) for delivery limits.

  Price alerts require a supported web browser. On iPhone or iPad, add PUBMAXX to the Home Screen and open it there first. The native shells do not support price alerts yet.
- <a id="payday-pint-email"></a>**Payday pint email** - when signup is available, open `/payday-pint`.

  1. Enter your email and choose your home station.
  2. Confirm that you are 18 or over and want the email. Select **Email me**.
  3. Open the confirmation email's link and select **Confirm email**.

  Each weekly email lets you unsubscribe. See the [payday pint guide](docs/EMAIL_CAPTURE.md) for station eligibility, availability and delivery controls.
- **Guides** - open `/guides` from the desktop **More** menu. The page shows a cited historic pub of the week, with links to its map pin and story. The pick changes at midnight each Monday in London time. **Challenges** shows the challenge sets, marks the challenge of the month, and links to your profile progress. **Short guides** opens curated crawl routes on the map with their stops in order. **London's famous pubs** lists cited historic pubs by their recorded age, oldest first, with links to their stories and sources.
- <a id="historic-meetup"></a>**Historic meetup pilot** - open `/historic/the-sir-george-robey` for the cited story of the former pub. When there is a dated listing, **Meet at a separate pub** links to The Black Stock and shows the listed pint price. The story belongs to the Robey. To plan a visit, open The Black Stock's own pub page.
- **Pub comparison** - open `/tools` to compare an order before choosing a pub. The [pub comparison guide](docs/PUB_COMPARISON.md) explains search, prices, walking routes and sharing.
- **Pub pictures** - the pub gallery, map venue sheet and pub page try usable real photos before showing an illustrated sign. The map sheet tries the pub website photo, then an available community photo. If no usable photo remains, the sign shows the real pub name and area, with no founding year, price or photo credit. Its accessible name starts with "Illustrated sign for" and names the pub. Photos with unknown provenance are skipped. The sign works without wild mode. Historic cover art stays behind wild mode.
- **Chain pub gallery** - each **from** price at `/pubs` shows its own recorded drink and stated serving when available. The card uses evidence only when its amount matches the shown price. Uppercase drink tags appear in title case. A recorded half keeps its amount and stays outside pint price bands.
- **Night preview selector** - these public browser choices do not grant account access. The master wild switch and the preview selection start off. To show the selector, open a page with `?wild=1`, such as `/plan?wild=1`. Desktop choices appear inside **More**. On phones, **Night preview** appears below the header on Home, Map, and pages with shared navigation.

  Choose **Round Rota**, **Borough Bingo**, or **Previews off**. Only one idea can be selected at a time. Pub Tarot remains deferred. See the [browser preview parameter contract](docs/MAP_URL_PARAMS.md#browser-preview-parameters) for link handling and storage limits.

  With wild mode on and Round Rota selected, a verified member of an open Round can use the tracker. It keeps a private turn order for that account and Round in the current browser tab. It records no money and does not share the order with the crew. The order survives a return or reload in the same tab when browser storage is available. Switching accounts clears the saved order.

  **Borough Bingo** extends the existing board on your own profile. With the preview off, the normal owner board stays unchanged. The selected preview replaces that board, so the page shows one board. It appears only for the verified owner after a Been read grants full access. Its 33 cells cover the 32 London boroughs and a free City of London square. Each marked borough links to a supporting pub from your Been list. The preview stays private and adds no score. Account changes hide the previous account's board immediately. The preview stays hidden while access is unresolved or refused.

- **Appearance** - open **More** in the shared header and choose **Switch to light theme** or **Switch to dark theme**. The menu works on desktop, mobile web and native layouts, with or without sign-in. You can also use **Appearance** on the You page or the theme control in the map's Layers sheet. The command palette's **Toggle theme** uses the same choice.

  Each control keeps your choice through in-app navigation, even when the browser cannot save it. The night clock does not override your choice. When the browser can save your choice, it survives reloads and updates other open tabs for this site in the same browser. Otherwise, a reload can reset it. Without a choice, the theme follows the [automatic night-theme rule](docs/DESIGN_SYSTEM.md#daynight-coherence). Day and Tonight select content independently of the visual theme.
- **Landing** - the home page opens with **Plan the night. See the pint prices.** Its main content is the hero, one pub card, the city price list and three FAQ questions. **Plan a night** opens `/plan` for everyone. [Sign in and claim a handle](#plan-sign-in) to open the crawl planner. **Open the map** opens `/map` without starting a price contribution. **Cheapest pints near me** opens `/near?locate=1` and asks for location there. The homepage never checks or requests your location, even with permission already granted.

  After you request nearby pints on `/near`, returning Home through in-app navigation can reuse that London result. The result expires when its location fix is 60 seconds old. A reload or an area choice clears it.

  The London card selects a qualifying Zone 1 pint at build time. It favours a listed price, then lager, then the lower price, with pub name as the tie-breaker. The pub name and price precede the label **A pint in central London**, because the card is not always the cheapest pint. Its zone chip names the nearest station. That station's fare zone approximates the pub's zone. If no Zone 1 pub qualifies, the London card stays hidden.

  **Cheapest pints we found, by city** follows the hero. Each covered city shows the lowest qualifying pint price we found and the pub where we found it. Cities without prices show **No prices yet. Log the first one.** with a price-recording link. Cities whose prices do not name the pint show **Prices listed, but none says which pint. Log yours.** A failed hunt read omits the list.

  About uses the London hunt minimum and omits it when no eligible pint is available or the hunt read fails. Its average and pub count follow the [price population contract](docs/rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings).

  The footer links to **London pub crawl routes** at `/crawls`, **Plan a night** at `/plan` and **Find my pint** at `/near`. Directory browsing at `/near` does not ask for location on arrival. **Pick your city** opens `/places`, which links to **Browse pubs across the UK**. The old `/index` address permanently redirects to `/`. See **Pint Drops** below for the **Log what you paid** flow.
- **Nearby** - open `/nearby` for a short list of the cheapest listed pints around the selected city's centre. Select **Near me** to use your location. Nearby reuses location permission if you already granted it. Search for pubs or areas across the selected city, or choose a price ceiling. **View map** shows the same results as price pins. After you move the map, **Search here** uses its current centre. Select a row or pin to open the pub's details. The **Rankings** link opens London's Pint Index and appears only when London is selected. If prices cannot load, select **Try again**. A successful read with no matching prices shows an empty-state message.

- **Phone controls** - on a phone, opening the site takes you to the London price map. On the map, open **More map controls**, then **Layers**, then **Nearby list** to open the searchable list. The phone has three tabs: **Explore**, **Tonight** and **Social**. At large browser or native text sizes, the tabs show icons alone and keep their accessible names. Returning to the browser page applies default-font changes, including restoring tab labels when text becomes smaller. The map uses a [large-text layout](docs/rules/components-sheets-chrome-and-navigation.md#the-phone-map-rests-on-one-explore-dock-and-a-pin-tap-answers-with-one-card) to keep names readable. Map sheets leave these tabs reachable. The **Pub Pal** button is in the top bar on every page that has one. On the map, **More map controls** has **Ask your Pub Pal**. On the phone homepage, the top bar carries the Pal, so the floating Pal shortcut stays hidden there. Desktop keeps the floating shortcut. There is no floating **+** button. Save a Moment from **Social** or **You**, log a price from a pub's sheet or from **More map controls**, and start or resume a crawl from **Tonight**. The tabs hide while the keyboard is open. A strict modal makes the tabs unavailable. In the map planner, the keyboard's Go or Enter key submits the outing description. Pub Pal uses compact headings while analytics consent is visible. On short phone screens, its portrait also shrinks.

  On phone map sheets, tap the top handle to expand or collapse the sheet. Drag the handle or the header's empty space to resize it. If the header and footer cannot fit, swipe to scroll the whole sheet instead.
- **You and sign-in** - the avatar in **Nearby** opens your profile when your signed-in account has a confirmed handle. Otherwise, it opens the account page. A remembered profile does not sign you in. On the sign-in page, a failed account check without a signed-in account offers **Try again** and **Browse without signing in**. **Try again** reloads the page. In the iPhone app, request an email link there. Open it from Mail to return to the initiating app. After you cancel provider sign-in, you can retry with email or an available provider. See the [iPhone email-return contract](docs/rules/ios-native-email-return.md) for installation requirements and verification limits.

  The `/signup` and `/join` addresses temporarily redirect to `/login`.

  <a id="handle-setup"></a>

  Account setup asks a new account for an available public handle. [Plan sign-in](#plan-sign-in) requires this step before the planner opens. Select **Claim handle** or use the keyboard submit action. You can add private details later under **Private account details** in your profile.

  When email sign-in is available, you can select its button before you enter an address. An empty or invalid submission shows an error without sending a link.

  If you forget your password, use the reset flow.

  1. On `/login`, select **Sign in with handle and password**. Select **Forgot password?**.
  2. Enter your account email. Select **Send reset link**.
  3. Open the email link. Enter and confirm a new password. Select **Save new password**.

  If the page asks you to finish signing in, select **Finish signing in**. If it offers manual sign-in, use your new password.

  If the link expires or was already used, request another one. An account without an email cannot receive a reset link.

  After an offline start, reconnect or return to the app to retry the sign-in check. Once the check confirms you are signed out, you can retry **Continue with Apple** without restarting the iPhone app.

  If your session disappears while the app is open, the app tries to restore it automatically. Account status stays unresolved during recovery. If the restore check is unavailable, reconnect or return to the app to retry it.

  On a signed-out map visit, **Sign in** can appear before the map pins. If the account check is unavailable, account status stays unresolved until pins appear or you leave the map. A failed check does not sign you out.

  If a session or profile check fails or takes too long, **You** and **Social** offer **Retry**. **Retry** repeats the failed check without reloading the page. **You** keeps **Meet your Pub Pal** available. **Social** keeps **Open the map** available. Its public alternatives follow the [Social display rules](docs/design/LAUNCH_SCREENS.md#social-action-order). Private account content and posting stay closed while the account check is unavailable.

  If you open **Social** offline, public content that is already available stays visible. When the automatic check after reconnect confirms you are signed out, **Social** clears the account error and shows **Sign in**.

  During account setup, a background session refresh keeps the handle you are typing. Switching to another account checks that account's setup status.

  If a remembered account is banned, a refused switch shows a ban notice with **Community guidelines** and **Dismiss** controls. This includes automatic switches after signing out. An expired sign-in alone does not show a ban notice. During account setup, the notice appears inside the form. **Community guidelines** opens `/terms` without the setup form covering it. Returning restores the unfinished form.

  Your profile has a cover, personal details, statistics and section links. Scroll the section links sideways when the row overflows. Desktop places your passport beside your activity. Phones show activity first. Account settings follow both sections. The account button and signed-in account card use your public profile photo. Without an uploaded photo, they show your initials. Sign-in provider pictures do not replace a missing profile photo.

  In your passport's **Been** section, **Share your Been card** unlocks when the list shows five pubs. Before five, a non-empty list shows how many more pubs you need. The shared card shows that list's count and the day it was counted. It does not name pubs from the list.

  If you logged a qualifying public pint, the card includes your cheapest one across all cities, with its receipt and logged day. Anonymous and friends-only drops are excluded. A hidden, deleted or restricted drop loses its receipt from the card. The dated count stays. Old links follow a handle rename. Withdrawn or deleted accounts no longer show a card. Sharing opens the device's share sheet or copies the text and link. If sharing fails after preparing the link, tap again to share the retained link.

  Your own profile also shows **Points**, your level, and the points needed for the next level. Your account, profile details, approved memories, pub ratings and eligible Plans can earn points. Open **Profile** in the card to see your profile points, and **How points work** for the scoring summary. Only you can read your breakdown. If some records fail to load, the card warns that the total may be low.

  Both the price form and Pint Drop form show positive price awards after saving. The [price points rule](docs/rules/lib-prices-trust-and-drinks.md#price-points) explains bonuses, limits, moderation, and historical scoring.

  **Your challenges** shows your progress, with the challenge of the month first. The sets cover every listed Red Lion, King's Head, Ship and matching trade name in London. Other sets cover one pub per listed London postcode district and the London Monopoly board. Monopoly selects one listed pub on each supported street, or within 150 metres of a stored address there. Streets without a supported pub are omitted. Open **Still to do** for the remaining targets. Pub names open on the map.

  A proven pub earns 5 points once per account. A scoring visit needs your Pint Drop. The nearby check-in adds the pub to **Been here** and checks a fresh location fix on the server. The [privacy notice](https://pubmaxxing.com/privacy#collect) explains location use and retention. Durable nearby check-ins require migration 0240. A nearby check-in, plain **Been here** tick, diary entry or finished Plan earns no visit points. Visit points and price awards are separate. Historical visit totals use this rule too.

  <a id="post-visit-ranking"></a>

  After a diary log, priced Pint Drop, completed Plan or confirmed nearby pub check-in, signed-in drinkers can use the optional ranking card. A plain **Been here** tick does not open it. Choose how the pub was, then compare it with other pubs in your list when available. **Skip** keeps the visit saved. The [post-visit ranking rule](docs/rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#a-rank-is-asked-at-the-moment-and-tell-your-lot-is-one-consented-post) explains privacy, sharing and comparison limits.

  Each challenge earns points when you finish it with proven visits. One rotation through all sets selects the challenge of the month, using London time. Finishing a challenge during its selected month doubles its points. The last target's first proof date sets the finish date. Missing proof dates prevent the monthly bonus. The Pint Drop and venue alias reads must both succeed for the bonus. District and letter-area bonuses also use proven visits.

  Open **See you and your mates** from your points card or Social to reach `/social/leaderboard`. The board ranks you and your mutual follows by points and shows each person's level. Other people's standings exclude Plan points and count only approved memories visible to you with the author's name shown. Your own standing includes your eligible Plan points and approved memories. Equal totals share a place. Blocks, mutes and withdrawn handles exclude mates. A private profile can appear to its mutual mates.

  The board checks your first 50 mutual follows by handle and says when that limit applies. If some records fail to load, it warns that totals may be low. A failed relationship or moderation check makes the board unavailable. **Back to Social** returns to Social.

  Open **Your leagues** from the mates' board to reach `/social/leagues`. Start a league or join one with an invite code. A league holds up to 20 people, and you can be in up to 10. Each league page ranks visible members by points using the same standing rules as the mates' board. It shows the invite code and a link to copy. To invite someone through Messages, choose **Invite a mate**. Select a mutual mate and choose **Send invite**.

  Blocks and mutes either way prevent invitation delivery, and the app checks them again when you send. An invitation link keeps its destination through sign-in, signup and handle claiming. The owner can swap the code, which stops the old code and link, or delete the league. Other members can leave. Blocks and mutes either way hide a member, and a private profile shows only to its mates.

  The map colours London postcode districts by the visible member with proven visits to the most listed pubs there. Tap a district to read who leads it. A positive tied count means a shared lead. A district with no proven visits has no leader. If any visible member's records are incomplete, the page warns that totals may be low and withholds the map and district-lead counts. A failed London pub-list read also withholds the map.

  **Download your data** includes the names and creation dates of leagues you own, plus league names and your joining dates for memberships. These league records exclude invite codes and other members. Supabase-backed leagues remain unavailable until migration 0239 is applied.

  In **Private account details**, you can correct your date of birth. If your stored date currently says you are under 18, you cannot change it to an adult date here. That refused save changes none of your private details. Other valid date corrections remain available. If the restriction blocks a genuine correction, contact [support](https://pubmaxxing.com/privacy#contact).

  On profiles, failed HTTP requests for saved venues, followed lists and crawls show a retry action. Profile-details failures show it when no cached profile is available. The profile does not show this device's saves after a failed saved-venue request. A failed pint request withholds pint statistics. Its **Retry** button stays unavailable while the request runs.

  Passport request failures show a retry action in the affected sections. Retrying one section refreshes all open sections that share that read. Access refusals keep those sections hidden.

  **Followers** and **Following** open a profile's people lists. A link under `/u/you/people/` returns to the account page. People lists ask search engines not to index them or follow their links.

  Shared cover links follow your **Who can see your profile** setting. The [account privacy rule](docs/rules/lib-identity-accounts-and-sessions.md#an-account-is-public-or-private-and-that-is-a-visible-choice-rather-than-a-prope) explains reader access and moderator previews.

  On the account page, **Bring this device** saves finished-night recaps as private Memories without publishing them. **Keep only on this device** leaves them local. If a save fails or you switch accounts during transfer, all device drafts remain. Earlier saves can appear in your Memories while the remaining recaps wait. Retrying with the same account reuses each saved Memory. A successful save refreshes your Memories without clearing the draft in the Memory editor.

  Switching accounts clears Mates' prices, presence rows, drinker-added regular-night rows and **Still on** receipts. The rows stay hidden until the new read finishes. Anonymous regular-night browsing remains available. See the [account read contract](docs/rules/lib-identity-accounts-and-sessions.md#the-signed-in-account-is-the-only-identity-authority-on-a-device) for implementation rules.

- **I'm here** - in a pub's map sheet, open **Overview** and tap **I'm here** to record a check-in. The [privacy notice](https://pubmaxxing.com/privacy#presence) explains who can see it and for how long.

  A successful check-in at another pub replaces your previous presence. A failed save does not confirm that you are here. Tap again to retry.
  Tap **Leave** in the **You're here** state to remove your mark.

- **Control readiness** - Import, Near, and shared header buttons stay unavailable until page scripts can handle a click. Shared navigation links show a loading line while an accepted page change waits. If you choose **Meet your Pub Pal** while the session loads, the page keeps your request and shows a status message. The button stays unavailable while the request waits.

  On phones, the selected tab's highlight moves while its page opens, including after a map sheet closes. Slower changes show a page outline, except for Explore. See the [navigation feedback rules](docs/rules/perf-budgets-and-measured-findings.md#a-tab-tap-is-answered-before-the-network-because-the-route-s-own-loading-shell-arrives-with-the-route) for timing and accessibility details.

- **Day and Tonight navigation** - the phone dock opens **Tonight** (`/tonight`). The desktop and homepage navigation uses the selected city's clock. All currently selectable cities use Europe/London. After the page loads, the link opens **Day** (`/today`) from 04:00 until 16:00. It opens **Tonight** (`/tonight`) from 16:00 across midnight until 04:00. Both pages mark the **Tonight** tab as current. The link updates at minute boundaries and when you return to the app. The open page stays at its current URL. Explicit links, bookmarks and the **Day | Tonight** page links keep their destinations. The app saves no Day or Tonight preference. Before JavaScript starts, or when it is disabled, the main link opens **Tonight**. The listings and planner keep their existing 04:00 rollover. The greeting keeps its separate 05:00 morning boundary. These content choices do not change the visual theme.

- **Tonight** - Today and Tonight require sign-in and a claimed handle. After setup, the app returns you to the page you opened. If a live listing read fails, **On tonight** shows that listings are unavailable. Tonight labels cached dated listings that still qualify. After successful reads, **On tonight** says **See dated listings below** when music or chain listings appear without a primary listing. Expand **Regular nights** for recurring nights when the card has no dated listing to show. The rows stay separate from confirmed listings. Open plans come next, then the pubs Londoners keep recommending. Its first listing result or availability notice appears without JavaScript. Every pub shows its reason, which links to the recommendation, plus its cheapest listed pint when we hold one. Pubs the map can open come first, with **Open on map** beside the area; a recommendation older than 120 days is left off. Expand the additional-pubs list to read the remaining pubs. The **Live music tonight** section shows up to eight cards on desktop and mobile. Ticketmaster and Skiddle cards credit their publisher. Further down, **Tomorrow and the weekend** reads those listings when you pick a day, and open plans and the Drink Wall sit beside them (an old `/out` link redirects here, query included). When pub-matched live music appears below an empty primary list, Tonight names its listing count. Without that music, eligible chain listings below an empty primary list produce **Chain listings are available below.** Ended listings do not qualify. With neither music nor chain listings, successful empty event reads beside pub suggestions say **No confirmed events listed tonight.** When event listings lack a pub match, Tonight says **Some event listings are not matched to a pub.** Failed reads keep their own notices. **Today** (`/today`) shows daytime answers and links to Tonight for evening listings. See the [daytime page contract](docs/rules/lib-venues-areas-listings-and-nights.md#a-picks-section-is-four-words-and-tonight-is-the-one-surface-that-says-them). Today shows **Page prepared** in London time. This time dates the server-prepared page. After the page loads, Today shows an out-of-date notice when the prepared page is more than one hour old. After the page loads, Today's London date and greeting follow the browser clock. The first Tube notice uses central London. After the page loads, Tube status uses your remembered area. It refreshes every five minutes while the tab is visible and when you return to it. See the [listing states](docs/rules/lib-venues-areas-listings-and-nights.md#a-picks-section-is-four-words-and-tonight-is-the-one-surface-that-says-them) for the Tonight empty-picks contract.

  The open-plan day runs from 05:00 until 05:00 the next morning in London time. Weekend open plans run from Friday 17:00 until Sunday 05:00. These boundaries follow the summer and winter clock changes.

  On **Today**, the cheap-pints and quiet-pint lists show each selected drink, serving and price.

  Price selection keeps each record's evidence separate, even when two amounts match. Each quiet-pint row links to its pub's history. Tonight uses the same quiet-pint list.

  The cheapest-pint answer shows the selected drink, serving and price when available. A failed or incomplete nearby search uses the London city answer when available.

  If a last-train refresh fails, Tonight keeps its previous answer for the same location until that answer becomes out of date. It then hides the train time. The **Last orders** panel asks you to check TfL. A different location does not use the previous location's answer.

  When Tonight has two or fewer confirmed primary listings, **Cheapest listed pints** shows qualifying London prices when available. Below 600 pixels, the prices appear on beer mats. At 600 pixels and wider, they appear on the pint belt. Each presentation carries the selected price's drink, serving and figure when available. The list remains available while a presentation loads or if it fails. Press Enter or Space to turn a beer mat over. With reduced motion, the back appears without a flip animation.

  Quizzes at different pubs remain separate cards, even when their titles and times match. Duplicate quiz listings at one pub share one card when their title, source and schedule match.

  After Tonight's answer, **Your saved pubs** offers **Open your saved pub on the map** for the newest saved pub the map recognises. The link uses saves from this browser on this device, without reading an account's lists. It shows no private list labels, notes or raw venue IDs. Empty, unreadable or corrupt saves, or saves with no known map venue, produce no cue. Reading Tonight and following the link leave the saved-pub bytes unchanged. Without JavaScript, Tonight still shows its server-rendered answer and omits the cue.

- **3-D map** - pitched MapLibre view of London and supported UK cities. The [opening-map contract](docs/rules/components-map-canvas-and-pins.md#the-document-draws-the-opening-prices-before-the-engine-and-only-the-ones-it-wil) explains which price and search controls appear before the full map loads. City maps with sparse price coverage show **Few prices here yet.** and link to the city picker. The [arrival policy](docs/rules/components-sheets-chrome-and-navigation.md#fair-pint-arrival) determines which first-visit card appears. In the location card, a refused location opens the area picker instead. The picker lists London neighbourhoods, searches localities, and offers the other city guides. A neighbourhood shows a pub count only once every pin behind that count has loaded, so a part-loaded map prints no figure rather than a low one; the area you pick is remembered on this device and names the map's own area chip. No point of yours is stored: a remembered "Near me" asks your browser again on the next visit. Curated London venues use distinct pub, bar, late-food, and restaurant glyphs. The [map search contract](docs/rules/components-map-canvas-and-pins.md#a-camera-move-has-an-owner-and-the-map-a-reader-is-looking-at-loads-first) explains suggestion ranking, other drink modes, surrounding price pins and camera framing. Search suggestions show distances only when you share your location. In the toolbar search, **Close search results** or Escape hides results without clearing your query. Click the field to reopen them. The [map URL guide](docs/MAP_URL_PARAMS.md#history-and-filter-synchronisation) explains which state a return visit restores. The [map chrome guide](docs/MAP_CHROME_TIERS.md) explains listing counts. Searches for **The Blackfriar** and **The Black Friar** find the same London pub in Map and Pub Pal. Legacy `/pub/the-black-friar-blackfriars` and `/venue/the-black-friar-blackfriars` links open this pub. Name-only links that match multiple pubs return 404. See the [phone map controls](docs/rules/components-sheets-chrome-and-navigation.md#the-phone-map-rests-on-one-explore-dock-and-a-pin-tap-answers-with-one-card) for the dock, the pin card, List, Plan, Tonight and the arrival card policy. A keyboard and screen-reader [List view](docs/A11Y_MATRIX_2026-07-18.md#follow-up-status) follows the venues currently visible through the map's filters and opens the same venue sheet as a pin. By default, the map is priced by the pint. The [venue price contract](docs/rules/lib-venues-areas-listings-and-nights.md#a-venue-kind-is-a-closed-list-with-one-owner-and-a-non-pub-kind-is-present-but-n) determines which prices use pint bands or relative item bands. The [cluster display contract](docs/rules/components-map-canvas-and-pins.md#a-cluster-is-a-neutral-disc-that-reads-from-its-cheapest-price-and-a-priced-pin-) explains price figures and venue counts at city zoom. A complete text key opens from the desktop map and, on phone, from Prices and places or More, so colour is never the only carrier. At street zoom, a venue with a sourced pint price prints the figure itself ("£5.40") on a pill with its band as a foot, or beneath its glyph when it is selected or wears a mark - bar, food, and restaurant anchor prices stay on the venue sheet, labelled, never printed as a bare figure. Choose another drink and both the colour and the printed figure follow that drink instead (see "Priced by your drink"). Kind filters can hide ordinary pins, while selected and deep-linked venues remain visible. Unverified UK pubs appear only after street-level zoom as quieter, unpriced rings. The phone's Transit tab is available only on the London map. See the [CityMCP integration](docs/CITYMCP_LONDON.md#runtime-api-surfaces-app-facing) for desktop local-news display and transport request and recovery rules.

  <a id="venue-sheet-actions"></a>Open a pub on the map and choose **Add to crawl**. Without a crawl in progress, this opens Plan with that pub. During a map crawl, it adds the pub to your route. **In crawl** removes the stop. **Share** and **Directions** stay visible. Open **More** for **Log a price**, **Ask for a table** or **Summon mates**. The **Prices** tab keeps its own log action. The card hides **Log a price** on that tab and while the Overview price form or sign-in gate is visible.

  In short landscape, the map's top navigation and toolbar keep their controls inside the side safe areas.

  List view shows up to 40 venues per page. Use **Previous page** and
  **Next page** to reach the remaining venues without crossing every row with Tab.

  If both map styles conclusively fail before the map loads, **Map tiles unavailable** appears without waiting for the fallback timeout. **Browse all pubs** and **Retry** appear before the fallback venue rows. You do not need to scroll those rows to reach either control. The pub list and the planner remain available. A pending or uncertain fallback request keeps its eight-second timeout. A map that already loaded keeps its existing recovery notice. On desktop, you can use that notice's **Retry** button while a pub drawer is open.

  Fallback venue rows show a price only with comparable pint evidence. Venues without that evidence remain available without a price.

  If the map cannot read Pint Drops, it shows an availability notice with
  **Retry**. Previously verified pub reads remain visible during recovery.

  If the map code or library fails to load, **Retry loading map** or **Retry** reloads the page. Your saved fair-pint price stays on this device. If search, **Menu**, or **Prices** cannot load, choose **Try again**. The same control appears if visit notes, train times, bus departures, or the **Log what you paid** form cannot load. Another chunk failure during that retry reloads the page. On phones, search reopens at the same address when browser session storage is available. If the download still fails, you can retry again after reconnecting.

  If the map's Tonight listing request fails, the lane says it could not check and offers **Retry**, including after a cached answer. While checking, the lane shows a loading message. An empty result requires a successful read. **Pins** controls remain available when present.

  The [area-news guide](docs/AREA_NEWS_REFRESH_RUNBOOK.md) explains dated London pub updates and out-of-date notices on the map and borough pages.

  The [saved map view rules](docs/MAP_URL_PARAMS.md#saved-map-views-and-location-privacy) explain which views can return and how location requests clear stored views.

  The map planner's toggle and desktop map button return to the previous sheet or the map root. On phones, **Map the route** does the same. A planner opened over a venue returns to that venue. **Home** returns to the map root, even after you reopen an earlier sheet.

- **Been here map** - save a pub to the **Been here** list to mark it on the map. A muted dot appears beside its visible pin after the map settles. The marks read this device's saved list.

  The optional pub picker on **You** stays available until you choose **Done** or **Not now**. Both actions keep your choices. If you leave without either action, the picker returns on your next visit.

  On the London map, open **Layers**. Select **Your postcodes** to show district discs and percentages. On phones, **Layers** is inside **More map controls**. Each percentage counts your marked pubs against our London pub list, independently of map filters or the current view. Only districts with a marked pub appear, with percentages rounded down.

  Sub-districts such as W1F count under W1. A pub without a recorded full postcode stays outside district totals. The caption counts marked London pubs with no postcode separately. If the London list cannot load, no progress figures appear. **Your postcodes** is off by default. It remembers your choice when device storage is available.

- **Pub features** - open **Filters** on desktop or phone to select the following choices.

  - **Beer garden** uses listed pub records and dated OpenStreetMap facts.
  - **Outdoor seating** uses dated OpenStreetMap or Google Places facts and may mean a pavement or terrace.
  - **Live sport** uses dated OpenStreetMap facts. A listed sport flag without a named source does not qualify.
  - **Dogs welcome** uses quoted pub website policies and dated OpenStreetMap facts. Outside-only policies do not qualify. Lead restrictions may apply.
  - **Darts** and **Pool** use listed pub records.
  - **Open now** uses Wetherspoon's directory hours and keeps pubs with unknown hours visible.

  With **Live sport** selected, **Fixtures tonight** can show up to three matches with kickoff times and fixture-source links. These fixtures do not confirm a screening at any pub. Check with the pub that your match is on.

  Derived sport cards in the map's Tonight lane and Tonight's chain blocks show the same caveat. Football-Data.org fixtures carry its credit. In chain blocks, derived sport rows also omit the count of other venues.

  Missing feature details stay unknown and do not match feature filters, except for the stated **Open now** rule. Recorded sport and dog exclusions remain effective after pub details load. Views and fireplaces have no sourced filter coverage and remain unavailable. Water proximity, distance and pub names do not establish views. The controls count matching places loaded on the map, rather than a city-wide total. **Clear features** resets these choices and preserves your other filters.
- **Find your town** - open the city picker (`/places`) from the map's city chip or the footer's **Pick your city**, open a city and choose **Set as my city**. The picker starts with London for planning and takes city requests by email. Other cities can also have listed prices. Each city guide still opens by search and at its own map address. Desktop and mobile **Map** links follow that choice, including changes made in another tab. Choosing Manchester sends Map links to `/map/manchester`; without a stored choice, they open London. A bookmarked `/map` always opens London. Price-entry instructions are under "Log tonight's price" below. The city picker also searches the curated city guides and any other UK place with a mapped pub, without changing the city links or the geolocation path. A curated match keeps its full guide, prices and crawls; anywhere else opens the pub map at that place with the unverified UK pub layer streaming, and says plainly that no prices are logged there yet rather than implying the town was checked. Place names are OpenStreetMap locality tags already carried by the committed UK pub data (ODbL 1.0); see [`public/data/uk_base/README.md`](public/data/uk_base/README.md).
- **Browse the UK** - open `/map?uk=1` for the national view. Tap a count bubble to zoom towards pubs. These counts represent named OpenStreetMap pubs and bars, not pubs with known prices. Zoom in to load individual pubs and list them.
- **Typed venue anchors** - hand-curated bars, late food, and restaurants use cocktail, food, or signature-dish anchors. These anchors remain outside pint price bands. A restaurant's signature dish also seeds its Menu tab. Open **Menu**, then choose **Food** or **Drinks** where recorded menus are available. **Menus** returns to the category choices and restores focus to your previous choice. Publisher-stated calories appear when recorded, without a health rating. Calorie and dietary claims retain their independent evidence. Pint Drops and community price logging remain pub-only.
- **Food and drink subtotal** - in a venue's **Menu** tab, open **Add up food and drinks** when listed items are available. Choose an item, then enter a whole quantity from 0 to 100. Zero removes the item. An empty or invalid quantity keeps the item selected and shows **Incomplete** until you enter a valid quantity. **Clear items** removes all selections.

  The subtotal uses listed menu prices and excludes community Pint Drops. Missing prices make the subtotal incomplete. A warning identifies prices that need a new check. The full cost stays unknown because required fees, tax, deposits and availability need checking. This does not confirm an offer or reservation.
- **Merged pub links** - old venue links permanently redirect to the surviving pub. See [the venue page](#venue-page) for section links.
- <a id="venue-page"></a>**Venue page** - `/pubs/[id]` is the canonical venue address in the sitemap. Its **Price record**, **The Bar Tab**, and **Photo of the board** sections use `#ledger`, `#tab`, and `#board`. The board section appears for pubs only. Old `/ledger/[id]`, `/bar-tab/[id]`, and `/board/[venueId]` addresses permanently redirect to the matching section. **Log a pint** opens price logging for that pub on the map. Open **More actions** for ledger sharing and read-aloud controls where supported.

  An unknown `/pub/[slug]` or `/venue/[slug]` link shows a 404 page with **Search pubs** and **Open the map** links. A failed Bar Tab read offers **Try again** within its section.

  Pubs with current sourced closure evidence in `data/confirmed_pub_closures.json` show **Permanently closed**. The closure evidence stays internal. Their pages offer another pub on the map without a current price or directions. These pubs leave current recommendations and the sitemap. Their historical price rows remain in the dataset. The [closure evidence policy](data/README.md) governs expiry and re-verification.

  The [serving rules](docs/rules/lib-prices-trust-and-drinks.md#a-price-is-about-a-measure-and-a-half-is-held-out-rather-than-scaled-in) govern feed and Bar Tab price labels and cheapest-pint comparisons.

  Visits, photos, Logbook and Family Table fold under **Be the first to log here** only after all reads confirm they are empty. The pub's story stays visible. An open visit draft with edits or a selected photo keeps the contribution sections open.

  Across pub pages and the venue sheet, a confirmed-empty visit panel hides its heading, empty message and noise caption while its composer is closed. The full panel keeps **Write a visit** or **Sign in to write a visit** available. A failed read keeps its unavailable message.
- <a id="pub-price-reads"></a>**Pub price reads** - the [price-read contract](docs/rules/lib-prices-trust-and-drinks.md) explains estimate holds on map pins. It also explains loading and failure wording in the Overview. The Ledger uses the same price precedence. Its Price record keeps published prices and public pint reports separate. Its historical comparison uses the selected price. The [venue sheet actions](#venue-sheet-actions) explain price entry. On a phone, the form opens above the closed **Price details** section.

  The [price copy rule](docs/VOICE.md#the-mission-said-plainly) owns price attribution across pages, shares and typed and voice Pal cards.

  On `/pubs/[id]`, the header and **Price record** share the published pint price when available. **Pints and prices** lists each drink and its figure.

  An OpenStreetMap base pub can show a listed pint on its map pin and a drinks menu in its sheet. A visible community price takes precedence in the sheet summary. The [base-pub price-read contract](docs/rules/lib-prices-trust-and-drinks.md#base-pub-price-reads) explains loading and failure states.

  London map pins with no existing price can show a qualifying listed pint price. Opening the pub or restoring the map preserves that price and its cheapest-pint ranking.
- **Price estimates** - UK pubs can show estimates on the map and in their sheets. Presentation follows the [price copy rule](docs/VOICE.md#the-mission-said-plainly). Estimated pins stay grey. The [sampled UK estimate rules](docs/rules/lib-prices-trust-and-drinks.md#sampled-uk-estimates) and [London zone rules](docs/rules/lib-prices-trust-and-drinks.md#london-zone-estimates) explain the methods and limits. The [base-pub price-read contract](docs/rules/lib-prices-trust-and-drinks.md#base-pub-price-reads) governs when base pubs can show estimates. The [estimate guide](https://pubmaxxing.com/how-we-estimate) explains them for readers.
- **Pub website details** - open a pub's Overview tab and expand **Details and practical info** for its stated dog policy and opening hours. A usable Google Places dog policy takes precedence at any age. Website hours appear when Google Places has no usable hours from the last 30 days. A day the website does not state says **Not stated**, rather than **Closed**. OpenStreetMap hours appear separately under **OpenStreetMap opening hours**. If any rule names a public holiday, this block shows the original OpenStreetMap text. A closing time such as `24:15` reads `00:15 next day`, while `24:00` stays unchanged. The **Pub features** entry above explains the separate map filter sources.
- **Priced by your drink** - the map answers cheapest pint by default. Pick another drink and pin colour, the printed pin figure and the cheapest-in-this-area list all follow that drink's trusted community prices, with every non-pint figure naming its drink ("£6 Whisky"). A pub with no trusted price for the chosen drink stays neutral and says so, never borrowing its pint or anchor price, and the price key reports whether the map-wide read finished, covered only part of the list, or failed, so an empty map is never passed off as a city with nothing logged. The max-pint-price filter and the pint refinements step aside while another drink owns the map, because a category price proves nothing about a brand, a subtype or a pint band. Only drinks the map can show and clear are offered as a view, so a category you can log but never see selected cannot narrow the map in silence. Cheapest-pint buckets and the Pint Index stay pint-only.

  Your drink choice in **Tune details** on `/plan` can appear in **Near me** on the same city's map. Choose **Show Wine on the map**, for example, to apply it. The map stays unchanged until you choose the action. Default pints and choices the map already shows need no action. A saved account alcohol-free preference takes priority over the device choice. See the [preference storage limits](docs/API_CONTRACTS_THE_LOCAL.md#9-getput-apimenight-profile) for device and account differences.

- **No alcohol and food views** - open **Filters**, then use **Show me** to narrow the map. On a phone, open **More filters** to reach **Show me**. The food view hides the phone Filters sheet's Drink control. The no-alcohol view keeps venues known to serve without alcohol, any pub with a corroborated soft-drink or alcohol-free price, and sourced food venues. The food view includes pubs and bars with recorded food service, plus late-food and restaurant venues. A recorded absence of food service excludes a venue. Soft drinks and alcohol-free drinks are their own logged categories, held to the same corroboration and freshness rules as a pint, and they colour and label pins like any other chosen drink. A food or dish anchor never prints on a pin: it stays on the venue sheet, labelled and sourced. A view's figure always names its drink or dish, and never reaches cheapest-pint buckets or the Pint Index. A pub with nothing logged says so plainly rather than implying it was checked.
- **London restaurants** - open **Filters**, then enable **More restaurants (unpriced)** to add unpriced OpenStreetMap restaurant pins from zoom 12. On a phone, open **More filters** to reach this choice. This optional layer starts off. **Restaurants** controls curated restaurant pins separately. A shared restaurant link opens its sheet even when the optional layer is off. See the [restaurant data contract](public/data/london_restaurants/README.md) for sources and loading rules.
- **Pub Pal** - typed chat starts with a greeting. Ask for four pubs in Soho to get grounded choices beside a map of those pubs. Ask "Find pubs near Bank" for nearby choices with labelled walking or straight-line distances. See the [place-search limits](docs/rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#pal-place-searches). Follow with "Same area, under £6 a pint" to refine the budget. Open a result and return to continue the [current conversation](docs/rules/lib-saves-nudges-rounds-reports-and-pub-pal.md). **New conversation** clears the chat without deleting approved memories.

  With London selected, asking for pubs or a crawl in Oxford tells you Pal is searching London. Pal suggests switching cities when the requested city is available.

  <a id="pub-pal-new-picks"></a>

  For new picks in typed or voice chat, ask for "somewhere new", "places I haven't been" or "surprise me".
  When you are signed in with **Taste read** enabled, these picks exclude pubs in your diary, visible Pint Drops and **Been here** list.
  With **Taste read** off, Pal reads no visit history.
  Pal says, "I'm not using your history, so some of these you may know."
  Without history or sign-in, Pal says, "I don't know where you've been yet."
  If the history check fails, Pal says, "I couldn't check where you've been, so some of these you may know."

  <a id="pub-pal-age-requirements"></a>

  `/pal` asks what kind of night you want and takes the answer there: four vibe chips and a chat box under them. A chip or a typed ask opens the chat with it sent. Setup is optional and sits beside it as **Meet your Pub Pal**.
  You can type in the chat signed out. Pal asks you to sign in when you send, and your question comes back with you.
  Pal asks no age question. The chat, table requests and summons need no 18+ answer.
  Creating a Pal requires sign-in. Setup starts at the Pal's form and name.
  If your stored date of birth says you are under 18, you cannot use the chat or start voice. You can still create a Pal.
  If the account date cannot be checked, the chat and voice are temporarily unavailable.
  The map's voice chip stays hidden until the server confirms that the account date does not block voice.
  A failed check keeps the voice chip hidden.

  For a group table request, ask "A table for 8 near Soho on Friday".
  When Pal recognises one supported group size, known pub cards offer **Ask for a table**.
  This opens the pub's form with that size prefilled.
  If sign-in or handle setup is required, the table request link preserves the pub and group size through those steps.
  Opening the form sends nothing and confirms no booking.
  Keep the form open when you retry after a connection error.
  The [table request rules](docs/rules/lib-shared-seams-stores-http-freshness-brand.md#a-table-request-is-a-message-to-a-pub-and-only-a-send-counts-as-sent) explain delivery and contact fallback.

  Map Ask and keyless typed chat accept "Find three quiet pubs in Soho for tonight."
  The planner preserves your requested pub count and preferences. It does not require a recorded price for every pub.

  If a map search finds no matches, choose **Ask Pub Pal** to continue with that question.
  Pal fills the question box without sending it. You can edit the question before choosing **Ask**.
  If Pal requires sign-in, the **Sign in** link returns you to your question.

  Ask "Cheapest pint near Soho" for cards with walk times when available.
  Each price shows its own recorded drink and stated serving when available.
  Missing drink and serving details are labelled in words.

  In `/pal/chat`, "Hi show me the map" and "OK. Show me the map" focus the existing recommendation map when available.
  Otherwise, these commands open `/map`.
  A discovery or service request beside a generic map command stays in chat.
  "Map, not yet" and "Show me the map. Please stop." keep the conversation open.

  Open `/year-in-pints` to reach your year on the Pub Pal page.
  If you do not have a Pal, choose **Meet your Pub Pal** and complete the setup first.
  Choose **Share my year** to select lines for your Year in Pints card. **See the card** previews your choices. **Share the card** opens your device's share sheet or a WhatsApp draft. The [Year in Pints rules](docs/rules/lib-saves-nudges-rounds-reports-and-pub-pal.md) explain annual totals, privacy, and the free-forever commitment.

  Name a pub to ask about its recorded menu prices, servings, calories or dietary labels. Unrecorded details and current availability stay unknown. Meal and non-pint price comparisons across pubs remain unavailable. **Ask again** repeats a failed question while preserving your unsent draft.

  Map Ask and keyless typed chat accept questions such as "What are the opening hours of The Crosse Keys?"
  They return recorded regular hours with a source and checked date, or state that current hours are unknown.
  An unmatched or ambiguous pub name prompts a question. A failed record read produces a separate failure message.
  This lookup does not confirm live open-now status or holiday hours.

  Map Ask and keyless typed chat also read recorded late-food service for simple questions such as "Food in Soho tonight at 1am".
  The lookup accepts one recognised area and one clear time phrase, optionally with one ISO date.
  "Food after midnight near Soho" or "Food in Soho tonight" asks for a night and time when the area has records.
  "Food late in Soho tonight" checks 23:00 tonight.
  "Food late in Soho", "Late food in Soho", and "Where can I get late food in Soho?" use the same time.
  This default also accepts "late night" and "late-night" with one recognised area and no clock, date, or other night or day word.
  "Late" beside a clock, date, "tomorrow", or "today" keeps the existing handling and does not infer tonight.
  "After midnight" tonight checks 01:00. The answer names the time it checked.
  A reply such as "What about after midnight?" keeps the food question and moves only the time.
  Vague, repeated or conflicting times and dates also ask for a clearer night and time.
  A timed question asks for an area when the current conversation cannot supply one.
  Reply with an area, clock time or ISO date, such as "Soho", "1am" or "2026-11-07".
  Replies replace only the fields they name. A clock reply keeps unresolved day choices, so the answer still asks which night.
  Filters cover one category (pizza, kebab, cafe or restaurant) and recorded vegan, vegetarian or gluten-free labels.
  Unknown qualifiers, including "Chinese", and extra sentences stay part of a recognised request.
  If the record cannot confirm the whole request, the answer explains the missing evidence and returns no cards.
  Questions outside this parser keep the existing Ask handling, which does not establish food-service coverage.
  Late-food results show the source and recorded date, or explain that no current record qualifies.
  Check the service hours for your requested date before you leave. Recorded hours do not confirm live availability.

  Map Ask uses the same safety response as Pub Pal for sobriety and getting-home questions.
  It does not assess sobriety or recommend another drink.
  It points you to **Getting Home** on the venue sheet and retains sourced transport facts.

  <a id="pub-pal-map-chip"></a>

  On the map, tap your unmuted Pal's chip to start voice in place when voice is available. The chip becomes the voice bar. If voice is unavailable, the chip opens `/pal` with its writing option.

  Signed out, the map chip offers **Sign in to talk to your Pal**. **Close** hides this sign-in chip for the current page view. On a first visit the chip does not show. It waits until a later visit, after the first-visit question is answered. Until then, the Pal's button on the map is the way in. On another city's map, an unmuted Pal's chip says **Talks about London for now**.

  Voice starts only after your action. You can cancel startup or choose **Ask in writing** if voice cannot connect. The status line shows a hint only when your chosen voice is not configured and another voice choice is configured. With no voice choices configured, your Pal uses its own voice without a hint. Configured voice shows transcripts, returned pub cards and their map.

  When you are signed in, the idle voice panel on `/pal` shows your remaining monthly minutes when the check succeeds. The check grants no call and does not delay **Start**. If the check fails, the panel shows no figure and **Start** stays available.

  Grounded voice results also show numbered picks on the main map and dim the other pins. Tap a pick to open its pub. The map frames the picks unless you hold or move it. [ADR 0014](docs/adr/0014-night-os-ask-agent.md#decision) defines voice view moves and actions that still need confirmation.

  During a voice call, ask to open the map or focus a numbered pick. You can also ask to open its pub page or clear the picks. Ask to move the view to a London area, such as Camden. The call stays live on the map. An unavailable pick or unknown area leaves the view unchanged and sends an explanation to the Pal.

  When pubs appear on the map, the voice prompt requests a brief reply and directs you to the remaining picks. Plan requests can receive longer replies.

  As the Pal names a pick during audio playback, its marker pulses and the map voice bar shows its returned price card. The card shows the returned price. Independent event credits remain visible. Each repeated mention restarts the pulse without reframing the map. Talking over the Pal stops the pulses and clears the card. With reduced motion, a ring replaces the pulse.

  The [voice interruption guide](docs/PUB_PAL_SETUP.md#voice-interruptions) explains navigation between `/pal` and `/map`, map voice controls, screen lock, background calls, **Carry on**, and SDK startup.

  Memory cards in text and voice need your confirmation. Approved past-night reports can retain your stated visits, drinks and spending. Recorded pint prices never establish your bill. Correct or delete memories on your Pal page.

  Written chat shows your Pub Pal with the conversation. It uses the default companion when your Pal is unavailable. Switching accounts or signing out removes your Pal from open shortcuts, map markers, celebrations and postcards. The [cached Pal ownership rule](docs/rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#cached-pal-ownership) explains the privacy checks. The composer waits for your earlier conversation to load. If restoration fails, **New conversation** lets you continue.

  Large portraits use the seven authorised original species models, with pointer and keyboard controls. Original images remain visible until the model draws, and return if it fails. Reduced motion and compact avatars keep the still artwork. Local browser acceptance and live voice verification remain separate requirements. The [setup guide](docs/PUB_PAL_SETUP.md) explains provider requirements and verification limits.

- <a id="group-night-shortlist"></a>**Group night shortlist** - from `/pubs`, choose **Shortlist pubs**. From an eligible London pub page, choose **Shortlist this pub**. [Sign in and claim a handle](#plan-sign-in) to create a shortlist.

  1. Choose a London area and a vibe. Optionally enter **Maximum per pint** and **Whole outing budget per person**.
  2. Select **Find pubs**. Review each pub's reasons and prices. Choose up to three pubs, then select **Create shortlist**.
  3. Select **Send on WhatsApp** or **Copy invite link**. If copying fails, select the displayed link and copy it manually.
  4. Friends open that link, sign in and claim a handle to vote. They can change their choice before confirmation.
  5. Select **Refresh votes** on the organiser page. Choose a pub and a future London time, then select **Confirm pub and time**.

  The per-pint limit checks an available current listed pint. An unknown or expired price does not establish that a pub meets the limit. The whole-outing budget is a private reference, not a checked total. Shared pages do not show participants' starting locations.

  Each account has one vote per shortlist, including across devices. Only the organiser can confirm, including when nobody votes. The same invite URL then shows the chosen pub, London time and **Open directions**. Confirmation closes voting.

  Unconfirmed invites expire after seven days. Confirmation keeps the invite available until the [scheduled night end](lib/inviteExpiry.ts). **Make new invite link** revokes the old URL but does not extend expiry. Ask the organiser for a replacement after revocation, or a new shortlist after expiry.

  Keep the organiser page available. An organiser can recover account-bound access in another browser.
- **Crawl planner** - a fresh `/plan` offers **Make your own crawl** first, with **Suggest pubs** as an option. Existing drafts and incoming planning links resume their planning flow.

  <a id="plan-sign-in"></a>

  Sign in and claim a handle before opening the planner. If the account check fails, select **Try again**. After sign-in and handle setup, return to the planner to build your Plan.

  If your session expires while you plan, sign in again at **Save crawl** or **Send on WhatsApp**. Your Plan stays available for the same account during recovery. Switching accounts clears the retained draft.

  To choose your own pubs:

  1. Choose **Make your own crawl**. Search by pub name or area and add each pub.
  2. Hold and drag a stop to reorder it. With the keyboard, use Alt and the arrow keys. Use **Remove** to delete a stop.
  3. Enter a future London date and time. If you leave **Name the crawl** blank, the planner uses the first pub's name followed by "crawl". Choose **Save crawl**.

  Exact and prefix name matches appear first. Within each match tier, pubs nearest your last stop appear first when coordinates are available, using straight-line distance. Results show an address, locality or borough when available.

  This flow keeps your chosen pubs without generating suggestions or requesting your location. Draft pubs, order and details return after a reload when browser storage is available. Walking times labelled **About** and **straight line** are estimates that do not follow streets.

  The summary shows your pub count and the cost per person for one displayed drink at each pub. It omits the cost if any stop has no price. The walking total appears only when every leg has a time and identifies any straight-line estimates. Legs over 30 minutes show **Long walk. Check transport.**

  For suggestions, choose **Suggest pubs**. A priced starter route appears when available. Choose **Plan it** to plan that night for your own date. To plan a different night, describe it first, such as "Quiet wine in Clapham for 2", and then choose **Plan it**. **Options** holds the stop picker, **£20 crawl**, **Dry round**, **Tonight near me** and the example nights. If no priced route is available, **Plan it** requires a description. **Step by step** opens the guided questions. Before adding a pub or description, **Make your own crawl** returns to manual planning.

  To change a suggested route, choose **Edit stops**. You can then add, remove, reorder or swap pubs as in your own crawl. A route built around a pub you chose keeps Stop 1 fixed while you edit the other stops.

  On a saved crawl, the host chooses **Edit route** to add, remove, reorder or swap pubs. **Suggest swaps** offers alternatives when the crawl came from a description. Choose **Save route changes** to update the crawl for the crew. A crawl built around a chosen first pub keeps Stop 1 fixed while the host edits the other stops.

  With native popover support, a clean visit to `/plan` lets you open suggestions and type before the page script is ready. Your description remains when the page becomes interactive. Planning actions wait for the script. Address parameters, saved planning state or unavailable browser storage make suggestions wait until the page is ready.

  **Already have a list of pubs?** and **Import a pub list** follow the planner. Import opens a dialog and requires sign-in. Closing the dialog returns focus to **Import a pub list**. Before saving a generated route, [review the result, including incomplete routes, and check **Drinks** in **Tune details**](docs/rules/components-venue-plan-and-message-surfaces.md#the-plan-result-is-a-route-and-the-settings-sit-behind-it). You can choose an alcoholic drink category or the existing no-alcohol option. A non-beer selection leaves unavailable prices and route budgets unknown. For these nights or the no-alcohol option, leave **Max per person** unset: generation cannot prove that ceiling from the available reports. Saved community reports say when serving size is missing. First-run **Plan my night** opens the same planner with your selected area and budget. See the [generation limits](docs/API_CONTRACTS_THE_LOCAL.md#3-post-apiplansgenerate--grounded-plan-generation) for meal constraints and pint ceilings. The [budget search limits](docs/API_CONTRACTS_THE_LOCAL.md#budget-route-search) explain refusals for **Max per person**. The map also offers Suggest mode or Build mode. The [map URL guide](docs/MAP_URL_PARAMS.md#history-and-filter-synchronisation) explains planner closure, reload, and saved filters. Developer details and current persistence limits live in the [Plan price contract](docs/API_CONTRACTS_THE_LOCAL.md#selected-drink-price-evidence).

  Open a pub on the map to check its listed price details before you go.

  Ask for Soho or Piccadilly to keep generated stops, alternatives and extra stops within that place. The selected place stays with a locked Plan when you regenerate it. If too few listed pubs qualify, the planner reports the shortfall instead of adding pubs from neighbouring areas. The [area focus contract](docs/API_CONTRACTS_THE_LOCAL.md#area-focus) explains how descriptions and area choices interact.

  Choose the number of pubs with the stop picker under **Options** or name the number in your description. The [draft recovery contract](docs/rules/lib-venues-areas-listings-and-nights.md#a-plan-may-be-one-pub-and-lib-planstopcount-ts-is-the-whole-vocabulary) explains how the planner restores your request. If a save notice appears, keep the page open to retain unsaved changes. If the latest description cannot be restored, enter it again.

  During **Lock it in**, stop edits, name and time fields, templates, and **Release this pub** are disabled. If the response is lost, you can retry the unchanged plan. If the planner requests a refresh, choose **Regenerate route**. Review the result before choosing **Lock it in** again.

  Use **Open in Plan** to continue a Pub Pal draft in the planner. The [typed planning guide](docs/PUB_PAL_SETUP.md#typed-chat-on-claude) explains when Pal asks for an area. The [draft handoff rules](docs/adr/0014-night-os-ask-agent.md#decision) explain how Plan handles your chosen pub, requested stop count, and incomplete routes.

  The [public venue checks](docs/API_CONTRACTS_THE_LOCAL.md#14-public-venue-eligibility) explain which venues the planner, hosted crawls and Pub Pal drafts exclude.

  The [account isolation contract](docs/rules/lib-identity-accounts-and-sessions.md#the-signed-in-account-is-the-only-identity-authority-on-a-device) explains what resets when you switch accounts or sign out with the planner open.

  If **Tonight near me**, under **Options**, cannot select a checked area, type an area in the description. Choose **Plan it**. You can still make an editable draft. Check the [opening and travel notice beside the stops](docs/rules/components-venue-plan-and-message-surfaces.md#the-plan-result-is-a-route-and-the-settings-sit-behind-it) before you go. Restored drafts also show when these checks are unavailable.

  If an invite link is invalid or expired, choose **Start your own plan** to open `/plan`.

  Classic Plan invite link previews show the meeting pub, the date and first-pint time, and the invite's listed price band per pint. The preview image and page metadata omit the other stops, the organiser's name, the custom Plan title and RSVP counts. Opening the invite shows the full route, price band and RSVP controls.

  When you reopen an invite in the same browser, a notice reports a change to the meeting pub, start time, or both. The notice requires a previous visit and available browser storage. Check the current meeting details even if no notice appears.

  After you save a classic Plan while signed in, **Plan saved. My crawls** opens your profile's Crawls section. **My crawls** lists Plans you host or join that are not completed or abandoned, newest first. Select a crawl to open it. These Plans appear beside your crawl stories and count toward **Crawls**.

  On a classic Plan invite, **Can you make it?** appears before the stops on phones and beside them on wider screens. Sign in and claim a handle to reply. The invite remains available to read without an account.

  Sign in and open **Plan alerts** in account settings to manage the account switch and this device separately. A host can receive a push in the browser or the app when a guest replies Going. Members can receive a push when the start changes. Eligible message alert devices can also receive these alerts. The [push runbook](docs/WEB_PUSH.md#plan-alerts) explains delivery limits.

  These invites offer **Add to calendar** before the Plan starts, unless it is completed or abandoned. The `.ics` download includes the start time and stops, requests a one-hour reminder and omits an unconfirmed end time. Import the file into your calendar app.

  On a shared invite, **Open the plan** stays available when this browser restores guest access, including after a page reload.

  After the host chooses **Open it up**, the existing invite link opens the public crew page. Follow the [public joining guide](#one-pub-nights).

  The route map's accessible description uses the areas recorded for its stops. It names every distinct area when the route crosses areas. If any stop lacks a specific area, the description omits geography. Search distance does not establish a borough boundary.

  If a signed-in member loses the Plan session cookie, a crew-status action can restore access without reloading the page.
  After the crew returns, choose the status again to save it. The failed action is not sent again automatically.
  A signed-out browser cannot restore lost access through an account. Open the host's invite link and sign in to join again.

  Crew-status changes, including **Here** on an open crawl, follow the [Plan status limits](docs/API_CONTRACTS_THE_LOCAL.md#crew-status).

  If Night mode refuses an arrival or skip after a route change, follow the [route-change notice](docs/API_CONTRACTS_THE_LOCAL.md#5-post-apiplansidactions--record-a-stop-action).

  Arrival and skip actions stay queued when the server rate limits them. They retry automatically while the app stays open. The [Plan action contract](docs/API_CONTRACTS_THE_LOCAL.md#5-post-apiplansidactions--record-a-stop-action) explains other temporary refusals and retry timing.

  A saved Plan needs at least two stops in one city to offer a walking route. **See the walking route** and the main **Map** link then open the saved stops. Unsaved edits do not change that destination. Each stop's **Open on the map** link keeps the walk and selects that pub. Closing a stop follows the [walk camera recovery rule](docs/rules/components-map-canvas-and-pins.md#walk-camera-recovery). **Show whole walk** restores the route view on phones and desktop after you move the map or search elsewhere. If street routing is unavailable, dashed lines show stop order only.

  On a saved Plan with candidate pubs, open **Plan it together**. Choose **Compare journeys from broad areas**. The comparison starts off. Add broad London areas to see each pub's longest and average straight-line walking estimates from the area centres. Pubs without usable coordinates show **journey time unknown**. These estimates do not establish routed or step-free journeys.

  Starting areas stay in temporary local state. They never enter shared preferences, requests, URLs, browser storage or analytics. Switching the comparison off or changing the Plan or member clears the choices. The comparison does not change the route.

  At `/plan/[id]/recap`, a failed read offers **Try again**. Only a successful private preview shows **Private recap**. A missing recap shows a separate **This recap was not found** state. Each state links back to the Plan.

- **Sliding Doors** - on a saved Plan, open **Plan it together** and choose **Compare routes** under **How else could tonight go?** Compare the saved route with available checked alternatives for less walking or more pub history. Some routes have no suitable alternative. Distances are straight-line estimates, and missing prices and totals stay unknown. Choose **Send route for crew review** to propose an alternative. Crew votes leave the route unchanged. Only **Accept route** by the host saves the proposal. If the start time or first pub changes after a new proposal, the host sees a message to review the new start and cannot accept that proposal. The accepted first pub, completed stops and required needs remain protected.
- **Find our table** - in Night mode, record **We are here** at the current pub. In the saved Plan or Night mode, the host can then choose a symbol and add a short note. Choose **Set table sign** to save it. Crew members can read the sign and open it full screen. The host can remove it. The sign clears when the night advances or the route changes, and expires within two hours. It describes the recorded arrival and does not track anyone's location.
- **Crew live location** - use **Share where you are** in a saved Plan, Night mode or an Open Crew. Choose **Share my location tonight** to request location access. When another member shares, **See your crew on the map** opens their dots. A confirmed **Stop sharing** ends your share. If a reload pauses an existing share, choose **Resume sharing** to send updates again. See the [privacy policy](https://pubmaxxing.com/privacy#collect) for access and retention rules.
- **London clue hunt** - choose **Turn clues on** in the saved Plan. In Night mode, first open **Clues and mystery stops**. The app checks for sourced landmark questions beside actual walking routes. Straight-line estimates supply no clues. Choose **Reveal answer**, skip individual clues or turn clues off. Nearby landmarks may not be visible or accessible from the path. Progress stays on the page and resets after a reload. Clues do not change the route or record visits.
- **Mystery envelopes** - the host can choose **Turn on mystery envelopes** in the saved Plan or Night mode's **Clues and mystery stops**. This shared setting hides future stop names. Each reader opens stops separately on their device. **Show full route**, prices, access information and the map remain available. Stamped completed stops stay revealed after safe route changes. Older Plans start with mystery envelopes off. All four night features are free.

- **Crawl Stories** - open **Save as story**, then choose **Save a permanent link** to create a `/crawls/[slug]` link. A failed save publishes no partial crawl. Retrying an unchanged save from the same account in the open panel reuses its original link, including after a handle rename. Linked authors keep their crawls on their profile and retain edit and delete access after renaming. Older attributions without proved ownership remain plain text. An unavailable story offers **Try again**. Hidden and unknown stories show the same missing-page state.

- **Curated routes** - named Featured crawls load as ordered stops. The `/crawls` directory lists these routes without JavaScript. Each `/routes/{slug}` page includes the Pint Line, the crawl receipt, and **Plan this crawl**, which opens the existing map route. The stop list, diagram and receipt use the same selected row under the [comparable-pint rules](docs/rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings). The receipt shows each selected pint's price and drink. Its per-person subtotal covers one pint at each priced stop. This subtotal does not cover the whole night's spend. The group total multiplies that subtotal by the selected number of people. An equal split gives the same per-person subtotal. Stops without a qualifying pint price show **No price yet** on the receipt and stay outside its subtotal. The receipt counts these stops and missing planned stops. Once all stops load, the pub-crawl featured card shows minutes as a **straight-line estimate**. This estimate does not follow streets. If any stop is missing, the card omits the estimate.

  The [London Christmas walk](https://pubmaxxing.com/map?mode=build&crawl=london-christmas-walk&style=balanced) follows a fixed walking line between places. When featured, it also appears in `/crawls` and the map planner. The featured card shows a pub count when available. The panel shows the recorded distance, estimated walking time, pub count, source credit and access notes.

  Shared walk links show a numbered route preview while the map loads. Expand the stop list or use the first-stop directions before map scripts finish. The preview closes when the interactive map is ready.

  Select a numbered stop on the map or in its list to focus it and open its pub list. Pubs beside the walking line appear once, under their nearest stop, with the nearest pubs first. Each pub's distance is a straight-line estimate from that stop. Select a pub to open its details without replacing the walk. Price and saved-pub filters can change the panel's pub count.

  Pub rows show prices or **Price TBD** when a price is unknown. The **Pints from** summary and each stop's **from** figure use only comparable pints with complete price evidence. Each minimum names its winning pub beside the figure. Use **Copy link** to share the walk, or **Hide route** and **Show route** to control its line. Choose **Plan something else** to leave the walk. Shared walk links remain available outside its discovery season.

  When Social is enabled, `/crawls` keeps **Crawls you can join this week** visible above the curated routes while open crawls load. A one-line placeholder reserves space during this wait.

  On `/crawls`, the pub-crawl featured card and compact rows show a range of comparable listed pint prices. Each endpoint names its pub. Drink and serving appear only when the slim index carries them. The page counts stops with a comparable listed pint. The range appears outside **Plan this crawl** links.

  An unavailable price read shows **Price evidence unavailable.** The page then omits ranges and coverage claims. A successful read with no qualifying prices states that none are recorded for these stops.

  Below the London routes, **Crawls in other cities** lists complete routes by city, with each route's name and stop count. Choose a route to open its ordered stops on that city's map. A route appears only when it has at least two stops and every stop has valid coordinates inside its city. Price coverage notes appear under each city's name. If every listed city has the same note, that note appears once below the section heading.

  A valid shared Crawl Story link shows the story instead of the directory. An unreadable shared link shows the directory, including available city routes.

- **Pubs by station** - open `/stations`, or choose **Browse pubs by station** on `/borough`. Choose a listed Tube, Overground, Elizabeth line or DLR station in the London fare zones. Each `/stations/{slug}` page lists pubs from the price dataset within 1 km in a straight line. Prices follow the [comparable-pint rules](docs/rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings), cheapest first, with pubs without a comparable price last. The list excludes venues identified as non-public.

  The station directory shows up to 24 stations per page. **Find a station** searches the whole directory and returns to the first page of matches. Choose **Next** or **Previous** below the results to change pages.

  Each priced row shows its recorded drink and serving, with missing details labelled. Open a pub row for its price page. Walking distances follow mapped streets where available. Other distances and walking times use labelled straight-line estimates, and actual walks may be longer.

- **Borough guides** - `/borough` names the pub behind each borough's cheapest qualifying pint. Each priced borough or pub row shows its selected drink, serving and price. Missing drink and serving details are labelled. Pub rows on `/borough/{slug}` keep their price order, map links and price-history links. Non-pint amounts remain visible without a pint price colour. When available, the area average stays separate from any cheaper local pint.

  Each borough pub list shows up to 24 pubs per page. Choose **Next** or **Previous** below the list to read the other pubs.

  On `/borough/{slug}`, each cheapest and dearest pint shows its own drink and serving. Missing drink and serving details are labelled. The average states its pub count. The visible FAQ and its structured data use identical answers. The borough share image uses the same average and cheapest pint, with the selected drink and serving. The [price population contract](docs/rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings) explains which prices enter the average and priced-pub count.

- **Pubs near me** - `/near` compares nearby listed pints, cheapest first, under the [comparable-pint rules](docs/rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings). When the price answer names different pubs with the same name, it adds a recorded street or area when available. This applies to the summary and result rows, including names that differ only by a leading "The". Location stays on the device, and a denied or unavailable location falls back to a remembered or default area. An optional price check loads separately once the app confirms sign-in and Pint results appear. The Pint results stay available while the price check loads or if it fails. If it fails to load, choose **Try again** to retry the price check.

  The first-run fair-pint answer shows each selected pub and price.

  With a location, **Nearest listed pub** separately names the closest public pub in the available list, including pubs without a pint price. It shows distance and an estimated walk based on straight-line distance, without a price. On `/near`, it uses the current city's listed pubs. On the map, it uses the pubs allowed by the current filters, including **Saved only**. It does not claim the nearest pub outside that list. **View pub** opens that pub on the map.

  Area answers hide the nearest result. A location update also hides it until a new location answer arrives. When map filters change, the answers refresh for the same location or area without another location request.
- **Lucia 🐐** - `/map?drink=soft-drink&sub=soft-drink-lucia-special` opens the Coke Zero and Diet Coke map filter.

- **Spoons** - choose **Spoons** under **More** in the home footer at any screen width to open `/spoons-value`. The desktop Spoons tab opens the same page. On a phone, you can also open **Drink** on the map and choose **Spoons value**. Search the published ranking by pub, town or postcode. Open **Round costs** to read each drink's recorded cost and units, and the round total. These figures come from SpoonMe's dated report, so prices may have changed. They describe recorded rounds, not complete current menus. The page links each matched pub to the Spoons map.

  The table shows the first 24 matching pubs. Use the search and filter chips to narrow the full ranking. Each pub keeps its national rank.

- **Somewhere to sit and work** - the same `/near` page asks a second question. A Pint or Desk switch at the top opens Desk mode (`/near?mode=desk`), which ranks London cafes, coworking spaces, libraries, hotel lounges and wifi pubs by the same on-device locality, then keeps at most one venue per chain in the answer so five results are five different places. A card says only what OpenStreetMap stated: the amenities it knows ("Wifi: yes"), or "No amenity data yet" when it knows none; one plain hours line for right now ("Open until 22:00", "Opens 07:00", "Closed today" or "Hours unknown") with the raw OpenStreetMap string behind "Full hours". Nothing here records how busy a place is. Pint stays the default, the chosen mode is remembered on the device for a bare `/near` (a shared link that names a patch, a locate request or a poster scan opens the mode its URL says), and the answer credits OpenStreetMap contributors (ODbL 1.0). See [`public/data/london_desks/README.md`](public/data/london_desks/README.md).
- **Cheapest pints of one beer** - `/drink/{brand}` lists the cheapest listed pints of a named beer in London. Its area-specific pages appear under the [publication contract](docs/specs/governed-priced-landings/PRODUCT.md#which-pages-exist). Each ranked figure comes from its own price row. Those area pages can also show a separate estimate. A combination without enough priced pubs is a 404 rather than a thin page. Nothing here is a community submission and nothing here moves the map, the cheapest-pint buckets or the Pint Index.
- **Guinness index** - open `/guinness-index` directly or follow **Explore the London Guinness index** from `/drink/guinness`. The index compares each pub's cheapest eligible listed Guinness pint, with London and borough medians and the cheapest and dearest listed pubs. Prices need a publisher and a valid observation date. Alcohol-free Guinness, half pints, bottles and cans are excluded. Each pub counts once. London and borough medians each need at least ten pubs. Smaller samples keep their counts without a median. Sources and dates accompany the figures, including the London median on the share image. Listed prices may have changed. **See listed Guinness pints** returns to `/drink/guinness`.
- **Shareable URLs** - the URL preserves the whole crawl state. **Copy link** shares it. Shared `/map`, `/pal` and `/tonight` links use their own page titles and artwork.
- **Help** - choose **Help** in the home footer or open `/help` for contact, safety, reporting and account deletion guidance.
- **Rounds** - a shared beer mat for the buying rotation: whose turn is up, who bought last, what each round cost, and an immutable night diary. A map route or member-only active Plan can start one with its title and ordered stops already queued. While the Round is open, anyone with the code can add diary lines. The current composer keeps drink lines in the diary. The [Round contribution rules](docs/rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#a-round-records-spend-never-debt) govern community-price promotion and its evidence requirements. No balances, IOUs, or settling up.

  If starting a Round fails, try again in the same form without changing its details. The attempt reuses any Round already created.

  For a quick total, type `1000` for £1,000. Decimal commas such as `26,80` are accepted. Thousands commas such as `1,000` are refused.

  If the form says **Your round is kept**, the diary already holds it even though its prices were not shared. Retry unchanged details to reuse that spend. Changing the details starts a separate diary entry and does not edit the saved round.

  On the map, **Tonight's Round** links to the saved Round. Its checks pause while the tab is hidden or the shortcut is dismissed. Returning to the tab checks again. Dismissing the shortcut keeps the saved code. A missing or closed Round removes the shortcut and its saved code.

- **Diary** - sign in, open a pub's sheet and choose **Log this visit**. Pick the London day you were there (today by default), an optional rating from 1 to 5 in half stars, and an optional line of up to 280 characters. One pub logs once per day; a second log for the same day is refused. Entries are private: only you see them, listed on your own profile. You can edit the day, rating or review there. You can also remove the entry. The pub stays fixed, and the account export carries the entries. The [contribution access rules](docs/rules/lib-identity-accounts-and-sessions.md#contributing-asks-two-questions-and-the-age-one-is-the-10-aug-rule-s) also apply to Diary.
- **Wanted** - choose **Save for a night** on a venue sheet. You can also paste a link or venue name into Wanted on your own profile. Sign in and choose a handle to keep the private list. Open rows let you edit the note, open the saved link or remove the place. Fulfilled rows keep the saved link and removal control, with no note editor. [Contribution access rules](docs/rules/lib-identity-accounts-and-sessions.md#contributing-asks-two-questions-and-the-age-one-is-the-10-aug-rule-s) govern access.
- **Pint Drops** - community photos, the price you paid, and a passed-down note, moderated. New priced drops start as not checked. When bill reading is available, the app checks an attached bill after saving the drop. A matching read earns receipt evidence. Mismatches enter the admin **Bills** queue, and unreadable bills leave prices not checked. The [bill check rules](docs/rules/lib-prices-trust-and-drinks.md#a-bill-earns-receipt-only-when-it-shows-the-price) define matching, retries and failure behaviour. Your Pint Passport counts distinct London boroughs across the author's complete attributed drop history that you can view, including visits outside the timeline. Other drop statistics use the capped timeline. Another person cannot see your anonymous drops through your profile or contribution totals. Sign in to include them in your own timeline and contribution totals. A City of London visit counts once and changes the label to **Boroughs + City**. Without a City visit, the label stays **Boroughs**. Shared passport text names the City separately. Drops with no recorded London borough or City do not increase this count.

  A direct `/map?log=1` link opens the pub picker when no pub is selected. On mobile, the pub picker appears while the map loads. With an available location, it lists up to five nearest pubs within 5 km, independently of your map filters. With location permission already granted, the picker checks your location automatically. Otherwise, choose **Near me** to request it. Browsers without a working permission check may show their location prompt when the picker opens.

  If location is unavailable, the list explicitly uses the map centre. You can also use **Search pubs**. Choosing a pub opens the composer and focuses the price field. Pub-specific confirmation links keep their price seed.

  Without a saved draft, the form prefills your account's last non-empty drink saved on this device. If none is saved here, it checks your account's latest non-empty drink across cities and sharing settings. The saved drink on this device takes precedence over entries from another device. You can change the drink before posting.

  If you start while signed out, choose **Sign in to post** after entering your price. Both login tabs return you to the selected pub and price after you claim a handle. The return can also restore your text, sharing choice and tags when browser storage is available. The [sign-in return parameter](docs/MAP_URL_PARAMS.md#parameter-table) defines the draft recovery limits. If **Log it** asks for age confirmation, choose **I'm 18 or over**. An accepted confirmation submits your retained Pint Drop automatically. You do not need to enter the price again.

  Choose an optional rating from 1 to 5 whole stars under **How was it?**. **Clear** removes the selection. Each drop keeps its own stars, including anonymous drops. Later drops of the same drink do not change earlier ratings. Saved stars appear beside the drop and on its receipt. A star rating does not check the price.

  A drop with stars keeps the composer open until the app confirms that both the drop and its stars saved. Without stars, the composer closes immediately. When the composer's **Retry** button appears, it resends the original request, even if you edit the form.

  If the drop saved without stars, the form keeps your selection and says the stars were not saved. Retrying returns the saved drop without creating another one. It cannot add missing stars to an already saved drop.

  On the [configured Product Hunt log in public day](lib/logInPublicDay.ts), **Logged in public** follows the main layout on both Social tabs. The section lists public London prices logged that calendar day, newest first, with each pub, serving and price. Demo drops, unpriced drops and other days' drops are excluded. The section shows its date and refreshes its day selection at London midnight and when the browser page resumes.

  Results come from a capped public read and can omit eligible drops. **Show more prices from today** expands the returned rows. An empty result does not establish that nobody logged a price. A failed read offers **Try again**. **Log a pint** opens the map's pub picker.

  After a lost response, open **Social**. If your drop appears under **Unsent Pint Drops**, choose **Retry**. The app can return the saved drop. If the message says an earlier try saved other details, choose **Retry** again to submit a new drop.

  Photos remain available after leaving the map within the same tab. Reloading loses local photo attachments. If a photo is no longer available, open the map composer and attach it again. See the [creation retry contract](docs/rules/app-api-contract-and-rate-limits.md#keyed-pint-drop-and-round-creation) for request matching and attachment limits.

  Anonymous Pint Drops show "a PUBMAXXER" without an `@` instead of your handle.

  After **Log it**, a saved, visible **Public** or **Anonymous** drop with a price offers **Share your receipt**.
  The receipt shows your serving, the price you paid and the London day you logged it.
  Choose **Open the receipt** to view its `/p/<id>` page.
  Sharing uses the device's share sheet or copies the receipt text and link when no share sheet is available.
  Public receipt pages use neutral share wording. Your post-save share uses **My receipt**.

  Choose **Friends** to share notes with people you follow who also follow you. **Legacy** keeps an entry in the pub's Ledger. Other people see the entry without your note or price. Anyone with a photo's link can open it while the link remains valid.

- **Pint price census** - before the duty rise, a census card appears after a successful priced Pint Drop in the map's venue sheet. It shows the dates and a GOV.UK source link.

  Its count includes public and anonymous priced drops logged during the census window. Hidden drops, withdrawn authors, demo drops and listed prices do not contribute. Counts below three and unavailable counts stay hidden. The count can lag behind new drops.

  The [census policy](lib/dutyCensus.ts) owns the dates, rate and eligibility rules. When matching records exist, `/pint-index` compares prices before and after the duty change. Records must describe the same pub, drink and serving. Each comparison has a share link.

- **Venue price stories** - open a pub's **Prices** tab to see **Price history**. Each listed, updated or reported price retains its own evidence internally. Another row never supplies missing evidence, even when its price matches. Only saved reports for the selected pub count. Pending uploads and failed saves do not supply price evidence.

  Without a known price, **Price history** shows **Checking prices…** while the pub's reports load. A failed read shows **We could not read this pub’s logged prices.** Known prices remain visible in either state. An empty **Recent prices** panel uses the same loading and failure messages. Empty-state messages appear only after the pub's own read succeeds. **Log what you paid** remains available during loading and after a failed read.

  A change requires the same named drink and serving, positive prices, named publishers and valid dates in order. The report must follow the earlier record and remain within the [community-price freshness window](lib/priceAuthorityWindow.ts). Demo prices and anecdotes cannot establish a change. Otherwise, two displayed records show **Price comparison unavailable**, without an arrow, comparison bars, percentage or spoken change claim. A memory's era does not date its logged price, so the story shows no inflation adjustment. Source reads and reports do not confirm today's price.
- **Offline pages** - with a registered service worker, previously cached public `/plan/<id>` previews can reopen without signal. Cached landing, Map, Tonight and offline fallback pages can also reopen.

  Opening a Map pub sheet with live detail saves a copy on this device when browser storage permits. Prefetch alone does not save a copy. If a later detail request or response body read fails, the sheet can show the saved copy with its save date. Each copied price retains its evidence internally. The save date does not confirm today's price.

  Storage limits can remove older copies. Photos and pubs you never opened can remain unavailable offline.

  Saved sheets retry live detail when the connection returns. Reopening a saved sheet also retries while the browser reports a connection. A saved copy that arrives while the browser reports a connection triggers one live retry. A successful refresh replaces the copy. If a refresh confirms the pub is missing, the sheet shows it as missing. A server or network failure during a refresh keeps the dated copy.

  When navigation fails without a matching cached page, the service worker shows the cached offline explanation. If that page is unavailable, it shows a plain offline error with status 503. Nearby links (`/near`, with or without query parameters) always need a connection.

  A Map link for a town, national browse or share card needs a cached document with the exact same query. These Map links wait for the network result and never use the timed cache fallback.

  Pint Drop pages (`/p/<id>`), nested plan pages and member details need a connection. Plan previews cached before the privacy repair are never reused. Eligible previews from the trusted cache family remain available if migration writes fail. The [Plan cache header](public/sw-plan-cache.js) owns eligibility and retirement details. See the [Capacitor wrap guide](docs/CAPACITOR_WRAP.md) for native-shell availability, outage fallback and retry rules.
- **Drink Wall** - `/wall` is a city-wide photo grid of pints, pub fronts and London views. Anyone can browse; signed-in contributors post through the same moderated photo pipeline as pub walls, and a photo on a pub wall also appears here. On a pub wall, choose a photo and crop it. **Use photo** accepts the crop. Add an optional drink tag and caption. Choose whether to share to your feed. Choose **Post photo** to publish. Pub-linked posts show on both walls. **Remove** on your own photo removes it from both walls.

  Choose **Report** on another person's photo to request moderator review.

  Wall links in **More**, the command palette, Tonight and Dog of the week stay hidden during loading and after confirmed emptiness. A failed check keeps the links available.

  The venue sheet hides **Photos** after confirming that the pub wall is empty. **Add a photo** remains available under **Overview**. Posting the first photo restores and selects **Photos**. A failed check keeps the tab available.

  On the Drink Wall, selecting a pub moves keyboard focus to **Remove**. Removing the pub or cancelling its search with **Cancel** or Escape returns focus to **Link a pub**. Cancelling the photo form returns focus to **Add a photo**. If a filter is still loading and that button is absent, focus returns to the wall heading. Caption edits keep focus.

  Switching accounts clears the unsent photo, caption and pub selection. Cancelling the photo form or switching accounts prevents a delayed crop from starting an upload. Results from an earlier photo selection or upload cannot change a newer account's draft.

- **Friends** - use **Find your lot** on Social or your account page to search handles. **Share your add link** opens `/add/<your-handle>`. Share that link or let a mate scan its QR code. The QR code opens the same account-required add flow. Both people must add each other to become mates.

  With the search field empty, **People you may know** can suggest mates of your mates. Each suggestion names shared mates. Use **Follow** or **Follow back** to add someone. No suggestions appear when the read fails or finds nobody eligible.

  Open a mate's profile to see **Your Been, next to theirs**. The map and lists separate **You've both been**, **Only you** and **Only them**. Each list shows up to eight pubs first. **Show all** reveals the rest. Select a pub name or pin to open it on the main map. The lists remain available if the map cannot load.

  See the [passport visibility and completeness rules](docs/rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#the-passport-reads-what-the-reader-may-already-read-and-scores-nothing) for the sources each side includes and when comparison is withheld.

- **Social** - `/social` is the canonical mobile and desktop Social shell, live by default with chronological Following, Nearby, and Across town lanes plus public pub discovery. Social posts require sign-in and a claimed handle. After setup, the app returns you to the requested page. Pub discovery remains open without an account, including during an emergency preview rollback. Full posts and private activity stay closed unless the server confirms Social access; set `PUBMAX_SOCIAL_FRIENDS_LAUNCH=0` only for an emergency preview rollback. `/feed` and `/stories` now lead to this shell; `/discover` and `/drinks` open its Discover view. Plan joins use the [host connection policy](docs/prd/SOCIAL_LAUNCH_PRD.md#wp7---friend-graph-formation-crews-search-invites-m-l). Each new follow created by a join gives the person followed a private follow entry in `/activity`. Notification storage failures can prevent delivery. Existing follows and join retries add no duplicate entry. The entry names the follower and carries no plan or membership details.

  In Discover, choose **Plan a pub crawl** on **Tonight's crawl, sorted** to open `/plan`. Describe where you want to go and what you want to spend before generating a route.

  Discover's **Cheap pint leaderboard** uses the same London ranking as Tonight's **Cheapest listed pints**, with up to ten rows. Each row shows the pub's area, drink and price. The area uses the recorded neighbourhood when available, then the borough. See the [London ranking contract](docs/rules/lib-prices-trust-and-drinks.md#an-estimate-is-never-called-cheapest-and-the-hunt-has-one-owner) for eligibility and chain limits.

  Discover hides **Creator lists** during loading and after a successful read finds no lists. A failed read keeps **Try again** available.

  Available Social notifications appear in **Activity** in the desktop sidebar.

  If a refresh fails, the feed keeps its loaded posts and offers **Retry**. If **Load more** fails, choose **Try again** below the posts. Choose **Refresh posts** to replace the loaded posts with up to three pages of the latest feed. This also shows new posts that are waiting. Automatic refresh pauses when the feed holds more than three pages so your place stays stable.

  In **Following**, **Your mates' pints and challenges** shows recent Pint Drops and finished challenges from people you follow who also follow you. You need verified Social access. The section shows five rows first. **Show more from your mates** reveals the remaining rows, up to 20 per read, newest first. A pint row names the mate, pub, drink and date, with the price and bill-check status when recorded. Select a pint row to open the pub on the map. A challenge row names the mate, challenge and finish date. Select it to open the mate's profile.

  Muted mates and people blocked in either direction do not appear. Anonymous, hidden and demo drops stay out, as do drops from withdrawn or retired authors. Friends-only drops follow the reader's access rules. Challenge finishes require a public profile and complete, reader-visible Pint Drop history. A capped history or unknown finish date produces no challenge entry. Anonymous drops can count towards the owner's progress without appearing here. Nearby check-ins earn no points. Private diary entries, private plans and plain **Been here** ticks earn no visit points. The section does not publish those records or star ratings. An empty section says no pints or finished challenges are available. A failed read offers **Try again**.

  Choose **Comment** to read or add comments. Choose **Replies** below an approved comment to read or add replies. Replies have one level. **More comments** and **More replies** load older entries. A locked post allows reading but offers no comment or reply form.

  Choose **Delete** below your own comment, then **Delete comment** to confirm. Deleting a root comment also hides its replies. Choose **Report comment** below another person's approved comment to select a reason.

  Comments, replies and quotes publish immediately. They follow the post’s visibility and block rules.

  On profiles, **Posts** offers **Grid** and **List** when the loaded posts include photos or videos. **Grid** shows media posts in three square columns, with a play marker on videos from approved posts. **List** also shows text-only posts. The section follows profile privacy and each post's audience.

  The profile header shows **Posts**, **Followers** and **Following** together when the post count is available. **Posts** counts all posts you can read, including those beyond the loaded page. The count stays hidden while unavailable.

  On a pub page, **Tagged here** shows a sideways strip of media posts you can read with permission to see that pub tag. The strip stays hidden when no media is available. Select a profile or pub tile to open the post. Videos from approved posts offer **Watch full screen**.

  Social posts, captions, comments and tags publish immediately without automatic content filtering or staff approval. Photos and videos publish without content screening. A post can tag up to 50 people. Tags do not require approval.

  You can report content and block or mute people. Staff can remove reported illegal content.

  Choose **Share post** on an approved public or friends-only post. **Share via…** opens your device's sharing options when available. **Copy link** copies its `/social?post=<postId>` link. **Send to chat** lets you select an existing conversation, then choose **Send link**. Sharing keeps the post's audience restrictions.

  Recipients must sign in and claim a handle. Sign-in and new-account setup return shared and gallery links to the same post. An unavailable post shows no content. **Back to Social** returns to the feed. Choose **Watch full screen** on a shared video for playback and sound controls.

  A new crawl join request notifies the host, and an acceptance notifies the guest. Each notice links to the crawl page. Delivery uses Activity and, when [email is configured](.env.example), the recipient's account email. A decline, cancellation or replay sends no notice.

  Delivery is best effort and does not block the join action. Missing email settings do not prevent in-app delivery. A join request can also reach the host as a push, and a named crawl invitation can reach its recipient. An acceptance sends no push. The [push runbook](docs/WEB_PUSH.md#plan-alerts) explains the alert controls and limits.

  With [migration 0292](supabase/migrations/20261202104500_0292_social_crew_invitation_inbox.sql) applied, named crawl invitations appear under **Crawl invitations** in `/activity` when you have verified Social access. Choose **Reply**, then **Join the crew** or **Decline invitation**. Declining returns you to Activity. The host can also send you the invitation link. That link works only for its named recipient.

  The bell includes pending crawl invitations alongside unread activity. Opening Activity does not dismiss an invitation. Accepted or declined invitations leave the list.

  Open crawl links at `/social/crews/<crewId>` have an image preview for sharing on Luma, X and other services.
  Anyone can read the [public crawl details](https://pubmaxxing.com/privacy#crews) without an account.
  Crews that are not open and failed reads show a plain PUBMAXX image instead.

  <a id="one-pub-nights"></a>

  For an open crawl with exactly one stop, choose **I'll be there**. Other crawls show **Request to join**. Both send a join request. The page shows **Pending** until the host or co-host approves or declines it. Approval gives you access to the crawl page and route.

  If you replied **Going** on the host's invite before the host chose **Open it up**, the crawl keeps your place. Open the old invite link in the same browser and sign in to take it without a request. Until you take it, the host sees the name you gave among the members, other members see only your first name, and the host can remove you to free the place.

  Private crawls appear as **Unlisted**. The host can copy the current invite link from **Crawl settings**. This link opens a limited preview and lets eligible people request a place. Friends crawls also accept requests through that link. A shared link does not grant membership.

  In **Crawl settings**, the host can change **Accept join requests** and the capacity, including the host. Capacity must be between 4 and 20 and cannot fall below the current active members plus the guests who replied **Going** and still hold a place. Closing requests prevents new requests. Earlier requests remain available for approval, subject to capacity. Hosts and co-hosts manage requests for Public, Friends and Unlisted crawls. The host can also remove a guest from the member list.

  A one-pub page counts unexpired pending requests and accepted active guests once per person, excluding the host from **said yes**. **Marked here** counts active members whose place is marked Here, including the host. Unavailable counts stay hidden. With no requests or accepted guests, the page says **Nobody has said yes yet.** Zero arrivals stay hidden. After a successful join request, the page reads the public facts again.

  The listed pint appears only when its drink, price, publisher and source-read date are all available. The page omits the places-left line and price range for one-pub nights. Shared image previews retain the general crawl details.

  If you are signed out, either request button opens sign-in and returns you to the same night, including after account setup. An automatic request requires the saved tap in the same browser on the device that started sign-in. A shared return link alone cannot send a request. If the saved tap expires or browser storage is unavailable, tap again after sign-in.

  See the [Crew membership rules](docs/WRITE_SURFACE_CERTIFICATION.md#social-crew-authority-routes-routes-81-89) for invitation closure and returning after leaving or removal.

  On the night, accepted open-crawl members can choose **I'm here** on the crew page.
  The control marks your own place **Here** and does not undo an arrival.
  See the [arrival API contract](docs/WRITE_SURFACE_CERTIFICATION.md#appapisocialcrewscrewidarrival-route-89) for the arrival window.

  See the [Social first-view order](docs/design/LAUNCH_SCREENS.md#social-action-order) for public sections, empty feeds and paused posts.

  On phones, posts appear before crews and other supporting tools. Desktop keeps those tools beside the feed. The Posts view links to **Messages**, **Your Pub Pal**, **Plan a crawl**, and **Save a Moment**. **Post** opens a composer with visibility guidance and a character count.

  <a id="social-stories"></a>

  You can post a story above the Social feed.

  1. Choose **Add story** to select one photo or video.
  2. Add an optional caption and pub tag.
  3. Choose **Post story**.

  Videos use the [post-video formats and limits](#social-video-posts). Stories expire after 24 hours. Photos and videos publish without content screening.

  Open a person's story ring to watch. Tap the left or right side, or use the arrow keys, to change stories. Hold the story to pause it, or choose **Pause story**. Videos start without sound. With reduced motion enabled, choose **Play story** to start. Swipe down, press Escape, or choose **Close story** to return to Social.

  Use **Story options** to hide or report another person's story. Reporting also hides it from you. On your own story, choose **Who viewed** or **Delete story**. **Reply to story** sends a private message when messaging permissions allow it. The [story access rules](docs/security/PERMISSION_MATRIX.md#social-stories) explain who can read stories and viewer lists.

  <a id="social-video-posts"></a>

  Choose **Add video** in a new post to select one MP4 or MOV clip. Clips can be up to 60 seconds and 45 MB. The clip needs H.264 video and, if it has sound, AAC audio. A video post cannot also contain photos.

  The app creates the cover image automatically. A caption is optional. Choose **Post** to publish the video to your chosen audience.

  Choose **Watch full screen** to open a reel. Tap the video to pause or play it. Sound starts off. The sound control changes sound for all reels in the viewer. Swipe vertically to change reels. Only the reel in view plays.

  With reduced motion enabled, choose **Play video** to start playback. Existing video posts keep their video when you edit the caption or audience, including from Outbox.

  In the Moment composer and profile Moment forms, **Choose a pub** opens a search. Select a result to attach that pub. **Change pub** opens the search again, and **Remove pub** clears the selection. A recovered draft with an unnamed pub asks you to choose the pub again before saving.

  Private tools show placeholders during download, including a disabled **Edit post** button on post cards. The [Social loading rule](docs/rules/components-design-system-and-launch-primitives.md) explains when downloads start. The reel viewer downloads when you open a reel. If a download fails, **Try again** retries that tool while the rest of Social stays available. Closing a reel returns focus to its opening button if that button remains on the page.

  If another tab updates your identity for the same account, the composer stays open while Social checks access again. A failed check or a changed access result can still close it.

  At `/we-are-out`, a failed account check says **We couldn't check your account.** Choose **Try again** to repeat the check.

  **A pub worth sharing** and **Who's about?** add text to an empty new draft without publishing it. Failed comment and reaction reads have separate retry controls. **Find your lot** can retry a failed handle search without a new query. Crew phase filters and counts appear only when the complete list contains more than one crew.

- **Summon mates** - open **Summon mates** from the [venue sheet actions](#venue-sheet-actions). Pick a London time, select mates, and choose **Send**. Each recipient gets a direct message with the pub attached. The receipt names successful recipients and shows any delivery failures.

  Sending requires sign-in and a claimed handle. Complete handle setup when prompted to reload your mates. Only people you follow who follow you back can receive a summon. Blocks and mutes in either direction prevent delivery. Changing accounts clears the form's mates, selections, and receipt.

  Anyone can choose **Share a link**, including signed-out readers. The link opens the selected pub with its meeting time. It carries no date or attendance confirmation. The [map URL contract](docs/MAP_URL_PARAMS.md#parameter-table) owns the `meet` parameter.

- **Follow back** - sign in and open `/activity`. Select **Follow back** beside an incoming follower to become mates. Mates are two people who follow each other. Their Activity row offers **Message**. There is no separate friend-request approval.

  Activity uses each follower's current handle. Only the latest follow row for that person offers an action. Deleted accounts and people who no longer follow you have no follow action. Blocks in either direction hide that person's follow notifications.

  Browser follower alerts open Activity and contain no follower name. The iOS and Android apps show the follower's name or handle, and a tap opens their profile. See **Messages** below for alert controls. The [follower delivery reference](docs/WEB_PUSH.md#follower-alerts) explains delivery limits.

- **Messages** - sign in with a claimed handle, open `/messages`, and choose **New message**. Search by at least two characters of a public handle, or use your recent direct conversations. Tap a person to open a direct chat. For a group, choose **+** beside the first person. Add at least one more person, up to eleven in total. Choose **Create group**. Groups include you and can have an optional name. Members can leave, but nobody can be added after creation. **All**, **Unread**, and **Groups** filter your existing inbox. **Search conversations** matches displayed names, handles, or group titles within the selected filter. The search and filter reset when you change accounts. In an empty conversation, **Share a pub** and **Share a plan** open the existing pickers. These buttons do not send a message or replace your text draft. The [message delivery reference](docs/WEB_PUSH.md#message-alerts) explains when unread badges refresh.

  With [migration 0261](supabase/migrations/20261122150000_0261_group_seat_read_marks.sql) applied, opening a group clears unread messages only for you. Messages already marked read under the shared system stay read for everyone. Until the migration is applied, the shared read behaviour continues. Your newest outgoing message shows **Seen** only in a confirmed direct conversation when the other person reads it. A group or an unconfirmed conversation shows **Sent**.

  With [migration 0256](supabase/migrations/20261122090000_0256_handle_rename_messaging.sql) applied, renaming your handle moves existing conversations, group memberships and Activity notifications from your previous handle. Stored history already left under earlier aliases stays unchanged. Follower names in Activity follow the **Follow back** rules above. Reactions and comments on older Pint Drops address your current handle.

  Open **Message notifications** in the inbox header to enable alerts on this device. Alerts start off. This setting also enables new-follower alerts. The iOS and Android apps show who sent the message. Tap a message alert to open that chat. To enable alerts in Safari on iPhone or iPad, choose **Share**, then **Add to Home Screen**. Open the installed web app before enabling alerts. **Turn off alerts on all devices** stops message and new-follower alerts for your account.

  In a browser, the preview checkbox shows the sender and a short preview while PubMaxxing remains open in the background. Closed-app alerts and native alerts show no message text. An already displayed preview can remain after you unsend its message. Open **Chat notifications** in a thread header to mute or unmute that chat. Muted chats stay quiet. The [message push runbook](docs/WEB_PUSH.md#message-alerts) explains delivery limits and account switching.

  With message alerts enabled, a new incoming message can show an in-app notice linking to its chat. The notice shows the conversation name, with no message text. It excludes the chat you are viewing and respects chat mutes, sender mutes and blocks. Choose **Dismiss message notification** to close it.

  A chat opens at its newest message. Scroll within the message list to read earlier messages. Reading earlier messages keeps your place during refreshes, new messages and viewport changes. Sending a message returns to the newest message.

  In a direct or group chat, tap, hover over, or focus one of your sent messages. Choose **Unsend** from the revealed actions. Confirm the removal. Everyone sees **Message unsent** instead of its text or attachment. The [permission matrix](docs/security/PERMISSION_MATRIX.md) explains access to reported content after an unsend.

  Open **Chat options** in the thread header. Choose **Delete chat**. Confirm to hide history through the newest message in your loaded chat. The app loads any missing older history before deleting. If that history cannot load, deletion stops and asks you to refresh.

  Messages that arrive after your loaded snapshot stay available, even if their timestamps are earlier. Other participants keep their messages. Deleting a group chat keeps your membership. Choose **Back to inbox** to see messages beyond the deleted history.

  To stop receiving group messages, open **Chat options**. Choose **Leave group**. Confirm your departure. Your earlier messages stay for the remaining members. After deletion or departure, the thread shows a confirmation until you leave that view or change accounts.

  If PUBMAXX cannot check your profile, the inbox shows a retry action. A failed refresh keeps previously loaded conversations. Within the inbox limit, a failed check for new messages in one deleted chat keeps that chat and the others visible. Deleted history stays hidden, and the inbox shows an availability notice. When the check succeeds, the restored chat sorts and displays its newest message time.

  While a chat loads its first history or retries a failed read, **Back to inbox** remains available. The message field stays unavailable until history loads. If a later refresh fails, the chat keeps its loaded messages and offers **Try again**.

  Use **Add an attachment** on a phone or **More to attach** on desktop to open the attachment chooser. It appears as a bottom sheet on phones and a centred dialog on larger screens.

  Choose **Photos** for one or several images, **Camera** for a new photo, or **Document** for an image file. Photos keep their full frame without a crop step. During preparation, a counter shows completed photos and the batch total. **Cancel** stops preparation. Review the previews, add optional text, and choose **Send**. Each photo sends as a separate message in selection order. Only the first photo carries your text.

  Attachment forms scroll within their own area above the message field. On a short screen or with large text, the composer can also scroll.

  If a photo send fails, the remaining photos return to the composer. Check the restored draft and choose **Retry send**. Photos already sent stay in the thread.

  If you leave the thread with unsent photos, choose **Return to your photos** to reopen the draft. Returning to a draft does not count as a failed send. Review it and choose **Send**. A failed send keeps its error when you return and offers **Retry send**.

  This recovery works within the same tab and account session. Reloading or closing the tab loses unsent photos. Signing out or changing accounts clears them. The [message retry rules](docs/rules/lib-shared-seams-stores-http-freshness-brand.md#message-retries) explain duplicate protection and its limits.

  Open a sent photo to view its full frame in a full-screen viewer. Pinch or use the zoom controls to zoom. Drag a zoomed photo to move it. **Reset zoom** restores the full frame. **Close** or Escape returns to the thread and restores focus to the photo button. If a photo cannot load, choose **Retry photo**.

  If a text send fails, check the restored draft before choosing **Send** again.

  A suspended account cannot start a conversation or send a message. If PUBMAXX cannot check suspension, it refuses the send and asks you to retry.

- **Your map fixes** - when signed in, open `/activity` to see accepted pub suggestions and resolved correction reports. **Show more** reveals older outcomes. **View** opens the pub on the map for a resolved correction. Acceptance confirms a suggestion's approval. The pub reaches the map through a later data update, and publication does not send a separate notice.

  The bell includes unread map outcomes. Read status stays on this device for your account. Activity marks outcomes read only after a complete response shows every unread outcome. You do not need to expand history you already read. An incomplete response leaves the read status unchanged.

- **Founders wall** - `/founders` keeps the first hundred claimed handles on public record. Social Posts and Your PUBMAXX link to it. Social's Founding hundred card shows the same full founder count as the wall. Its **Follow up to 12** button follows up to 12 accounts in number order.
- **Log tonight's price** - on the mobile map, open **More map controls**, choose **Layers**, then **Log a price** to keep the map's city and selected drink. Choose a pub if none is selected. **Search pubs** keeps the request active while you search; **Show all pubs** clears constraints but keeps the drink category. Wine and cocktail requests open their own price forms, and sign-in returns to the same city, pub, and drink. For pub-sheet entry, follow the [venue sheet actions](#venue-sheet-actions), choose a category, and enter the price. Each accepted submission shows on the pub's own page instantly, on its own row, never overwriting the price on record. The [paired-save rules](docs/rules/lib-prices-trust-and-drinks.md#what-a-community-price-is-allowed-to-move-is-a-policy-not-an-implementation-deta) explain how pint prices and Pint Drops save together, including failed saves and older-price refusals. [Contribution access rules](docs/rules/lib-identity-accounts-and-sessions.md#contributing-asks-two-questions-and-the-age-one-is-the-10-aug-rule-s) govern sign-in and handle checks. The [bill-check rule](docs/rules/lib-prices-trust-and-drinks.md#a-bill-earns-receipt-only-when-it-shows-the-price) explains when a Pint Drop earns receipt evidence. The [map authority rule](docs/rules/lib-prices-trust-and-drinks.md#what-a-community-price-is-allowed-to-move-is-a-policy-not-an-implementation-deta) separates provisional marks from changes to the pin's price and colour.

  The [price mission rules](docs/rules/lib-prices-trust-and-drinks.md#a-price-evidence-mission-is-one-useful-community-price-task-never-a-reservation) explain which tasks remain available after you contribute.

  The receipt uses your submitted pint when it reports a confirmed price or a repeat.
  The [second-drinker receipt rules](docs/rules/lib-prices-trust-and-drinks.md#a-logged-once-pint-offers-a-second-drinker-one-door-and-the-write-path-says-what) define confirmation and repeat readings.

- **Timed deals** - open a pub on the map and choose **Log a timed deal**. On a curated pub's sheet, open price logging first. Sign in before entering the details. The [contribution access rules](docs/rules/lib-identity-accounts-and-sessions.md#contributing-asks-two-questions-and-the-age-one-is-the-10-aug-rule-s) govern handle checks.

  Enter the drink, serving, price, days and start and end times. Add an offer end date and conditions when applicable. Choose **Save deal**. **Back to price log** returns to regular price logging where that control appears. Changing pubs or accounts clears the deal draft.

  The pub's sheet shows **Reported deals** separately from regular prices, with each report's hours and conditions. The report does not show your handle. Check with the pub before ordering. The [timed-deal rules](docs/rules/lib-prices-trust-and-drinks.md#timed-deal-prices) explain corrections, **On now**, expiry and price-view eligibility.

  Choose **Report this deal** to flag an incorrect report. The [moderation contract](docs/WRITE_SURFACE_CERTIFICATION.md#timed-deal-api) explains how reports receive review. **Download your data** includes your submitted deals, including hidden and expired records.

- **Verified Contributor** - your public profile and public price contributions show this badge after independently confirmed pint reports at three distinct pubs. Pub aliases and repeated checks count once. The badge does not verify your identity or guarantee that every price is current.

  Only visible public reports attributable to your account count. Each needs a matching report from another account with a shared second-drinker confirmation. Tags, scrapes, pending or rejected reports, and uploaded or automatically checked bills alone do not qualify. A surviving confirmation can still count after the other drinker deletes their account.

  The [server badge reader](lib/verifiedContributor.server.ts) recalculates eligibility from existing reports when profiles and contributions load. This badge needs no new migration or backfill and awards no extra points. Rejection removes the badge if fewer than three qualifying pubs remain. Restoration returns it when enough pubs qualify again. Private, withdrawn and deleted profiles do not display it.

  On your own qualifying profile, choose **Share on X** to open a prefilled draft. Review and post it yourself. **Copy text** copies the draft, with selectable text if clipboard access fails. The draft includes no city claim, profile URL or X handle. You do not need to link an X account to earn or display the badge. Official account shoutouts remain manual and require explicit consent to the proposed public wording and tagged handle.

- **Contributor record** - the account page offers **See the contributor record** only when the public record contains entries. `/contributors` ranks public profiles by visible price logs, Visit Reports and weather Recommendations added together across all time. Equal totals share a place. Legacy price rows without a handle and hidden contributions stay off the record; detailed attribution and retention terms live in the [privacy notice](https://pubmaxxing.com/privacy).
- **Invite a mate** - signed-in accounts can share an account invite link. A same-journey new-account signup can record a private referral edge. Reaching 1, 3 or 5 qualified referrals earns a mark of honour on your own account surface and nothing else: nothing in the product is behind it. [`docs/REFERRALS.md`](docs/REFERRALS.md) owns the attribution, qualification, and recognition boundary.
- **What drinkers noticed** - a quiet panel on the pub's sheet holds four community observations that decide whether you walk in: rough or posh character, step-free access, door policy, and whether people were eating. They read as drinkers' reports and never as venue facts - character always names whose judgement it is, entrance and toilet access are separate questions because British pub toilets are often reached another way, and an access question stays plainly unknown until a second independent drinker confirms it, however old a lone report gets. Reading stays public; adding a report follows the same contribution access rules as community prices, and none of it moves pin colour, price bands or the Pint Index.
- **How busy is it right now** - signed-in accounts can report Empty, Some seats or Full from a pub's sheet. With no fresh reading, choose **Report how busy it is** to reveal those choices. Signed-out visitors can choose **Sign in to report how busy it is**. Anyone can read a fresh answer. Each reading shows its age, such as "Some seats · 12 min ago". Only reports under 90 minutes old answer for now. An empty or stale result keeps the contribution action without a reading. A read that failed says it could not check, never that nobody has reported. Crowd reports move nothing else: not pin colour, not price bands, not the Pint Index.

  On `/tonight`, open **How busy is this pub?** beneath the cheapest-pint answer to check crowd reports and public activity. The panel counts public priced Pint Drops from the previous two hours. It also counts memberships on open crews starting at that pub within the next two hours. Hidden, anonymous, friends-only, demo and withdrawn-author drops do not count. Memberships can include one person on several crews and do not confirm anyone is present.

  Each activity check shows its date and London time. Unavailable or incomplete counts stay unavailable. A failed activity request says it could not check.

- **Weather Recommendations** - a confirmed-empty recommendation list stays hidden. Choose **Recommend for the weather** to open the form, or sign in first. Failed or incomplete recommendation reads keep their notices visible.
- **What it used to cost** - the pub sheet shows historical pint figures beside current figures where available. When the evidence cannot establish the same pint, both figures remain and a note explains why the app claims no price change. A pub with history but no current price still shows the old figure alone. A bar or food venue's anchor price never becomes a current pint figure. See the [historical-price contract](public/data/price_history/README.md) for comparison requirements and the boundary between historical and current prices.
- **Pint Index** - `/pint-index` ranks London boroughs by observed pint price, with a TfL fare-zone median strip beside it and a dearest-end view of the same league. The league uses the [Index eligibility rules](lib/pintIndex.ts), which are stricter than the map's rules. A zone can have a median while the league remains empty. Every closed month freezes into its own dated page so a quoted figure stays quotable, and the live page and each dated edition publish `Dataset` structured data, with a CSV download whenever they hold rows. National benchmarks appear below the league, separate from London measurements and frozen editions. Above the league, the area links open the cheapest hunt-eligible pint in each offered area. Their counts cover eligible pubs only. The [hunt rule](docs/rules/lib-prices-trust-and-drinks.md#an-estimate-is-never-called-cheapest-and-the-hunt-has-one-owner) owns eligibility. The [price copy rule](docs/VOICE.md#the-mission-said-plainly) governs price displays and shared comparison text.
- **Embed a pint badge** - open a London borough page such as `/borough/camden`. When an eligible price is available, open **Embed this pint price** and copy the code into your website's HTML. The badge links to the borough page and shows the cheapest qualifying pint we found and its pub. The [hunt rule](docs/rules/lib-prices-trust-and-drinks.md#an-estimate-is-never-called-cheapest-and-the-hunt-has-one-owner) determines which prices qualify.
- **Price coverage** - the map's **Drink** control counts pubs loaded so far. Pints use prices on record. Other drinks use confirmed prices from drinkers. Coffee and alcohol-free drinks also show a separate Listed menu count. A failed menu read shows an unavailable message. The Shoreditch café count stays separate. Pint Index also shows coverage across its London pub list, including listed prices and published menus. Each pub counts once per drink. This total is not every pub in London, and it is separate from the borough league and CSV. Partial reads disclose incomplete counts. These listed prices do not promise today's price.
- **The Landlord** - pub-history answers use recorded facts and keep dates attached to their sourced events, without calculating present-day ages. For typed history questions, use a complete listed pub name or recorded alias. A shared name such as The Lamb asks you to choose a pub on the map. An unlisted name produces no pub card. An unlisted or ambiguous name does not discard another uniquely matched pub in the same question.

  See the [heritage retrieval contract](docs/teach.md#heritage-retrieval-and-answers)
  for missing-story and failed-read states.

- **Report a person** - when signed in, open **Report @handle** on a profile or crew page and choose a reason. If several people are listed, open **Report someone** and choose the person first. The public crew preview offers a report for its host. A report enters the moderation queue without blocking the person or removing content.
- **Moderation** - reports from two distinct signed-in accounts hide a Pint Drop; anonymous reports queue it for moderator review without auto-hiding it. The `/admin` console reviews hidden drops. A community price or a drinker's pub observation can also be reported by anyone, but never auto-hides: only a moderator hides it (hide, never delete) through the moderator-gated admin API, one queue for both shapes. Social reports and flagged DMs have separate queues in the same console. The [Social moderation guide](docs/SOFT_LAUNCH_RUNBOOK.md#52-social-moderation-rota) covers those controls.

### Fair pint to a plan

The fair-pint card turns your price into a three-stop plan on the London map. The [arrival policy](docs/rules/components-sheets-chrome-and-navigation.md#fair-pint-arrival) owns eligibility and dismissal.

1. Move **Fair pint price** to choose £3 to £8 in 10p steps. The slider gives screen readers the price in pounds and pence after each change, including keyboard changes. Moving the slider dims pubs outside your ceiling. Releasing the slider remembers your price and applies that exact value in **Filters**.
2. Read the count of qualifying pubs in view. If your current dot is on the map, the count automatically follows it within 800 m. This automatic count requires accuracy of 800 m or better. Choose **Count pubs in view** to return to the view's count. Choose **Use my location** to count around a fix outside the map view.

   A refused location leaves the count in view. Counts wait for all required price cells. If a load fails, choose **Retry**. The slider keeps your value.
3. Choose **Draw my night in {area}** when it becomes available. The draw area can extend beyond the count geography. The result shows three stops, listed pint evidence, planning confidence, and warnings. Change **First pint** to check the route for another time. Saving waits for that check. **Back** returns to the dial.
4. Enter **Your name**, then choose **Lock it in**. You do not need an account. Once the invite link is ready, choose **Share with the group chat** or **Copy link**. A cancelled or failed share keeps your saved plan. A link failure offers a retry.

The card explains loading and unavailable prices. Drawing stays disabled offline or until the draw area has enough qualifying pubs.

### Welcome tour

An eligible first visit to `/map` or a city map can show the welcome tour after you accept or decline analytics. The [prompt rules](docs/PROMPT_ORCHESTRATION.md#the-contract) determine when it can appear. A link that opens a pub or a Plan bypasses the tour for that arrival. The [fair-pint arrival policy](docs/rules/components-sheets-chrome-and-navigation.md#fair-pint-arrival) adds a session suppression rule.

The four steps explain pin colours, logging a pint, saving pubs to **Been here**, and sharing a Plan link. Use **Next** and **Back**, or the right and left arrow keys, to move between steps. Choose **Got it** on the last step to finish. You can dismiss the tour with **Skip** on the first step, the close button, Escape, or the backdrop.

Finishing or dismissing saves your choice in this browser when storage is available. The tour also respects a saved dismissal from the earlier tour. Returning users do not need to repeat it.

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · MapLibre GL + OpenFreeMap
basemaps (CARTO fallback) · Supabase (Postgres + Storage + RLS) · Claude API
(Anthropic) for map Ask, Pub Pal typed chat, Board Reader and bill checks ·
Vitest + Playwright · deployed on Vercel.

## Quick start

Use a Node.js release accepted by `engines.node` in [`package.json`](package.json).

```sh
npm install
npm run dev            # http://localhost:3000 — works with NO secrets
```

The app runs **keyless** for local dev: Pint Drops use an in-memory store and The Landlord reads back the cited facts on record (it never calls a model). For persistent storage, copy `.env.example` to `.env.local` and configure Supabase. For optional model features, follow [Claude setup](docs/PUB_PAL_SETUP.md#typed-chat-on-claude).

The [phone performance harness](scripts/pubmax-speed-harness.mjs) uses a production server at `http://127.0.0.1:3200` by default.
When a build is authorised, prepare and serve an isolated keyless build:

```sh
NEXT_DIST_DIR=.next-prod PUBMAX_E2E_KEYLESS=1 npm run build
NEXT_DIST_DIR=.next-prod PUBMAX_E2E_KEYLESS=1 npm run start -- --port 3200
```

Restore build-generated changes under `public/data` before staging. Preserve any existing edits.
In another terminal, run `npm run perf:pubmax-speed` for five samples per available journey in both WebKit and Chromium.
Use `npm run perf:pubmax-speed:smoke` for one Chromium sample per available journey.
WebKit is unthrottled. Chromium uses 150 ms network latency, 1.6 Mbps download throughput and 4x CPU throttling.
Both use a 390 × 844 touch viewport.

The journeys cover the first priced pin, a pub page, search, Plan, Social and the direct Christmas walk route.
The Plan journey chooses **Suggest pubs** and waits for a visible, enabled, editable query field.
The Christmas journey records `NOT AVAILABLE` if its route returns 404 or 410, or navigation or readiness times out.
To measure production, use `PUBMAX_SPEED_BASE_URL=https://pubmaxxing.com PUBMAX_SPEED_ENGINE=webkit npm run perf:pubmax-speed`.
`PUBMAX_SPEED_ENGINE` accepts `webkit`, `chromium` or `both`. `PUBMAX_SPEED_RUNS` accepts `1` or `5`.
Set `PUBMAX_SPEED_PR_URL` to a full GitHub pull request URL to associate the results with a PR.

The harness appends samples and medians to [`data/pubmax-speed/results.md`](data/pubmax-speed/results.md).
It reads the target commit from `/api/version`, or records `UNKNOWN` when that identity is unavailable.
The `journey-ready-v3 (ms)` metric measures elapsed time from navigation start until the journey's readiness check passes.
For the first priced pin, the browser records a visible early price button or a visible canvas frame with a priced pin or cluster.
This timestamp can precede `DOMContentLoaded` and does not require all map tiles to finish loading.
Comparisons use the latest numeric median for the same journey, profile and metric. Earlier `legacy-unverified (ms)` rows are excluded.

### WebMCP Agent Night Board

Open [`/webmcp`](http://localhost:3000/webmcp) to build one visible Crawl Route with a person and a browser agent. It works without secrets or sign-in. ChatGPT's in-app browser supports WebMCP. Google Chrome 149 or later needs `chrome://flags/#enable-webmcp-testing` enabled.

Challenge source: [karanmrn/pubmaxx-webmcp](https://github.com/karanmrn/pubmaxx-webmcp).

The page registers five top-level tools only while the Night Board is open:

- `search_pubmaxx_venues`
- `read_london_night_context`
- `draft_pub_crawl`
- `swap_crawl_stop`
- `open_crawl_in_pubmaxx`

Registration uses the native imperative API:

```ts
document.modelContext.registerTool(
  {
    name: "search_pubmaxx_venues",
    description: "Search the curated PUBMAXX Venue Dataset by venue name or area.",
    inputSchema: {
      type: "object",
      properties: { query: { type: "string", minLength: 2, maxLength: 80 } },
      required: ["query"],
      additionalProperties: false,
    },
    execute: async (input, context) => searchPubmaxxVenues(input, context.signal),
  },
  { signal: registrationController.signal },
);
```

Implementation, trust boundaries, browser test steps, and tool contracts are in [`docs/WEBMCP.md`](docs/WEBMCP.md). Challenge answers and the demo script are in [`docs/WEBMCP_SUBMISSION.md`](docs/WEBMCP_SUBMISSION.md).

For PUBMAXX Night Architect in ChatGPT, see the [integration and pilot guide](docs/integrations/chatgpt-night-architect.md).
The separate loopback prototype retains its [public map setup guide](scripts/chatgpt-map/README.md).

Useful scripts:

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run typecheck` | Checks project types; [compiler compatibility](next.config.mjs) explains how this differs from the Next build check |
| `npm run verify:no-mistakes:changed` | Runs change-scoped checks before push. See [verification policy](AGENTS.md#verifying). |
| `npm run verify` | Full checks for CI or an explicitly requested local run. [`package.json`](package.json) defines the sequence. `test:rls` and `db:types:check` need PostgreSQL 16; a host that genuinely cannot install one sets `PUBMAX_RLS_ALLOW_SKIP=1` to admit the skip out loud, because a skipped policy proof reported as a pass is what let an RLS hole live for four days |
| `npm run ci` | `verify` + build, for an explicitly requested full local check. [`vercel.json`](vercel.json) defines Vercel's build command |
| `npm run ci:isolated` | Collision-safe keyless `ci` in a unique temporary Next dist directory; restores Next-managed tracked files |
| `npm test` | Vitest unit suite ([PostgreSQL suite inventory](scripts/rls/postgresSuites.mjs); those suites boot throwaway PostgreSQL 16 clusters, `PUBMAX_PG_MAX_CLUSTERS` caps concurrency, and `PUBMAX_RLS_NO_PG=1` skips them) |
| `npm run test:chatgpt-map` | Installs the pinned local MCP package and runs its Node tests; included in `verify`. Separate browser proof is described in the [setup guide](scripts/chatgpt-map/README.md) |
| `npm run test:landing-transport` | Checks font transport ordering with synthetic HTTP fixtures. Included in `verify`. Real-font browser checks remain in [the landing spec](e2e/aperture-splash.spec.ts). |
| `npm run test:e2e` | Playwright browser suite, including UI and accessibility guards (builds, starts, drives Chromium) |
| `npm run test:e2e:plan-auth` | Disposable local authentication checks. See the [recovery guide](docs/testing/signed-in-review.md#disposable-plan-recovery) for requirements, configuration, and cleanup. |
| `node scripts/e2e/run-disposable-plan-browser.mjs` | Wine and cocktail persistence and forged-hint browser checks against disposable PostgreSQL/PostgREST. Requires local PostgreSQL 16, PostgREST, and Playwright Chromium. Builds an isolated production server, applies the [fixture's migration range](scripts/e2e/disposable-plan-db.mjs) only to its temporary database, and cleans up its server, database, and build directory. Results stay in `test-results/`. |
| [Signed-in review harness](docs/testing/signed-in-review.md) | Seeded local authenticated browser review |
| `npm run shots` | Generates 390/1440 light/dark Gate-Z screenshots under ignored `artifacts/screenshots/` for upload to the PR. Map captures require a painted pub mark |
| `npm run shots:extended` | Runs the same gate with the 430/1280 breakpoint audit |
| `npm run setup` | Enables the optional pre-push hook (`core.hooksPath=.githooks`). See the [verification policy](AGENTS.md#verifying) |
| `npm run build:slim` | Slim map index + **venue detail artifacts** (`data/generated/`) — also runs in `npm run build` |
| `npm run build:city-slim` | Regenerates enabled city slim packs, compatibility cores, and manifests |
| `npm run build:map-search` | Regenerates the map search index from the enabled city slim packs. Run it after rebuilding those packs. |

### Venue detail index

`npm run build:slim` (`scripts/build_slim_index.mjs`) writes:

- `public/data/venues_slim.manifest.json` plus `venues_slim.core.json` and `venues_slim.cell.*.json` — location-aware map shards loaded for the current viewport
- `public/data/venues_slim.json` — complete compatibility index for server and whole-index readers
- `public/data/nearby_london_prices.json` - gitignored London Nearby pack containing non-retired pubs with comparable pint prices at build time
- `data/generated/venue_detail_index.json` + `venue_details.jsonl` - byte-offset manifest and per-venue price rows or curated facts for `/api/venue/[id]`

For London, the map loads the manifest and only the cells around its opening
viewport, then loads neighbouring cells as the camera settles. Other city packs
use one compatibility core. The generated detail files are gitignored (large).

London Nearby requests its smaller price pack when location, search or price filters need a client index.
If that pack cannot load, Nearby requests the full city index. Other cities use their full city indexes directly.

Outside production, missing generated detail files fall back to the raw pint dataset and curated venue packs.
Production should run `npm run build` / `build:slim` so the index exists.
`npm run build:venue-details` writes only the two detail files and leaves the
committed map packs untouched.
See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) and the [map speed evidence](docs/perf/map-speed-caching-2026-08-28.md).

### Map data attribution

`public/data/london_localities.json` is the Greater London locality gazetteer that powers map search (Willesden, Cricklewood, Gospel Oak…). It is built once from OpenStreetMap place nodes by `scripts/gen_london_localities.mjs`. **OpenStreetMap data is © OpenStreetMap contributors, licensed under the Open Database Licence (ODbL) 1.0** (<https://www.openstreetmap.org/copyright>); the attribution and licence travel in the file's header fields. Regenerate with `node scripts/gen_london_localities.mjs`.

The UK-wide unverified pub layer also comes from OpenStreetMap. Its pins remain
outside the curated venue index, and its sheet displays source attribution while
accepting community price submissions. Because OSM-derived venues ship in both
pub layers, the map corner itself credits OpenStreetMap contributors (ODbL) via
`OSM_ATTRIBUTION` in `components/map/canvas/tokens.ts`. See
[`public/data/uk_base/README.md`](public/data/uk_base/README.md) for the runtime
data contract.

On phones, tap the map credit control to expand its text and links. The Pub Pal shortcut hides during expansion and returns when the credit closes. On desktop maps, the shortcut hides while Layers or the venue drawer is open, keeping their actions reachable.

## Demo data

The community layer includes optional demo Pint Drops and Featured crawls. Enabled demo content carries a `demo` tag and stays visibly distinct from contributor activity. It cannot affect price or story metrics. Provenance chips distinguish `Sourced`, `Contributor`, `Anecdote` and `Demo` content.

Seeded content is opt-in: it renders only in a build where
`NEXT_PUBLIC_DEMO_CONTENT` is the literal value `on`, in lists and by id. Leave
it empty or `off` in both Vercel Preview and Production. Set it to `on` for a
local keyless demo; the e2e server sets it itself. The setting is read at build
time, so a change needs a fresh deployment.

## Deeper docs

- **`docs/teach.md`** — full repo tour: architecture, data model, map lifecycle, backend, trust boundaries, with `file:line` anchors.
- **[`docs/MOBILE_FLOW_SPEC.md`](docs/MOBILE_FLOW_SPEC.md)** - mobile transition, Back, and state-preservation principles.
- **[`docs/MAP_URL_PARAMS.md`](docs/MAP_URL_PARAMS.md)** - map URL ownership, validation, and history rules.
- **[`docs/specs/governed-priced-landings/PRODUCT.md`](docs/specs/governed-priced-landings/PRODUCT.md)** - the publication and redirect contract for beer and area pages.
- **`docs/DEPLOYMENT.md`** — reproducible Vercel + Supabase + Claude API runbook.
- **[`docs/CRON_PLANE_RUNBOOK.md`](docs/CRON_PLANE_RUNBOOK.md)** - scheduler, auth, failure posture, and honest freshness boundaries.
- **[`docs/LOCAL_REFRESH_SCHEDULER.md`](docs/LOCAL_REFRESH_SCHEDULER.md)** - local launchd acquisition, resource gates, logs, and review-PR operation.
- **[`docs/WAYFINDER_LIVE_DATA.md`](docs/WAYFINDER_LIVE_DATA.md)** - source, cadence, gate, and staleness policy for every data class.
- **[`docs/REFERRALS.md`](docs/REFERRALS.md)** - private attribution, qualification, and the mark-of-honour law: a milestone confers recognition, never a capability.
- **[`data/README.md`](data/README.md)** - pint-price source lineage, app-dataset build, and fail-loud postcode-coordinate decision rules.
- **`docs/DEMO_DECK.md`** — demo script.
- **[`data/osm/uk/README.md`](data/osm/uk/README.md)** - UK-wide OSM seed-pack refresh, provenance, dedupe, and runtime shard generation.
- **[`public/data/price_history/README.md`](public/data/price_history/README.md)** - what earns a row in the hand-curated historical price file, where wave one came from, and what it yielded.

### Walking-route refund rollout

See the [walking-route refund prerequisites and rollback](docs/SOFT_LAUNCH_RUNBOOK.md#walking-route-refunds) before production rollout.
