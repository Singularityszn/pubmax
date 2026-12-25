import { CONTACT_EMAIL, CONTACT_MAILTO } from "@/lib/siteContact";

const CALL_MAILTO = `${CONTACT_MAILTO}?subject=${encodeURIComponent("A call about my pub")}&body=${encodeURIComponent(
  "Pub name:\nPhone number:\nGood days and times to call:\n",
)}`;

export function AskForCall() {
  return <a className="businessLink" href={CALL_MAILTO}>Ask for a call</a>;
}

/** On every signed-in screen, so a pub that is stuck or waiting can always reach a person. */
export default function BusinessTalk() {
  return (
    <aside className="businessTalk" aria-label="Talk to us">
      <p>Stuck, or want a hand? Email {CONTACT_EMAIL} and we’ll ring you.</p>
      <AskForCall />
    </aside>
  );
}
