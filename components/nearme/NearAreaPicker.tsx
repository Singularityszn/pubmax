"use client";

import { startTransition } from "react";
import { usePathname, useRouter } from "next/navigation";

import { samePathWithQuery } from "@/lib/appLink";
import type { NearArea } from "@/lib/nearAreas.server";
import { CENTRAL_PATCH, NIGHT_PATCHES } from "@/lib/nightPatches";

export default function NearAreaPicker({ areas, value, onChoose }: { areas: NearArea[]; value: string; onChoose: () => void }) {
  const router = useRouter();
  const pathname = usePathname();
  return (
    <label className="nmnAreaPicker">
      <span>Town or area</span>
      <select className="uiChip" value={value} onChange={(event) => {
        if (!pathname) return;
        const params = new URLSearchParams(window.location.search);
        params.delete("locate");
        params.set("mode", "pint");
        params.set("patch", event.target.value);
        // One transition, so the page does not answer for the old address in between.
        startTransition(() => {
          onChoose();
          router.push<string>(samePathWithQuery(pathname, params.toString()), { scroll: false });
        });
      }}>
        <option disabled value="">Choose an area</option>
        <optgroup label="London">
          {[CENTRAL_PATCH, ...NIGHT_PATCHES].map(({ id, label }) =>
            <option key={id} value={id}>{label}</option>)}
        </optgroup>
        <optgroup label="Other towns and cities">
          {areas.map(({ slug, label }) => <option key={slug} value={slug}>{label}</option>)}
        </optgroup>
      </select>
    </label>
  );
}
