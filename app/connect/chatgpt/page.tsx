import Link from "next/link";
import Screen from "@/components/ui/screen";
import connection from "@/integrations/openai-plugin/mcp.json";
import plugin from "@/integrations/openai-plugin/plugin.json";
import { infoPageMetadata } from "@/lib/infoPageMetadata";
import { HELLO_EMAIL, HELLO_MAILTO } from "@/lib/siteContact";
import CopyConnector from "../CopyConnector";
import "../../about/about.css";
import "../connect.css";

const endpoint = connection.mcpServers.pubmaxx.url;
const listing = plugin.extensions["com.openai"].interface;
const title = "PUBMAXX for ChatGPT";
const icon = "/brand/icon-512.png";
const page = infoPageMetadata("/connect/chatgpt", title, plugin.description, [icon]);
export const metadata = { ...page, twitter: { ...page.twitter, card: "summary" as const, images: [icon] } };

export default function ChatGPTPage() {
  return (
    <main id="main" className="aboutPage">
      <Screen
        title={title}
        lede={listing.longDescription}
        answer={<><strong>ChatGPT connector URL</strong><code className="connectCode">{endpoint}</code></>}
        primary={<CopyConnector url={endpoint} assistant="ChatGPT" />}
        secondary={<a href="#support">Get help</a>}
      >
        <section className="aboutSection">
          <h2 className="aboutH2">Connect in ChatGPT</h2>
          <ol className="connectSteps">
            <li>Open <strong>Plugins</strong> and select the plus button.</li>
            <li>Choose <strong>Add custom MCP server</strong>.</li>
            <li>Enter <strong>PUBMAXX</strong> and the description “{listing.shortDescription}”.</li>
            <li>Paste the URL above and choose no authentication.</li>
            <li>Review the permissions before you select <strong>Create as a plugin</strong>.</li>
            <li>Install it and select <strong>PUBMAXX</strong> in a new chat.</li>
          </ol>
        </section>
        <section className="aboutSection">
          <h2 className="aboutH2">Try a question</h2>
          <ul className="aboutEthos">
            {listing.defaultPrompt.map(prompt => <li key={prompt}>{prompt}</li>)}
          </ul>
        </section>
        <section className="aboutSection" id="support">
          <h2 className="aboutH2">ChatGPT support</h2>
          <p className="aboutBody">
            If you can’t add a server, check your workspace permissions.
            If the connection fails, check that the URL ends in <code>{new URL(endpoint).pathname}</code>.
          </p>
          <p className="aboutBody">
            For help, email <a className="aboutLink" href={HELLO_MAILTO}>{HELLO_EMAIL}</a>.
            Leave out private details and chat transcripts.
          </p>
          <p className="aboutBody">
            Give a general area or station. You don’t need to share your exact location or sign in to PUBMAXX.
          </p>
          <Link className="aboutLink" prefetch={false} href="/privacy#ai-assistants">What ChatGPT sends us</Link>
          {" · "}
          <Link className="aboutLink" prefetch={false} href="/terms">Terms of use</Link>
        </section>
      </Screen>
    </main>
  );
}
