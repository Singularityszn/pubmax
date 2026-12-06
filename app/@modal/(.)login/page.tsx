import { Suspense } from "react";

import SignInSheet from "@/components/auth/SignInSheet";

// A link to /login inside the app opens sign-in as a sheet over the current
// screen. A fresh load of /login renders app/login/page.tsx, the full page.
export default function SignInSheetRoute() {
  return (
    <Suspense fallback={null}>
      <SignInSheet />
    </Suspense>
  );
}
