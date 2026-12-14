import Link from "next/link";

import type { CityId } from "@/lib/cities";
import "./londonMapGuides.css";

type Props = {
  cityId: CityId;
  query?: string;
  includeLocalResults?: boolean;
};

export default function LondonMapGuides({ cityId, query, includeLocalResults = true }: Props) {
  if (query || cityId !== "london" || !includeLocalResults) return null;
  return (
    <nav className="londonMapGuides" aria-label="London pint price guides">
      <p>London pint price guides</p>
      <div>
        <Link prefetch={false} href="/area/piccadilly-soho">Soho</Link>
        <Link prefetch={false} href="/stations/liverpool-street">Liverpool Street</Link>
        <Link prefetch={false} href="/drink/guinness">Guinness</Link>
      </div>
    </nav>
  );
}
