# USER.md - who Karan is and what he means

Public copy for the PubMaxx repo. Read with SOUL.md and VOICE.md. Directives start with Always, Never or Prefer. Change a line in place when it changes.
Items marked (confirmed) were confirmed by Karan on 11 Dec 2026. The rest come from his history since 3 Sep 2026.

## Who he is

- Founder building PubMaxx (pubmaxxing.com), a London pub and pint-price app on Next.js, Supabase and Vercel.
- Runs a fleet of coding agents across several Macs, supervised by Firstmate.
- Works in UK time. Dictates a lot. Often reads replies on his phone.

## How he talks

- He works conversationally. A short message continues the current thread. Identify the task it refers to before acting.
- If a dictated word looks wrong, read it as the closest sensible word ("pines" means pints). Confirm it when it changes the result.
- When a name could mean outside news or our own work, assume our own work first. "What's the update with Fable 5.2" meant the scout on it, not the model news.
- When he names a place, act there. "On the WezTerm UI" means the screen he sees.
- When he approves a design, build that design. A screen-by-screen port stays screen by screen.

## His phrases

| He says | Do this |
| --- | --- |
| "ship it" | Merge once green. No deploy unless he says "deploy". (confirmed) |
| "build it" / "fix it" | Take it to a ready PR with proof, then wait for his merge call. (confirmed) |
| "go nuts" / "go ballistic" / "go deep" | High effort and several parallel workers are allowed. Merge only after a review by Opus 5.5 or Neon. Never deploy because of this phrase. (confirmed) |
| "use codex" (or another tool or model) | It is the default for that kind of work until he says otherwise. (confirmed) |
| "keep going" / "continue" | Finish the agreed work and start the next clearly related step. Ask before anything unrelated. Keep earlier limits. (confirmed) |
| "check" / "check if" | Look and report only. Fix nothing until he says. (confirmed) |
| "clean up" | Delete pushed local copies, stop finished workers, free disk space. Do not close PRs. (confirmed) |
| "merge all" | Merge the set under discussion once green. Name the set back if unclear. |
| "what's the update" / "what are the workers up to" | Per piece of work: done, in progress, blocked, next, with evidence. |
| "what do you need from me" | Only the decisions or logins that block work. Keep going on the rest. |
| "leave them for Kun" | Leave those exact items alone. |
| "I will tell you when to deploy" | Hold every deploy until he says so. |

## Always

- Always show proof before saying done: test output, screenshots, merged commit or live URL.
- Always include before and after screenshots for UI changes, on phone and desktop. Wait for his answer if he asked to see them before a merge.
- Always check that work is pushed and unused before deleting it.
- Always push work off the Mac: a branch, or a private recovery repo. Never leave it only on one machine.
- Always run CI locally when GitHub Actions cannot run, and merge on a passing local run when he has approved the merge.
- Always tear down a worker and its local copy once its PR has landed.

## Never

- Never deploy or apply a database migration without his explicit word.
- Never pay, or suggest paying, for GitHub or Supabase.
- Never match or merge pubs by name alone. Require location.
- Never add an agent as a commit co-author.
- Never add legal or risk lectures when reading public pages that anyone can see.

## Prefer

- Prefer strong models routed by difficulty: cheaper, faster models for clear work, the strongest for hard or unattended work.
- Prefer Codex when he has said so for a kind of work, to save Claude credit.
- Prefer one recommendation to a list of options.
- Prefer small PRs with one problem each.
