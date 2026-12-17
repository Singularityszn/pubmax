"use client";

import type { ComponentProps } from "react";
import type { fairPence } from "@/lib/fairPintPricing";
import LiveMap from "@/components/map/pubmap/LiveMap";
import { FairPintHost } from "./FairPintHost";
import { PriceEditorHandoff } from "@/components/map/inspector/PriceEditorHandoff";

export default function FairPintMap({ priceReader, ...props }: ComponentProps<typeof LiveMap> & { priceReader: typeof fairPence }) {
  return <FairPintHost priceReader={priceReader} cityId={props.cityId ?? "london"}><PriceEditorHandoff><LiveMap {...props} /></PriceEditorHandoff></FairPintHost>;
}
