/** What happens to the location behind a "near me" question. */
export function NearAskNotice() {
  return (
    <li>
      <strong>Asking for pubs near you:</strong>{" "}when you ask the map or
      Pub Pal for something near you, your browser asks for your location.
      It rounds your point to three decimal places, roughly 70 to
      110 metres in London, before sending it with that question to our
      {" "}<code>/api/ask</code> or <code>/api/pub-pal/chat</code> route. We
      answer from our own records, use the point for that answer only and
      do not keep it. No AI model gets it.
    </li>
  );
}
