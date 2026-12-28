export default function HostedEventNotes() {
  return (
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
  );
}
