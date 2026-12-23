/** What the map and Pub Pal do with a location when you ask about near you or the sun. */
export function MapLocationNotices() {
  return (
    <>
      <li>
        <strong>Asking for pubs near you:</strong>{" "}when you ask the map or
        Pub Pal for something near you, your browser asks for your location.
        It rounds your point to three decimal places, roughly 70 to
        110 metres in London, before sending it with that question to our
        {" "}<code>/api/ask</code> or <code>/api/pub-pal/chat</code> route. We
        answer from our own records, use the point for that answer only and
        do not keep it. A Pub Pal chat does keep the pubs it listed for you,
        without the walking times. No AI model gets your point.
      </li>
      <li>
        <strong>In the sun:</strong>{" "}to read the weather, the map finds the
        public night area nearest to the middle of your map. It sends the centre
        of that area to our <code>/api/tonight-conditions</code> route, not
        your location or the middle of your map.
      </li>
    </>
  );
}
