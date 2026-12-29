// The pub somebody shared with you, as a card that opens the map on it, with a
// second door to a plan that starts there.
//
// It prints what the READ path resolved (`lib/messageAttachmentCards.server.ts`) and
// nothing else. There is no figure of its own here and no fallback name: a card
// whose lookup could not answer says so in words, because a pub we could not
// read may never render as a pub that does not exist.

import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronRight, Route } from "lucide-react";
import Link from "next/link";

import MapVenueThumbnail from "@/components/mobile/MapVenueThumbnail";
import {
  MESSAGE_VENUE_CARD_UNRESOLVED_LINE,
  messageVenueCardLabel,
  messageVenuePriceLine,
  type MessageVenueCard as VenueCard,
} from "@/lib/messageAttachments";

import "./messagePubCard.css";

export default function MessageVenueCard({
  card,
}: {
  card: VenueCard | null;
}): React.JSX.Element {
  if (!card) {
    return <p className="messagePubCard messagePubCardUnresolved">{MESSAGE_VENUE_CARD_UNRESOLVED_LINE}</p>;
  }
  const price = messageVenuePriceLine(card.priceGbp);
  const place = card.street || card.area;
  return (
    <div className="messagePubCard">
      <Link<string> href={card.mapUrl} className="messagePubCardPub" aria-label={messageVenueCardLabel(card)}>
        <MapVenueThumbnail name={card.name} venueId={card.venueId} />
        <span className="messagePubCardText">
          <span className="messagePubCardName">{card.name}</span>
          {place ? <span className="messagePubCardLine">{place}</span> : null}
          {price ? <span className="messagePubCardLine">{price}</span> : null}
        </span>
        <ChevronRight size={ICON_SIZE.inline} aria-hidden="true" />
      </Link>
      {card.planUrl ? (
        <Link<string> href={card.planUrl} prefetch={false} className="messagePubCardPlan" aria-label={`Plan a night at ${card.name}`}>
          <Route size={ICON_SIZE.inline} aria-hidden="true" />
          Plan a night
        </Link>
      ) : null}
    </div>
  );
}
