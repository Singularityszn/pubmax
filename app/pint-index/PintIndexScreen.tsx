import PendingLink from "@/components/nav/PendingLink";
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
      title={title}
      titleId="pintIndexHeading"
      lede={lede}
      primary={<PendingLink href="/map">Open the map</PendingLink>}
    >
      {children}
    </Screen>
  );
}
