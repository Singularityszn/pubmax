import Image from "next/image";
import { useState } from "react";

import type { AlbumPhoto } from "@/lib/nightAlbum";

export default function AlbumImage({ photo, sizes, className, eager, onUnavailable }: {
  photo: AlbumPhoto; sizes: string; className?: string; eager?: boolean; onUnavailable?: () => void;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!photo.url || failed === photo.url) return <span className={`nightAlbum__missing ${className ?? ""}`}>Couldn’t load photo</span>;
  return <Image className={className} src={photo.url} alt={photo.altText || photo.caption || "Photo from this night"}
    width={480} height={600} sizes={sizes} loading={eager ? "eager" : "lazy"} unoptimized
    onError={() => { setFailed(photo.url); onUnavailable?.(); }} />;
}
