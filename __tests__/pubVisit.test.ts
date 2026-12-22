import { describe, expect, it } from "vitest";
import { addLinkAwareDestination } from "@/lib/addLink";
import { accountClaimReturnToFromUrl } from "@/lib/accountClaimReturnTo";
import { guestBrowseHref } from "@/lib/loginPageFraming";
import { bindPubVisitAttempt, confirmPubVisit, cancelPubVisit, preparePubVisit, takePubVisit } from "@/lib/pubVisitReturn";
import { transitionPubVisit, type PubVisitState } from "@/lib/pubVisit";

it("Browse without signing in goes back to the plan, without the action that asked", () => {
  const id = "3f0c4b52-8f0d-4d57-9b2e-1b1a2c3d4e5f";
  expect(guestBrowseHref(`/plan?build=1&resumePlanAction=${id}#share`)).toBe("/plan?build=1");
  expect(guestBrowseHref(`/plan/${id}#share`)).toBe(`/plan/${id}`);
  expect(guestBrowseHref(`/plan/${id}?vibe=cosy#invite=x`)).toBe(`/plan/${id}`);
  expect(guestBrowseHref("/plan#compare-pubs")).toBe("/plan#compare-pubs");
  for (const from of ["/plan?shortlist=1&comparison=x", "/plan?meeting=1", "//evil.example/plan", "/plan/../login"]) {
    expect(guestBrowseHref(from)).toBe("/map");
  }
});

describe("a pub bookmark", () => {
  it("needs this browser's unexpired tap on this exact pub, even after account setup", () => {
    const entries = new Map<string, string>();
    const storage = {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    };
    const id = "venue-lds-1abc";
    const path = preparePubVisit(storage, id)!;
    expect(guestBrowseHref(path)).toBe(`/pubs/${id}`);
    expect(addLinkAwareDestination("signin", path, "/u/you")).toBe(path);
    const claim = addLinkAwareDestination("signup", path, "/u/you");
    expect(accountClaimReturnToFromUrl(`https://pubmaxxing.com${claim}`)).toBe(path);
    expect(takePubVisit(storage, path, id, "bob")).toBe(false);
    bindPubVisitAttempt(storage, claim, "attempt");
    const callback = { localAttemptOwned: true, attempt: { attemptId: "attempt", providerError: false } };
    confirmPubVisit(storage, claim, "bob", { ...callback, localAttemptOwned: false });
    confirmPubVisit(storage, claim, "bob", { ...callback, attempt: { attemptId: "other", providerError: false } });
    confirmPubVisit(storage, claim, "bob", { ...callback, attempt: { attemptId: "attempt", providerError: true } });
    expect(takePubVisit(storage, path, id, "bob")).toBe(false);
    confirmPubVisit(storage, claim, "alice", callback);
    expect(takePubVisit(storage, path, id, "bob")).toBe(false);
    expect(takePubVisit(storage, path, "venue-other", "alice")).toBe(false);
    expect(takePubVisit(storage, path.replace(id, "venue-other"), "venue-other", "alice")).toBe(false);
    expect(takePubVisit(storage, path, id, "alice")).toBe(true);
    expect(takePubVisit(storage, path, id, "alice")).toBe(false);
    const direct = preparePubVisit(storage, id, "alice")!;
    expect(takePubVisit(storage, direct, id, "alice")).toBe(true);
    const cancelled = preparePubVisit(storage, id, "alice")!;
    cancelPubVisit(storage, cancelled);
    expect(takePubVisit(storage, cancelled, id, "alice")).toBe(false);
    const expired = preparePubVisit(storage, id, "alice")!;
    for (const key of entries.keys()) entries.set(key, JSON.stringify({ at: 0, owner: "alice" }));
    expect(takePubVisit(storage, expired, id, "alice")).toBe(false);
  });

  it("ignores late reads and writes after a press or an account switch", () => {
    const idle: PubVisitState = { scope: "a", phase: "idle" };
    const ready = transitionPubVisit(idle, { type: "read", scope: "a", saved: false });
    const adding = transitionPubVisit(ready, { type: "change", scope: "a", wanted: true });
    expect(transitionPubVisit(adding, { type: "read", scope: "a", saved: false })).toBe(adding);
    expect(transitionPubVisit(adding, { type: "read", scope: "a", saved: null })).toBe(adding);
    expect(transitionPubVisit(adding, { type: "change", scope: "a", wanted: false })).toBe(adding);
    const failed = transitionPubVisit(adding, { type: "failed", scope: "a", message: "Offline" });
    expect(transitionPubVisit(failed, { type: "change", scope: "a", wanted: true })).toEqual(adding);
    expect(transitionPubVisit(idle, { type: "read", scope: "a", saved: null })).toMatchObject({ phase: "failed" });
    const saved = transitionPubVisit(adding, { type: "confirmed", scope: "a" });
    expect(saved).toMatchObject({ phase: "ready", saved: true });
    const removing = transitionPubVisit(saved, { type: "change", scope: "a", wanted: false });
    const lost = transitionPubVisit(removing, { type: "failed", scope: "a", message: "Offline" });
    expect(lost).toMatchObject({ phase: "failed", saved: true });
    expect(transitionPubVisit(removing, { type: "confirmed", scope: "a" })).toMatchObject({ saved: false });
    const next = transitionPubVisit(removing, { type: "reset", scope: "b" });
    expect(transitionPubVisit(next, { type: "confirmed", scope: "a" })).toBe(next);
    expect(transitionPubVisit(next, { type: "read", scope: "a", saved: true })).toBe(next);
  });
});
