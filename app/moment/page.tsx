import type { Metadata } from "next";
import { Suspense } from "react";

import MomentCapture from "@/components/moment/MomentCapture";
import "@/components/moment/moment.css";

export const metadata: Metadata = {
  title: "Save a photo",
  alternates: { canonical: "/moment" },
  robots: { index: false, follow: true },
  description: "Save a photo from your night. Only you can see it until you share it.",
};

export default function MomentPage(): React.JSX.Element {
  return (
    <Suspense
      fallback={
        <main id="main" className="momentPage" aria-busy="true" aria-label="Loading">
          <div className="screen momentMain">
            <div className="momentSkeleton" aria-hidden="true">
              <span className="momentSkeletonEyebrow" />
              <span className="momentSkeletonTitle" />
              <span className="momentSkeletonCanvas" />
              <span className="momentSkeletonRow" />
            </div>
          </div>
        </main>
      }
    >
      <MomentCapture />
    </Suspense>
  );
}
