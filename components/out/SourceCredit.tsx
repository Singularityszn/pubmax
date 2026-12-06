import { outCardSource, outRowSourceCredit } from "@/lib/out/attribution";
import type { WhatsOnSource } from "@/lib/whatsOn";

type SourceCreditProps = {
  source: WhatsOnSource;
};

export function SourceCredit({ source }: SourceCreditProps) {
  const provider = outCardSource(source.label);
  if (provider !== "ticketmaster" && provider !== "skiddle") return null;
  const credit = outRowSourceCredit(source);
  if (!credit.href) {
    return (
      <p className="outSourceCredit outSourceCredit--unlinked">
        <span>via {credit.label}</span>
      </p>
    );
  }
  return (
    <a className="outSourceCredit" href={credit.href} rel="noopener noreferrer" target="_blank">
      <span>via {credit.label}</span>
    </a>
  );
}
