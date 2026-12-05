import { isNativeApp } from "@/lib/nativePlatform";

export function PlanMapRecoveryLink({ onBrowseMap }: { onBrowseMap?: () => void } = {}) {
  const native = isNativeApp();
  return (
    <a
      data-plan-recovery="map"
      href="/map"
      target={native ? undefined : "_blank"}
      rel={native ? undefined : "noopener noreferrer"}
      onClick={native && onBrowseMap ? (event) => {
        event.preventDefault();
        onBrowseMap();
      } : undefined}
    >
      Browse pubs on the map
    </a>
  );
}
