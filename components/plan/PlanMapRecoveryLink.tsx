import Link from "next/link";
import { useContext } from "react";

import { MapSheetBrowseContext } from "@/components/mobile/mapSheetBrowseContext";
import { Button } from "@/components/ui/button";
import { isNativeApp } from "@/lib/nativePlatform";

export function PlanMapRecoveryLink() {
  const native = isNativeApp();
  const browseMap = useContext(MapSheetBrowseContext);
  return (
    <Button asChild variant="ghost">
      <Link<string>
        prefetch={false}
        data-plan-recovery="map"
        href="/map"
        target={native ? undefined : "_blank"}
        rel={native ? undefined : "noopener noreferrer"}
        onClick={native && browseMap ? (event) => {
          event.preventDefault();
          browseMap();
        } : undefined}
      >
        Browse pubs on the map
      </Link>
    </Button>
  );
}
