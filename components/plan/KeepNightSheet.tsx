"use client";

import { NightSheet } from "@/components/plan/nightScreen";
import { Button } from "@/components/ui/button";

/** After a first-name reply: an account finds the night again. The reply stands either way. */
export default function KeepNightSheet({ title, reply, onAccount, onClose }: {
  title: string; reply: string; onAccount: () => void; onClose: () => void;
}) {
  return (
    <NightSheet title="Keep this night" onClose={onClose} actions={<>
      <Button size="large" shape="pill" onClick={onAccount}>Sign in or create a free account</Button>
      <button type="button" className="nightAction" onClick={onClose}>Continue as a guest</button>
    </>}>
      <div className="nightSheet__card">
        <strong>{title}</strong>
        <p className="nightScreen__soft">{reply}</p>
      </div>
      <p>Your reply is already in. Save the plan to find it again.</p>
    </NightSheet>
  );
}
