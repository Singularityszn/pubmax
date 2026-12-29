import { GUEST_PLAN_LIFE_DAYS } from "@/lib/guestPlanNight";

// The /privacy items for what a Plan leaves on a device and with us when no account stands behind it.
export default function PlanDeviceNotes() {
  return (
    <>
      <li>
        If you reply to a Plan invite with a first name, a cookie keeps a
        random id, not your name, for 30 days so you can change that reply.
      </li>
      <li>
        If you save a Plan without an account, two cookies stay for 30 days.
        One keeps a random id for this browser. The other is the key to that
        Plan, so only this browser can change it. Your browser storage also
        keeps a list of the Plans it saved, with each Plan&rsquo;s name, the
        day its link stops working and your answer about keeping it, so you
        can find them again. We
        store the Plan itself: its name, its time, its pubs and any note you
        typed, with no name and no account. To cap how many Plans one browser
        or one address can save, we keep a salted hash of that random id and
        of your IP address, never the address itself. If you sign in and
        choose to keep the Plan, it moves to your account.
      </li>
    </>
  );
}

export function GuestPlanRetentionNote() {
  return (
    <li>
      <strong>Plans saved without an account:</strong>{" "}the Plan and its
      link stop working {GUEST_PLAN_LIFE_DAYS} days after the night. After
      that nobody can open it, but the stored Plan stays in our database
      until we clear old Plans out. We have no automatic clean-up for that
      yet. Ask us and we&rsquo;ll delete yours sooner. The two cookies last
      30 days. The hashed limit records expire as rate-limit records do.
    </li>
  );
}
