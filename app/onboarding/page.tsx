import type { Metadata } from "next";

import FirstRunOnboardingGate from "@/components/onboarding/FirstRunOnboardingGate";
import { londonCollageSrcSet } from "@/lib/landingLondonCollage";
import { WELCOME_PHOTOS, WELCOME_PHOTO_SIZES } from "@/lib/onboardingWelcome";
import { loadWelcomePub } from "@/lib/onboardingWelcomePub.server";

import "../pal/pal.css";
import "./onboarding.css";
import "./onboardingDesktop.css";
import "./onboardingPhone.css";
import "./onboardingWelcome.css";

export const metadata: Metadata = {
  title: "Set up",
  description: "Choose a London area or use your location to see pubs and pint prices.",
  robots: { index: false, follow: false },
};

export default async function OnboardingPage() {
  const pub = await loadWelcomePub();
  const photo = WELCOME_PHOTOS[0];
  return (
    <>
      {photo ? (
        <link
          rel="preload"
          as="image"
          type="image/avif"
          imageSrcSet={londonCollageSrcSet(photo, "avif")}
          imageSizes={WELCOME_PHOTO_SIZES}
          fetchPriority="high"
        />
      ) : null}
      <FirstRunOnboardingGate pub={pub} />
    </>
  );
}
