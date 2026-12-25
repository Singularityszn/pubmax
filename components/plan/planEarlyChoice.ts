import { DEVICE_ACCOUNT_OWNER_KEY, deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { PLAN_COPIES_KEY } from "@/lib/planDeviceCopy";
import { safeLocalStorage } from "@/lib/safeStorage";
import { ACTIVE_PLAN_KEY, PLAN_CHAT_SENT_KEY, PLAN_REPORT_LINE_PREFIX } from "@/lib/savedPlanKeys";

/**
 * Recovery can remount the form, so the probe must block native entry whenever
 * recovery might exist. Only the clean path keeps the painted field mounted
 * long enough to adopt its words during hydration.
 */
export const PLAN_EARLY_SUGGEST_ID = "plan-early-suggest";

/** A saved plan's own records, read only on its page. Any other key with "plan" in it may hold a draft. */
const SAVED_PLAN_KEYS = [ACTIVE_PLAN_KEY, PLAN_COPIES_KEY, PLAN_CHAT_SENT_KEY];

const recoveryProbe = (block: string) => `(() => {
  let recovery = window.location.search !== "";
  try {
    for (const store of [window.localStorage, window.sessionStorage]) {
      for (let i = 0; i < store.length; i++) {
        const key = store.key(i) || "";
        if (/plan/i.test(key) && !${JSON.stringify(SAVED_PLAN_KEYS)}.includes(key) && !key.startsWith(${JSON.stringify(PLAN_REPORT_LINE_PREFIX)})) recovery = true;
      }
    }
  } catch { recovery = true; }
  if (recovery) ${block};
})();`;

export const PLAN_EARLY_RECOVERY_PROBE = recoveryProbe('document.currentScript.previousElementSibling.removeAttribute("popovertarget")');
/** Shows the opening line over the painted form (PlanPaintedHold) while there may be a plan to recover. */
export const PLAN_PAINTED_HOLD_PROBE = recoveryProbe("document.currentScript.previousElementSibling.hidden = false");

export const PLAN_EARLY_BUSY_ID = "plan-early-busy";
export const PLAN_EARLY_FAILED_ID = "plan-early-failed";
/** A tap held longer than this is given back, so a very late plan is never sent. */
const EARLY_HOLD_MS = 10_000;
const EARLY_SUBMIT = "data-plan-early";

/**
 * Holds one tap on Plan it, or Enter in its field, until the planner code arrives.
 * The mark carries the device's account, so a plan is never sent for the next person.
 * Editing the words, using another control or leaving the page takes the tap back.
 * So does going offline, or a planner that never arrives: the reader is then told.
 * It changes attributes only: changed text would make React paint the form again.
 */
export const PLAN_EARLY_SUBMIT_SCRIPT = `(() => {
  const painted = () => document.querySelector('.planDescribeFirst [data-primary-action] button[aria-disabled="true"]');
  let timer = 0;
  const show = (state) => {
    const button = painted();
    if (!button) return;
    window.clearTimeout(timer);
    if (state === "held") {
      let owner = "";
      try { owner = window.localStorage.getItem("${DEVICE_ACCOUNT_OWNER_KEY}") || ""; } catch {}
      button.setAttribute("${EARLY_SUBMIT}", owner);
      button.setAttribute("aria-busy", "true");
      timer = window.setTimeout(() => show("failed"), ${EARLY_HOLD_MS});
    } else {
      button.removeAttribute("${EARLY_SUBMIT}");
      button.removeAttribute("aria-busy");
    }
    for (const [id, when] of [["${PLAN_EARLY_BUSY_ID}", "held"], ["${PLAN_EARLY_FAILED_ID}", "failed"]]) {
      const note = document.getElementById(id);
      if (note) note.hidden = state !== when;
    }
  };
  const held = () => painted()?.hasAttribute("${EARLY_SUBMIT}");
  const hold = () => { if (!held()) show(window.navigator.onLine === false ? "failed" : "held"); };
  const isField = (target) => target instanceof Element && target.id === "plan-describe-first-query";
  document.addEventListener("click", (event) => {
    const control = event.target instanceof Element && event.target.closest("a, button, summary");
    if (control) control === painted() ? hold() : show("");
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing && isField(event.target)) hold();
  }, true);
  document.addEventListener("input", (event) => { if (isField(event.target)) show(""); }, true);
  window.addEventListener("pagehide", () => show(""));
  window.addEventListener("offline", () => { if (held()) show("failed"); });
})();`;

/** Reads the held tap once. A tap from another account is dropped. */
export function takePlanEarlySubmit(doc: Document): boolean {
  const button = doc.querySelector(`[${EARLY_SUBMIT}]`);
  if (!button) return false;
  const owner = button.getAttribute(EARLY_SUBMIT);
  button.removeAttribute(EARLY_SUBMIT);
  button.removeAttribute("aria-busy");
  return owner === (deviceAccountOwner(safeLocalStorage()) ?? "");
}

const EARLY_ROW = "data-plan-early-row";

/** Remembers the last form row pressed before the planner code arrives. */
export const PLAN_EARLY_ROW_SCRIPT = `document.currentScript.closest(".planNight")?.addEventListener("click", (event) => {
  const row = event.target instanceof Element && event.target.closest("[data-night-row]");
  if (row) event.currentTarget.setAttribute("${EARLY_ROW}", row.getAttribute("data-night-row"));
});`;

/** Reads the pressed row once. */
export function takePlanEarlyRow(form: Element | null): string | null {
  const row = form?.getAttribute(EARLY_ROW) ?? null;
  form?.removeAttribute(EARLY_ROW);
  return row;
}

export const PLAN_EARLY_PEOPLE_CLASS = "planNight__early";

/**
 * Runs the people editor the document paints, so a tap before the planner code arrives is answered at once.
 * It listens on the document, ahead of React, which stops a tap it cannot hydrate yet.
 * It runs before the rows are parsed, so it finds the people row at each tap.
 * The counts wait in attributes. Only the number and the people row's words change, and both say so to React.
 */
export const PLAN_EARLY_PEOPLE_SCRIPT = `(() => {
  const editor = document.currentScript.previousElementSibling;
  const people = () => editor.closest(".planNight")?.querySelector('[data-night-row="people"]');
  const [back, fewer, more, done] = editor.querySelectorAll("button");
  const max = Number(editor.dataset.max);
  const show = (count) => {
    editor.dataset.draft = String(count);
    editor.querySelector("output").textContent = String(count);
    fewer.disabled = count <= 1;
    more.disabled = count >= max;
  };
  const close = () => { editor.hidden = true; people()?.focus(); };
  document.addEventListener("click", (event) => {
    const control = editor.isConnected && event.target instanceof Element && event.target.closest("button");
    const row = control && people();
    if (!row) return;
    const draft = Number(editor.dataset.draft);
    if (control === row) {
      editor.dataset.opened = "";
      show(Number(editor.dataset.value));
      editor.hidden = false;
      editor.querySelector("h1").focus();
    } else if (control === fewer && draft > 1) show(draft - 1);
    else if (control === more && draft < max) show(draft + 1);
    else if (control === back) close();
    else if (control === done) {
      editor.dataset.value = String(draft);
      editor.dataset.saved = "";
      const words = row.querySelector("span");
      words.textContent = draft === 1 ? "1 person" : draft + " people";
      words.removeAttribute("data-unset");
      close();
    }
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && editor.isConnected && !editor.hidden) close();
  }, true);
})();`;

/** What the painted people editor holds as React removes it: its open draft and the count saved with Done. */
export function takePlanEarlyPeople(editor: HTMLElement): { open: boolean; draft: number | null; saved: number | null; focus: string | null } | null {
  if (!editor.hasAttribute("data-opened")) return null;
  const count = (value: string | undefined) => {
    const number = Number(value);
    return Number.isInteger(number) && number >= 1 && number <= Number(editor.dataset.max) ? number : null;
  };
  const focused = editor.ownerDocument.activeElement;
  return {
    open: !editor.hidden,
    draft: count(editor.dataset.draft),
    saved: editor.hasAttribute("data-saved") ? count(editor.dataset.value) : null,
    focus: focused instanceof HTMLButtonElement && editor.contains(focused) ? focused.getAttribute("aria-label") ?? focused.textContent : null,
  };
}

function popoverOpen(element: Element): boolean {
  try {
    return element.matches(":popover-open");
  } catch {
    return false;
  }
}

/** Reads the painted choice once and closes it. */
export function takePlanEarlyChoice(doc: Document): boolean {
  const flag = doc.getElementById(PLAN_EARLY_SUGGEST_ID);
  if (!flag || !popoverOpen(flag)) return false;
  flag.hidePopover?.();
  return true;
}
