"use client";

import dynamic from "next/dynamic";

// A server sign-in or handle prompt can recover a session in the browser.
// Let the account gate mount the feed before requesting its code.
const SocialClientShell = dynamic(() => import("./SocialPageClient"));

export default SocialClientShell;
