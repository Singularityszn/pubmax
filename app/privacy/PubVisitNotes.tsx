/** What we keep when a person proves they are at a pub. */
export default function PubVisitNotes() {
  return (
    <>
      <li>
        <strong>Nearby check-ins:</strong>{" "}tapping Check in nearby asks
        your browser for a fresh location fix. We send its precise
        coordinates, accuracy and time to our <code>/api/saved-pubs</code>{" "}
        route to check that you are near the pub. We discard the precise
        coordinates after the check. We keep your account ID, pub and
        first check-in time as visit proof until you delete your account.
        Your data download includes the pub and time. Nearby check-ins
        don&rsquo;t count towards points, districts or challenges.
      </li>
      <li>
        <strong>Rewards at a pub:</strong>{" "}when you show your code at
        the bar and the pub confirms it, we keep your account ID, the pub
        and the day, and any reward the pub gave you. We don&rsquo;t ask
        for your location. The pub sees how many visits you have there and
        never your name. Your data download includes this, and deleting
        your account deletes it.
      </li>
    </>
  );
}
