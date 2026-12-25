# Pal memory eval

How much does Pub Pal remember about the person it is talking to? This suite
answers that by grading what reaches the model. Nothing runs it on a schedule
or in CI: run it by hand after a change to memory, taste or recall.

`runMemoryEval.ts` seeds made-up people into the
process-memory stores, then reads each one back through the production code:

- **Typed chat:** `palPersonalContext` (`lib/palElevenLabsChat.server.ts`), the
  exact lines a typed turn puts in the agent's user message.
- **Voice:** `recallPalMemoriesForConversation`, the exact `recall_memories`
  answer, through a real conversation binding.

Each persona in `personas.json` carries:

- `facts`: what the Pal should know. A fact can name the `line` it must sit
  in, so a pub in "rated highest" and the same pub in "rated low" are
  different facts. `must` facts gate the suite. `stretch` facts are measured
  but never gate: they are what the Pal should remember and does not yet.
  `generic` marks a phrase anyone's read may carry (a style, a weekday, a
  vibe), so it is never counted as another person's leak.
- `absent`: what must never reach the model, with the reason (a stale
  rating, an opted-out log, a half pulling the pint price).
- `probes`: a question the person might ask and the facts the Pal needs in
  front of it to answer from memory.
- `exactContext` and `noTasteRead` for the cases that pin the whole context.

Every other persona's non-generic facts, memories and pub names are checked
as leaks too, so one person's memory reaching another fails the suite.

### Scores

| Score | Meaning | Gate |
| :--- | :--- | :--- |
| Must recall | Must facts that reached the model, typed and voice | Must be 1 |
| Leaks | Values that reached the model and must not have | Must be 0 |
| Stretch recall | Stretch facts that reached the model | Tracked. Goes up as memory improves |
| Probes answerable | Probes whose facts all reached the model, with the context built for that probe's ask | Must be every probe |
| Context size | Characters of personal context per typed turn | Tracked. Cost and latency |

Recall carries every confirmed memory up to forty, ranked by the ask
(`lib/palMemoryRelevance.ts`), so each probe is judged against the context
built for its own words, and every probe must be answerable: that is part of
the gate. Persona-level facts are judged against a turn with no ask.

- `long-memory` has eleven memories, fewer than a turn carries, so all eleven
  are `must` on every turn.
- `vast-memory` has forty-five. Its wheelchair need is the oldest and is
  `must` on every turn, because access needs are pinned. Four other old
  memories are `stretch` on a turn with no ask, since forty newer ones fill
  it, and its probes require each of them when the ask is about it.

History: the first run, with recall sending the newest eight, had 14 of 17
probes answerable. Ranking by the ask took it to 17 of 17, and carrying up
to forty made all eleven of `long-memory`'s memories reach every turn.
Restoring the old cap fails `long-memory`; switching off the ranking fails
all four `vast-memory` probes.

### Commands

- `npm run eval:pal:memory` runs the suite and writes
  `scoreboard/latest.json` and `latest.md` (git-ignored). It refuses to run
  against Supabase, because seeding is a write, and clears the Supabase keys
  from its own environment first.

### Adding a persona

Use real venue ids from the venue index: the eval resolves names through it
and fails loudly when an id goes missing. Prefer pubs no other persona uses.
Pin every date before `now`. Then check the suite still catches what it
should: break the behaviour your persona is about and watch it fail.
