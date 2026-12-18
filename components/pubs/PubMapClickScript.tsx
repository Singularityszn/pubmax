import { headers } from "next/headers";
import { serializeInlineScriptJson } from "@/lib/inlineScriptJson";
import { installPubMapClickAnalytics, pubMapClickConfig } from "@/lib/pubMapClickAnalytics";

export default async function PubMapClickScript() {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  const script = `(${installPubMapClickAnalytics.toString()})(${serializeInlineScriptJson(pubMapClickConfig)})`;
  return <script nonce={nonce} dangerouslySetInnerHTML={{ __html: script }} />;
}
