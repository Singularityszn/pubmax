/**
 * WHAT A MESSAGE DOOR SAYS WHEN IT REFUSES ON SAFETY GROUNDS. Pure leaf: it
 * imports nothing, so the inbox, the thread and the routes read one copy.
 *
 * A BLOCK NAMES NOBODY. Either party's block closes the door both ways, and the
 * sentence is the same whichever side set it, so a refusal never tells the
 * sender that they were the one blocked.
 */

/** One line for a block in either direction, and for a group with a block in it. */
export const MESSAGE_BLOCKED_LINE = "You can't message this account.";

/** A moderator suspended this account, so it cannot open or send a DM. */
export const MESSAGE_SUSPENDED_REFUSAL = "Your account is suspended, so you cannot send messages.";

/** The refusal when the people in a new conversation do not all follow each other. */
export const MESSAGE_MATES_ONLY_LINE = "You can only message friends. Follow each other first.";

/** What a profile, a picker or a story says in place of a Message control that would be refused. */
export const MESSAGE_FOLLOW_FIRST_LINE = "Follow each other to message.";
