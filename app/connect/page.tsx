import CopyConnector from "./CopyConnector";
import Link from "next/link";
import SiteNav from "@/components/nav/SiteNav";
import Screen from "@/components/ui/screen";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import "../about/about.css";
import "./connect.css";

const title = "Use PUBMAXX in Claude and ChatGPT";
const endpoint = "https://pubmaxxing.com/api/mcp";
const claudeListing = "https://claude.ai/directory/pubmaxx";
export const metadata = infoPageMetadata("/connect", title, "Compare UK drink prices and plan a crawl from your chat.");

export default function ConnectPage() {
  return (
    <main id="main" className="aboutPage">
      <SiteNav />
      <Screen
        title={title}
        kicker="Connect"
        lede="Ask “Where’s the cheapest Guinness near London Bridge?” or “Plan a £40 crawl in Camden.”"
        answer={<><strong>Connector URL</strong><code className="connectCode">{endpoint}</code></>}
        primary={<CopyConnector url={endpoint} />}
        secondary={<Link href="/privacy#ai-assistants" prefetch={false}>What your assistant sends us</Link>}
      >
        <section className="aboutSection">
          <h2 className="aboutH2">Claude on the web or desktop</h2>
          <p className="aboutBody">
            <a className="aboutLink" href={claudeListing} rel="noreferrer">Add PUBMAXX from Claude&rsquo;s directory</a>
          </p>
          <p className="aboutBody">Or add it by hand:</p>
          <ol className="connectSteps">
            <li>Open <strong>Customise</strong>, then <strong>Connectors</strong>.</li>
            <li>Choose <strong>Add</strong>, then <strong>Custom</strong> and <strong>Web</strong>.</li>
            <li>Name it PUBMAXX and paste the connector URL.</li>
            <li>Choose <strong>No sign in</strong> and add the connector.</li>
          </ol>
        </section>
        <section className="aboutSection">
          <h2 className="aboutH2">ChatGPT</h2>
          <ol className="connectSteps">
            <li>Open <strong>Plugins</strong> and choose <strong>Add custom MCP server</strong> under the plus button.</li>
            <li>Enter PUBMAXX, a short description and the connector URL.</li>
            <li>Choose no authentication and review the permissions.</li>
            <li>Choose <strong>Create as a plugin</strong> and install it.</li>
          </ol>
          <p className="aboutBody">If that option is missing, your workspace may restrict custom connections.</p>
        </section>
        <section className="aboutSection">
          <h2 className="aboutH2">Claude Code</h2>
          <p className="aboutBody">Run this command in your project.</p>
          <code className="connectCode">claude mcp add --transport http pubmaxx {endpoint}</code>
        </section>
        <p className="aboutBody">
          Select PUBMAXX in a new chat. Give a place or station for nearby prices. You don&rsquo;t need a PUBMAXX account.
        </p>
        <Link className="aboutLink" href="/map" prefetch={false}>Open the pub map</Link>
      </Screen>
    </main>
  );
}
