import { expect, it } from "vitest";
import { INITIAL_ONLINE_SETTING, transitionOnlineSetting } from "@/lib/messageOnlineSettingState";

it("keeps setting attempts scoped and retries the failed choice", () => {
  const attempt = { id: 1, revision: 2 };
  const saving = transitionOnlineSetting(INITIAL_ONLINE_SETTING, { type: "save", ...attempt });
  expect(transitionOnlineSetting(saving, { type: "confirmed", ...attempt })).toBe(INITIAL_ONLINE_SETTING);
  expect(transitionOnlineSetting(saving, { type: "save", id: 2, revision: 2 })).toBe(saving);
  expect(transitionOnlineSetting(saving, { type: "failed", kind: "limited", ...attempt })).toEqual({ phase: "error", kind: "limited" });
  expect(transitionOnlineSetting(saving, { type: "confirmed", id: 2, revision: 2 })).toBe(saving);
  expect(transitionOnlineSetting(saving, { type: "failed", kind: "unknown", id: 1, revision: 3 })).toBe(saving);
  const failed = transitionOnlineSetting(saving, { type: "failed", kind: "unknown", ...attempt });
  expect(transitionOnlineSetting(failed, { type: "save", id: 2, revision: 2 })).toEqual({ phase: "saving", id: 2, revision: 2 });
  const retry = transitionOnlineSetting(failed, { type: "retry", id: 2, revision: 2 });
  expect(transitionOnlineSetting(retry, { type: "retry", id: 3, revision: 2 })).toBe(retry);
  expect(transitionOnlineSetting(retry, { type: "failed", kind: "unknown", id: 2, revision: 2 })).toEqual(failed);
  expect(transitionOnlineSetting(retry, { type: "confirmed", id: 2, revision: 2 })).toBe(INITIAL_ONLINE_SETTING);
  expect(transitionOnlineSetting(INITIAL_ONLINE_SETTING, { type: "retry", id: 3, revision: 2 })).toBe(INITIAL_ONLINE_SETTING);
});
