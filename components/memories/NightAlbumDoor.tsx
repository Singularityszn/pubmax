"use client";

import { Images } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";

import type { NightAlbumProps } from "./NightAlbum";

const NightAlbum = dynamic(() => import("./NightAlbum"), { ssr: false });

/** The open album, over the whole page. Its code loads only now. */
export function NightAlbumLayer(props: NightAlbumProps) {
  return createPortal(<NightAlbum {...props} />, document.body);
}

/** The way in to a night's photos. The album loads only when it is opened. */
export default function NightAlbumDoor({ storyId, title, onClosed }: { storyId: string; title: string; onClosed: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" type="button" onClick={() => setOpen(true)}><Images size={16} aria-hidden="true" />Everyone&apos;s photos</Button>
      {open ? <NightAlbumLayer storyId={storyId} title={title} onClose={() => { setOpen(false); onClosed(); }} /> : null}
    </>
  );
}
