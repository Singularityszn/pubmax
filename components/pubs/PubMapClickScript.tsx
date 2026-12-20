import { headers } from "next/headers";
import { serializeInlineScriptJson } from "@/lib/inlineScriptJson";
import { installPubLinkAnalytics, pubLinkConfig } from "@/lib/pubLinkAnalytics";

export default async function PubMapClickScript() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const script = `(${installPubLinkAnalytics.toString()})(${serializeInlineScriptJson(pubLinkConfig)})`;
  return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: script }} />;
}
