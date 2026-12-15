"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { safeSessionStorage, safeStorageGet, safeStorageRemove } from "@/lib/safeStorage";
import type { SignTrail } from "@/lib/signTrails.server";
import { useClientReady } from "@/lib/useClientReady";
import "./signSafari.css";

const Postcard = dynamic(() => import("./SignPostcard"), {
  loading: () => <p role="status">Drawing the postcard…</p>,
});
const key = "pubmax-sign-safari-v1";
const marks = { lion: 1, crown: 2, ship: 4 };
const names = { lion: "Lion", crown: "Crown", ship: "Ship" };
const anywhere = ["lion", "crown", "ship"] as const;

function readProgress(trails: SignTrail[]) {
  const [city, value] = safeStorageGet(safeSessionStorage(), key)?.split(":") ?? [];
  const trail = trails.find((item) => item.city === city);
  const count = (trail || city === "anywhere") && value && /^[0-7]$/.test(value) ? Number(value) : 0;
  return { city: trail?.city ?? "anywhere", mask: count };
}

function Walk({ trails }: { trails: SignTrail[] }) {
  const [{ city, mask }, setProgress] = useState(() => readProgress(trails));
  const trail = trails.find((item) => item.city === city);
  const signs = trail?.stops.map((stop) => stop.sign) ?? anywhere;
  const total = signs.filter((sign) => mask & marks[sign]).length;

  function update(next: string, found: number) {
    setProgress({ city: next, mask: found });
    try {
      if (!found && next === "anywhere") safeStorageRemove(safeSessionStorage(), key);
      else safeSessionStorage()?.setItem(key, `${next}:${found}`);
    } catch {
      // A blocked store still allows the walk on this page.
    }
  }

  return (
    <div className="signSafari">
      <p>Spot a lion, a crown and a ship on a daylight walk. No need to go inside or buy anything.</p>
      <label>Choose a trail
        <select value={city} onChange={(event) => update(event.target.value, 0)}>
          <option value="anywhere">Anywhere in the UK</option>
          {trails.map((item) => <option key={item.city} value={item.city}>{item.area}</option>)}
        </select>
      </label>
      <p className="guidesSectionDek">
        {trail ? "The clues use pub names. The signs outside may differ. " : "Look for names or pictures on pub signs. "}
        Changing trail clears your ticks.
      </p>
      <ul>
        {signs.map((sign) => {
          const stop = trail?.stops.find((item) => item.sign === sign);
          return (
            <li key={sign}>
              <label>
                <input type="checkbox" checked={Boolean(mask & marks[sign])} onChange={() => update(city, mask ^ marks[sign])} />
                {names[sign]}
              </label>
              {stop && <Link<string> href={stop.href} prefetch={false}>{stop.name}</Link>}
            </li>
          );
        })}
      </ul>
      <p role="status">{total} of 3 signs spotted. {total === 3 ? "Here’s your postcard." : "Find all three for a postcard."}</p>
      {total === 3 && <Postcard />}
      {total > 0 && <Button type="button" variant="secondary" onClick={() => update(city, 0)}>Clear my ticks</Button>}
    </div>
  );
}

export default function SignSafari({ trails }: { trails: SignTrail[] }) {
  const ready = useClientReady();
  return (
    <section className="guidesSection" aria-labelledby="sign-safari">
      <h2 className="guidesSectionTitle" id="sign-safari">The Great British Pub Sign Safari</h2>
      <details>
        <summary>Find three signs and make a postcard</summary>
        {ready && <Walk trails={trails} />}
      </details>
    </section>
  );
}
