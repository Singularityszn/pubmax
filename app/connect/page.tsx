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
export const metadata = infoPageMetadata("/connect", "Connect Claude or ChatGPT", "Set up PUBMAXX in ChatGPT or Claude. Each assistant has its own connector.");

export default function ConnectPage() {
  return (
    <main id="main" className="aboutPage">
      <SiteNav />
      <Screen
        title={title}
        lede="Use ChatGPT to compare refreshments and explore London buildings. Claude has a separate connector."
        primary={<Link href="/connect/chatgpt" prefetch={false}>Set up ChatGPT</Link>}
        secondary={<a href="#claude">Set up Claude</a>}
      >
        <section className="aboutSection" id="claude">
          <h2 className="aboutH2">Claude on the web or desktop</h2>
          <p className="aboutBody">
            <a className="aboutLink" href={claudeListing} rel="noreferrer">Add PUBMAXX from Claude&rsquo;s directory</a>
          </p>
          <p className="aboutBody">To connect manually, copy this URL for Claude.</p>
          <p className="aboutBody"><code className="connectCode">{endpoint}</code></p>
          <p className="aboutBody"><CopyConnector url={endpoint} assistant="Claude" /></p>
          <ol className="connectSteps">
            <li>Open <strong>Customise</strong>, then <strong>Connectors</strong>.</li>
            <li>Choose <strong>Add</strong>, then <strong>Custom</strong> and <strong>Web</strong>.</li>
            <li>Name it PUBMAXX and paste the connector URL.</li>
            <li>Choose <strong>No sign in</strong> and add the connector.</li>
          </ol>
        </section>
        <section className="aboutSection">
          <h2 className="aboutH2">Claude Code</h2>
          <p className="aboutBody">Run this command in your project.</p>
          <code className="connectCode">claude mcp add --transport http pubmaxx {endpoint}</code>
        </section>
        <p className="aboutBody">
          In Claude, choose PUBMAXX in a new chat and name a place or station. You don&rsquo;t need a PUBMAXX account.
        </p>
        <Link className="aboutLink" href="/privacy#ai-assistants" prefetch={false}>What your assistant sends us</Link>
        {" · "}
        <Link className="aboutLink" href="/map" prefetch={false}>Open the map</Link>
      </Screen>
    </main>
  );
}
