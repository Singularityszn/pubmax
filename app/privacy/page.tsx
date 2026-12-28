import AnalyticsSwitch from "@/components/AnalyticsSwitch";
import { LEGAL_REVISION_DATES, legalRevisionLabel } from "@/lib/legalRevisionDates";
import Link from "next/link";

import Kicker from "@/components/ui/kicker";
import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/siteContact";
import SignInStorageNote from "@/components/legal/SignInStorageNote";
import { MapLocationNotices } from "./MapLocationNotices";
import SiteNav from "@/components/nav/SiteNav";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import PubVisitNotes from "./PubVisitNotes";

import "../legal.css";

// /privacy - the public privacy notice. Server component, zero client JS.
//
// Describe only practices the app implements. Update this notice with those
// practices. Do not claim certifications or a DPO we have not appointed.

const PAGE_TITLE = "Privacy";
const PAGE_DESCRIPTION =
  "What PUBMAXX collects, why, who else sees it, how long we keep it, and how to get it deleted. Written against the app's behaviour.";
const LAST_UPDATED = legalRevisionLabel(LEGAL_REVISION_DATES.privacy);

export const metadata = infoPageMetadata("/privacy", PAGE_TITLE, PAGE_DESCRIPTION);

export default function PrivacyPage() {
  return (
    <>
    <SiteNav />
    <main id="main" className="legalPage">
      {/* A legal page has no primary action (docs/design/LAUNCH_SCREENS.md),
          so the head is a kicker and the heading, never a Screen. */}
      <header className="legalHead">
        <Kicker>Small print</Kicker>
        <h1 className="legalTitle">How PUBMAXX handles your data</h1>
        <p className="legalLede">
          You can browse the whole map, every price and every historic pub,
          without an account and without telling us anything about yourself.
          Everything below is what happens when you go further than that.
        </p>
        <p className="legalUpdated">Last updated {LAST_UPDATED}</p>
      </header>

      <section className="legalSection" aria-labelledby="short">
        <h2 id="short" className="legalH2">The short version</h2>
        <ul className="legalPanelList">
          <li>
            <strong>No account needed to look.</strong>{" "}We don&rsquo;t ask who
            you are to show you the price of a pint.
          </li>
          <li>
            <strong>Grouped usage statistics are on by default.</strong>{" "}We
            use no analytics cookies or stored visitor identifier. PostHog
            processes the statistics for us. You can turn them off on this page
            without signing in. An earlier No thanks and Do Not Track stay off.
          </li>
          <li>
            <strong>PUBMAXX never stores raw IP addresses in its own
            database.</strong>{" "}Where an unauthenticated action needs abuse
            controls or deduplication, we store a salted hash of it, never the address itself.
          </li>
          <li>
            <strong>We don&rsquo;t sell anything to anyone.</strong>{" "}No ads, no
            data sales, no ad networks, no advertising trackers on the site.
          </li>
          <li>
            <strong>Your nights are yours.</strong>{" "}Your memories and private
            plans aren&rsquo;t public unless you choose to share them.
          </li>
        </ul>
      </section>

      <section className="legalSection" aria-labelledby="who">
        <h2 id="who" className="legalH2">Who&rsquo;s responsible</h2>
        <p className="legalBody">
          PUBMAXX is run by Karan Manoharan, an individual based in London,
          UK. There is no company behind it yet, so for UK GDPR purposes the
          data controller is that individual, reachable at{" "}
          <a href={CONTACT_MAILTO} className="legalLink">{CONTACT_EMAIL}</a>. We
          don&rsquo;t have a Data Protection Officer, because at this size the law
          doesn&rsquo;t call for one.
        </p>
      </section>

      <section className="legalSection" aria-labelledby="collect">
        <h2 id="collect" className="legalH2">What we collect</h2>

        <h3 className="legalH3">If you browse</h3>
        <p className="legalBody">
          You can browse without an account. Map search can send us your words
          as you type to find matching places. Our host records requests, times,
          browser types and IP addresses to serve the site and prevent abuse.
          The map tile hosts listed below also see your IP address when your
          browser loads the map.
        </p>

        <h3 id="ai-assistants" className="legalH3">If you use Claude or ChatGPT</h3>
        <p className="legalBody">
          Your assistant sends the request text and tool arguments it chooses to
          our MCP server at <code>/api/mcp</code>. These can include a pub, a
          budget, a postcode or coordinates. We return public pub information,
          prices and route estimates. The tools have no access to private profiles
          or saved plans. They don&rsquo;t create an account or save your chat or plan.
        </p>
        <p className="legalBody">
          We use a salted hash of the caller&rsquo;s IP address to limit requests.
          The MCP counter expires after one minute. The planner has separate limits.
          The rate-limit records below explain when we delete expired counters.
          Vercel keeps short-lived request logs, including IP addresses. Your
          assistant provider has its own rules for keeping chats.
        </p>

        <h3 className="legalH3">If you ask for a new area</h3>
        <p className="legalBody">
          We store the area name you send. You can add an email address if you
          want one message when PUBMAXX reaches that area. Most area requests
          have no email address. We don&rsquo;t add it to a marketing list or a
          digest.
        </p>

        <h3 className="legalH3">If you make an account</h3>
        <p className="legalBody">
          Supabase handles sign-in, using an emailed magic link, a code sent
          by text message to a UK mobile number, or Microsoft,
          Google or Apple sign-in. That means we hold your email address, or your phone number
          if you sign in with a text code. We use the phone number only to send
          sign-in codes. It is never shown to anybody. You must choose one public handle, which is linked to your
          authenticated account and is the only identity shown with contributions.
          For your account, we keep each day you were active, the first and last time you were active that day, your visit count, your coarse device and browser type, and whether you used the website or app for about 13 months to understand how people use PUBMAXX.
          PostHog receives a pseudonymous copy of only your active days and the day you joined, to count how many accounts come back.
          A one-way code replaces your account ID. The copy has no email, phone number, handle or name, and the analytics switch does not change it.
          When you delete your account, its days leave our database at once and leave PostHog&rsquo;s copy at its next sync.
          You need a handle to finish signup. Full name, gender, sex and date of birth are optional private details.
          You can add, change or clear your date of birth in your private account details.
          Your date of birth stays private and never limits or changes what you
          can do in PUBMAXX.
          We do not show these details on prices,
          reports, signals, Recommendations, leaderboards or the public
          contributor record.
        </p>
        <p className="legalBody">
          These details stay until you change them or delete your profile.
          Deleting your profile removes these private identity fields and clears its
          editable public details. That action keeps your authentication account,
          public handle and handle-keyed contribution history. You can
          ask us to delete other account data. The Age and access section below
          explains why we never ask your age.
        </p>
        <p className="legalBody">
          Social uses a private product account tied to your Supabase sign-in
          session and stable profile. We don&rsquo;t match accounts by email, public
          handle or anything typed into a form.
        </p>
        <p className="legalBody">
          Full Social access needs a signed-in account and a claimed handle.
          Social is live by default and may return to preview during an emergency
          rollback.
        </p>
        <p className="legalBody">
          Your public profile may also contain a display name, home city and
          short bio. A profile picture is an optional upload you choose: we
          store the normalised JPEG under our own private storage (not a
          hotlinked URL) and strip embedded metadata before it is saved. Readers may
          report a profile picture; a report joins a private review queue and
          does not hide the picture on its own. A named staff member must hide or restore it, and that
          decision keeps a private audit record. Hiding stops public delivery
          and never deletes the stored file or the report record. Removing
          the picture yourself, or deleting your account, removes the stored
          file from our storage. If you connect an external social profile (X,
          Instagram, TikTok) we store the account details you connected and any
          provider tokens encrypted at rest.
        </p>

        <h3 className="legalH3">If you use an invite link</h3>
        <p className="legalBody">
          Making an invite gives you an opaque link tied to your account. When
          someone follows it, the opaque code stays in the page address. We set
          no referral cookie and store no attribution record while they browse.
          If that person starts and completes account creation in the same
          sign-in journey, the completed callback submits the code and we record
          one private referral edge between the two account IDs. It is recorded
          once and is never shown on a public profile, contributor record, venue
          page or anywhere else public.
        </p>
        <p className="legalBody">
          Attribution works only during that sign-up. A delayed return, a
          different browser or device, an invalid link, or signing into an
          existing account isn&rsquo;t attributed. We don&rsquo;t guess when the
          same-journey proof is absent.
        </p>
        <p className="legalBody">
          A referral isn&rsquo;t qualified by signup alone. It needs the new account
          to make its first accepted contribution. We keep append-only milestone
          records so later decisions can be explained. Those milestone records
          don&rsquo;t grant paid features today, because sign-in doesn&rsquo;t prove that
          one person has only one account.
        </p>
        <p className="legalBody">
          A Plan can also publish a separate public invite link. Anyone with
          that link can see the crawl and reply with a first name. We store the
          name you type, your RSVP choice, and a salted hash of a random id
          kept in a cookie, so a changed reply updates the same one. If you
          sign in, your reply shows under your handle instead, and we store a
          salted hash of your account id. Anyone who has the link can see the
          guest list on that invite page. The Plan host can remove an RSVP from the
          list. Closing or deleting the Plan removes those invite RSVPs, and any
          emoji reactions left there earlier, with it.
        </p>

        <h3 className="legalH3">What you post</h3>
        <p className="legalBody">
          Pint Drops (a price, a note, sometimes a photo), plans and crawl
          routes, presence taps (&ldquo;I&rsquo;m here tonight&rdquo;), ratings,
          messages to other people, Visit Reports, Recommendations, and your
          memories. We keep these because they are the product. A price with no
          date and no source is worth nothing.
        </p>
        <p id="presence" className="legalBody">
          An &ldquo;I&rsquo;m here&rdquo; tap records your handle, selected pub
          and time. A check-in stops appearing after two hours.
          Readers must be signed in and have a claimed handle. They can see their own check-ins and those of mutual follows,
          where both people follow each other. A block in either direction
          hides the other person&rsquo;s check-ins. The app never tracks your
          location in the background.
        </p>
        <p className="legalBody">
          We resize Social photos, convert them to JPEG and strip embedded
          metadata. Social photos, videos, text, captions, comments and tags
          publish without automated content screening. A person tagged in a photo can remove the
          tag. The browser keeps drafts on this device until you post or clear them.
        </p>
        <p className="legalBody">
          You can hide your name on a public Social post. Other people then see
          &ldquo;a PUBMAXXER&rdquo; instead of your handle, with no picture and
          no link to your profile. We still store your account and handle with
          the post. Moderators can see them, and a report on the post reaches
          your account. A post with your name hidden can name a pub and tag
          people without showing your handle.
        </p>
        <p className="legalBody">
          Failed or interrupted Social photo uploads can stay temporarily in
          private server storage so an exact retry cannot damage another upload. They become
          eligible for deletion after 24 hours. A scheduled cleanup
          removes them. Storage or database outages can delay that cleanup.
        </p>
        <p className="legalBody">
          Cheers, comments, private saves, reposts and quote posts are tied to
          your stable Social profile. Saves are private and have no public
          count. In-app notifications store the people and source records.
          They do not store protected post or comment text.
        </p>
        <p className="legalBody">
          Blocks remove interactions from both people&rsquo;s Social reads.
          Feature requests keep an append-only staff status and response
          history. Reports from readers join a private review queue and do not hide content.
          Staff can remove reported illegal content. We keep a private record
          of the decision.
        </p>
        <p className="legalBody">
          Social edits keep revision numbers, changed-field names and content
          digests for conflict handling and abuse review. A private removal
          audit keeps the media ID, post, actor, detachment action and retention
          deadline. A removed photo stops being delivered. Detached photo files
          enter a 30-day deletion queue. A scheduled server cleanup removes
          the private file and its media row after that date. Signed photo links expire after three minutes.
        </p>
        <p className="legalBody">
          A Recommendation is your short opinion that one pub suits one kind of
          weather. Writing one needs a signed-in account, a claimed public
          handle and a completed private profile. We store your public PUBMAXX
          handle, the pub, the single condition you picked from warm, clear
          skies, raining, cold and windy, the reason you wrote, the time our
          server took it, and your account&rsquo;s stable private profile key.
          The server derives the handle and private key from your authenticated
          account and ignores any handle sent by the browser. We use the private
          key for rate limits and audit records and never show it.
          A visible Recommendation counts on the public contributor record
          under its public handle. Historic Recommendations written under an
          unlinked, self-asserted handle can remain visible. They are excluded
          only while their stored handle does not resolve to a public profile.
          They stay unlinked and excluded from identity-backed counts. Writing
          another under the same handle for
          the same pub and condition replaces the one you already had. The
          weather never writes a Recommendation. It only decides which of the
          ones people wrote match right now.
        </p>

        <h3 className="legalH3">Visit Reports</h3>
        <p className="legalBody">
          A Visit Report records what you noticed on one dated pub visit.
          Writing one needs a signed-in account, a claimed public handle and a
          completed private profile. We store your public handle, the pub, the
          visit date, the observations and note you chose, and the time our
          server took it. The server derives your handle from your authenticated
          account and ignores any handle sent by the browser. To limit abuse, we
          use your account&rsquo;s stable private profile key together with a salted
          hash of your IP address. We never store the raw address. Historic
          Visit Reports written under an unlinked, self-asserted handle keep
          that attribution and can remain visible.
        </p>

        <h3 className="legalH3">Crowd occupancy reports</h3>
        <p className="legalBody">
          A crowd occupancy report is linked to your signed-in account. We
          store the pub, the level you tapped, the time, and your account id.
          It is deleted with the account.
        </p>
        <p className="legalBody">
          Any reader can flag a crowd occupancy report. We store the report the
          flag is about, a salted hash of the reader&rsquo;s IP address and,
          when one is sent, a short written reason. We never store the raw
          address. Flags join a private review queue and never hide a reading on
          their own. A named staff member must hide or restore it. Hiding stops
          the reading being shown and never deletes the row. Flags leave with
          the report they are about.
        </p>

        <h3 className="legalH3">Price trust milestones</h3>
        <p className="legalBody">
          When two independent logs first make a drink price trusted at a pub,
          we store an account-linked milestone and credit the accounts in that
          first cluster. A later agreeing log does not earn a second credit. A
          moderator hide writes an append-only audit reversal and removes the
          visible credit. If the remaining logs still qualify, we write one
          replacement milestone. Your personal credit is deleted with the
          account.
        </p>

        <h3 className="legalH3">Community price submissions</h3>
        <p className="legalBody">
          Logging tonight&rsquo;s price needs a signed-in account, a claimed
          handle and completed private profile. We store the venue, drink
          category, price and time, plus the account&rsquo;s stable private
          profile key and current public handle. The server derives both contribution
          identifiers from the authenticated account and ignores
          any handle sent by the browser. A newly accepted price therefore
          counts under that account&rsquo;s handle on the public contributor
          record.
        </p>
        <p className="legalBody">
          The private profile key exists so one account can replace its own
          earlier entry instead of stacking duplicates, and can&rsquo;t confirm
          itself by changing devices or handles. Legacy contributions made
          under a self-declared handle stay historic and cannot be claimed by
          first touch. Older rows that had no handle remain anonymous. Reader
          reports about a price still use a salted hash for
          abuse controls; we never store the raw IP address.
        </p>

        <h3 className="legalH3">Public contributor record</h3>
        <p className="legalBody">
          The public contributor record ranks existing public profiles by
          contributions tied to that identity: visible prices posted, Visit
          Reports written and Recommendations made, added together across all
          time. Named Visit Reports and Recommendations that don&rsquo;t resolve to
          an existing public profile can remain visible on their posts but are
          excluded from this identity-backed ranking. It shows the combined
          total and each of those three counts. Hidden or taken-down
          contributions don&rsquo;t count. Older price logs with no handle never
          appear under a name.
        </p>
        <p className="legalBody">
          We also keep whether a price was corroborated, whether a contribution
          survived moderation and whether a price was later contradicted. We
          keep those signals so we can make the record more useful later
          without losing its history. They don&rsquo;t change today&rsquo;s ranking, which is
          based only on how many identity-backed, visible contributions a
          profile has made.
        </p>

        <h3 className="legalH3">Community venue reports</h3>
        <p className="legalBody">
          A signed-in account with a claimed handle can also report what they
          saw about a pub: rough or posh character, entrance and toilet access
          separately, door policy, and whether people were eating. We store the
          venue, answer and time, plus the same stable private profile key used
          for community prices. It lets your newer answer replace your older
          one and keeps one account from confirming itself.
          Venue reports don&rsquo;t enter the public contributor record, and the
          private key is never shown.
        </p>

        <h3 className="legalH3">Location</h3>
        <p className="legalBody">
          The map remembers the last view you moved to in this tab. Asking to use your
          location clears that view and stops it for the rest of the tab. If you mark a spot, its name and exact map centre
          stay in this browser for your account, or in this tab when signed out.
          You can remove spots in Choose an area. We do not sync them to your profile.
        </p>
        <p className="legalBody">
          &ldquo;Find my pint&rdquo; asks your browser for your location and
          ranks nearby pubs there, so those coordinates never leave your
          device. Viewer coordinates never leave your device at full precision,
          except when you share your live location with your crew or check in
          nearby.
          Other location features work like this:
        </p>
        <ul className="legalList">
          <PubVisitNotes />
          <li>
            <strong>What&rsquo;s on:</strong>{" "}sharing location on the map
            rounds your point to three decimal places, roughly 70 to
            110 metres in London, before sending it to our
            {" "}<code>/api/whats-on</code> route so it can rank listings near you.
          </li>
          <li>
            <strong>Getting home:</strong>{" "}Today uses the same rounding
            before sending your point to our <code>/api/last-train</code> and
            {" "}<code>/api/tfl-disruption</code> routes. These answer your nearest
            station and relevant transport disruption. The last-train route passes the
            rounded point to Transport for London&rsquo;s public StopPoint API.
          </li>
          <MapLocationNotices />
          <li>
            <strong>Photos near you:</strong>{" "}Near me on Photos rounds your
            point and finds the 60 nearest places on your device. It sends the
            list of those places, not the point, to our <code>/api/drink-wall</code>
            {" "}route. The list still shows roughly where you are.
          </li>
          <li>
            <strong>Photos you send:</strong>{" "}a camera can save the place
            inside a photo file. The app removes that, and the other details
            the camera saved, before the photo leaves your device. A video keeps
            them until our server makes the copy for your post without them. We
            then delete the original.
          </li>
          <li>
            <strong>Getting to a pub:</strong>{" "}sharing location for travel
            times in a map venue sheet rounds your point to three decimal places
            before posting it to our <code>/api/citymcp/journey</code> route.
            Our server forwards that approximate origin to CityMCP for journey
            options. If you then tap Maps, your browser sends the same rounded
            origin to Google Maps for directions.
          </li>
          <li>
            <strong>Buses near a pub:</strong>{" "}opening nearby bus departures
            sends the pub&rsquo;s public map coordinates to our
            {" "}<code>/api/nearby-bus-departures</code> route. Our server passes
            that pub location, not your location, to Transport for
            London&rsquo;s public StopPoint API to find nearby stops and live
            departures.
          </li>
          <li>
            <strong>Sharing where you are with your crew:</strong>{" "}this is
            off until you turn it on for one night, in a Plan or an Open Crew you
            are part of. Your browser asks for your location when you tap to
            share, never before. While the app is open, it sends your exact
            position to our <code>/api/plans/[id]/live-location</code> route
            about every 20 seconds while you move, and about once a minute while
            you stand still. We keep only your latest position, never a trail.
            The other current members of that night see it as a dot with your
            name on their map. Nobody else can see it, and a person who leaves
            or is removed sees nothing more. Sharing stops when you tap Stop
            sharing, when the Plan ends, or at 6am London time, whichever comes
            first. A confirmed Stop stops uploads from every tab and device
            for that night. Only a new tap after Stop can start sharing again,
            even if you leave and rejoin. Reloading does not resume uploads.
            If your phone loses its signal, your crew sees where you
            were last, with the time. The app does not send your location while
            it is closed or in the background.
          </li>
          <li>
            <strong>Remembered areas:</strong>{" "}Today can turn an area choice
            saved in your browser into that public area&rsquo;s coarse centre. It
            rounds the centre before sending it to
            {" "}<code>/api/tfl-disruption</code>. The saved choice itself isn&rsquo;t
            uploaded.
          </li>
        </ul>
        <p className="legalBody">
          Say no and the app falls back to picking an area or lets you open a
          venue without your location.
        </p>

        <h3 className="legalH3">Grouped usage statistics</h3>
        <p className="legalBody">
          Usage analytics are on by default. PostHog processes these statistics
          for us in its EU project. We use grouped counts to understand page visits,
          popular features, routes through the app and loading performance.
          We never use them to make decisions about one person.
          You can turn them off here without signing in, or under Optional usage
          analytics in your account settings. An earlier No thanks still means off.
        </p>
        <AnalyticsSwitch />
        <ul className="legalList">
          <li>
            We use no analytics cookies or stored visitor identifier. PostHog
            combines the calendar day, browser user agent, IP address and site
            host into an identifier that changes each day. We never link it to
            your account, handle or email, or join your visits across days.
            Daily visitor counts are estimates. People with the same browser
            on a shared network can count as one. Changing network can count
            the same person twice.
          </li>
          <li>
            Page visits and events include whether they came from the website
            or the iOS or Android app, browser and version, operating
            system, device type, screen and viewport size, the referrer and
            coarse app paths. Five short campaign tags tell us which poster or link
            brought a visit. Advertising click identifiers stay out. Page exits,
            time on a page and scroll proportions help us understand how people
            use the site. Messages, Activity and profile pages send only a coarse
            page visit, with no handle, message identifier, duration or scroll
            measurement. Account settings, admin, sign-in, authentication and
            password recovery pages stay out of browser measurements.
            Web Vitals and map loading times help us find slow pages.
            No account identity, handles, free text, Plan identifiers or precise
            location are attached.
          </li>
          <li>
            Product events use a closed list of names and allowed values. Our
            server checks them again before sending them. Crash reports contain
            the error type, a coarse app path and the places in our own code
            where the crash happened. Error messages are removed, and so are
            code locations from browser extensions and other sites. Person profiles, session recordings, autocapture,
            heatmaps and surveys are disabled. We also keep a daily total for each pub: how often it was opened or shared, and taps for directions, its menu or booking. The pub may see its totals. We never record who did it.
          </li>
          <li>
            Analytics requests go through pubmaxxing.com. The proxy removes
            cookies and sign-in headers. It forwards the trusted visitor address
            to PostHog, so visitors on different networks do not all count as our
            server. Named events also pass the original user agent, site host
            and raw IP address to PostHog for the same daily calculation.
            PUBMAXX never stores raw IP addresses in its own analytics logs or
            database. Its rate limiter keeps a salted hash, never the address itself.
            PostHog has IP anonymisation enabled. In this cookieless mode it
            removes the address before looking up a country or city, so these
            statistics include neither. Browser language and time zone stay out.
          </li>
          <li>
            Do Not Track always means off. Turning analytics off stops new browser
            measurements, named product events, pub totals, Vercel pageviews and Speed
            Insights. Measurements collected while on can still finish sending.
            Your browser remembers the choice. We remove analytics identifiers,
            cookies and stored events left by earlier releases. Pending events
            stay in memory only. We try to send queued page visits when you
            leave early, but delivery is not guaranteed.
          </li>
        </ul>

        <h3 className="legalH3">Things that aren&rsquo;t about you</h3>
        <p className="legalBody">
          Pub locations, opening hours, heritage facts, scraped and sourced
          prices, and the weather all come from public data. None of it&rsquo;s
          personal data. Our server requests this data. Your browser loads landmark photos directly from Wikimedia Commons.
        </p>
      </section>

      <section className="legalSection" aria-labelledby="hosted-events">
        <h2 id="hosted-events" className="legalH2">Hosted events and invitations</h2>
        <p className="legalBody">
          When you vote on a Plan time, we store your account and choice.
          Other guests and the host see totals. When you register for a hosted
          event, the organisers can see your party names, answers and attendance.
          Entry codes record each check-in. A host can show guest names to other guests.
          If you opt into matching, we use your interests and access preferences
          for that event. Once everyone accepts, the group sees first names.
        </p>
        <p className="legalBody">
          We keep event records for up to 30 days after the event ends.
          Your calendar follow ends if the host closes the calendar or all its dates expire.
          Photos go to a private album in Supabase Storage. Closing the album,
          cancelling the event or losing your place removes the affected photos.
        </p>
        <p className="legalBody">
          Joining an event or following a calendar does not sign you up for email.
          Organisers can import and export consenting subscribers&rsquo; names,
          email addresses and signup sources. Approved organisers can send
          newsletters through Resend, which receives the address, message and
          unsubscribe link. Unsubscribing removes your details from that list.
          We keep a hash of your address to prevent that organiser from adding it again.
        </p>
      </section>

      <section className="legalSection" aria-labelledby="crews">
        <h2 id="crews" className="legalH2">Social Crews</h2>
        <p className="legalBody">
          A Social Crew uses its linked Planned Night title as its name. We
          store its visibility, owner, and roster. Visibility is private,
          friends-only, or open. Roster data includes each member&rsquo;s account,
          role, join time and current state.
          The owner, and active members without a block between them and the owner, can
          read the full roster and Crew-bound Plan, including its stops, night
          details, actions and ending. An active member does not need a mutual follow with the owner.
        </p>
        <p className="legalBody">
          Private Crews appear as Unlisted. A current invite link reveals a private or friends-only Crew preview without an account.
          This preview can show the title, phase, start time, host handle and meeting pub name.
          A named invitee can also read a limited preview after sign-in while their invitation remains pending and unexpired.
          Friends visibility lets current Mutuals of the owner read a limited preview with the Planned Night title,
          phase, area, start time and their own Join Request state. That preview
          does not show the roster or full Crew-bound Plan. Eligible signed-in readers can request a place when the host accepts requests.
          A shared link does not grant membership. A block between the reader and owner in either
          direction closes the read. While a plan is open, anyone can see its
          title, your handle as host, the message and labels you post with it, its meeting pub or place, and its start
          day and time. Its page and shared link previews can also show the
          meeting area, places left and a listed pint price range. Unavailable
          details are omitted. The price range is per pint, not a total for the
          night. The range never names a publisher or a remaining stop. Public
          discovery can also show how many people are in the plan. The roster and remaining stops stay behind the member read.
          Only the host and current members can read the host&rsquo;s private meeting note.
          For a one-pub night, the public page can show aggregate counts of people who said yes and members marked here. It can also name the
          listed pint and its price.
          These extra facts appear on the public page, not in shared image previews.
          Close the plan and it drops out of the public list.
        </p>
        <p className="legalBody">
          Each invitation records its sender member, recipient account, expiry
          and state. A Join Request records the requester account. The owner and
          cohosts can see who asked while it is pending. A pending request
          expires at its deadline, and its final state, decision time and
          deciding member remain as decision history.
        </p>
        <p className="legalBody">
          Private Crew write receipts record the actor account, action,
          idempotency key, content digest and returned result. They exist for
          safe retries and audit only. These write receipts are never public.
        </p>
        <p className="legalBody">
          A moderator can correct a mistaken Crew removal. The private
          correction record names the Crew, membership, account, reason,
          moderator and date. Your data export includes your correction outcome
          and date, but excludes private review notes and staff identities.
          Deleting your account removes its correction records.
        </p>
        <p className="legalBody">
          On an open Crew night, the host or a co-host can mark you Here or Not
          here. It&rsquo;s their word, not a check, and it earns no points. The
          record names the Crew, you, who marked you, the mark, its time and
          each change. It holds no location and nothing you bought. In the app,
          only you and the Crew&rsquo;s hosts see it. Moderators who handle
          reports and corrections, and the operators who run PubMaxxing, can
          also see it. After the night closes, only a moderator who has never
          been in that Crew can change it, with a reason. If a mark is wrong,
          report it from the Crew page. Your data export includes your marks,
          without who recorded them or why.
        </p>
        <p className="legalBody">
          Private see-again lets active members who the host marked as attending
          choose to reconnect as friends after the same night. Both people must
          still hold an accepted place. A choice does not follow anyone or change
          who can message you. Only a mutual choice appears to those two people,
          on their next authorised read. Hosts cannot read choices or outcomes.
          There is no moderator choice reader. We do not infer dating interests.
          Your export includes your own unexpired choices and currently visible
          connections. It excludes the other person&rsquo;s private choice,
          outcome-derived expiry and hidden mutual records.
        </p>
        <p className="legalBody">
          Choices open when host marking closes, 12 hours after the night starts,
          and close 72 hours later. Every choice expires at that close, whether
          the other person also chose you or not. Withdrawing before a mutual choice prevents another offer
          for that pair on that night. Withdrawing after a mutual choice hides it
          from both people. Only a visible mutual connection may remain for up to
          30 days after it forms, within the attendance window. Dismissal removes
          that connection and keeps only a short no-reoffer marker until choices
          close. After that close, dismissal deletes the connection at once. Blocks, mutes, suspension, removal and attendance
          corrections prevent access and invalidate affected outcomes. Account or
          Crew deletion removes these private records in the same transaction.
          Expired records stop appearing immediately. Physical cleanup can be
          delayed. A 24-hour deletion target applies only after the scheduled
          cleanup is running and verified.
        </p>
        <p className="legalBody">
          If one person blocks another while both hold a place on the same
          Crew night, a private safety case opens for a moderator. The night
          goes on, and nobody on it is told about the case. The case names the
          Crew, who blocked whom, and any moderator decision with its reason.
          Moderators who own that Crew or have ever held a place on it cannot
          read the case. A pending request or invitation to the Crew also
          prevents access. So does a block with either person. The operators
          who run PubMaxxing can also read it. Guests and co-hosts can still
          leave the Crew themselves. Your data export does not include the case.
        </p>
        <p className="legalBody">
          After account deletion, we free your guest places and cancel the
          Crew nights you own during cleanup. Cleanup can be delayed. Crew and roster records stay with the Crew-bound Plan. A left or
          removed member keeps a terminal membership row as history rather than
          disappearing. Invitations and Join Requests keep their final states
          until the Crew-bound Plan is deleted. Pending rows become expired
          rather than being rewritten as accepted or declined. Private write
          receipts stay until an account deletion request is carried out,
          unless a legal or security hold needs a narrower record for longer.
        </p>
      </section>

      <section className="legalSection" aria-labelledby="why">
        <h2 id="why" className="legalH2">Why we&rsquo;re allowed to</h2>
        <p className="legalBody">
          In UK GDPR terms, in plain language:
        </p>
        <ul className="legalList">
          <li>
            <strong>Because you asked us to (contract).</strong>{" "}Holding your
            account, your plans, your messages and your saved nights is the
            service you signed up for.
          </li>
          <li>
            <strong>Because it&rsquo;s a fair thing to do (legitimate
            interests).</strong>{" "}Keeping community prices and venue reports
            with their dates, private profile keys or legacy device tokens,
            rate-limiting writes, and keeping server logs is how the map stays
            honest and the site stays up. We&rsquo;ve kept it to the minimum
            that works.
          </li>
          <li>
            <strong>To understand how the site works (legitimate interests).</strong>{" "}
            We use grouped usage statistics under the UK statistical purposes
            exception to the cookie rules. This notice explains the purpose and
            our processor, and the switch above lets you object at any time.
            We never use the statistics to identify you or act on you individually.
          </li>
          <li>
            <strong>Because you said yes (consent).</strong>{" "}Push notifications
            need your permission, which you can withdraw without losing the app.
          </li>
        </ul>
      </section>

      <section className="legalSection" aria-labelledby="cookies">
        <h2 id="cookies" className="legalH2">Cookies and what sits on your device</h2>
        <p className="legalBody">
          We don&rsquo;t use advertising or cross-site tracking cookies, and
          there&rsquo;s no ad network on the site. What we do keep in your own
          browser storage:
        </p>
        <ul className="legalList">
          <SignInStorageNote />
          <li>
            Your analytics on or off choice stays in browser storage. No
            visitor identifier, analytics cookie or event outbox is stored.
            A previous No thanks stays off. Earlier persistent analytics
            identifiers and cookies are removed when the app loads.
          </li>
          <li>
            If you reply to a Plan invite with a first name, a cookie keeps a
            random id, not your name, for 30 days so you can change that reply.
          </li>
          <li>
            If you save an area, this browser keeps the public pub list and
            prices. Anyone using it can see them. Choose Remove saved area
            in Saved pubs to delete a list.
          </li>
          <li>
            Preferences and app state: theme, your device night profile, your
            remembered area, what you&rsquo;ve already been shown once. We
            don&rsquo;t upload those stored values as a bundle. An area choice
            can be turned in your browser into a coarse centre used for the
            requests described under Location. Your device night profile stays
            on your device unless you sign in and choose to bring it to your
            account.
          </li>
        </ul>
        <p className="legalBody">
          Pub Pal keeps up to 24 conversation entries in this tab, including
          your questions, answers, sourced cards and pending proposals. It uses
          your browser&rsquo;s sessionStorage when available, so you can return
          to the chat after browsing a pub.
        </p>
        <p className="legalBody">
          We do not restore a saved conversation after more than two idle
          minutes. We remove an older copy when the chat reads it. Until then,
          the copy can remain in tab storage.
        </p>
        <p className="legalBody">
          Changing accounts, signing out or choosing New conversation clears
          the current thread. Confirmed Pal memories stay separate. A pending
          proposal becomes a memory only after you confirm it.
        </p>
        <p className="legalBody">
          Because nothing non-essential is set before you agree to it, the first
          visit choice is a small prompt rather than a wall in front of the map.
          Your account keeps the later control.
        </p>
      </section>

      <section className="legalSection" aria-labelledby="third">
        <h2 id="third" className="legalH2">Who else touches it</h2>
        <p className="legalBody">
          We keep the list short on purpose. Each of these acts as a processor
          for us, is only reached when you actively use the feature, or is named
          as a planned processor that receives nothing today.
        </p>
        <dl className="legalRows">
          <div className="legalRow">
            <dt>Supabase</dt>
            <dd>
              Database, sign-in and file storage, on their EU region. Holds your
              account, your posts and your community price and venue report rows.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Twilio</dt>
            <dd>
              Sends the sign-in code by text message, and only when you choose
              to sign in with a phone number. It receives your phone number and
              the code. Phone sign-in stays off until it is switched on in our
              Supabase settings.
            </dd>
          </div>
          <div className="legalRow">
            <dt>OpenAI</dt>
            <dd>
              We do not send Social photos, videos, text, captions, comments or
              tags to OpenAI for content screening.
              We do not send uploaded photos to OpenAI for content screening.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Vercel</dt>
            <dd>
              Hosting and CDN. Serves every page, and keeps short-lived request
              logs that include IP addresses. Also receives grouped pageviews
              and Speed Insights Web Vitals unless you turn analytics off or
              send Do Not Track.
            </dd>
          </div>
          <div className="legalRow">
            <dt>PostHog (EU)</dt>
            <dd>
              Processes grouped usage statistics for us in its EU project.
              It receives the analytics categories above, including the visitor
              address needed for a daily estimate. IP anonymisation is on.
              Person profiles and session recordings are off. Events never link
              to your account and visitor identifiers change each day.
              It also reads a small read-only slice of our database: daily counts
              of Plans and Pint Drops by city, pub prices and pub history with
              nothing that says who sent them, and the pseudonymous account days
              described under If you make an account. We never join that
              slice to events.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Map tile hosts</dt>
            <dd>
              OpenFreeMap and CARTO serve the base map, including map-label
              font glyphs, straight to your browser,
              so they see your IP address while you pan the map. Map data is
              &copy; OpenStreetMap contributors.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Transport for London</dt>
            <dd>
              When you ask for last-train help, our server sends your coordinates
              rounded to three decimal places to TfL&rsquo;s public StopPoint API
              at <code>api.tfl.gov.uk</code> to find your nearest station. It also
              fetches live arrivals, timetables and line-status information.
              Opening nearby buses on a pub sheet sends that pub&rsquo;s public
              map coordinates, not your location, to find nearby stops and live
              departures.
            </dd>
          </div>
          <div className="legalRow">
            <dt>CityMCP</dt>
            <dd>
              When you share location for travel times to a pub, our server sends
              your origin rounded to three decimal places, with the selected
              venue, to CityMCP London at <code>citymcp.com</code> for journey
              options.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Google Maps</dt>
            <dd>
              If you tap Maps after sharing location in a venue sheet, the
              directions link gives <code>google.com</code> your origin rounded
              to three decimal places and the selected venue. Other Google map
              links include the venue or search only, not your shared location.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Pubs on your Plan</dt>
            <dd>
              If a Plan of two or more people has a stop at a pub tonight, the
              people who run that pub see how many people are in the Plan and
              roughly when the night starts, to the quarter hour. They also see
              whether their pub is the first stop. They do not see your name,
              your handle, the Plan or its other stops.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Imported pub lists</dt>
            <dd>
              We match the pub names in a caption, note or message you paste.
              Short prose you paste may be read by an AI model.
              We discard the pasted text after matching and exclude it from logs and analytics.
              If you save the list, we keep its matched pub IDs, your optional source link,
              its creator handle when the link names one, and the save date in a private night draft.
              Only your account can read that draft. Your account export includes it.
              Deleting your account removes it. We never fetch the source link.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Board photos</dt>
            <dd>
              Photos you send for a board price check are read by an AI model.
              We discard the photo after the read. If you confirm the prices, we publish the menu photo,
              the drinks and their servings under your handle with the date you checked them.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Bill photos</dt>
            <dd>
              Photos you send for a bill check are read by an AI model.
              We keep only the result and the item lines and prices the check needs.
              We do not keep names, card numbers or the date read from the bill.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Invoice photos</dt>
            <dd>
              If you run a pub and send a photo of a supplier invoice, an AI model reads it.
              We discard the photo after the read. We keep only the cost lines you check and save.
              Only the people who run that pub see them.
              The lines you saved are deleted with your account.
            </dd>
          </div>
          <div className="legalRow">
            <dt>AI features</dt>
            <dd>
              If you ask the map a question, or talk to Pub Pal by typing or by
              voice, the text or audio of that request goes to the model
              provider that answers it. Anthropic at{" "}
              <code>api.anthropic.com</code> answers map questions and Pub Pal
              typed chat when Claude is configured. The Landlord answers from
              the facts on record and sends your question to no model.
              ElevenLabs at <code>api.elevenlabs.io</code> answers Pub Pal
              voice, and typed chat when Claude is not configured. With Pub Pal, the memories you confirmed for your
              Pal go with each chat or voice call too, so it can use them:
              every one of those short preferences, such as a drink you like or
              an access need, up to forty, with the ones about what you just
              asked first. Past forty, the ones about what you asked go and the
              oldest of the rest wait for a question about them. So does a short read of your taste that we work out
              from your profile&rsquo;s favourite drink and what you logged yourself: your usual patches, the pubs you
              go back to or rated, the usual you noted for a pub in your diary, the drinks you logged a price for,
              what you usually pay for a pint, the vibes you tag and the pubs you saved. A usual or a logged price is not
              treated as a record of what you drank. Our server keeps
              that read in memory for two minutes at most and never writes it
              to a database. Turn the taste read off on your Pal&rsquo;s page
              and neither your favourite drink nor your logs are read for it. Nothing else about you
              goes with it. We do not keep
              the audio. Recent lines are stored against your account for two
              minutes after your last line, then deleted by a clean-up that
              runs every minute.
            </dd>
          </div>
          <div className="legalRow">
            <dt>TypeSafe</dt>
            <dd>
              Pub Pal asks TypeSafe two yes-or-no safety questions about your
              message before it answers. Are you asking if you are fit to
              travel after drinking? Are you asking how to get home? Your
              message and up to six recent turns of that
              conversation go to <code>api.typesafe.ai</code> for those
              judgments. When Pub Pal offers to remember something in a typed
              or voice chat, the new fact and up to five of the memories you confirmed
              that are about the same thing also go to TypeSafe, which says
              whether the fact is new, repeats one of them or replaces one.
              Nothing else about you goes with them. It is off and sends
              nothing unless a TypeSafe key is set on the deployment; without
              one Pub Pal falls back to a fixed word list on our own server,
              and every memory offer is an ordinary card.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Email and push</dt>
            <dd>
              Supabase sends account magic links and stores an optional contact
              address when you ask PUBMAXX to cover an area. When somebody asks
              to join a crawl, PUBMAXX emails the host through Resend. When a
              host lets them in, PUBMAXX emails the guest through Resend. Each
              email uses the recipient&rsquo;s account email address, the handle
              of the person who acted, the crawl title and a link to the crawl.
              We only send these emails when email delivery is set up. If you choose
              to request a table, Resend sends your request and contact details
              to the pub so it can reply to you. If you turn public notifications on,
              PUBMAXX stores your browser&rsquo;s push subscription, the endpoint
              plus its keys, so it can send you the notification; the
              subscription itself belongs to your own browser&rsquo;s push service.
              We keep that stored row until the push service reports it dead or
              you ask us to remove it.
              If you add a device for Plan alerts, we link its push token to your account and sign-in session. Eligible devices with message alerts can
              also receive host RSVP, Plan start-change and Crew alerts unless you
              turn off Plan alerts for your account. We store that account preference.
              Your device stores the binding and session ordering records.
              Removing the device from Plan alerts or leaving the account detaches its Plan binding.
              We retain a hash of its token, account and session IDs, and ordering numbers to
              reject delayed requests. Plan decision IDs are kept to prevent duplicate alerts.
              Plan start-change alerts show the host&rsquo;s name or the Plan name. Phone host RSVP alerts show the Plan name you typed on the lock screen. Crew alerts
              show the sender&rsquo;s name. To stop a repeated start-change alert, we keep a hash of the start pub and
              time from the last start-change alert we tried for each Plan. Deleting your account removes its Plan device bindings and session records.
              People you have exchanged messages with can see when you are online unless you turn off “Show when you’re online” in message settings. When it is off, you cannot see when others are online either. We keep only the time you were last online, replace it each time you are online, and delete it with your account. Other people never see that time.
              Message and new-follower alerts share one opt-in and are off by default. Browser follower alerts open
              Activity for Follow back. Phone follower alerts show the follower&rsquo;s name or handle and open their profile. If you enable
              alerts, we link your browser subscription or phone device token
              to your account and sign-in session. We store your alert and preview preferences,
              muted chats, the chat open on that device and when it was last
              seen, and message IDs used to prevent duplicate alerts.
              Your device also keeps the device binding and pending requests
              to detach it. Browser previews are off by default. You can choose to show
              the sender and a short preview while PubMaxxing is open in the
              background. Phone alerts show the sender&rsquo;s name or handle on the lock screen, with no message text.
              Closed-app browser alerts show no message text. A displayed preview can remain after a message is unsent.
              In the inbox, open Message notifications and choose Turn off
              alerts on all devices to stop message and new-follower alerts for your account.
              When you sign out or switch accounts, we try to detach the device
              and close its message notifications. Failed detach requests wait
              for another connection. An alert already on its way can
              still appear. Public alerts keep their browser subscription.
              We remove invalid message subscriptions when delivery reports
              them, and revoked session bindings when delivery targets are read.
              Deleting your account removes its message subscriptions,
              preferences, chat mutes and delivery records.
              The separate weekly nudge is off by default. If you turn it on,
              we store that preference against your account, bind it to the
              same web push subscription, and may send at most one push a week
              about a pub on your list to try near your night patch, an open
              plan for tonight, or a sourced deal. Turning it off stops weekly
              alerts. Other alerts can still use the browser subscription.
              Price alerts are off by default. If you turn one on, we store
              your chosen area, the fixed £5 threshold and browser push subscription
              against your account. We use the area centre to find matching
              pint prices. We do not store your location for this alert. Turning
              the alert off removes its preference and its stored copy of the
              subscription. Other alerts may still use that subscription. We keep
              delivery claims to prevent duplicate alerts until the account is
              deleted. An alert already on its way can still
              appear.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Apple and Google push</dt>
            <dd>
              If you allow notifications in the iPhone or Android app, your
              phone gives the app a device token, and we store that token with
              the platform name. Public alert tokens carry no account, handle or email.
              To deliver a notification, our server sends the token with the
              notification title and text to the Apple Push Notification
              service at <code>api.push.apple.com</code> (or{" "}
              <code>api.sandbox.push.apple.com</code> for development builds),
              or to Firebase Cloud Messaging at <code>fcm.googleapis.com</code>.
              We keep the token until Apple or Google reports it invalid, for
              example after you delete the app. A public alert token carries no account,
              so we cannot find it from an account or email request.
            </dd>
          </div>
          <div className="legalRow">
            <dt>Sign-in and connected profiles</dt>
            <dd>
              If you choose Microsoft, Google or Apple sign-in, that provider
              confirms who you are to our Supabase sign-in service and shares
              your email address and the basic profile details it releases. If
              you connect an X, Instagram or TikTok profile, our server
              exchanges the sign-in code with that platform at{" "}
              <code>api.x.com</code>, <code>api.instagram.com</code> and{" "}
              <code>graph.instagram.com</code>, or{" "}
              <code>open.tiktokapis.com</code>, and reads your username, profile
              link and, where the platform gives it, display name and picture.
              Disconnecting the profile, or deleting your account, removes the
              stored details and tokens.
            </dd>
          </div>
        </dl>
        <p className="legalBody">
          We don&rsquo;t sell personal data, and we don&rsquo;t share it with
          advertisers or data brokers. We&rsquo;ll only hand something over to
          authorities if the law tells us to.
        </p>
      </section>

      <section className="legalSection" aria-labelledby="keep">
        <h2 id="keep" className="legalH2">How long we keep it</h2>
        <ul className="legalList">
          <li>
            <strong>Your account and what you posted:</strong>{" "}until you delete
            it, or ask us to. Ask, and we&rsquo;ll delete the account and the
            personal content attached to it within 30 days.
          </li>
          <li>
            <strong>Pub Pal lines:</strong>{" "}recent lines from typed chat and
            voice are stored against your account for two minutes after your
            last line, then deleted by a clean-up that runs every minute. We
            do not keep the audio.
          </li>
          <li>
            <strong>Live location shared with your crew:</strong>{" "}only your
            latest position, and only until you stop sharing, the Plan ends or
            6am London time, whichever is first. A confirmed Stop, leaving the
            night or the host ending the night deletes it at once. When you
            sign out or switch accounts, we try to delete it before changing
            accounts. If Stop cannot be confirmed, your last position may
            remain visible until the night ends. Expired positions are hidden
            at once and deleted by the next clean-up or live location request.
          </li>
          <li>
            <strong>After you delete your account:</strong>{" "}we remove your
            profile, your Social posts, comments, quotes and stories with their
            photos and videos, your follows, cheers and saves, your memories,
            your saved lists, check-ins and Pubs to try list, and your places in
            plans, crews and leagues. The words and photos you sent in messages
            are removed, and the people you talked to see Deleted user. The
            prices and reports you logged stay up with your handle taken off
            them. Round amounts you paid stay so other people&rsquo;s shares
            still add up. We keep a private copy of the deleted account and
            what it posted, readable only by us, for safety, abuse prevention
            and legal requests. It is not shown in the app.
          </li>
          <li>
            <strong>Backups:</strong>{" "}data you delete, including a deleted
            account, can remain in our backups for up to 8 weeks before it is
            removed. We never delete our only complete backup, so if newer
            backups fail, that one is kept past 8 weeks until a newer backup
            completes. A failed backup sends us an alert so we can fix it.
            If the backup Mac is asleep, powered off, or unavailable, deletion
            is delayed until the next run.
          </li>
          <li>
            <strong>Social account records:</strong>{" "}the private product account
            link stays with the Social account until deletion. Your private date of birth stays until you clear it or delete your profile.
          </li>
          <li>
            <strong>Social Crews:</strong>{" "}the Crew, membership history,
            invitations and Join Requests stay with the Crew-bound Plan until
            that Plan is deleted. After account deletion, we free your guest
            places and cancel the Crew nights you own during cleanup. Cleanup can be delayed. Private write receipts stay for safe retries
            and audit until the actor&rsquo;s account deletion request is carried
            out, unless a legal or security hold applies. Crew removal correction
            records are deleted with the affected account. Your data export includes
            the correction outcome and date, without private review notes or
            staff identities. Crew attendance marks and their corrections
            expire 30 days after the night closes. If you report your mark,
            only a moderator who was not in that crew reads the report, and your
            export says when you reported it. From expiry the app stops
            showing them and leaves them out of your export, and an operator
            cleanup deletes them with your reports in batches. Deleting your
            account deletes them, your reports and the write receipts that name
            you, at once. Crew safety cases receive a fixed expiry when they
            open, set to 30 days after the night&apos;s planned close. From then
            no moderator can see them.
            Deleting either account deletes them at once. Deleting the Crew
            deletes them, except that a block made while the Crew is being
            deleted can leave one that no moderator can see. Expired and
            left-over cases are deleted when an operator runs a manual cleanup.
          </li>
          <li>
            <strong>Crowd occupancy reports:</strong>{" "}linked to your account
            and deleted with it.
          </li>
          <li>
            <strong>Price trust milestones:</strong>{" "}your personal credit is
            linked to your account and deleted with it. Append-only audit
            reversals stay with the pub&rsquo;s milestone record and do not
            name you.
          </li>
          <li>
            <strong>Community prices and venue reports:</strong>{" "}the report
            itself stays, so later readers can see what people said and when.
            Each row records the venue, either a drink and its price or one
            venue answer from a fixed list, the date and the private profile
            key. Price attribution stays with the row while it is up
            and counts on the public contributor record until you delete your
            account. Legacy rows may
            instead contain an unreversible device token or no public handle.
          </li>
          <li>
            <strong>Recommendations:</strong>{" "}a Recommendation keeps your
            handle and private profile key for as long as it is up, or until you
            delete your account. The handle
            attributes the opinion publicly; the private key stays hidden and
            supports rate limits and audit records. Writing another under
            the same handle for the same pub and condition replaces the one you
            already had. There is no one-tap delete for a single Recommendation
            yet, so ask us and we&rsquo;ll take it down, the same as anything
            else you posted.
          </li>
          <li>
            <strong>Hidden or reported content:</strong>{" "}a detached Social
            photo stops being delivered immediately and enters the 30-day
            deletion queue.
          </li>
          <li>
            <strong>Analytics events:</strong>{" "}We intend to keep analytics
            events for about one year, although deletion can take longer.
            There are no person profiles. We cannot link a daily
            analytics identifier to your account or find your events individually.
          </li>
          <li>
            <strong>Rate-limit records:</strong>{" "}durable limiter rows are
            keyed to salted hashes for IP addresses. Some keys also contain an
            account ID or handle. Each row expires at the end of its limiter window. A separate cleanup job deletes expired rows in bounded batches.
            Locked rows or a backlog can delay deletion. The longest current window is seven days.
          </li>
          <li>
            <strong>Area requests:</strong>{" "}the area demand signal stays so we
            can plan coverage. An optional contact address stays until you ask
            us to delete it at{" "}
            <a href={CONTACT_MAILTO} className="legalLink">{CONTACT_EMAIL}</a>.
          </li>
          <li>
            <strong>Legacy pending digest addresses:</strong>{" "}addresses in
            legacy <code>public.email_subscribers</code> rows remain stored. We
            do not confirm or mail them. Ask us to delete yours at{" "}
            <a href={CONTACT_MAILTO} className="legalLink">{CONTACT_EMAIL}</a>.
          </li>
          <li>
            <strong>Legacy payday pint addresses:</strong>{" "}earlier signups to the
            payday pint email remain stored with their station, consent and
            unsubscribe records. We no longer offer or send this email. Ask us
            to delete yours at{" "}
            <a href={CONTACT_MAILTO} className="legalLink">{CONTACT_EMAIL}</a>.
          </li>
          <li>
            <strong>Public push subscriptions:</strong>{" "}the stored public
            subscription row stays until your browser&rsquo;s push service reports
            it dead or you ask us to remove it. Private message alert bindings
            are separate. We try to remove a device binding when you sign out
            or switch accounts. We also remove invalid bindings when delivery
            reports them, revoked session bindings when delivery targets are
            read, and your message bindings when you delete your account. Turning
            the weekly nudge off records your choice. Its last-sent stamp may
            remain stored.
          </li>
          <li>
            <strong>Referral records:</strong>{" "}the private invite code,
            account-to-account edge, first accepted contribution marker and
            milestone records stay until either account is deleted. Ordinary
            product writes can only append that history. A confirmed account
            deletion removes the private referral data tied to that account.
            We retain only a one-way hash of the deleted account ID in the
            referral system so an existing session can&rsquo;t recreate those
            records.
          </li>
        </ul>
      </section>

      <section className="legalSection" aria-labelledby="rights">
        <h2 id="rights" className="legalH2">Your rights</h2>
        <p className="legalBody">
          Under UK GDPR you can ask us to show you what we hold about you,
          correct it, delete it, hand it over in a portable form, restrict what
          we do with it, or object to it. You can also turn usage
          analytics off with the switch on this page, without asking us.
        </p>
        <p className="legalBody">
          A portable copy you can take yourself, without asking us: open your
          avatar on Nearby, go to Account settings and choose Download your data. It is one
          JSON file of your memories and Moments, the prices and Pint Drops
          you logged, and the messages you sent.
        </p>
        <p className="legalBody">
          Deletion you can do yourself, without asking us: open your avatar on
          Nearby, go to Account settings and choose Delete account. It happens immediately.{" "}
          <Link href="/account/delete" className="legalLink">
            What deletion removes and what it keeps
          </Link>{" "}
          is written out in full.
        </p>
        <p className="legalBody">
          For anything else, email{" "}
          <a href={CONTACT_MAILTO} className="legalLink">{CONTACT_EMAIL}</a>{" "}
          and say what you want. We&rsquo;ll reply within 30 days, and it
          doesn&rsquo;t cost anything. If we can&rsquo;t confirm that the account
          is yours we&rsquo;ll say so rather than hand your data to someone else.
        </p>
        <p className="legalBody">
          If you think we&rsquo;ve got it wrong, you can complain to the
          Information Commissioner&rsquo;s Office at{" "}
          <a
            href="https://ico.org.uk"
            target="_blank"
            rel="noreferrer"
            className="legalLink"
          >
            ico.org.uk
          </a>
          . We&rsquo;d rather you told us first so we can fix it.
        </p>
      </section>

      <section className="legalSection" aria-labelledby="age">
        <h2 id="age" className="legalH2">Age and access</h2>
        <p className="legalBody">
          We do not check your age, and your date of birth never changes your access. The public map and public pub photos can be
          read without an account. Price submissions and posting to pub photo
          walls require a signed-in account and a claimed handle.
          Social is live by default and may return to preview during an
          emergency rollback. Full Social access needs a signed-in account
          and a claimed handle.
          Checking age is the venue&rsquo;s job. Pubs check age at the bar and
          decide who they serve.
        </p>
      </section>

      <section className="legalSection" aria-labelledby="changes">
        <h2 id="changes" className="legalH2">If this changes</h2>
        <p className="legalBody">
          When what the app does changes, this page changes with it and the date
          at the top moves. If a change is significant, like a new processor or a
          new category of data, we&rsquo;ll say so in the app rather than
          quietly editing the text.
        </p>
      </section>

      <section className="legalSection legalContact" aria-labelledby="contact">
        <h2 id="contact" className="legalH2">Get in touch</h2>
        <p className="legalBody">
          Privacy questions, data requests, or anything you think this page gets
          wrong:
        </p>
        <p className="legalBody">
          <a href={CONTACT_MAILTO} className="legalLink legalContactEmail">
            {CONTACT_EMAIL}
          </a>
        </p>
        <p className="legalBody">
          See also our <Link href="/terms" className="legalLink">terms of use</Link>{" "}
          and <Link href="/about" className="legalLink">our story</Link>.
        </p>
      </section>
    </main>
    </>
  );
}
