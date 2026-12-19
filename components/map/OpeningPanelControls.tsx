"use client";

import { useEffect } from "react";

// This same function runs in the opening HTML and on client navigation.
// It must have no dependencies outside its body.
function installOpeningControls() {
  for (const panel of document.querySelectorAll<HTMLElement>(".openingPub")) {
    if (panel.dataset.bound) continue;
    panel.dataset.bound = "yes";
    const tabs = Array.from(panel.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
    const status = panel.querySelector<HTMLElement>('[role="status"]')!;
    function choose(tab: HTMLButtonElement) {
      for (const item of tabs) {
        const selected = item === tab;
        item.setAttribute("aria-selected", String(selected));
        item.tabIndex = selected ? 0 : -1;
        item.classList.toggle("active", selected);
        document.getElementById(item.getAttribute("aria-controls")!)!.hidden = !selected;
      }
    }
    panel.addEventListener("beforetoggle", (event) => {
      if (event.newState !== "open") return;
      status.textContent = "";
      choose(tabs[0]!);
      panel.querySelector(".openingPubBody")!.scrollTop = 0;
    });
    panel.addEventListener("keydown", (event) => {
      const i = tabs.indexOf(event.target as HTMLButtonElement);
      if (i < 0 || event.defaultPrevented) return;
      const last = tabs.length - 1;
      const next = { Home: 0, End: last, ArrowLeft: i ? i - 1 : last, ArrowRight: i === last ? 0 : i + 1 }[event.key];
      if (typeof next !== "number") return;
      event.preventDefault();
      tabs[next]!.focus();
      choose(tabs[next]!);
    });
    for (const tab of tabs) tab.addEventListener("click", () => choose(tab));
    const share = panel.querySelector<HTMLElement>("[data-share-pub]")!;
    share.addEventListener("click", async () => {
      const url = new URL(share.dataset.sharePub!, location.origin).href;
      try {
        if (navigator.share) await navigator.share({ title: panel.querySelector("h3")!.innerText, url });
        else {
          await navigator.clipboard.writeText(url);
          status.textContent = "Pub link copied.";
        }
      } catch (error) {
        if (!(error instanceof Error && error.name === "AbortError")) status.textContent = url;
      }
    });
  }
}

export default function OpeningPanelControls({ nonce }: { nonce?: string }) {
  useEffect(installOpeningControls, []);
  const script = process.env.NEXT_RUNTIME ? `(${installOpeningControls.toString()})()` : "";
  return <script nonce={nonce} type={script ? undefined : "text/plain"} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: script }} />;
}
