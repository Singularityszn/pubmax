import type { Metadata } from "next";

import { gatedSocialPage } from "@/components/social/gatedSocialPage";

import MessagesView from "../MessagesView";

export const metadata: Metadata = {
  title: "Messages",
  description: "A private PUBMAXX conversation.",
  robots: { index: false, follow: false },
};

export default async function MessageThreadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<React.JSX.Element> {
  const { id } = await params;
  return gatedSocialPage(`/messages/${encodeURIComponent(id)}`, <MessagesView conversationId={id} />);
}
