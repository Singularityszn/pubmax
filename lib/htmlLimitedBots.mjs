import { HTML_LIMITED_BOT_UA_RE } from "next/dist/shared/lib/router/utils/html-bots.js";

/**
 * The robots that get the finished page, with the metadata in the head. Next
 * replaces its own list when `htmlLimitedBots` is set, so this keeps it.
 */
export const HTML_LIMITED_BOTS = new RegExp(
  `${HTML_LIMITED_BOT_UA_RE.source}|Googlebot|OAI-SearchBot|ChatGPT-User|Claude-(?:SearchBot|User)|Perplexity(?:Bot|-User)`,
  "i",
);
