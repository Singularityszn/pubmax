"use client";

import Image, { type ImageProps } from "next/image";
import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { readSupabaseSessionSignal, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { fetchPlanSeat } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";

type Props = Omit<ImageProps, "src" | "onError"> & { src: string; onError?: () => void };

export default function PlanCoverImage({ src, alt, onError, ...props }: Props) {
  const viewer = useSyncExternalStore(subscribeProviderIdentityRevision, readSupabaseSessionSignal, readSupabaseSessionSignal);
  const [image, setImage] = useState<{ viewer: AbortSignal; src: string; url: string } | null>(null);
  const failed = useEffectEvent(() => onError?.());
  useEffect(() => {
    const controller = new AbortController();
    let url: string | undefined;
    void fetchPlanSeat(src, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) {
        discardBody(response);
        throw new Error("Cover unavailable");
      }
      const blob = await response.blob();
      if (controller.signal.aborted || viewer.aborted) return;
      url = URL.createObjectURL(blob);
      setImage({ viewer, src, url });
    }).catch(() => {
      if (!controller.signal.aborted && !viewer.aborted) failed();
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [src, viewer]);
  return image?.viewer === viewer && image.src === src
    ? <Image {...props} alt={alt} src={image.url} onError={onError} unoptimized /> : null;
}
