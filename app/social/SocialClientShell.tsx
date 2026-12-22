"use client";

import dynamic from "next/dynamic";

// A server sign-in or handle prompt can recover a session in the browser.
// Let the account gate mount the feed before requesting its code.
const SocialClientShell = dynamic(() => import("./SocialPageClient"));

// The page of one post needs the feed's styles. Split here, a visitor who only
// gets the sign-in prompt does not download them.
export const SharedSocialPost = dynamic(() => import("@/components/social/SharedSocialPost"));

export default SocialClientShell;
