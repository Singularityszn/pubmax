"use client";

import SignInAskShown from "@/components/auth/SignInAskShown";
import { signInReason } from "@/lib/signInReason";

/** Why the open header panel asks. It mounts on a tap, so the address is always the browser's own. */
export default function HeaderSignInReason({ id }: { id: string }): React.JSX.Element {
  const reason = signInReason(window.location.pathname + window.location.search);
  return (
    <>
      <SignInAskShown ask={reason.ask} />
      <p id={id} className="authMenuReason">{reason.lead}</p>
    </>
  );
}
