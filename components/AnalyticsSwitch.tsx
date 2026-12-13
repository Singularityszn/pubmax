"use client";

import { useSyncExternalStore } from "react";
import { analyticsCollectionAllowed, setAnalyticsConsent, subscribeAnalyticsConsent } from "@/lib/analytics";
import { Button } from "@/components/ui/button";

const serverSnapshot = () => false;

export default function AnalyticsSwitch() {
  const enabled = useSyncExternalStore(subscribeAnalyticsConsent, analyticsCollectionAllowed, serverSnapshot);
  return (
    <div id="analytics-settings">
      <h3>Optional usage analytics</h3>
      <p>Grouped counts help us see which parts of the app work. They use no analytics cookies and never link to your account.</p>
      <p role="status">Usage analytics {enabled ? "on" : "off"}. Your browser&rsquo;s Do Not Track setting always turns them off.</p>
      <Button variant="secondary" type="button" role="switch" aria-checked={enabled}
        aria-label="Usage analytics" onClick={() => setAnalyticsConsent(!enabled)}>
        {enabled ? "Turn analytics off" : "Turn analytics on"}
      </Button>
    </div>
  );
}
