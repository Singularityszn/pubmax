import Image from "next/image";

import type { AlbumPhoto } from "@/lib/nightAlbum";

export default function AlbumImage({ photo, sizes, className }: { photo: AlbumPhoto; sizes: string; className?: string }) {
  if (!photo.url) return <span className={`nightAlbum__missing ${className ?? ""}`}>Couldn’t load photo</span>;
  return <Image className={className} src={photo.url} alt={photo.altText || photo.caption || "Photo from this night"} width={480} height={600} sizes={sizes} unoptimized />;
}
