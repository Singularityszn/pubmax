import MessageAuthWarmup from "@/components/messages/MessageAuthWarmup";
import MessagePhotoRecoveryNotice from "@/components/messages/MessagePhotoRecoveryNotice";
import SiteNav from "@/components/nav/SiteNav";

import MessagesInboxClient, { MessageThread, MessagesThreadEmptyCopy } from "./MessagesInboxClient";

export default function MessagesView({ conversationId }: { conversationId?: string }) {
  const thread = conversationId !== undefined;
  return (
    <div className="lp messagesPage">
      <MessageAuthWarmup />
      <SiteNav />
      <main id="main" className={`container messagesMain ${thread ? "messagesMainThread" : "messagesMainInbox"}`}>
        <div className="messagesSplit">
          <aside className="messagesInboxPane" aria-label="Inbox">
            {thread ? null : <MessagePhotoRecoveryNotice />}
            <MessagesInboxClient activeConversationId={conversationId} />
          </aside>
          <section
            className={thread ? "messagesThreadPane" : "messagesThreadPane messagesThreadEmpty"}
            aria-label="Conversation"
          >
            {thread ? <MessageThread conversationId={conversationId} /> : <MessagesThreadEmptyCopy />}
          </section>
        </div>
      </main>
    </div>
  );
}
