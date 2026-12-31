# Map and prices

[Find a pub](#find-a-pub) · [Pubs and menus](#pubs-and-menus) · [Compare prices](#compare-prices) · [Report a price](#report-a-price) · [Shared links and offline use](#shared-links-and-offline-use)

## Find a pub

### The map

[Open the map](https://pubmaxxing.com/map). Search for a pub or choose an area.
If you decline location access, you can still choose a place by name.
The app remembers the area on this device. Choosing **Near me** asks the browser for a location again.
Search results show distances only when you share your location.

Use **Pints** to change drinks and **Any price** to set a limit.
Zoom in to see individual pubs. Tap a price to open the pub.
The map key explains the colours. The list offers the same results by keyboard or screen reader.
Use **Previous page** and **Next page** to move through up to 40 results at a time.

**Close search results** or Escape hides the results and keeps your words.
Select the field to reopen them. The Blackfriar and The Black Friar both find the same London pub.
A name alone cannot identify a pub when more than one matches.

See how the map [loads prices](../rules/components-map-canvas-and-pins.md#the-document-draws-the-opening-prices-before-the-engine-and-only-the-ones-it-wil),
[groups pins](../rules/components-map-canvas-and-pins.md#a-cluster-is-a-neutral-disc-that-reads-from-its-cheapest-price-and-a-priced-pin-)
and [orders search results](../rules/components-map-canvas-and-pins.md#a-camera-move-has-an-owner-and-the-map-a-reader-is-looking-at-loads-first).
The [map controls](../MAP_CHROME_TIERS.md) and [saved views](../MAP_URL_PARAMS.md#saved-map-views-and-location-privacy) have separate rules.

### Venue sheet actions

**Add to plan** starts a [Plan](plans.md) with this pub or adds it to your route.
When the pub is already in the route, **In plan** lets you remove it.
Use **Directions** to get there or **Share** to send the pub.
Open **More** for price logging and **Tables**.

Where a pub accepts requests, sending one does not confirm a booking.
Check **Tables** for the pub's reply. If requests are closed, use the pub's own booking link or website when available.
If the check fails, choose **Try again**. See the [table request rules](../rules/lib-shared-seams-stores-http-freshness-brand.md#a-table-request-is-a-message-to-a-pub-and-only-a-send-counts-as-sent).

Close the planner to return to the pub or map you opened it from.
**Home** returns to the map. The [map URL guide](../MAP_URL_PARAMS.md#history-and-filter-synchronisation) covers filter and history changes.

### If the map does not load

Use **Browse all pubs** or **Retry** if both map styles fail.
You can still use the list and planner. The fallback list shows prices for comparable pints only.
If an individual panel fails, retry that panel. Repeated download failures can reload the page.
The browser keeps your fair pint price when storage is available.

### Last train

On a London pub's **Overview**, open **Getting there and home** and choose **Last train**.
The card hides times for lines that TfL reports as closed or suspended.
A timetable can still appear if TfL cannot confirm line status.

PUBMAXX omits the ordinary last train and departure deadline on 24 to 26 December, 31 December, 1 January and [bank holidays](../../lib/tflTimetableDays.ts).
Before 04:00 in London, the previous service day applies.
You may still see live departures. Check TfL for the last train.
See the [transport guide](../CITYMCP_LONDON.md#runtime-api-surfaces-app-facing) for service updates.

### Local listings

If an event check fails, choose **Retry**. An empty list and a failed check have different meanings.
The [area news guide](../AREA_NEWS_REFRESH_RUNBOOK.md) explains dated London updates on the map and borough pages.

### Pub filters

Open **Filters** on desktop or phone to select the following choices.

- **Beer garden** uses listed pub records and dated OpenStreetMap facts.
- **Outdoor seating** uses dated OpenStreetMap or Google Places facts and may mean a pavement or terrace.
- **Live sport** uses dated OpenStreetMap facts. A listed sport flag without a named source does not qualify.
- **Dogs welcome** uses quoted pub website policies and dated OpenStreetMap facts. Outside-only policies do not qualify. Lead restrictions may apply.
- **Darts** and **Pool** use listed pub records.
- **Open now** uses Wetherspoon's directory hours and keeps pubs with unknown hours visible.

With **Live sport** selected, **Fixtures tonight** can show up to three matches with kickoff times and fixture-source links. These fixtures do not confirm a screening at any pub. Check with the pub that your match is on.

Derived sport cards in the map's Tonight lane and Tonight's chain blocks show the same caveat. Football-Data.org fixtures carry its credit. In chain blocks, derived sport rows also omit the count of other venues.

Missing feature details stay unknown and do not match feature filters, except for the stated **Open now** rule. Recorded sport and dog exclusions remain effective after pub details load. Views and fireplaces have no sourced filter coverage and remain unavailable. Water proximity, distance and pub names do not establish views. The controls count matching places loaded on the map, rather than a city-wide total. **Clear features** resets these choices and preserves your other filters.

### Find a town

[Choose a place](https://pubmaxxing.com/places) or search for a town on the map.
**Set as my city** changes where map links open, including in other tabs on this device.
For example, Manchester opens at `/map/manchester`. A direct link to `/map` opens London.

Some cities have a guide, prices and published crawls. Other places open on the pub map.
Prices vary in coverage. If the app has no price for a city, it says so.

### Browse the UK

On the [national map](https://pubmaxxing.com/map?uk=1), select a count to zoom in.
A count covers named pubs and bars, including places without prices.
The [base map](../../public/data/uk_base/README.md) also includes pubs in the Republic of Ireland.
Their prices appear in euros.

### Nearby

Open `/nearby` for a short list of the cheapest listed pints around the selected city's centre. Select **Near me** to use your location. Nearby reuses location permission if you already granted it. Search for pubs or areas across the selected city, or choose a price ceiling. **View map** shows the same results as price pins. After you move the map, **Search here** uses its current centre. Select a row or pin to open the pub's details. The **Rankings** link opens London's Pint Index and appears only when London is selected. If prices cannot load, select **Try again**. A successful read with no matching prices shows an empty-state message.

### Phone controls

**Explore** opens the map. **Vibes** shows [what's on](plans.md#vibes) and **Social** opens [friends and groups](social.md).
Open **More map controls** and **Layers** for the nearby list.
Use the Pal button to [ask about a pub](pub-pal.md).

Tap a sheet's handle to expand or collapse it. Drag the handle or the empty part of its header to resize it.
If the header and footer cannot fit, scroll the whole sheet.
At [large text sizes](../rules/components-sheets-chrome-and-navigation.md#the-phone-map-rests-on-one-explore-dock-and-a-pin-tap-answers-with-one-card) the tabs keep their accessible names.
The keyboard can hide the tabs. Close a modal before changing tabs.

### When controls are ready

Import, Near, and shared header buttons stay unavailable until page scripts can handle a click. Shared navigation links show a loading line while an accepted page change waits. If you choose **Meet your Pub Pal** while the session loads, the page keeps your request and shows a status message. The button stays unavailable while the request waits.

On phones, the selected tab's highlight moves while its page opens, including after a map sheet closes. Slower changes show a page outline, except for Explore. See the [navigation feedback rules](../rules/perf-budgets-and-measured-findings.md#a-tab-tap-is-answered-before-the-network-because-the-route-s-own-loading-shell-arrives-with-the-route) for timing and accessibility details.

### Home

On a phone, [pubmaxxing.com](https://pubmaxxing.com) opens the map.
The desktop home page lets you choose a drink and budget.
You can open the map, [plan a night without signing in](plans.md#plan-sign-in) or [search nearby](#pubs-near-me).
The map asks for location when you choose to use it.

The [London price rules](../rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings) explain which pubs count towards cheap pints and averages.

### Appearance

Open **More** in the shared header and choose **Switch to light theme** or **Switch to dark theme**. The menu works on desktop, mobile web and native layouts, with or without sign-in. You can also use **Appearance** on the You page or the theme control in the map's Layers sheet. The command palette's **Toggle theme** uses the same choice.

Each control keeps your choice through in-app navigation, even when the browser cannot save it. The night clock does not override your choice. When the browser can save your choice, it survives reloads and updates other open tabs for this site in the same browser. Otherwise, a reload can reset it. Without a choice, the theme follows the [automatic night-theme rule](../DESIGN_SYSTEM.md#daynight-coherence). Day and Tonight select content independently of the visual theme.

### Pubs you have visited

Save a pub to the **Been here** list to mark it on the map. A muted dot appears beside its visible pin after the map settles. The marks read this device's saved list.

The optional pub picker on **You** stays available until you choose **Done** or **Not now**. Both actions keep your choices. If you leave without either action, the picker returns on your next visit.

On the London map, open **Layers**. Select **Your postcodes** to show district discs and percentages. On phones, **Layers** is inside **More map controls**. Each percentage counts your marked pubs against our London pub list, independently of map filters or the current view. Only districts with a marked pub appear, with percentages rounded down.

Sub-districts such as W1F count under W1. A pub without a recorded full postcode stays outside district totals. The caption counts marked London pubs with no postcode separately. If the London list cannot load, no progress figures appear. **Your postcodes** is off by default. It remembers your choice when device storage is available.

### Fair pint to a plan

On [eligible London visits](../rules/components-sheets-chrome-and-navigation.md#fair-pint-arrival), the map can suggest three stops within your pint budget.

1. Choose your maximum price on the slider. Releasing it saves your choice and applies the filter.
2. Check the count in view, or allow location to count pubs within 800 metres of you.
3. When enough pubs qualify, start the Plan. Check the stops, prices and first pint time.
4. Save the Plan and share the invite. If sharing fails, you can try again without losing the Plan.

Location needs to be accurate to 800 metres or better. If you decline, the count stays on the map view.
The count waits for the prices to load. **Retry** keeps your chosen price.
The planner can look beyond the counting area. It needs a connection.

### Welcome tour

An eligible first visit to `/map` or a city map can show the welcome tour after you accept or decline analytics. The [prompt rules](../PROMPT_ORCHESTRATION.md#the-contract) determine when it can appear. A link that opens a pub or a Plan bypasses the tour for that arrival. The [fair-pint arrival policy](../rules/components-sheets-chrome-and-navigation.md#fair-pint-arrival) adds a session suppression rule.

The four steps explain pin colours, logging a pint, saving pubs to **Been here**, and sharing a Plan link. Use **Next** and **Back**, or the right and left arrow keys, to move between steps. Choose **Got it** on the last step to finish. You can dismiss the tour with **Skip** on the first step, the close button, Escape, or the backdrop.

Finishing or dismissing saves your choice in this browser when storage is available. The tour also respects a saved dismissal from the earlier tour. Returning users do not need to repeat it.

## Pubs and menus

### Venue page

A pub has one address at `/pubs/[id]`. Check its address and the drink beside the price.
Choose **Invite friends here** for one pub or **Add to plan** for a crawl.
**Open map** selects the pub and **Log price** starts a price report.

The fragments `#ledger`, `#tab` and `#board` open the price record, prices and photos, and the menu board.
The board applies to pubs only. Old links to `/ledger/[id]`, `/bar-tab/[id]` and `/board/[venueId]` redirect to those sections.
A merged pub link opens the surviving record. An unknown address offers search and a link to the map.

A pub with [current closure evidence](../../data/README.md) shows **Permanently closed**.
Its page suggests another pub. It leaves the sitemap and current recommendations. Its historical prices stay in the data.

A visit panel with no entries keeps the option to write a visit.
A failed check offers a retry. [Serving rules](../rules/lib-prices-trust-and-drinks.md#a-price-is-about-a-measure-and-a-half-is-held-out-rather-than-scaled-in) govern labels and pint comparisons.

### Pub photos

The pub gallery, map venue sheet and pub page try usable real photos before showing an illustrated sign. The map sheet tries the pub website photo, then an available community photo. If no usable photo remains, the sign shows the real pub name and area, with no founding year, price or photo credit. Its accessible name starts with "Illustrated sign for" and names the pub. Photos with unknown provenance are skipped. The sign works without wild mode. Historic cover art stays behind wild mode.

### Prices in the pub gallery

Each **from** price at `/pubs` shows its own recorded drink and stated serving when available. The card uses evidence only when its amount matches the shown price. Uppercase drink tags appear in title case. A recorded half keeps its amount and stays outside pint price bands.

### Pub details

Open a pub's Overview tab and expand **Details and practical info** for its stated dog policy and opening hours. A usable Google Places dog policy takes precedence at any age. Website hours appear when Google Places has no usable hours from the last 30 days. A day the website does not state says **Not stated**, rather than **Closed**. OpenStreetMap hours appear separately under **OpenStreetMap opening hours**. If any rule names a public holiday, this block shows the original OpenStreetMap text. A closing time such as `24:15` reads `00:15 next day`, while `24:00` stays unchanged. The [pub filters](#pub-filters) section explains the separate map filter sources.

### Choose a drink

Start with pints or select another drink. Pin colours, amounts and nearby comparisons follow your choice.
A pub without a price for that drink stays neutral. The app never substitutes the pint price.
The price key distinguishes an incomplete or failed check from an area with no prices.

Pint limits and pint filters apply only to pints.
If your Plan has a different drink, you can apply it on the same city's map.
An [account preference](../API_CONTRACTS_THE_LOCAL.md#9-getput-apimenight-profile) for alcohol-free drinks takes priority over the device setting.

### Food and alcohol-free drinks

Open **Filters** and choose **Show me**. On a phone, look under **More filters**.
The alcohol-free view includes places with non-alcoholic options and food venues.
The food view includes restaurants and pubs with food service. It hides the phone's drink filter.
Dish prices appear with the dish on the pub page or sheet.
Prices for other drinks and food stay out of pint rankings.

### London restaurants

Open **Filters**, then enable **More restaurants** to add unpriced OpenStreetMap restaurant pins from zoom 12. On a phone, open **More filters** to reach this choice. This optional layer starts off. **Restaurants** controls curated restaurant pins separately. A shared restaurant link opens its sheet even when the optional layer is off. Open a restaurant to see its drinks menu where available. These prices stay out of pub rankings. See the [restaurant data contract](../../public/data/london_restaurants/README.md) for sources and loading rules.

### Bars and food

Hand-curated bars, late food, and restaurants use cocktail, food, or signature-dish anchors. These anchors remain outside pint price bands. A restaurant's signature dish also seeds its Menu tab. Open **Menu**, then choose **Food** or **Drinks** where recorded menus are available. **Menus** returns to the category choices and restores focus to your previous choice. Publisher-stated calories appear when recorded, without a health rating. Calorie and dietary claims retain their independent evidence. You can log prices at pubs.

### Add up an order

In a venue's **Menu** tab, open **Add up food and drinks** when listed items are available. Choose an item, then enter a whole quantity from 0 to 100. Zero removes the item. An empty or invalid quantity keeps the item selected and shows **Incomplete** until you enter a valid quantity. **Clear items** removes all selections.

The subtotal uses listed menu prices and excludes community Pint Drops. Missing prices make the subtotal incomplete. A warning identifies prices that need a new check. The full cost stays unknown because required fees, tax, deposits and availability need checking. This does not confirm an offer or reservation.

### Compare an order

Open `/tools` to compare an order before choosing a pub. The [pub comparison guide](../PUB_COMPARISON.md) explains search, prices, walking routes and sharing.

### Historic pubs and guides

Open `/guides` from the desktop **More** menu. The page shows a cited historic pub of the week, with links to its map pin and story. The pick changes at midnight each Monday in London time. **Challenges** shows the challenge sets, marks the challenge of the month, and links to your profile progress. **Short guides** opens curated crawl routes on the map with their stops in order. **London's famous pubs** lists cited historic pubs by their recorded age, oldest first, with links to their stories and sources.

### Historic meetup

Open `/historic/the-sir-george-robey` for the cited story of the former pub. When there is a dated listing, **Meet at a separate pub** links to The Black Stock and shows the listed pint price. The story belongs to the Robey. To plan a visit, open The Black Stock's own pub page.

### Pub history

Pub-history answers use recorded facts and keep dates attached to their sourced events, without calculating present-day ages. For typed history questions, use a complete listed pub name or recorded alias. A shared name such as The Lamb asks you to choose a pub on the map. An unlisted name produces no pub card. An unlisted or ambiguous name does not discard another uniquely matched pub in the same question.

See the [heritage retrieval contract](../teach.md#heritage-retrieval-and-answers)
for missing-story and failed-read states.

## Compare prices

### Pub price reads

The [price-read contract](../rules/lib-prices-trust-and-drinks.md) explains estimate holds on map pins. It also explains loading and failure wording in the Overview. The Ledger uses the same price precedence. Its Price record keeps published prices and public pint reports separate. Its historical comparison uses the selected price. The [venue sheet actions](#venue-sheet-actions) explain price entry. On a phone, the form opens above the closed **Price details** section.

The [price copy rule](../VOICE.md#the-mission-said-plainly) owns price attribution across pages, shares and typed and voice Pal cards.

On `/pubs/[id]`, the header and **Price record** share the published pint price when available. **Pints and prices** lists each drink and its figure.

An OpenStreetMap base pub can show a listed pint on its map pin and a drinks menu in its sheet. A visible community price takes precedence in the sheet summary. The [base-pub price-read contract](../rules/lib-prices-trust-and-drinks.md#base-pub-price-reads) explains loading and failure states.

London map pins with no existing price can show a qualifying listed pint price. Opening the pub or restoring the map preserves that price and its cheapest-pint ranking.

### Estimates

UK pubs can show estimates on the map and in their sheets. Presentation follows the [price copy rule](../VOICE.md#the-mission-said-plainly). Estimated pins stay grey. The [sampled UK estimate rules](../rules/lib-prices-trust-and-drinks.md#sampled-uk-estimates) and [London zone rules](../rules/lib-prices-trust-and-drinks.md#london-zone-estimates) explain the methods and limits. The [base-pub price-read contract](../rules/lib-prices-trust-and-drinks.md#base-pub-price-reads) governs when base pubs can show estimates. The [estimate guide](https://pubmaxxing.com/how-we-estimate) explains them for readers.

### Price coverage

The map's **Drink** control counts pubs loaded so far. Pints use prices on record. Other drinks use confirmed prices from drinkers. Coffee and alcohol-free drinks also show a separate Listed menu count. A failed menu read shows an unavailable message. The Shoreditch café count stays separate. Pint Index also shows coverage across its London pub list, including listed prices and published menus. Each pub counts once per drink. This total is not every pub in London, and it is separate from the borough league. Partial reads disclose incomplete counts. These listed prices do not promise today's price.

### Pubs by station

Open `/stations`, or choose **Browse pubs by station** on `/borough`. Choose a listed Tube, Overground, Elizabeth line or DLR station in the London fare zones. Each `/stations/{slug}` page lists pubs from the price dataset within 1 km in a straight line. Prices follow the [comparable-pint rules](../rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings), cheapest first, with pubs without a comparable price last. The list excludes venues identified as non-public.

The station directory shows up to 24 stations per page. **Find a station** searches the whole directory and returns to the first page of matches. Choose **Next** or **Previous** below the results to change pages.

Each priced row shows its recorded drink and serving, with missing details labelled. Open a pub row for its price page. Walking distances follow mapped streets where available. Other distances and walking times use labelled straight-line estimates, and actual walks may be longer.

### Borough guides

`/borough` names the pub behind each borough's cheapest qualifying pint. Each priced borough or pub row shows its selected drink, serving and price. Missing drink and serving details are labelled. Pub rows on `/borough/{slug}` keep their price order, map links and price-history links. Non-pint amounts remain visible without a pint price colour. When available, the area average stays separate from any cheaper local pint.

Each borough pub list shows up to 24 pubs per page. Choose **Next** or **Previous** below the list to read the other pubs.

On `/borough/{slug}`, each cheapest and dearest pint shows its own drink and serving. Missing drink and serving details are labelled. The average states its pub count. The visible FAQ and its structured data use identical answers. The borough share image uses the same average and cheapest pint, with the selected drink and serving. The [price population contract](../rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings) explains which prices enter the average and priced-pub count.

### Pubs near me

`/near` compares nearby listed pints, cheapest first, under the [comparable-pint rules](../rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings). When the price answer names different pubs with the same name, it adds a recorded street or area when available. This applies to the summary and result rows, including names that differ only by a leading "The". Location stays on the device, and a denied or unavailable location falls back to a remembered or default area. An optional price check loads separately once the app confirms sign-in and Pint results appear. The Pint results stay available while the price check loads or if it fails. If it fails to load, choose **Try again** to retry the price check.

The first-run fair-pint answer shows each selected pub and price.

With a location, **Nearest listed pub** separately names the closest public pub in the available list, including pubs without a pint price. It shows distance and an estimated walk based on straight-line distance, without a price. On `/near`, it uses the current city's listed pubs. On the map, it uses the pubs allowed by the current filters, including **Saved only**. It does not claim the nearest pub outside that list. **View pub** opens that pub on the map.

Area answers hide the nearest result. A location update also hides it until a new location answer arrives. When map filters change, the answers refresh for the same location or area without another location request.

### Coke Zero and Diet Coke

`/map?drink=soft-drink&sub=soft-drink-lucia-special` opens the Coke Zero and Diet Coke map filter.

### Wetherspoons

Choose **Spoons** under **More** in the home footer at any screen width to open `/spoons-value`. The desktop Spoons tab opens the same page. On a phone, you can also open **Drink** on the map and choose **Spoons value**. Search the published ranking by pub, town or postcode. Open **Round costs** to read each drink's recorded cost and units, and the round total. These figures come from SpoonMe's dated report, so prices may have changed. They describe recorded rounds, not complete current menus. The page links each matched pub to the Spoons map.

The table shows the first 24 matching pubs. Use the search and filter chips to narrow the full ranking. Each pub keeps its national rank.

### Work spots

On [Near me](https://pubmaxxing.com/near?mode=desk) choose **Work spots** for London cafés, shared workspaces, libraries, hotel lounges and pubs with Wi-Fi.
The results include at most one place per chain. **Full hours** shows the original OpenStreetMap hours.
Missing information stays unknown. The list gives no indication of how busy a place is.

The browser remembers your choice on a return to `/near`.
A link that specifies a mode opens that mode.
See the [work spot data](../../public/data/london_desks/README.md) for coverage and credits.

### Compare prices for one beer

`/drink/{brand}` lists the cheapest listed pints of a named beer in London. Its area-specific pages appear under the [publication contract](../specs/governed-priced-landings/PRODUCT.md#which-pages-exist). Each ranked figure comes from its own price row. Those area pages can also show a separate estimate. A combination without enough priced pubs is a 404 rather than a thin page. Nothing here is a community submission and nothing here moves the map, the cheapest-pint buckets or the Pint Index.

### Guinness

Open `/guinness-index` directly or follow **Explore the London Guinness index** from `/drink/guinness`. The index compares each pub's cheapest eligible listed Guinness pint, with London and borough medians and the cheapest and dearest listed pubs. Prices need a publisher and a valid observation date. Alcohol-free Guinness, half pints, bottles and cans are excluded. Each pub counts once. London and borough medians each need at least ten pubs. Smaller samples keep their counts without a median. Sources and dates accompany the figures, including the London median on the share image. Listed prices may have changed. **See listed Guinness pints** returns to `/drink/guinness`.

### Price history

Open a pub's **Prices** tab to see **Price history**. Each listed, updated or reported price retains its own evidence internally. Another row never supplies missing evidence, even when its price matches. Only saved reports for the selected pub count. Pending uploads and failed saves do not supply price evidence.

Without a known price, **Price history** shows **Checking prices…** while the pub's reports load. A failed read shows **We could not read this pub’s logged prices.** Known prices remain visible in either state. An empty **Recent prices** panel uses the same loading and failure messages. Empty-state messages appear only after the pub's own read succeeds. **Log what you paid** remains available during loading and after a failed read.

A change requires the same named drink and serving, positive prices, named publishers and valid dates in order. The report must follow the earlier record and remain within the [recent-report window](../../lib/priceAskWindow.ts). Demo prices and anecdotes cannot establish a change. Otherwise, two displayed records show **Price comparison unavailable**, without an arrow, comparison bars, percentage or spoken change claim. A memory's era does not date its logged price, so the story shows no inflation adjustment. Source reads and reports do not confirm today's price.

### Historical prices

The pub sheet shows historical pint figures beside current figures where available. When the evidence cannot establish the same pint, both figures remain and a note explains why the app claims no price change. A pub with history but no current price still shows the old figure alone. A bar or food venue's anchor price never becomes a current pint figure. See the [historical-price contract](../../public/data/price_history/README.md) for comparison requirements and the boundary between historical and current prices.

### Pint Index

`/pint-index` ranks London boroughs by observed pint price, with a TfL fare-zone median strip beside it and a dearest-end view of the same league. The [league](../../lib/pintIndex.ts) takes the latest dated pint at each pub across all saved sources. If several pints have the same timestamp, the cheapest counts. Estimates and points outside London stay out. Every closed month freezes into its own dated page so a quoted figure stays quotable, and the live page and each dated edition publish `Dataset` structured data. National benchmarks appear below the league, separate from London measurements and frozen editions. Above the league, the area links open the cheapest hunt-eligible pint in each offered area. Their counts cover eligible pubs only. The [hunt rule](../rules/lib-prices-trust-and-drinks.md#an-estimate-is-never-called-cheapest-and-the-hunt-has-one-owner) owns eligibility. The [price copy rule](../VOICE.md#the-mission-said-plainly) governs price displays and shared comparison text.

### Embed a pint badge

Open a London borough page such as `/borough/camden`. When an eligible price is available, open **Embed this pint price** and copy the code into your website's HTML. The badge links to the borough page and shows the cheapest qualifying pint we found and its pub. The [hunt rule](../rules/lib-prices-trust-and-drinks.md#an-estimate-is-never-called-cheapest-and-the-hunt-has-one-owner) determines which prices qualify.

### Price alerts

Sign in and open the avatar in **Nearby**, then **Settings** and **Alerts**. Under **Price alert**, choose a London area, then select **Turn alert on**. Alerts use a fixed £5 threshold. Allow notifications on this device.

Alert controls stay hidden until your saved setting loads. If loading fails, select **Try again** before changing the alert.

Alerts cover new confirmations from two independent drinkers and newly discovered listed pint prices under £5.
Matches must be within an estimated ten-minute walk of your chosen area centre. The estimate uses straight-line distance.

One device receives the alert for your account. Select **Update alert** to move delivery to the current app or browser. If another account enables an alert with the same device token or browser subscription, the previous account's alert turns off.

A new alert or area change can show **Alert setup is pending.** Delivery starts after the server prepares the current price baseline.

You can receive at most one alert per area per London calendar day. Each alert shows the price and opens the pub on the map. **Turn off** stops future price alerts. See the [privacy notice](https://pubmaxxing.com/privacy) for stored data and the [push runbook](../WEB_PUSH.md#price-alerts) for delivery limits.

Use the iOS app, Android app or a browser with push support. For web alerts on iPhone or iPad, add PUBMAXX to the Home Screen and open it there first.

## Report a price

### Log a drink price on the map

Open the pub and choose **Log a price**. Check the drink, serving and price before you submit.
From the phone map, **More map controls** and **Layers** also let you start with the current city and drink.
If no pub is selected, search by name. **Show all pubs** clears filters and keeps the drink category.

Sign in with a [public handle](social.md#handle-setup) to contribute.
A report has its own row on the pub's page. It does not replace the main price by itself.
The [price rules](../rules/lib-prices-trust-and-drinks.md#what-a-community-price-is-allowed-to-move-is-a-policy-not-an-implementation-deta) explain how a second report affects the pin.
See [bill checks](../rules/lib-prices-trust-and-drinks.md#a-bill-earns-receipt-only-when-it-shows-the-price),
[confirmation receipts](../rules/lib-prices-trust-and-drinks.md#a-logged-once-pint-offers-a-second-drinker-one-door-and-the-write-path-says-what)
and [other prices to check](../rules/lib-prices-trust-and-drinks.md#a-price-evidence-mission-is-one-useful-community-price-task-never-a-reservation).

### Timed deals

Open a pub on the map and choose **Log a timed deal**. On a curated pub's sheet, open price logging first. Sign in before entering the details. The [contribution access rules](../rules/lib-identity-accounts-and-sessions.md#contributing-asks-two-questions-and-the-age-one-is-the-10-aug-rule-s) govern handle checks.

Enter the drink, serving, price, days and start and end times. Add an offer end date and conditions when applicable. Choose **Save deal**. **Back to price log** returns to regular price logging where that control appears. Changing pubs or accounts clears the deal draft.

The pub's sheet shows **Reported deals** separately from regular prices, with each report's hours and conditions. The report does not show your handle. Check with the pub before ordering. The [timed-deal rules](../rules/lib-prices-trust-and-drinks.md#timed-deal-prices) explain corrections, **On now**, expiry and price-view eligibility.

Choose **Report this deal** to flag an incorrect report. The [moderation contract](../WRITE_SURFACE_CERTIFICATION.md#timed-deal-api) explains how reports receive review. **Download your data** includes your submitted deals, including hidden and expired records.

### Log a price or add a photo

1. Open the pub or use [the pub picker](https://pubmaxxing.com/map?log=1).
2. Choose **Near me** or **Search pubs**. Check the address before you select a pub.
3. Enter the price and check the drink. You can add a photo and a note to the Pint Drop.

With location access, the picker lists up to five pubs within 5 km, regardless of map filters.
Without it, the list uses the map centre.
The form can remember your last drink. A saved draft takes priority.

New reports start unchecked. When bill reading is available, the app checks your bill after you save.
A match adds receipt evidence. A mismatch goes to review. An unreadable bill leaves the price unchecked.
See [bill checks](../rules/lib-prices-trust-and-drinks.md#a-bill-earns-receipt-only-when-it-shows-the-price) for retries.

Your Pint Passport counts each London borough once across the Pint Drops you can see.
A visit to the City of London changes the label to **Boroughs + City** and adds one to the count.
Drops with no recorded borough or City do not count.
Only you can see your anonymous drops in your profile and totals when signed in.

If you start while signed out, choose **Sign in to post** after entering your price. Both login tabs return you to the selected pub and price after you claim a handle. The return can also restore your text, sharing choice and tags when browser storage is available. The [sign-in return parameter](../MAP_URL_PARAMS.md#parameter-table) defines the draft recovery limits. If **Log it** asks about your age, confirm only if you are 18 or over. The confirmation submits the saved Pint Drop. You do not need to enter the price again.

Choose an optional rating from 1 to 5 whole stars under **How was it?**. **Clear** removes the selection. Each drop keeps its own stars, including anonymous drops. Later drops of the same drink do not change earlier ratings. Saved stars appear beside the drop and on its receipt. A star rating does not check the price.

A drop with stars keeps the composer open until the app confirms that both the drop and its stars saved. Without stars, the composer closes immediately. When the composer's **Retry** button appears, it resends the original request, even if you edit the form.

If the drop saved without stars, the form keeps your selection and says the stars were not saved. Retrying returns the saved drop without creating another one. It cannot add missing stars to an already saved drop.

After a lost response, open **Social**. If your drop appears under **Unsent Pint Drops**, choose **Retry**. The app can return the saved drop. If the message says an earlier try saved other details, choose **Retry** again to submit a new drop.

Photos remain available after leaving the map within the same tab. Reloading loses local photo attachments. If a photo is no longer available, open the map composer and attach it again. See the [creation retry contract](../rules/app-api-contract-and-rate-limits.md#keyed-pint-drop-and-round-creation) for request matching and attachment limits.

Anonymous Pint Drops show "a PUBMAXXER" without an `@` instead of your handle.

After **Log it**, a saved, visible **Public** or **Anonymous** drop with a price offers **Share your receipt**.
The receipt shows your serving, the price you paid and the London day you logged it.
Choose **Open the receipt** to view its `/p/<id>` page.
Sharing uses the device's share sheet or copies the receipt text and link when no share sheet is available.
Public receipt pages use neutral share wording. Your post-save share uses **My receipt**.

Choose **Friends** to share notes with people you follow who also follow you. **Legacy** keeps an entry in the pub's Ledger. Other people see the entry without your note or price. Anyone with a photo's link can open it while the link remains valid.

### Pint price census

Before the duty rise, a census card appears after a successful priced Pint Drop in the map's venue sheet. It shows the dates and a GOV.UK source link.

Its count includes public and anonymous priced drops logged during the census window. Hidden drops, withdrawn authors, demo drops and listed prices do not contribute. Counts below three and unavailable counts stay hidden. The count can lag behind new drops.

The [census policy](../../lib/dutyCensus.ts) owns the dates, rate and eligibility rules. When matching records exist, `/pint-index` compares prices before and after the duty change. Records must describe the same pub, drink and serving. Each comparison has a share link.

### Verified contributors

Your public profile and public price contributions show this badge after independently confirmed pint reports at three distinct pubs. Pub aliases and repeated checks count once. The badge does not verify your identity or guarantee that every price is current.

Only visible public reports attributable to your account count. Each needs a matching report from another account with a shared second-drinker confirmation. Tags, scrapes, pending or rejected reports, and uploaded or automatically checked bills alone do not qualify. A surviving confirmation can still count after the other drinker deletes their account.

The [server badge reader](../../lib/verifiedContributor.server.ts) recalculates eligibility from existing reports when profiles and contributions load. This badge needs no new migration or backfill and awards no extra points. Rejection removes the badge if fewer than three qualifying pubs remain. Restoration returns it when enough pubs qualify again. Private, withdrawn and deleted profiles do not display it.

On your own qualifying profile, choose **Share on X** to open a prefilled draft. Review and post it yourself. **Copy text** copies the draft, with selectable text if clipboard access fails. The draft includes no city claim, profile URL or X handle. You do not need to link an X account to earn or display the badge. Official account shoutouts remain manual and require explicit consent to the proposed public wording and tagged handle.

### Contributor record

The account page offers **See the contributor record** only when the public record contains entries. `/contributors` ranks public profiles by visible price logs, Visit Reports and weather Recommendations added together across all time. Equal totals share a place. Legacy price rows without a handle and hidden contributions stay off the record. detailed attribution and retention terms live in the [privacy notice](https://pubmaxxing.com/privacy).

### Your map fixes

When signed in, open `/activity` to see accepted pub suggestions and resolved correction reports. **Show more** reveals older outcomes. **View** opens the pub on the map for a resolved correction. Acceptance confirms a suggestion's approval. The pub reaches the map through a later data update, and publication does not send a separate notice.

The bell includes unread map outcomes. Read status stays on this device for your account. Activity marks outcomes read only after a complete response shows every unread outcome. You do not need to expand history you already read. An incomplete response leaves the read status unchanged.

### Reports from drinkers

People can report the atmosphere, step-free access, door policy and whether they saw people eating.
The entrance and toilets have separate access questions. Each needs a second independent report before the app shows an answer.
Anyone can read the reports. Posting follows the [contribution rules](../rules/lib-identity-accounts-and-sessions.md#contributing-asks-two-questions-and-the-age-one-is-the-10-aug-rule-s).
Reports do not affect prices or rankings.

### How busy is the pub?

Sign in to report **Empty**, **Some seats** or **Full** on a pub's page.
Anyone can see a report less than 90 minutes old, including its age.
If the check fails, the app says so. An old report does not tell you how busy the pub is now.

Public activity can include priced posts from the past two hours and groups due to meet in the next two hours.
A person can belong to several groups. A membership does not confirm attendance.

### Weather

A confirmed-empty recommendation list stays hidden. Choose **Recommend for the weather** to open the form, or sign in first. Failed or incomplete recommendation reads keep their notices visible.

## Shared links and offline use

### Share a map

Use **Copy link** to share your route. To collect replies, [share the Plan invite](plans.md#invitations-and-replies). Shared `/map`, `/pal` and `/tonight` links use their own page titles and artwork.

### Help

Choose **Help** in the home footer or open `/help` for contact, safety, reporting and account deletion guidance.

### Offline access

With a registered service worker, previously cached public `/plan/<id>` previews can reopen without signal. Cached landing, Map, Tonight and offline fallback pages can also reopen.

Opening a plan on its own page saves every stop's pub page on that device, up to 12 stops. The plan page says how many stops could not be saved, and those stops do not open without signal.

Opening a Map pub sheet with live detail saves a copy on this device when browser storage permits. Prefetch alone does not save a copy. If a later detail request or response body read fails, the sheet can show the saved copy with its save date. Each copied price retains its evidence internally. The save date does not confirm today's price.

Storage limits can remove older copies. Photos and pubs you never opened can remain unavailable offline.

Saved sheets retry live detail when the connection returns. Reopening a saved sheet also retries while the browser reports a connection. A saved copy that arrives while the browser reports a connection triggers one live retry. A successful refresh replaces the copy. If a refresh confirms the pub is missing, the sheet shows it as missing. A server or network failure during a refresh keeps the dated copy.

When navigation fails without a matching cached page, the service worker shows the cached offline explanation. If that page is unavailable, it shows a plain offline error with status 503. Nearby links (`/near`, with or without query parameters) always need a connection.

A Map link for a town, national browse or share card needs a cached document with the exact same query. These Map links wait for the network result and never use the timed cache fallback.

Pint Drop pages (`/p/<id>`), nested plan pages and member details need a connection. Plan previews cached before the privacy repair are never reused. Eligible previews from the trusted cache family remain available if migration writes fail. The [Plan cache header](../../public/sw-plan-cache.js) owns eligibility and retirement details. See the [Capacitor wrap guide](../CAPACITOR_WRAP.md) for native-shell availability, outage fallback and retry rules.
