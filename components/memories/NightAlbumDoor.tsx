"use client";

import { Images } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";

const NightAlbum = dynamic(() => import("./NightAlbum"), { ssr: false });

/** The way in to a night's photos. The album loads only when it is opened. */
export default function NightAlbumDoor({ storyId, title, onClosed }: { storyId: string; title: string; onClosed: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" type="button" onClick={() => setOpen(true)}><Images size={16} aria-hidden="true" />Everyone&apos;s photos</Button>
      {open ? createPortal(
        <NightAlbum storyId={storyId} title={title} onClose={() => { setOpen(false); onClosed(); }} />, document.body,
      ) : null}
    </>
  );
}
