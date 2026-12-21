"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { Button } from "@/components/ui/button";
import { forgetPubImportReview, readPubImportReview } from "@/lib/pubImportReview";
import { safeSessionStorage } from "@/lib/safeStorage";

import "./pubListImport.css";

const ImportSession = dynamic(() => import("./PubListImportSession").then((module) => module.ImportSession), { loading: () => null });

export default function PubListImport() {
  const { user, accountRevision } = useAuth();
  const { phase } = useViewerSession();
  // A signed-in phase can arrive before its account does.
  const viewer = phase === "signed-out" ? null : user?.id;
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (viewer && readPubImportReview(safeSessionStorage(), viewer)) {
      void Promise.resolve().then(() => {
        const more = triggerRef.current?.closest("details");
        if (more) more.open = true;
        setOpen(true);
      });
    }
  }, [viewer]);
  return <div className="pubImportDoor">
    <Button ref={triggerRef} type="button" variant="secondary" shape="pill" onClick={() => setOpen(true)}>Import pub list</Button>
    {open ? <ImportSession key={`${user?.id ?? phase}:${accountRevision}`} phase={phase} viewer={viewer} returnFocusRef={triggerRef} onClose={() => { forgetPubImportReview(safeSessionStorage(), viewer); setOpen(false); }} /> : null}
  </div>;
}
