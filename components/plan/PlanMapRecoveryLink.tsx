import { isNativeApp } from "@/lib/nativePlatform";

export function PlanMapRecoveryLink() {
  const target = isNativeApp() ? undefined : "_blank";
  return (
    <a data-plan-recovery="map" href="/map" target={target} rel={target ? "noopener noreferrer" : undefined}>
      Browse pubs on the map
    </a>
  );
}
