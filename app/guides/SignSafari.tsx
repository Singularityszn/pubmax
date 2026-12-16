"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import GuideShare from "@/components/GuideShare";
import { Button } from "@/components/ui/button";
import { safeSessionStorage, safeStorageGet } from "@/lib/safeStorage";
import type { SignTrail } from "@/lib/signTrails.server";
import { useClientReady } from "@/lib/useClientReady";
import "./signSafari.css";

const Postcard = dynamic(() => import("./SignPostcard"), {
  loading: () => <p role="status">Drawing the postcard…</p>,
});
const key = "pubmax-sign-safari-v2";
const anywhere = ["lion", "crown", "ship"] as const;
const marks = { lion: 1, crown: 2, ship: 4, bell: 8, star: 16, moon: 32, cat: 64, prince: 128, cottage: 256 };
const allMarks = Object.values(marks).reduce((mask, mark) => mask | mark, 0);
const names = {
  lion: "Lion", crown: "Crown", ship: "Ship", bell: "Bell", star: "Star", moon: "Moon",
  cat: "Cat", prince: "Prince", cottage: "Cottage",
};
const stamps = {
  lion: "M12 1 16 3 21 3 21 8 23 12 20 17 18 21 12 23 6 21 4 17 1 12 3 8 3 3 8 3Z M5 8 8 16 12 19 16 16 19 8 12 5Z M8 9h2v2H8Z M14 9h2v2h-2Z M10 13h4l-2 3Z",
  crown: "M1 5 7 10 12 2 17 10 23 5 20 17H4Z M4 19H20V22H4Z M12 9l-2 3 2 3 2-3Z",
  ship: "M1 16H23L19 21H5Z M10 3V14H2Z M12 1 20 3 12 5Z M12 6Q19 8 21 14H12Z",
  bell: "M11 1h2v2Q19 4 19 11L22 18H2L5 11Q5 4 11 3Z M9 20H15A3 3 0 0 1 9 20",
  star: "M12 1 15 8 23 9 17 15 19 23 12 19 5 23 7 15 1 9 9 8Z",
  moon: "M16 2A10.5 10.5 0 1 0 22 16A10 10 0 0 1 16 2Z",
  cat: "M3 2 9 6Q12 5 15 6L21 2V15Q20 22 12 22T3 15Z M6 11Q10 10 10 14Q6 14 6 11 M18 11Q14 10 14 14Q18 14 18 11 M10 16H14L12 18Z",
  prince: "M12 1Q18 4 12 14Q6 4 12 1 M1 4Q8 4 9 13Q1 10 1 4 M23 4Q16 4 15 13Q23 10 23 4 M4 13 9 17 12 14 15 17 20 13 18 22H6Z",
  cottage: "M1 11 12 2 17 6V3H20V9L23 11V13H1Z M3 15H21V22H14V16H10V22H3Z M5 17V20H8V17Z M16 17V20H19V17Z",
};

function readProgress(trails: SignTrail[]) {
  const storage = safeSessionStorage();
  const [oldCity, oldMask] = safeStorageGet(storage, "pubmax-sign-safari-v1")?.split(":") ?? [];
  const cities = ["anywhere", ...trails.map((item) => item.city)];
  const masks = new Map(cities.map((city) => {
    const saved = safeStorageGet(storage, `${key}:${city}`) ?? (city === oldCity ? oldMask : null);
    return [city, saved && /^\d+$/.test(saved) && Number(saved) <= allMarks ? Number(saved) : 0];
  }));
  const last = safeStorageGet(storage, key) ?? oldCity;
  return { masks, city: last && masks.has(last) ? last : "anywhere", unavailable: false };
}

function save(name: string, value: string) {
  try {
    safeSessionStorage()?.setItem(name, value);
  } catch {
    // The ticks still work on this page when storage is blocked.
  }
}

function Walk({ trails }: { trails: SignTrail[] }) {
  const walk = useRef<HTMLDivElement>(null);
  const [{ city, masks, unavailable }, setProgress] = useState(() => readProgress(trails));
  const mask = masks.get(city) ?? 0;
  const trail = trails.find((item) => item.city === city);
  const signs = trail?.stops.map((stop) => stop.sign) ?? anywhere;
  const total = signs.filter((sign) => mask & marks[sign]).length;

  useEffect(() => {
    function openTrail() {
      const hash = window.location.hash;
      if (hash !== "#sign-safari" && !hash.startsWith("#sign-safari-")) return;
      setProgress((current) => {
        const name = hash === "#sign-safari" ? current.city : hash.slice("#sign-safari-".length);
        const available = current.masks.has(name);
        return { masks: current.masks, city: available ? name : "anywhere", unavailable: !available };
      });
      const panel = walk.current?.closest("details");
      if (panel) panel.open = true;
      document.getElementById("sign-safari")?.scrollIntoView();
    }
    openTrail();
    window.addEventListener("hashchange", openTrail);
    return () => window.removeEventListener("hashchange", openTrail);
  }, []);

  function choose(next: string) {
    setProgress({ city: next, masks, unavailable: false });
    save(key, next);
    window.history.replaceState(null, "", `#sign-safari-${next}`);
  }

  function update(found: number) {
    setProgress({ city, masks: new Map(masks).set(city, found), unavailable: false });
    save(key, city);
    save(`${key}:${city}`, String(found));
  }

  const area = trail?.area ?? "Anywhere in the UK";
  return (
    <div className="signSafari" ref={walk}>
      {unavailable && <p role="status">That trail is unavailable. Try the UK clues or pick another town.</p>}
      <p>Spot all three in daylight. No need to go in or buy a thing.</p>
      <label>Choose a trail
        <select value={city} onChange={(event) => choose(event.target.value)}>
          <option value="anywhere">Anywhere in the UK</option>
          {trails.map((item) => <option key={item.city} value={item.city}>{item.area}</option>)}
        </select>
      </label>
      <p className="guidesSectionDek">
        {trail ? "Clues come from pub names. The signs outside may differ." : "Look for words or pictures on pub signs."}
      </p>
      <ol aria-label={area}>
        {signs.map((sign, index) => {
          const stop = trail?.stops[index];
          const found = Boolean(mask & marks[sign]);
          return (
            <li key={sign} data-found={found}>
              <label>
                <span className="signSafariStamp" aria-hidden="true">
                  <svg viewBox="0 0 24 24" width="27" height="27" fill="currentColor" fillRule="evenodd"><path d={stamps[sign]} /></svg>
                </span>
                {index + 1}. {names[sign]}
                <input type="checkbox" checked={found} onChange={() => update(mask ^ marks[sign])} />
              </label>
              {stop && <Link<string> href={stop.href} prefetch={false}>{stop.name} · Map ↗</Link>}
            </li>
          );
        })}
      </ol>
      <p role="status"><strong>{total} of 3</strong> signs spotted. {total === 3 ? "Here’s your postcard." : "Find all three for a postcard."}</p>
      {total === 3 && <Postcard key={city} area={area} signs={signs} />}
      <div className="signSafariActions">
        <GuideShare key={city} label="Challenge a mate" title={`Pub Sign Safari · ${area}`}
          path={`/guides#sign-safari-${city}`}
          text={`Pub Sign Safari · ${area}. Can you spot all three? ${signs.map((sign) => names[sign]).join(", ")}.`} />
        {total > 0 && <Button type="button" variant="secondary" onClick={() => update(0)}>Clear my ticks</Button>}
      </div>
      <p className="guidesSectionDek">Your mate gets the trail. Your ticks stay in this tab.</p>
    </div>
  );
}

export default function SignSafari({ trails }: { trails: SignTrail[] }) {
  const ready = useClientReady();
  return (
    <section className="guidesSection" aria-labelledby="sign-safari">
      <h2 className="guidesSectionTitle" id="sign-safari">Pub Sign Safari</h2>
      <details>
        <summary>Find three signs and make a postcard</summary>
        {ready && <Walk trails={trails} />}
      </details>
    </section>
  );
}
