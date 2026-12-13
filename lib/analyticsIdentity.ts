export const ANONYMOUS_ANALYTICS_STORAGE_KEY = "pubmaxx:analytics-id:v1";
export const ANALYTICS_CONSENT_STORAGE_KEY = "pubmaxx:analytics-consent:v1";

export type AnalyticsConsentDecision = "granted" | "denied";

export const COOKIELESS_ANALYTICS_ID = "$posthog_cookieless";

export function isAnonymousAnalyticsId(value: unknown): value is string {
  return value === COOKIELESS_ANALYTICS_ID;
}

export function isAnalyticsConsentDecision(value: unknown): value is AnalyticsConsentDecision {
  return value === "granted" || value === "denied";
}
