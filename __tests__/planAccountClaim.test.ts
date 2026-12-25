import { describe, expect, it } from "vitest";

import {
  planAccountClaimOutcome,
  transitionPlanAccountClaim,
  type PlanAccountClaimEvent,
  type PlanAccountClaimState,
} from "@/lib/planAccountClaim";

type Sending = Extract<PlanAccountClaimState, { phase: "sending" }>;
type Waiting = Extract<PlanAccountClaimState, { phase: "waiting" }>;
const sending = (attempt: Sending["attempt"], lifetime = 0): PlanAccountClaimState => ({ phase: "sending", lifetime, attempt });
const waiting = (attempt: Waiting["attempt"], lifetime = 0): PlanAccountClaimState =>
  ({ phase: "waiting", lifetime, attempt });
const exhausted = (lifetime = 0): PlanAccountClaimState => ({ phase: "exhausted", lifetime });
const claimed: PlanAccountClaimState = { phase: "claimed" };
const refused: PlanAccountClaimState = { phase: "refused" };
const stopped: PlanAccountClaimState = { phase: "stopped" };

const answered = (outcome: "claimed" | "refused" | "transient", attempt: Sending["attempt"] = 0, lifetime = 0): PlanAccountClaimEvent =>
  ({ type: "answered", lifetime, attempt, outcome });
const waited = (attempt: Waiting["attempt"], lifetime = 0): PlanAccountClaimEvent => ({ type: "waited", lifetime, attempt });
const interrupted = (sameAccount: boolean, lifetime = 0): PlanAccountClaimEvent =>
  ({ type: "interrupted", lifetime, sameAccount });
const resumed: PlanAccountClaimEvent = { type: "resumed" };
const disposed: PlanAccountClaimEvent = { type: "disposed" };

describe("the Plan account claim lifecycle", () => {
  it.each([
    ["a claim ends claimed", sending(0), answered("claimed"), claimed],
    ["a definite refusal ends refused", sending(2), answered("refused", 2), refused],
    ["a first transient answer schedules the first retry", sending(0), answered("transient"), waiting(1)],
    ["a second transient answer schedules the final retry", sending(1), answered("transient", 1), waiting(2)],
    ["a third transient answer waits for the app", sending(2), answered("transient", 2), exhausted()],
    ["a finished wait sends its attempt", waiting(1), waited(1), sending(1)],
    ["a same-account interruption while sending starts again", sending(2), interrupted(true), sending(0, 1)],
    ["a same-account interruption while waiting starts again", waiting(1), interrupted(true), sending(0, 1)],
    ["a same-account interruption after exhaustion keeps waiting", exhausted(), interrupted(true), exhausted(1)],
    ["a departed account stops a send", sending(0), interrupted(false), stopped],
    ["a departed account stops a wait", waiting(2), interrupted(false), stopped],
    ["a departed account stops an exhausted claim", exhausted(3), interrupted(false, 3), stopped],
    ["the app's return starts a fresh lifetime after exhaustion", exhausted(2), resumed, sending(0, 3)],
    ["disposal stops a send", sending(1), disposed, stopped],
    ["disposal stops a wait", waiting(1), disposed, stopped],
    ["disposal stops an exhausted claim", exhausted(), disposed, stopped],
  ])("%s", (_name, state, event, next) => {
    expect(transitionPlanAccountClaim(state, event)).toEqual(next);
  });

  it.each([
    [{ ok: true, status: 200 }, "claimed"],
    [{ ok: true, status: 204 }, "claimed"],
    [{ ok: false, status: 401 }, "refused"],
    [{ ok: false, status: 403 }, "refused"],
    [{ ok: false, status: 404 }, "refused"],
    [{ ok: false, status: 500 }, "refused"],
    [{ ok: false, status: 429 }, "transient"],
    [{ ok: false, status: 503 }, "transient"],
    [null, "transient"],
  ] as const)("reads %j as %s", (response, outcome) => {
    expect(planAccountClaimOutcome(response)).toBe(outcome);
  });
});
