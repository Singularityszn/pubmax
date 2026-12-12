import type { AccountActivityMetrics } from "@/lib/accountActivity.server";

function split(values: Record<string, number>): string {
  const labels: Record<string, string> = { phone: "Phone", tablet: "Tablet", desktop: "Desktop", unknown: "Unknown", web: "Web", ios: "iOS", android: "Android", safari: "Safari", chrome: "Chrome", firefox: "Firefox", edge: "Edge", other: "Other" };
  return Object.entries(values).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => `${labels[name] ?? name}: ${count}`).join(", ") || "None yet";
}

export default function AccountActivitySection({ metrics }: { metrics?: AccountActivityMetrics | null }) {
  return <section className="admin-activity" aria-labelledby="account-activity-heading">
    <h2 id="account-activity-heading" className="admin-section">Account activity</h2>
    {metrics ? <>
      <p className="admin-sub">UTC days. Counts start on {metrics.started ?? "the first recorded day"}. Test and system accounts are included.</p>
      <div className="admin-card">
        <p>Active today: {metrics.daily ?? "Not counted yet"}</p>
        <p>Active in 7 days: {metrics.weekly ?? "Not counted yet"}</p>
        <p>Active in 30 days: {metrics.monthly ?? "Not counted yet"}</p>
        <p>Returned on two days in 7: {metrics.returning ?? "Not counted yet"}</p>
        <p>Accounts created today: {metrics.new_accounts}</p>
        <p>Accounts that signed in today: {metrics.signed_in_accounts}</p>
        <p>Device types, up to 30 days: {metrics.started ? split(metrics.device_types) : "Not counted yet"}</p>
        <p>App or web, up to 30 days: {metrics.started ? split(metrics.shells) : "Not counted yet"}</p>
        <p>iPads can appear as desktop because iPad Safari can identify itself as a Mac.</p>
        <p>Browsers, up to 30 days: {metrics.started ? split(metrics.browsers) : "Not counted yet"}</p>
      </div>
    </> : <p className="admin-empty">Not counted yet</p>}
  </section>;
}
