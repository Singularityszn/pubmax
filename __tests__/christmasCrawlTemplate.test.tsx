// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import PlanTemplateRow from "@/components/plan/PlanTemplateRow";
import { mergePlanTemplateFields } from "@/lib/planComposerChipFill";
import {
  PLAN_TEMPLATES,
  planTemplatesFor,
  type PlanTemplate,
} from "@/lib/planTemplates";

function christmas(): PlanTemplate {
  const template = planTemplatesFor(true)[0];
  if (!template) throw new Error("Expected a template");
  return template;
}

describe("the Christmas crawl template", () => {
  it("keeps an area the reader already chose", () => {
    const merged = mergePlanTemplateFields({
      title: "",
      conciergeQuery: "",
      conciergeNote: "",
      template: christmas(),
      hasAcceptedGeography: true,
    });
    expect(merged.title).toBe("Christmas crawl");
    expect(merged.conciergeQuery).not.toMatch(/Victoria/);
    expect(merged.conciergeQuery).toMatch(/roomy pubs with cheap pints/);
  });
});

let host: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  host?.remove();
  host = null;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function renderRow(at: string, onPick: (template: PlanTemplate) => void = () => undefined): Promise<string[]> {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(PlanTemplateRow, { onPick })));
  return [...host.querySelectorAll("button")].map((button) => button.textContent ?? "");
}

describe("the template row", () => {
  it("leads with the Christmas crawl in the window, and hands it to the composer", async () => {
    const onPick = vi.fn();
    const labels = await renderRow("2026-12-05T18:00:00Z", onPick);
    expect(labels[0]).toBe("Christmas crawl");
    expect(labels.slice(1)).toEqual(PLAN_TEMPLATES.map((template) => template.label));
    await act(async () => host!.querySelector("button")!.click());
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: "christmas-crawl" }));
  });
});
