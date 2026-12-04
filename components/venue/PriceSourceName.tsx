import type { AnchorHTMLAttributes } from "react";

import { LINK_UNAVAILABLE, safePriceSourceHref } from "@/lib/priceSourceLink";

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href" | "children" | "target" | "rel">;

/**
 * A price's publisher in the words docs/VOICE.md sets: a link when its URL is
 * safe, the label and "Link unavailable." when it is not, and "Publisher not
 * recorded" only when the record names no one. lib/priceSourceLink.ts decides.
 */
export default function PriceSourceName({ label, url, ...link }: LinkProps & {
  label: string | null | undefined;
  url: unknown;
}) {
  if (!label?.trim()) return <>Publisher not recorded</>;
  const href = safePriceSourceHref(url);
  if (!href) return <>{label}. {LINK_UNAVAILABLE}</>;
  return <a {...link} href={href} target="_blank" rel="noopener noreferrer">{label}</a>;
}
