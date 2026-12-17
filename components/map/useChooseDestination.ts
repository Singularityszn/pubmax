"use client";

import { useCallback, type RefObject } from "react";
import type { ChooseAreaPick } from "./ChooseAreaSheet";
import type { CityId } from "@/lib/cities";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { clearMapChosenArea, mapChosenAreaFlyTarget } from "@/lib/mapChosenArea";
import { LOCALITY_FLY_ZOOM } from "@/lib/mapSearchCamera";
import type { MapSearchAreaOption } from "@/lib/mapSearchSuggest";

export function useChooseDestination({ cityId, completeRef, close, clearNote, nearMe, selectArea }: {
  cityId: CityId;
  completeRef: RefObject<(surface: "choose-area") => void>;
  close: (overlay: "none") => void;
  clearNote: (note: null) => void;
  nearMe: () => void;
  selectArea: (option: MapSearchAreaOption) => void;
}) {
  return useCallback((pick: ChooseAreaPick) => {
    completeRef.current("choose-area");
    close("none");
    clearNote(null);
    if (pick.kind === "near-me") { clearMapChosenArea(); nearMe(); return; }
    if (pick.kind === "city") {
      clearMapChosenArea();
      if (pick.cityId !== cityId) window.location.assign(cityMapShareUrl(pick.cityId));
      return;
    }
    if (pick.kind === "saved-area") {
      const { area } = pick;
      const camera = mapChosenAreaFlyTarget(area, LOCALITY_FLY_ZOOM);
      selectArea({ slug: area.slug, name: area.label, center: area.center, ...camera, coverage: null, areaNewsArea: area.slug });
      return;
    }
    const { row } = pick;
    selectArea({ ...row, kind: row.slug.startsWith("locality:") ? "locality" : "area", coverage: null, areaNewsArea: row.slug });
  }, [cityId, completeRef, close, clearNote, nearMe, selectArea]);
}
