// Next inlines these styles in the first document. Sharing the layout
// keeps them in place when the reader moves between inbox and chat.
import "./messages.css";
import "./messagesInboxEmpty.css";
import "@/components/messages/messageArrivalNotice.css";
import "@/components/messages/messageMates.css";
import "@/components/messages/messageNotificationSettings.css";
import "@/components/messages/messageOnline.css";
import "@/components/messages/messagePhotos.css";
import "@/components/messages/messagePlanCard.css";
import "@/components/messages/messageThreadActions.css";
import "@/components/messages/messageVenuePicker.css";
import "@/components/mobile/mobileSharedSheet.css";
import "@/components/social/pubStreetArt.css";
import "@/components/social/socialSignInGate.css";
import "@/components/ui/sampleSkeleton.css";

export default function MessagesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
