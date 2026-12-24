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
  title: "Set up your first night",
  description: "Choose a London area or use your location, and see a real pub and its pint price before the map opens.",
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
