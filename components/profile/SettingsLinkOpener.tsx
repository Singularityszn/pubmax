"use client";

import { useEffect } from "react";

import { revealSetting } from "@/lib/revealSetting";

/** A link to one setting opens its row, on arrival and while the page is open. */
export default function SettingsLinkOpener(): null {
  useEffect(() => {
    const open = () => {
      const id = window.location.hash.slice(1);
      if (document.getElementById(id)?.closest("details.settingsRow")) revealSetting(id);
    };
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
