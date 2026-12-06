"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

import { releaseHeldFacesOffMap } from "@/lib/faceHold";

export default function FaceHoldRelease(): null {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname) releaseHeldFacesOffMap(pathname);
  }, [pathname]);
  return null;
}
