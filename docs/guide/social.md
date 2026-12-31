# Friends and groups

[Friends and messages](#friends-and-messages) · [Posts and groups](#posts-and-groups) · [Photos and videos](#photos-and-videos) · [Your account](#your-account) · [Your profile](#your-profile) · [Reporting and moderation](#reporting-and-moderation)

## Friends and messages

### Find friends

Open **Find friends** and search by handle. You can also share your add link or QR code.
When two people follow each other, they become friends.
Joining a Plan does not make anyone a follower.

**People you may know** can show friends of friends when you leave the search field empty.
A friend's profile can show your pub lists side by side.
Select a pub to open the map. The lists still work if the map fails.
[Profile visibility](../rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#the-passport-reads-what-the-reader-may-already-read-and-scores-nothing) determines which visits you can compare.

### Follow back

In [Activity](https://pubmaxxing.com/activity), select **Follow back** beside a new follower.
You can then send a message. Only the latest notification for each current follower offers this action.
Blocks in either direction hide the notifications.

A [browser alert](../WEB_PUSH.md#follower-alerts) opens Activity without naming the follower.
The iOS and Android apps show a name or handle and open the profile.

### Invite friends from a pub

To invite a group without an account, [make a Plan and copy the invite link](plans.md#make-a-plan).
To send a direct message, sign in and select friends.
Only people who follow you and whom you follow can receive this message.
Blocks and mutes in either direction prevent delivery.
Check the result for any names that did not receive the message.

A [map link with a time](../MAP_URL_PARAMS.md#parameter-table) has no date or attendance confirmation.
Use an invitation with replies when you want to know who's coming.

### Messages

Sign in with a handle and open [Messages](https://pubmaxxing.com/messages).
To start a chat, search for at least two characters of a handle or use a recent conversation.
For a group, select at least two other people. Check the names before creating the group.
You can leave a group. You cannot add people after creation.

Search the inbox by name, handle or group title. Search and filters reset when you switch accounts.
In an empty chat, you can choose a pub or Plan before sending it.

Group read marks are [per member](../../supabase/migrations/20261122150000_0261_group_seat_read_marks.sql) once the migration applies.
**Seen** appears only in a direct chat when the other person has read your message.
[Handle changes](../../supabase/migrations/20261122090000_0256_handle_rename_messaging.sql) keep existing conversations and memberships once the rename migration applies.

### Message alerts

Open **Message notifications** in the inbox header to enable alerts on this device. Alerts start off. This setting also enables new-follower alerts. The iOS and Android apps show who sent the message. Tap a message alert to open that chat. To enable alerts in Safari on iPhone or iPad, choose **Share**, then **Add to Home Screen**. Open the installed web app before enabling alerts. **Turn off alerts on all devices** stops message and new-follower alerts for your account.

In a browser, the preview checkbox shows the sender and a short preview while PUBMAXX remains open in the background. Closed-app alerts and native alerts show no message text. An already displayed preview can remain after you unsend its message. Open **Chat notifications** in a thread header to mute or unmute that chat. Muted chats stay quiet. The [message push runbook](../WEB_PUSH.md#message-alerts) explains delivery limits and account switching.

With message alerts enabled, a new incoming message can show an in-app notice linking to its chat. The notice shows the conversation name, with no message text. It excludes the chat you are viewing and respects chat mutes, sender mutes and blocks. Choose **Dismiss message notification** to close it.

### Read and send messages

A chat opens at its newest message. Scroll within the message list to read earlier messages. Reading earlier messages keeps your place during refreshes, new messages and viewport changes. Sending a message returns to the newest message.

In a direct or group chat, tap, hover over, or focus one of your sent messages. Choose **Unsend** from the revealed actions. Confirm the removal. Everyone sees **Message unsent** instead of its text or attachment. The [permission matrix](../security/PERMISSION_MATRIX.md) explains access to reported content after an unsend.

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

This recovery works within the same tab and account session. Reloading or closing the tab loses unsent photos. Signing out or changing accounts clears them. The [message retry rules](../rules/lib-shared-seams-stores-http-freshness-brand.md#message-retries) explain duplicate protection and its limits.

Open a sent photo to view its full frame in a full-screen viewer. Pinch or double tap to zoom. Drag a zoomed photo to move it. Double tap again to restore the full frame. On a keyboard, use plus, minus, 0 and the arrow keys. The close button or Escape returns to the thread and restores focus to the photo button. If a photo cannot load, choose **Retry photo**.

If a text send fails, check the restored draft before choosing **Send** again.

A suspended account cannot start a conversation or send a message. If PUBMAXX cannot check suspension, it refuses the send and asks you to retry.

## Posts and groups

### Social

Open [Social](https://pubmaxxing.com/social) for posts and photos.
You can browse public pub information without signing in.
Posts and private activity require a verified account with a handle.
In the account menu, **My list** opens your saved pubs. **Leaderboard** shows [points and rankings](#leaderboard-and-leagues).

A failed refresh keeps the posts you can already see. Choose **Retry**.
**Refresh posts** replaces the feed with up to three pages of the latest posts.
Automatic refresh pauses after you load more than three pages.

Friends' recent prices and completed challenges appear in **Following**.
Select a price to open the pub or a challenge to open the profile.
The feed leaves out hidden, anonymous and demo posts, private diary entries and people you mute or block.
A public challenge result needs a known finish date and a complete history you can read.
A private visit can count for the owner without appearing in your feed.
See the [London ranking rules](../rules/lib-prices-trust-and-drinks.md#an-estimate-is-never-called-cheapest-and-the-hunt-has-one-owner) for price comparisons.

### Comments and sharing

Comments, replies and quotes publish immediately with the post's audience restrictions.
A locked post remains readable. Replies have one level.
Deleting your own top-level comment hides its replies too. You can report another person's comment.

On a profile, **Grid** shows media posts. **List** includes text posts.
The post count includes all posts you can read. On a pub page, **Tagged here** shows media with a pub tag you can see.
Select a photo or video to open its post.

Posts and tags publish without prior approval. Photos and videos have no content screening.
A post can tag up to 50 people. You can report a post and block or mute someone.

**Share post** offers the device's share options, a link or a chat.
A link keeps the original audience restrictions. Readers sign in to see the post.
If access fails, the link shows no content.

### Group invitations

A new crawl join request notifies the host, and an acceptance notifies the guest. Each notice links to the crawl page. Delivery uses Activity and, when [email is configured](../../.env.example), the recipient's account email. A decline, cancellation or replay sends no notice.

Delivery is best effort and does not block the join action. Missing email settings do not prevent in-app delivery. A join request can also reach the host as a push, and a named crawl invitation can reach its recipient. An acceptance sends no push. The [push runbook](../WEB_PUSH.md#plan-alerts) explains the alert controls and limits.

With [migration 0292](../../supabase/migrations/20261202104500_0292_social_crew_invitation_inbox.sql) applied, named crawl invitations appear under **Crawl invitations** in `/activity` when you have verified Social access. Choose **Reply**, then **Join the group** or **Decline invitation**. Declining returns you to Activity. The host can also send you the invitation link. That link works only for its named recipient.

The bell includes pending crawl invitations alongside unread activity. Opening Activity does not dismiss an invitation. Accepted or declined invitations leave the list.

Open crawl links at `/social/crews/<crewId>` have an image preview for sharing on Luma, X and other services.
Anyone can read the [public crawl details](https://pubmaxxing.com/privacy#crews) without an account.
Groups that are not open and failed reads show a plain PUBMAXX image instead.

### One-pub nights

Choose **Ask to join**, then **Send request**. Your place is pending until the host or co-host accepts or declines it, and you can cancel. Once you are in, the page shows directions, the route and the host's private meeting note.

If you replied **Going** on the host's invite before the host posted in Vibes, the crawl keeps your place. Open the old invite link in the same browser and sign in to take it without a request. Until you take it, the host sees the name you gave among the members, other members see only your first name, and the host can remove you to free the place.

Private crawls appear as **Unlisted**. The host can copy the current invite link from **Crawl settings**. This link opens a limited preview and lets eligible people request a place. Friends crawls also accept requests through that link. A shared link does not grant membership.

In **Crawl settings**, the host can change **Accept join requests** and the capacity, including the host. Capacity must be between 4 and 20 and cannot fall below the current active members plus the guests who replied **Going** and still hold a place. Closing requests prevents new requests. Earlier requests remain available for approval, subject to capacity. Hosts and co-hosts manage requests for Public, Friends and Unlisted crawls. The host can also remove a guest from the member list.

A one-pub page counts unexpired pending requests and accepted active guests once per person, excluding the host from **said yes**. **Marked here** counts active members whose place is marked Here, including the host. Unavailable counts stay hidden. With no requests or accepted guests, the page says **Nobody has said yes yet.** Zero arrivals stay hidden. After a successful join request, the page reads the public facts again.

The listed pint appears only when its drink, price, publisher and source-read date are all available. The page omits the places-left line and price range for one-pub nights. Shared image previews retain the general crawl details.

If you are signed out, either request button opens sign-in and returns you to the same night, including after account setup. An automatic request requires the saved tap in the same browser on the device that started sign-in. A shared return link alone cannot send a request. If the saved tap expires or browser storage is unavailable, tap again after sign-in.

See the [group membership rules](../WRITE_SURFACE_CERTIFICATION.md#social-crew-authority-routes-routes-81-89) for invitation closure and returning after leaving or removal.

On the night, accepted open-crawl members can choose **I'm here** on the group page.
The control marks your own place **Here** and does not undo an arrival.
See the [arrival API contract](../WRITE_SURFACE_CERTIFICATION.md#appapisocialcrewscrewidarrival-route-89) for the arrival window.

See the [Social first-view order](../design/LAUNCH_SCREENS.md#social-action-order) for public sections, empty feeds and paused posts.

## Photos and videos

### Social stories

You can post a story above the Social feed.

1. Choose **Add story** to select one photo or video.
2. Add an optional caption and pub tag.
3. Choose **Post story**.

Videos use the [post-video formats and limits](#social-video-posts). Stories expire after 24 hours. Photos and videos publish without content screening.

Open a person's story ring to watch. Tap the left or right side, or use the arrow keys, to change stories. Hold the story to pause it, or choose **Pause story**. Videos start without sound. With reduced motion enabled, choose **Play story** to start. Swipe down, press Escape, or choose **Close story** to return to Social.

Use **Story options** to hide or report another person's story. Reporting also hides it from you. On your own story, choose **Who viewed** or **Delete story**. **Reply to story** sends a private message when messaging permissions allow it. The [story access rules](../security/PERMISSION_MATRIX.md#social-stories) explain who can read stories and viewer lists.

### Social video posts

Choose **Add video** in a new post to select one MP4 or MOV clip. Clips can be up to 60 seconds and 45 MB. The clip needs H.264 video and, if it has sound, AAC audio. A video post cannot also contain photos.

The app creates the cover image automatically. A caption is optional. Choose **Post** to publish the video to your chosen audience.

Choose **Watch full screen** to open a reel. Tap the video to pause or play it. Sound starts off. The sound control changes sound for all reels in the viewer. Swipe vertically to change reels. Only the reel in view plays.

With reduced motion enabled, choose **Play video** to start playback. Existing video posts keep their video when you edit the caption or audience, including from Outbox.

### Tag a pub

In the Moment composer and profile Moment forms, **Choose a pub** opens a search. Select a result to attach that pub. **Change pub** opens the search again, and **Remove pub** clears the selection. A recovered draft with an unnamed pub asks you to choose the pub again before saving.

Private tools show placeholders during download, including a disabled **Edit post** button on post cards. The [Social loading rule](../rules/components-design-system-and-launch-primitives.md) explains when downloads start. The reel viewer downloads when you open a reel. If a download fails, **Try again** retries that tool while the rest of Social stays available. Closing a reel returns focus to its opening button if that button remains on the page.

If another tab updates your identity for the same account, the composer stays open while Social checks access again. A failed check or a changed access result can still close it.

**A pub worth sharing** and **Who's about?** add text to an empty new draft without publishing it. Failed comment and reaction reads have separate retry controls. **Find friends** can retry a failed handle search without a new query. Group filters appear only when the complete list contains more than one group.

### Photos from drinkers

`/wall` is a city-wide photo grid of pints, pub fronts and London views. Anyone can browse. Signed-in contributors post through the same moderated photo pipeline as pub walls, and a photo on a pub wall also appears here. On a pub wall, choose a photo and crop it. **Use photo** accepts the crop. Add an optional drink tag and caption. Choose whether to share to your feed. Choose **Post photo** to publish. Pub-linked posts show on both walls. **Remove** on your own photo removes it from both walls.

Choose **Report** on another person's photo to request moderator review.

Wall links in **More**, the command palette, Tonight and Dog of the week stay hidden during loading and after confirmed emptiness. A failed check keeps the links available.

The venue sheet hides **Photos** after confirming that the pub wall is empty. **Add a photo** remains available under **Overview**. Posting the first photo restores and selects **Photos**. A failed check keeps the tab available.

On the Drink Wall, selecting a pub moves keyboard focus to **Remove**. Removing the pub or cancelling its search with **Cancel** or Escape returns focus to **Link a pub**. Cancelling the photo form returns focus to **Add a photo**. If a filter is still loading and that button is absent, focus returns to the wall heading. Caption edits keep focus.

Switching accounts clears the unsent photo, caption and pub selection. Cancelling the photo form or switching accounts prevents a delayed crop from starting an upload. Results from an earlier photo selection or upload cannot change a newer account's draft.

## Your account

### Sign in

The account button opens your profile when your signed-in account has a confirmed handle. Otherwise, it opens the account page. A remembered profile does not sign you in. On the sign-in page, a failed account check without a signed-in account offers **Try again** and **Browse without signing in**. **Try again** reloads the page. In the iPhone app, request an email link there. Open it from Mail to return to the initiating app. After you cancel provider sign-in, you can retry with email or an available provider. See the [iPhone email-return contract](../rules/ios-native-email-return.md) for installation requirements and verification limits.

The `/signup` and `/join` addresses temporarily redirect to `/login`.

### Handle setup

Choose an available public handle when you set up an account.
You can [plan and send an invite](plans.md#plan-sign-in) without creating an account.
Your date of birth is optional. You can change or clear it in your private account details.

### Account recovery

1. On `/login`, choose the handle and password option, then **Forgot password?**.
2. Enter your account email and request a reset link.
3. Open the email link. Enter and confirm your new password.

Ask for another link if the first one expires or you already used it.
An account without an email address cannot receive a reset link.

If you lose your connection, reconnect and retry the account check.
A failed check does not sign you out. Public content can remain visible while private content and posting stay closed.
**Retry** repeats the check. You can still [open the map](map.md).
See [the sign-in states](../design/LAUNCH_SCREENS.md#social-action-order) for the other choices.

A background refresh keeps the handle you are typing. Switching accounts checks the new account separately.
A refused switch to a banned account shows the community guidelines and a dismissal button.

### Account invitations

If someone creates an account through your invitation, PUBMAXX can record a private referral.
You earn a [mark of honour](../REFERRALS.md) at one, three and five qualifying referrals.
It gives you no extra privileges.

### Founders

`/founders` keeps the first hundred claimed handles on public record. Social Posts and Your PUBMAXX link to it. Social's Founding hundred card shows the same full founder count as the wall. Its **Follow up to 12** button follows up to 12 accounts in number order.

## Your profile

### Profile and passport

Your profile has a cover, personal details, statistics and section links. Scroll the section links sideways when the row overflows. Desktop places your passport beside your activity. Phones show activity first. Account settings follow both sections. The account button and signed-in account card use your public profile photo. Without an uploaded photo, they show your initials. Sign-in provider pictures do not replace a missing profile photo.

In your passport's **Been** section, **Share your Been card** unlocks when the list shows five pubs. Before five, a non-empty list shows how many more pubs you need. The shared card shows that list's count and the day it was counted. It does not name pubs from the list.

If you logged a qualifying public pint, the card includes your cheapest one across all cities, with its receipt and logged day. Anonymous and friends-only drops are excluded. A hidden, deleted or restricted drop loses its receipt from the card. The dated count stays. Old links follow a handle rename. Withdrawn or deleted accounts no longer show a card. Sharing opens the device's share sheet or copies the text and link. If sharing fails after preparing the link, tap again to share the retained link.

### Points and challenges

Open **Points** on your profile for your level and the points you need for the next one.
Only you can see the breakdown. Missing records can make your total too low.
**How points work** explains what counts, including profile details, approved memories, ratings and eligible Plans.

A Pint Drop earns five visit points the first time it proves a visit to a pub.
A check-in, a diary entry, **Been here** or a finished Plan alone earns no visit points.
[Price awards](../rules/lib-prices-trust-and-drinks.md#price-points) count separately. You see them when you save a price or a Pint Drop.

Open **Your challenges** to see the challenge of the month.
You can visit each Red Lion in London, collect postcode districts or follow the Monopoly board.
**Still to do** lists the pubs you need. Choose one to see it on the map.

Finish a challenge with proven visits to earn points. During its featured month, you earn double.
The date of your first proof at the last pub sets the finish date.
Missing dates or incomplete records can prevent the bonus.

### Post-visit ranking

After you log a visit or a price, finish a Plan or check in nearby, you can rate the pub.
Choose how it was, then compare it with other pubs in your list.
**Skip** keeps the visit. Ticking **Been here** on its own does not ask for a rating.
See the [ranking rules](../rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#a-rank-is-asked-at-the-moment-and-tell-your-lot-is-one-consented-post) for privacy, sharing and comparison limits.

### Leaderboard and leagues

Open [Leaderboard](https://pubmaxxing.com/social/leaderboard) from your account menu.
The board compares points with up to 50 friends, in handle order.
Your score includes eligible Plan points and approved memories.
Friends' totals exclude Plan points and include only named memories you can see.
People with equal scores share a place. Missing records can make totals too low.
Blocks and mutes hide people. Only friends can see a private profile.

On [Your leagues](https://pubmaxxing.com/social/leagues), start a league or join with an invite code.
A league can have 20 people. You can belong to 10 leagues.
The invite link survives sign-in and handle setup. A block or mute stops an invitation.
The owner can replace the invite code or delete the league. Replacing the code also invalidates the old link.
Members can leave.

Tap a London postcode district to see who visited the most pubs there.
Ties share the lead. The map stays hidden when the app cannot check all the figures.

An account export includes the names and creation dates of leagues you own and the dates you joined leagues.
It excludes invite codes and other members.

### Profile access and privacy

On profiles, failed HTTP requests for saved venues, followed lists and crawls show a retry action. Profile-details failures show it when no cached profile is available. The profile does not show this device's saves after a failed saved-venue request. A failed pint request withholds pint statistics. Its **Retry** button stays unavailable while the request runs.

Passport request failures show a retry action in the affected sections. Retrying one section refreshes all open sections that share that read. Access refusals keep those sections hidden.

**Followers** and **Following** open a profile's people lists. A link under `/u/you/people/` returns to the account page. People lists ask search engines not to index them or follow their links.

Shared cover links follow your **Who can see your profile** setting. The [account privacy rule](../rules/lib-identity-accounts-and-sessions.md#an-account-is-public-or-private-and-that-is-a-visible-choice-rather-than-a-prope) explains reader access and moderator previews.

On the account page, **Bring this device** saves finished-night recaps as private Memories without publishing them. **Keep only on this device** leaves them local. If a save fails or you switch accounts during transfer, all device drafts remain. Earlier saves can appear in your Memories while the remaining recaps wait. Retrying with the same account reuses each saved Memory. A successful save refreshes your Memories without clearing the draft in the Memory editor.

Switching accounts clears Friends' prices and presence rows. The rows stay hidden until the new read finishes. See the [account read contract](../rules/lib-identity-accounts-and-sessions.md#the-signed-in-account-is-the-only-identity-authority-on-a-device) for implementation rules.

### Check in at a pub

In a pub's map sheet, open **Overview** and tap **I'm here** to record a check-in. The [privacy notice](https://pubmaxxing.com/privacy#presence) explains who can see it and for how long.

A successful check-in at another pub replaces your previous presence. A failed save does not confirm that you are here. Tap again to retry.
Tap **Leave** in the **You're here** state to remove your mark.

### Visit diary

Sign in and choose **Log this visit** on the pub's page.
Pick the day in London. You can add a rating in half-star steps and a note of up to 280 characters.
You can log each pub once per day. Only you can see the entry.
On your profile, edit the day, rating or note, or remove the entry.
Your data export includes diary entries.

### Pubs to try

Save a pub for later or paste a link or pub name into **Pubs to try** on your profile.
Sign in and choose a handle to keep this private list.
You can edit a note until you visit the pub. You can still open its link or remove it afterwards.
See [account requirements](../rules/lib-identity-accounts-and-sessions.md#contributing-asks-two-questions-and-the-age-one-is-the-10-aug-rule-s) for the diary and saved pubs.

### Preview settings

These public browser choices do not grant account access. The master wild switch and the preview selection start off. To show the selector, open a page with `?wild=1`, such as `/plan?wild=1`. Desktop choices appear inside **More**. On phones, **Night preview** appears below the header on Home, Map, and pages with shared navigation.

Choose **Round Rota**, **Borough Bingo**, or **Previews off**. Only one idea can be selected at a time. See the [browser preview parameter contract](../MAP_URL_PARAMS.md#browser-preview-parameters) for link handling and storage limits.

With wild mode on and Round Rota selected, a verified member of an open Round can use the tracker. It keeps a private turn order for that account and Round in the current browser tab. It records no money and does not share the order with the group. The order survives a return or reload in the same tab when browser storage is available. Switching accounts clears the saved order.

**Borough Bingo** extends the board on your own profile. With the preview off, the normal owner board stays unchanged. The selected preview replaces that board, so the page shows one board. It appears only for the verified owner after a Been read grants full access. Its 33 cells cover the 32 London boroughs and a free City of London square. Each marked borough links to a supporting pub from your Been list. The preview stays private and adds no score. Account changes hide the previous account's board immediately. The preview stays hidden while access is unresolved or refused.

## Reporting and moderation

### Report a person

When signed in, open **Report @handle** on a profile or group page and choose a reason. If several people are listed, open **Report someone** and choose the person first. The public group preview offers a report for its host. A report enters the moderation queue without blocking the person or removing content.

### Moderation

Reports from two distinct signed-in accounts hide a Pint Drop.
Anonymous reports send it for review without hiding it.
Only moderators can hide a reported community price or observation.
Staff review Social reports and flagged messages in separate queues.
See the [moderation guide](../SOFT_LAUNCH_RUNBOOK.md#52-social-moderation-rota).
