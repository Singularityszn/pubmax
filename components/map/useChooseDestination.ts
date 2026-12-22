"use client";

import { useCallback, type RefObject } from "react";
import type { ChooseAreaPick } from "./ChooseAreaSheet";
import { getCity, type CityId } from "@/lib/cities";
import type { LeaveMap } from "@/components/map/pubmap/useReplaceRouteQuestion";
import { cityMapShareUrl } from "@/lib/cityMapHref";
import { clearMapChosenArea, mapChosenAreaFlyTarget } from "@/lib/mapChosenArea";
import { LOCALITY_FLY_ZOOM } from "@/lib/mapSearchCamera";
import type { MapSearchAreaOption } from "@/lib/mapSearchSuggest";

export function useChooseDestination({ cityId, completeRef, close, clearNote, nearMe, selectArea, leaveMap }: {
  cityId: CityId;
  completeRef: RefObject<(surface: "choose-area") => void>;
  close: (overlay: "none") => void;
  clearNote: (note: null) => void;
  nearMe: () => void;
  selectArea: (option: MapSearchAreaOption) => void;
  leaveMap: LeaveMap;
}) {
  return useCallback((pick: ChooseAreaPick) => {
    const done = () => {
      completeRef.current("choose-area");
      close("none");
      clearNote(null);
    };
    if (pick.kind === "city" && pick.cityId !== cityId) {
      // The sheet stays open under the question.
      leaveMap(getCity(pick.cityId).displayName, () => {
        done();
        clearMapChosenArea();
        window.location.assign(cityMapShareUrl(pick.cityId));
      });
      return;
    }
    done();
    if (pick.kind === "near-me") { clearMapChosenArea(); nearMe(); return; }
    if (pick.kind === "city") { clearMapChosenArea(); return; }
    if (pick.kind === "saved-area") {
      const { area } = pick;
      const camera = mapChosenAreaFlyTarget(area, LOCALITY_FLY_ZOOM);
      selectArea({ slug: area.slug, name: area.label, center: area.center, ...camera, coverage: null, areaNewsArea: area.slug });
      return;
    }
    const { row } = pick;
    selectArea({ ...row, kind: row.slug.startsWith("locality:") ? "locality" : "area", coverage: null, areaNewsArea: row.slug });
  }, [cityId, completeRef, close, clearNote, nearMe, selectArea, leaveMap]);
}
