import type { Metadata, Route } from "next";
import Link from "next/link";

import AddFriends from "@/components/messages/AddFriends";
import MessagesSubView from "@/components/messages/MessagesSubView";
import SendPubToMates from "@/components/messages/SendPubToMates";
import { gatedSocialPage } from "@/components/social/gatedSocialPage";
import EmptyState from "@/components/ui/empty-state";
import { resolveMessageVenueCard } from "@/lib/messageAttachmentCards.server";
import { ADD_FRIENDS_HREF, isMessageVenueId, sendPubHref } from "@/lib/messageVenueId";

import MessagesView from "./MessagesView";

// Server shell for /messages so the route carries real metadata (the client
// component can't export it). Direct messages are private to the signed-in
// participant, so the inbox is noindex, follow:false.
export const metadata: Metadata = {
  title: "Messages",
  description: "Direct messages with the people you go out with. Signed-in only, and kept low-key.",
  robots: { index: false, follow: false },
};

async function sendPubView(send: string | string[]): Promise<React.JSX.Element> {
  const venueId = isMessageVenueId(send) ? send : null;
  const card = venueId ? await resolveMessageVenueCard(venueId).catch(() => null) : null;
  return gatedSocialPage(venueId ? sendPubHref(venueId) : "/messages", (
    <MessagesSubView
      title="Send to a mate"
      backHref={card ? `/pubs/${encodeURIComponent(card.venueId)}` as Route : "/messages"}
      backLabel={card ? `Back to ${card.name}` : "Back to messages"}
    >
      {card ? <SendPubToMates pub={card} /> : (
        <EmptyState title="We couldn’t find that pub." action={<Link href="/map" prefetch={false}>Pick one on the map</Link>} />
      )}
    </MessagesSubView>
  ));
}

export default async function MessagesInboxPage({ searchParams }: {
  searchParams: Promise<{ send?: string | string[]; view?: string | string[] }>;
}): Promise<React.JSX.Element> {
  const { send, view } = await searchParams;
  if (send !== undefined) return sendPubView(send);
  if (view === "friends") {
    return gatedSocialPage(ADD_FRIENDS_HREF, (
      <MessagesSubView title="Add friends" backHref="/messages" backLabel="Back to messages">
        <AddFriends />
      </MessagesSubView>
    ));
  }
  return gatedSocialPage("/messages", <MessagesView />);
}
