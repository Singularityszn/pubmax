import Link from "next/link";
import type { ReactNode } from "react";

import Screen from "@/components/ui/screen";

export default function PintIndexScreen({
  title,
  lede,
  children,
}: {
  title: ReactNode;
  lede?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <Screen
      as="section"
      className="pintIndexScreen"
      kicker="Pint Index"
      title={title}
      titleId="pintIndexHeading"
      lede={lede}
      primary={<Link prefetch={false} href="/map">Open the map</Link>}
    >
      {children}
    </Screen>
  );
}
