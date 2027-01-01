export function thread(body: string, conversationId = "conversation-a"): Response {
  return Response.json({
    hasOlderMessages: false,
    messages: [
      {
        id: `message-${body}`,
        conversationId,
        senderHandle: "bridget",
        body,
        createdAt: "2026-10-04T12:00:00.000Z",
        visibilitySequence: "1",
        read: true,
        flagged: false,
      },
    ],
  });
}

export async function threadBallot() {
  const message = (await thread("").json()).messages[0];
  const ballot = (first: number, mine: number) => ({
    question: "Where?", totalVotes: 2, viewerOptionIndex: mine,
    options: ["Ship", "Crown"].map((label, index) => ({ label, index, votes: index ? 2 - first : first })),
  });
  const history = (first: number, mine = 0) =>
    Response.json({ messages: [{ ...message, attachment: { kind: "poll", poll: ballot(first, mine) } }] });
  return { history, ballot };
}

export function outage(): Response {
  return Response.json(
    { error: "Messages aren't working right now. Try again.", code: "UNAVAILABLE", retryable: true },
    { status: 503 },
  );
}

export function removableThread(): Response {
  return Response.json({
    hasOlderMessages: false,
    messages: [{ id: "own-message", conversationId: "conversation-a", senderHandle: "alice", body: "Take this back", createdAt: "2026-10-04T12:00:00Z", visibilitySequence: "1", read: true, flagged: false }],
    conversation: { kind: "group", members: ["alice", "bridget", "charlie"], title: "Friday" },
  });
}

