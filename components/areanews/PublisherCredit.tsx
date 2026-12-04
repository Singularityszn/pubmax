import { firstHttp } from "@/lib/httpUrl";

import "./publisherCredit.css";

export default function PublisherCredit({
  sourceUrl,
  name,
  className,
}: {
  sourceUrl: string | undefined;
  name?: string;
  className?: string;
}) {
  const href = firstHttp(sourceUrl);
  if (!href) return null;
  const label = name?.trim() || new URL(href).hostname.replace(/^www\./, "");
  return (
    <a
      className={className ? `publisherCredit ${className}` : "publisherCredit"}
      href={href}
      target="_blank"
      rel="noreferrer noopener"
    >
      {label}
    </a>
  );
}
