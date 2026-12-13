"use client";

import { useCallback, useState } from "react";
import type { CityId } from "@/lib/cities";
import type { MapCameraFocus } from "@/lib/mapCameraFocus";

export function useCityMapFocus(cityId: CityId) {
  const [held, setHeld] = useState<{ cityId: CityId; focus: MapCameraFocus | null } | null>(null);
  const setFocus = useCallback((focus: MapCameraFocus | null) => setHeld({ cityId, focus }), [cityId]);
  return [held?.cityId === cityId ? held.focus : null, setFocus] as const;
}
