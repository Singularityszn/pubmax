import { lazyPanel } from "@/components/map/lazyPanel";
import "@/components/offers/offers.css";

/** The Offers view carries every published offer, so Vibes opens without it. */
export default lazyPanel(
  () => import("./OfferFinder"),
  "Couldn’t load deals.",
  <p className="vibesEmpty pubOffersPending" role="status">Loading deals…</p>,
);
