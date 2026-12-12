import type { AccountActivityMetrics } from "@/lib/accountActivity.server";

function split(values: Record<string, number>): string {
  return Object.entries(values).map(([name, count]) => `${name}: ${count}`).join(", ") || "None yet";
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
        <p>Shells, up to 30 days: {metrics.started ? split(metrics.shells) : "Not counted yet"}</p>
        <p>Browsers, up to 30 days: {metrics.started ? split(metrics.browsers) : "Not counted yet"}</p>
      </div>
    </> : <p className="admin-empty">Not counted yet</p>}
  </section>;
}
