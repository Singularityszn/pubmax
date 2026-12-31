# Pub Pal

[Chat](#chat) · [Voice and memory](#voice-and-memory)

## Chat

### Ask for a pub

Open [Pub Pal](https://pubmaxxing.com/pal). Sign in to plan with Pal.
Try "Find pubs near Bank". Follow with "Same area, under £6 a pint".
Choose a result to see the pub, then go back to the [conversation](../rules/lib-saves-nudges-rounds-reports-and-pub-pal.md).
**New conversation** clears the chat and keeps memories you approved.

Pal uses the selected city. If you ask about Oxford while London is selected, Pal can suggest switching cities.
See [place searches](../rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#pal-place-searches) for how it measures distances.

### Pub Pal new picks

For new picks in typed or voice chat, ask for "somewhere new", "places I haven't been" or "surprise me".
When you are signed in with **Taste read** enabled, these picks exclude pubs in your diary, visible Pint Drops and **Been here** list.
With **Taste read** off, Pal reads no visit history.
Pal says, "I'm not using your history, so some of these you may know."
Without history or sign-in, Pal says, "I don't know where you've been yet."
If the history check fails, Pal says, "I couldn't check where you've been, so some of these you may know."

### Pub Pal age requirements

PUBMAXX does not ask for proof of age to create a Pal, chat or use voice.
Creating a Pal requires sign-in. Choose a character and a name.
The account requirement is separate from [guest planning](plans.md#plan-sign-in).

### Bookings and plans

Ask "Find three quiet pubs in Soho for tonight."
If a result fits, open the draft in [Plan](plans.md#describe-your-night) to check the stops and prices.
A suggested pub can have no price.

For a group, try "A table for 8 near Soho on Friday".
When Pal recognises the group size, the results can link to [table options](map.md#venue-sheet-actions).
The pub has to confirm a booking.

If map search finds no match, **Ask Pub Pal** copies the question into the chat.
You can edit it before sending. Signing in returns you to the question.
"Show me the map" focuses the current suggestions or opens the map when there are none.

### Menus and opening hours

Name a pub to ask about its recorded menu prices, servings, calories or dietary labels. Unrecorded details and current availability stay unknown. Meal and non-pint price comparisons across pubs remain unavailable. **Ask again** repeats a failed question while preserving your unsent draft.

Map Ask and keyless typed chat accept questions such as "What are the opening hours of The Crosse Keys?"
They return recorded regular hours with a source and checked date, or state that current hours are unknown.
An unmatched or ambiguous pub name prompts a question. A failed record read produces a separate failure message.
This lookup does not confirm live open-now status or holiday hours.

### Late food

Name an area and time. For example, "Food in Soho tonight at 1am".
"Late in Soho" in a food request can mean 23:00. "After midnight" tonight means 01:00.
Check the time in the answer. A follow-up such as "What about after midnight?" keeps the food question.

If the time or day is unclear, give the missing area, time or date.
You can ask for one category such as pizza or kebabs and include dietary requirements.
Pal says when the records cannot confirm the whole request.
Service hours do not guarantee availability. Check with the pub before you go.

### Getting home

Map Ask uses the same safety response as Pub Pal for sobriety and getting-home questions.
It does not assess sobriety or recommend another drink.
It points you to **Getting Home** on the venue sheet and retains sourced transport facts.

## Voice and memory

### Pub Pal map chip

On the map, tap **Pal**. When you are signed in, you can also tap the voice shortcut for an unmuted Pal.
If voice cannot connect, choose **Ask in writing**. You can cancel while it connects.

The shortcut waits until a later visit and the first map question has an answer.
If you see **Sign in to talk to your Pal**, sign in or choose **Close** to hide the prompt for this visit.
Outside London, the shortcut tells you which city voice supports.

On the Pal page, check your remaining monthly minutes before you choose **Start**.
If the check fails, you can still try **Start**.
During the call, ask to see a London area, open a pub or clear the picks.

Numbered pins show Pal's suggestions. Tap a pin to see the pub.
When Pal names a pick, the map highlights it and shows the price card.
With reduced motion, a ring marks the pub. Speaking interrupts Pal and clears the card.
[The voice controls](../adr/0014-night-os-ask-agent.md#decision) explain which actions need your confirmation.

The [voice interruption guide](../PUB_PAL_SETUP.md#voice-interruptions) explains navigation between `/pal` and `/map`, map voice controls, screen lock, background calls, **Carry on**, and SDK startup.

### Memory and appearance

Memory cards in text and voice need your confirmation. Approved past-night reports can retain your stated visits, drinks and spending. Recorded pint prices never establish your bill. Correct or delete memories on your Pal page.

Written chat shows your Pub Pal with the conversation. It uses the default companion when your Pal is unavailable. Switching accounts or signing out removes your Pal from open shortcuts, map markers, celebrations and postcards. The [cached Pal ownership rule](../rules/lib-saves-nudges-rounds-reports-and-pub-pal.md#cached-pal-ownership) explains the privacy checks. The composer waits for your earlier conversation to load. If restoration fails, **New conversation** lets you continue.

Large portraits use the seven authorised original species models, with pointer and keyboard controls. Original images remain visible until the model draws, and return if it fails. Reduced motion and compact avatars keep the still artwork. Local browser acceptance and live voice verification remain separate requirements. The [setup guide](../PUB_PAL_SETUP.md) explains provider requirements and verification limits.

### Year in Pints

Open `/year-in-pints` to reach your year on the Pub Pal page.
If you do not have a Pal, choose **Meet your Pub Pal** and complete the setup first.
Choose **Share my year** to select lines for your Year in Pints card. **See the card** previews your choices. **Share the card** opens your device's share sheet or a WhatsApp draft. The [Year in Pints rules](../rules/lib-saves-nudges-rounds-reports-and-pub-pal.md) explain annual totals, privacy, and the free-forever commitment.
