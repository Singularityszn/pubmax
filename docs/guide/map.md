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

**Fixtures tonight** can show three matches and their kick-off times.
Check with the pub before you go. A fixture alone cannot confirm a screening.

Counts cover the places loaded on your map. Except for **Open now**, a feature filter needs evidence for each match.
**Clear features** removes these choices and keeps your other filters.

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

Open [Nearby](https://pubmaxxing.com/nearby) for the cheapest listed pints around the city centre.
Choose **Near me** to use your location. Search by pub or area, or set a maximum price.
**View map** shows the results as pins. Move the map and choose **Search here** to change the area.
Select a row or pin to open the pub. If prices fail to load, choose **Try again**.
In London, **Rankings** opens the [Pint Index](#pint-index).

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

Open **More** and choose **Switch to light theme** or **Switch to dark theme**.
You can also change the theme under **Layers** on the map or use **Toggle theme** in the command palette.
You can do this without an account.

When the browser saves your choice, it applies to other open tabs and future visits.
If it cannot save the setting, a reload can reset it.
Without a saved choice, the [night theme](../DESIGN_SYSTEM.md#daynight-coherence) follows the clock.
Choosing a different day for an event does not change the theme.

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

The map shows a photo from the pub's website or a community photo when one is available.
If neither loads, look for an illustrated sign with the pub's name and area.
The same signs appear on pub pages and in the gallery.

### Prices in the pub gallery

Each **from** price at `/pubs` shows its own recorded drink and stated serving when available. The card uses evidence only when its amount matches the shown price. Uppercase drink tags appear in title case. A recorded half keeps its amount and stays outside pint price bands.

### Pub details

On **Overview**, open **Details and practical info** for the dog policy and opening hours.
Hours can come from Google Places or the pub's website. **Not stated** means the pub supplied no hours for that day.
**OpenStreetMap opening hours** shows a separate schedule. Check any holiday rules.
A closing time after midnight can appear as `00:15 next day`.
See [pub filters](#pub-filters) for the **Open now** rule.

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

A bar or restaurant can show the price of a cocktail, a meal or a signature dish.
These prices stay out of pint rankings.
Open **Menu** and choose **Food** or **Drinks**. **Menus** takes you back.
If the venue supplies calories or dietary details, they can appear alongside an item.
Price reports are available at pubs.

### Add up an order

In a venue's **Menu** tab, open **Add up food and drinks** when listed items are available. Choose an item, then enter a whole quantity from 0 to 100. Zero removes the item. An empty or invalid quantity keeps the item selected and shows **Incomplete** until you enter a valid quantity. **Clear items** removes all selections.

The subtotal uses listed menu prices and excludes community Pint Drops. Missing prices make the subtotal incomplete. A warning identifies prices that need a new check. The full cost stays unknown because required fees, tax, deposits and availability need checking. This does not confirm an offer or reservation.

### Compare an order

Open [Compare pubs](https://pubmaxxing.com/plan#compare-pubs) in Plan to compare an order at up to three pubs.
Check for missing prices before you compare totals. Each walk starts at the same place.
The [comparison guide](../PUB_COMPARISON.md) covers search, prices, walking routes and sharing.

### Historic pubs and guides

Open [Guides](https://pubmaxxing.com/guides) from **More** on desktop.
Each Monday, a different historic pub leads the page. Open its map pin or read its story.
**London's famous pubs** lists pubs by recorded age, oldest first.
**Short guides** opens a crawl on the map. **Challenges** links to [your progress](social.md#points-and-challenges).

### Historic meetup

Open `/historic/the-sir-george-robey` for the cited story of the former pub. When there is a dated listing, **Meet at a separate pub** links to The Black Stock and shows the listed pint price. The story belongs to the Robey. To plan a visit, open The Black Stock's own pub page.

### Pub history

Pub-history answers use recorded facts and keep dates attached to their sourced events, without calculating present-day ages. For typed history questions, use a complete listed pub name or recorded alias. A shared name such as The Lamb asks you to choose a pub on the map. An unlisted name produces no pub card. An unlisted or ambiguous name does not discard another uniquely matched pub in the same question.

See the [heritage retrieval contract](../teach.md#heritage-retrieval-and-answers)
for missing-story and failed-read states.

## Compare prices

### Pub price reads

Open a pub and choose **Pints and prices** for the drink list.
The pub page and **Price record** use the same published pint price.
The record separates published prices from the prices people report.
To add one, use the [pub controls](#venue-sheet-actions).

A pub from the OpenStreetMap list can have a pint price on its pin and a drinks menu in its sheet.
A visible community price can take priority in the sheet summary.
See [price selection](../rules/lib-prices-trust-and-drinks.md), [base pub prices](../rules/lib-prices-trust-and-drinks.md#base-pub-price-reads) and [price wording](../VOICE.md#the-mission-said-plainly) for the rules.

### Estimates

Where a UK pub has no recorded price, the map and pub sheet can use an area estimate.
Read [how estimates work](https://pubmaxxing.com/how-we-estimate).
The rules cover [UK samples](../rules/lib-prices-trust-and-drinks.md#sampled-uk-estimates), [London zones](../rules/lib-prices-trust-and-drinks.md#london-zone-estimates) and [base pubs](../rules/lib-prices-trust-and-drinks.md#base-pub-price-reads).

### Price coverage

Drink counts cover the pubs loaded on the map.
Coffee and alcohol-free drinks can show a separate count of pubs with a listed menu price.
If those menus fail to load, the app says so.

The [Pint Index](#pint-index) counts each pub once per drink across its London list.
Its coverage figures and the borough rankings use different sets of pubs.

### Pubs by station

Open [Pubs by station](https://pubmaxxing.com/stations) and search for a Tube, Overground, Elizabeth line or DLR station in the London fare zones.
Select a station for public pubs within 1 km in a straight line.
The list starts with the [cheapest comparable pints](../rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings) and ends with pubs without a comparable price.

Choose a pub for the drink, serving and price. Walking distances use mapped streets where available.
A straight-line estimate can be shorter than the walk.

### Borough guides

Open [London boroughs](https://pubmaxxing.com/borough) to see the cheapest qualifying pint in each borough.
Choose a borough to see its pubs in price order, the area average and the number of pubs in that average.
You can open a pub on the map or check its price history.
**Next** and **Previous** move through 24 pubs at a time.
See [which prices count](../rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings).

### Pubs near me

[Near me](https://pubmaxxing.com/near) lists nearby [comparable pints](../rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings), cheapest first.
For pubs with the same name, check the street or area. Your location stays on the device.
If you decline location access, the app uses a remembered or default area.
If a separate price check fails, choose **Try again**. You can still use the results.

With location access, **Nearest listed pub** shows the closest public pub in the list, even if it has no price.
Walking times here use straight-line distances.
On the map, the list follows your filters, including **Saved only**.
**View pub** opens the pub on the map.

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

A page such as [Guinness in London](https://pubmaxxing.com/drink/guinness) puts the cheapest listed pints of that beer first.
Area pages appear [when enough pubs have prices](../specs/governed-priced-landings/PRODUCT.md#which-pages-exist).
A price estimate stays separate from these rankings.

### Guinness

For the alcohol-free version, open [Guinness 0.0](https://pubmaxxing.com/drink/guinness-0-0).
The two lists keep regular and alcohol-free prices separate.
To compare the same order in several places, choose **Compare up to three pubs**.

### Price history

On a pub's **Prices** tab, open **Price history**. Only saved reports count.
If the check fails, known prices stay visible. You can still select **Log what you paid**.

The app can show a change when two dated records cover the same pub, drink and serving.
The newer report must fall within the [recent-report window](../../lib/priceAskWindow.ts).
**Price comparison unavailable** means the records cannot establish a change.
A story about an earlier time cannot date a reported price.

### Historical prices

You can see a historical pint price even if the pub has no current price.
If two prices cover different drinks, the app cannot compare them.
See [historical price data](../../public/data/price_history/README.md) for the comparison rules.

### Pint Index

The [Pint Index](https://pubmaxxing.com/pint-index) ranks London boroughs by pint price and shows medians by fare zone.
The [rankings](../../lib/pintIndex.ts) use the latest dated pint at each pub. If two share a timestamp, the cheaper one counts.
The index excludes estimates and pubs outside London.

Use a dated monthly edition to cite a figure. National benchmarks appear separately.
Area links open the [cheapest qualifying pint](../rules/lib-prices-trust-and-drinks.md#an-estimate-is-never-called-cheapest-and-the-hunt-has-one-owner) in each area.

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

Choose **Recommend for the weather** to suggest a pub. Sign in if the app asks.
If recommendations fail to load, the app tells you. If nobody has made a recommendation, it hides the list.

## Shared links and offline use

### Share a map

Use **Copy link** to share your route. To collect replies, [share the Plan invite](plans.md#invitations-and-replies). Shared `/map`, `/pal` and `/tonight` links use their own page titles and artwork.

### Help

Choose **Help** in the home footer or open `/help` for contact, safety, reporting and account deletion guidance.

### Offline access

Open a saved Plan before you set out. The browser can keep a public preview and up to 12 pub pages on this device.
Check the Plan for any stops it could not save.
Nearby searches, Pint Drop pages, member details and pages inside a Plan need a connection.

Opening a pub on the map can save its details on your device.
If the connection fails, the pub sheet can show the saved copy and its date.
That date tells you when you opened the sheet. The price may have changed.
The app tries again when you reconnect.

Storage limits can remove older copies. Photos and pubs you have never opened may be unavailable.
A shared map link for a town, the national view or a share card needs a saved copy with the same query.
See [Plan preview storage](../../public/sw-plan-cache.js) and [the mobile app guide](../CAPACITOR_WRAP.md) for details.
