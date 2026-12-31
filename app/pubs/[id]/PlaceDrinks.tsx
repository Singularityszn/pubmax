"use client";

import { lazyPanel } from "@/components/map/lazyPanel";

// Pubs share this route, and only cafés and clubs show this menu.
const PlaceDrinks = lazyPanel(
  () => import("@/components/map/RestaurantDrinks"),
  "Couldn’t load the drinks menu.",
  <p role="status">Loading drinks…</p>,
);

export default PlaceDrinks;
