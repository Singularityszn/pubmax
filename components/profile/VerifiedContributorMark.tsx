import { BadgeCheck } from "lucide-react";

import "./verifiedContributor.css";

const DESCRIPTION = "Helped verify pint prices at 3 or more pubs.";

export default function VerifiedContributorMark({
  explain = false,
  visible = true,
}: { explain?: boolean; visible?: boolean }) {
  if (!visible) return null;

  return (
    <span className="verifiedContributor">
      <span className="verifiedContributorMark" title={explain ? undefined : DESCRIPTION}>
        <BadgeCheck size={14} aria-hidden="true" />
        Verified Contributor
      </span>
      {explain ? <span>{DESCRIPTION}</span> : null}
    </span>
  );
}
