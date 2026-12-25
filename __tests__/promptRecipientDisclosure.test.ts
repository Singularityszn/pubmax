import { JSDOM } from "jsdom";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";

const { deliveries } = vi.hoisted(() => ({
  deliveries: [] as Array<{ url: string; payload: unknown }>,
}));

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/lib/paidSpendBudget.server", () => ({ paidSpendBudgetRefusal: async () => null, currentPaidSpendRequest: () => undefined }));
vi.mock("@typesafe-ai/sdk", () => ({
  TypeSafeClient: class {
    constructor(private readonly options: { baseURL: string }) {}
    async systemOne(payload: unknown) {
      deliveries.push({ url: this.options.baseURL, payload });
      return { model: "test", answers: { safe: { type: "noul", noul: 0.9 } } };
    }
  },
}));

import PrivacyPage from "@/app/privacy/page";
import { systemOneOutcome } from "@/lib/ai/typesafe.server";

afterEach(() => vi.unstubAllEnvs());

it("discloses the destinations that receive safety messages", async () => {
  vi.stubEnv("TYPESAFE_API_KEY", "test-key");
  vi.stubEnv("TYPESAFE_BASE_URL", "");
  const message = "A quiet pub near the Lamb and Flag";

  const judgment = await systemOneOutcome(
    { message },
    { safe: { type: "noul", instructions: "Is the request safe?" } },
    { lane: "typesafe" },
  );
  expect(judgment.status).toBe("ok");

  const promptHosts = new Set(deliveries
    .filter((delivery) => JSON.stringify(delivery.payload).includes(message))
    .map((delivery) => new URL(delivery.url).host));
  expect([...promptHosts].sort()).toEqual(["api.typesafe.ai"]);
  const page = new JSDOM(renderToStaticMarkup(createElement(PrivacyPage))).window.document;
  const disclosed = page.querySelector('[aria-labelledby="third"]')?.textContent ?? "";
  for (const host of promptHosts) expect(disclosed).toContain(host);
});
