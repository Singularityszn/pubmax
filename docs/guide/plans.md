# Plans and invitations

[Make a Plan](#make-a-plan) · [Invite friends](#invite-friends) · [Follow the route](#follow-the-route) · [After the night](#after-the-night) · [Find a night out](#find-a-night-out)

## Make a Plan

For one pub, open its page and choose **Invite friends here**.
Set the meeting time, edit the group message and choose **Make invite link**.
Check the pub and time before you share it.

### Crawl planner

1. Open [Plan a night](https://pubmaxxing.com/plan). Choose a pub or an area.
2. Set the time, number of people and budget. Choose **Find pubs** or **Build a crawl**.
3. Check the first pub's address, the order of the stops and the cost per person.
4. Choose **Edit stops** to make changes. Select **Save plan** when you're ready.

To choose every stop yourself, select **Pick pubs**. Search by name or area and check the addresses.
Exact names and names starting with your search come first.
Within each set, the nearest pubs to your last stop appear first when coordinates are available.
You can drag a stop or use Alt and the arrow keys to move it.
Choose **Create plan** to save your choice. You don't need to share your location.

### Plan sign-in

You can make a Plan, send an invite and reply without an account.
If you host without an account, only the browser you used can change the Plan.
Keep that browser's data until you finish or save the Plan to your account.

After you share the link, use the sign-in option on that Plan to keep it.
A new account needs [a public handle](social.md#handle-setup).
On a shared device, check the stops before you save anything to your account.
[Switching accounts](../rules/lib-identity-accounts-and-sessions.md#the-signed-in-account-is-the-only-identity-authority-on-a-device) can clear a draft.

A new Plan without an account [expires](../../lib/guestPlanNight.ts) three days after the night, at most 17 days after you saved it.
The saved Plan shows when its link stops working.

### Describe your night

Open **More options** and choose **Describe your night**.
Try [four pubs in Clapham](https://pubmaxxing.com/plan?query=Four%20pubs%20in%20Clapham).
You can specify the number of pubs in your description or under **Options**.
**Step by step** asks the questions one at a time.

When you start with a pub or area, add your description under **More options**.
The planner keeps your chosen first pub when you edit the other stops.
For [Soho and Piccadilly](../API_CONTRACTS_THE_LOCAL.md#area-focus), it reports a shortfall if too few pubs qualify in the requested area.

On a fresh visit, supported browsers let you type before the page finishes loading.
Your words stay in the field. Planning waits until the controls are ready.
Saved drafts, incoming links and unavailable browser storage can delay the first edit.
If a [draft fails to save](../rules/lib-venues-areas-listings-and-nights.md#a-plan-may-be-one-pub-and-lib-planstopcount-ts-is-the-whole-vocabulary), keep the page open.

### Import a list of pubs

Under **More options**, choose **Import pub list**. Paste up to 4,000 characters.
The app uses the first 40 lines. It can share some text with a matching service and deletes the text after matching.
An optional link credits the original post. The app does not open it.

Select **Find pubs**. Check the area for each match. Choose between pubs with the same name or remove the line.
You need at least three open London pubs for **Make a plan** in this tool.
You can match the list without an account. Sign in to save an import draft.

### Prices and route checks

The cost per person covers one of the selected drinks at each stop.
A subtotal covers only the stops with prices. A missing price never counts as zero.
The planner keeps pounds and euros separate.

Name the drinks people want. For mixed orders, leave **Max per person** blank.
A pint price cannot tell you what a glass of wine or a coffee will cost.
Check the [drink selection](../API_CONTRACTS_THE_LOCAL.md#selected-drink-price-evidence), [budget limits](../API_CONTRACTS_THE_LOCAL.md#budget-route-search) and [opening and travel notices](../rules/components-venue-plan-and-message-surfaces.md#the-plan-result-is-a-route-and-the-settings-sit-behind-it).

If the planner asks for a new check, choose **Regenerate route** and review the stops again.
If a save loses its reply, retry without changing the Plan.
A host can use **Edit route** on a saved Plan. The group sees the changes when the host saves them.

On the map, choose **Make a plan** to see a suggestion.
**Open in Plan** keeps the order and drink in a draft.
You can also start with [Pub Pal](pub-pal.md#bookings-and-plans).
See the rules for [route generation](../API_CONTRACTS_THE_LOCAL.md#3-post-apiplansgenerate--grounded-plan-generation), [eligible pubs](../API_CONTRACTS_THE_LOCAL.md#14-public-venue-eligibility) and [drafts from Pal](../adr/0014-night-os-ask-agent.md#decision).

## Invite friends

### Invitations and replies

1. On the saved Plan, choose **Send on WhatsApp** or **Copy invite link**. Use the invite link so friends can reply.
2. Open the link as a guest to check the meeting pub, time and price. **Directions** opens the route to the pub.
3. Choose **Going**, **Maybe** or **Can't go**. If asked, enter your first name and choose **Send reply**.

A guest can change their reply in the same browser. A later reply from their account replaces the first one.
After **Going**, **Bring a friend** shares the same link when there is room and the night has not started.
**Add to calendar** downloads the date, start time and stops. Guests can also start another Plan at the same pub.

Anyone with a standard invite link can open it. The link preview leaves out the other stops, custom title, host name and replies.
Private invitations keep details hidden until the guest joins.
If the host offers spare places on Vibes, the link opens the [public group page](social.md#one-pub-nights).

Reopen the invite for the latest time and meeting pub.
A browser that remembers your previous visit can flag a change.
If a link has expired, ask the host for a new one.
To receive [Plan alerts](../WEB_PUSH.md#plan-alerts), sign in and open **Settings**, then **Alerts**.
The account and the current device have separate switches.

### Group night shortlist

A pub vote needs an account and a handle for each voter.

1. Start a [pub vote](https://pubmaxxing.com/plan?shortlist). Choose a London area and a type of night.
2. Choose **Find pubs**. Pick up to three and create the shortlist.
3. Share the link. Each friend gets one vote and can change it before the decision.
4. As organiser, refresh the votes. Choose a pub and a future time in London, then confirm.

Only the organiser can confirm, even if nobody votes. The same link then shows the pub, time and directions.
The per-pint limit requires a current price. The total budget per person is a private note.
The link does not show anyone's starting location.

Voting links expire after seven days. A confirmed link lasts until the [end of the night](../../lib/inviteExpiry.ts).
Replacing a link cancels the old one without extending the deadline.

## Follow the route

### On the night

With two or more stops in one city, **See the walk** opens the saved route.
**See map** selects a pub. **Show whole walk** [restores the route view](../rules/components-map-canvas-and-pins.md#walk-camera-recovery).
A blue line follows streets. Where the app cannot find a path, use the numbered stops and check directions.
A straight-line estimate does not account for the street layout.

The map description names the areas when every stop has one.
On a train crawl, the planner names the line and counts stops for direct connections it can confirm.
Check that your train calls at each station. The Plan does not give train times.

If a [group status](../API_CONTRACTS_THE_LOCAL.md#crew-status) update restores your access, select the status again.
If you lose guest access, reopen the host's invite.
Night mode retries rate-limited arrival and skip actions while the app stays open.
Check the [updated route](../API_CONTRACTS_THE_LOCAL.md#5-post-apiplansidactions--record-a-stop-action) if the stops change.

### Compare starting points

Under **Plan it together**, compare the walk to each pub from several London areas.
The longest and average times use straight lines from area centres.
They cannot tell you whether the route has step-free access.
Starting areas stay on the page. Turning off the comparison, changing Plans or switching accounts clears them.

### Compare routes

Choose **Compare routes** under **Other routes**.
When alternatives exist, you can compare prices, distances and pubs with more history.
Choose **Suggest route** to ask the group. Voting leaves the route unchanged.
Only the host can choose **Accept route**. If the first pub or meeting time changes, check the new start before comparing again.

### Find your table

In Night mode, choose **We are here** at the current pub.
Under **Find our table**, the host can choose a symbol and add a short note such as "Upstairs by the window".
**Save sign** shows it to the group. Members can open it full screen.
The host can remove the sign. It clears when the route or stop changes and expires within two hours.
The sign does not track anyone's location.

### Share your location

Choose **Share my location** on the night to share your exact position with your group while the app is open.
**See everyone on the map** shows people who are sharing their position.
If sharing pauses, the group may still see your last position.
Choose **Resume sharing** or **Stop sharing**. Check that the app confirms the stop.
See the [privacy notice](https://pubmaxxing.com/privacy#collect) for access and retention.

### Rounds

Start a Round from a map route or a Plan. The Round keeps the pubs in order and records who paid for each round.
Anyone with the code can add entries while the Round is open.
You can [share eligible prices](../rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#a-round-records-spend-never-debt).
When you close the Round, **Settle up** suggests who pays whom. The app stores no debt.

Enter `1000` for £1,000. A decimal comma such as `26,80` works. A thousands comma does not.
If a save fails, retry without changing the details to avoid a second entry.
**Your round is kept** means the diary has the spend even though the prices did not go through.
Closing the map shortcut leaves the saved Round intact.

### London clues

Choose **Turn clues on** in the saved Plan. In Night mode, first open **Clues and mystery stops**. The app checks for sourced landmark questions beside actual walking routes. Straight-line estimates supply no clues. Choose **Reveal answer**, skip individual clues or turn clues off. Nearby landmarks may not be visible or accessible from the path. Progress stays on the page and resets after a reload. Clues do not change the route or record visits.

### Mystery stops

The host can choose **Turn on mystery envelopes** in the saved Plan or Night mode's **Clues and mystery stops**. This shared setting hides future stop names. Each reader opens stops separately on their device. **Show full route**, prices, access information and the map remain available. Stamped completed stops stay revealed after safe route changes. Older Plans start with this setting off.

## After the night

### Recaps

At `/plan/[id]/recap`, a failed read offers **Try again**. Only a successful private preview shows **Private recap**. A missing recap shows a separate **This recap was not found** state. Each state links back to the Plan.

### Save a crawl as a story

Open **Save as story**, then choose **Save a permanent link** to create a `/crawls/[slug]` link. A failed save publishes no partial crawl. Retrying an unchanged save from the same account in the open panel reuses its original link, including after a handle rename. Linked authors keep their crawls on their profile and retain edit and delete access after renaming. Older attributions without proved ownership remain plain text. An unavailable story offers **Try again**. Hidden and unknown stories show the same missing-page state.

## Find a night out

### Vibes

Open [Vibes](https://pubmaxxing.com/tonight) for events, offers and walks.
You can browse without an account. Sign in to see your nights.
Check the pub, date and time before you choose **Plan this**.

[Day](https://pubmaxxing.com/today) includes daytime options such as places to work.
The selected day and the [light or night theme](map.md#appearance) are separate choices.
A failed listings check does not mean there are no events.
If a train time goes out of date, check the service with the operator.

### Published routes

[Browse pub crawls](https://pubmaxxing.com/crawls) or open a route such as the [Northern line](https://pubmaxxing.com/routes/northern-line).
Choose **Plan this crawl** to start with those stops in order.
Other cities appear when their routes have at least two stops and coordinates for each one.

A price range names the pubs at both ends. The receipt adds one [comparable pint](../rules/lib-prices-trust-and-drinks.md#comparable-pint-rankings) per priced stop.
It counts the stops without prices separately. The group figure multiplies the subtotal by the number of people.
If the price check fails, the page omits the range.

On a published walk, select a numbered stop to see pubs near it.
Each pub appears under its nearest stop. Opening the pub keeps the walk.
**Copy link** shares the walk. **Hide route** hides its line. **Plan something else** leaves the walk.
