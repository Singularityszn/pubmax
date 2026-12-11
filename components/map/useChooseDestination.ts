"use client";

import { useCallback, type RefObject } from "react";
import type { ChooseAreaPick } from "./ChooseAreaSheet";
import type { CityId } from "@/lib/cities";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { clearMapChosenArea } from "@/lib/mapChosenArea";
import type { MapSearchAreaOption } from "@/lib/mapSearchSuggest";

export function useChooseDestination({ cityId, completeRef, close, clearNote, restoredRef, nearMe, selectArea }: {
  cityId: CityId;
  completeRef: RefObject<(surface: "choose-area") => void>;
  close: (overlay: "none") => void;
  clearNote: (note: null) => void;
  restoredRef: RefObject<boolean>;
  nearMe: () => void;
  selectArea: (option: MapSearchAreaOption) => void;
}) {
  return useCallback((pick: ChooseAreaPick) => {
    completeRef.current("choose-area");
    close("none");
    clearNote(null);
    restoredRef.current = true;
    if (pick.kind === "near-me") { clearMapChosenArea(); nearMe(); return; }
    if (pick.kind === "city") {
      clearMapChosenArea();
      if (pick.cityId !== cityId) window.location.assign(cityMapShareUrl(pick.cityId));
      return;
    }
    const { row } = pick;
    selectArea({ ...row, kind: row.slug.startsWith("locality:") ? "locality" : "area", coverage: null, areaNewsArea: row.slug });
  }, [cityId, completeRef, close, clearNote, restoredRef, nearMe, selectArea]);
}
