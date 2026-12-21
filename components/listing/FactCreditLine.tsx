import { ExternalLink } from "lucide-react";

import { creditText, type FactCredit } from "@/lib/historicFilter";

function CreditLink({ href, label, className }: { href: string; label: string; className?: string }) {
  return (
    <a className={className} href={href} target="_blank" rel="noopener noreferrer">
      {label}
      <ExternalLink size={14} aria-hidden="true" />
    </a>
  );
}

/** "Cited from Wikipedia", or who wrote the words with the link as further reading. */
export default function FactCreditLine({ credit, linkClassName }: { credit: FactCredit; linkClassName?: string }) {
  if (credit.kind === "cited") {
    return (
      <>
        Cited from <CreditLink href={credit.href} label={credit.source} className={linkClassName} />
      </>
    );
  }
  return (
    <>
      {creditText(credit)}
      {credit.readMore ? (
        <>
          {" · Read more on "}
          <CreditLink href={credit.readMore.href} label={credit.readMore.label} className={linkClassName} />
        </>
      ) : null}
    </>
  );
}
