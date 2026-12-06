import "server-only";

import type { ReactNode } from "react";

import SocialAccountGate from "@/components/social/SocialAccountGate";
import { sendsSocialPage } from "@/lib/socialAccountState";
import { readSocialAccountState } from "@/lib/socialAccountState.server";

/** The account answer is read on the server, so the first response is already the right one. */
export async function gatedSocialPage(returnTo: string, page: ReactNode): Promise<React.JSX.Element> {
  const server = await readSocialAccountState();
  return (
    <SocialAccountGate returnTo={returnTo} server={server}>
      {sendsSocialPage(server) ? page : undefined}
    </SocialAccountGate>
  );
}
