import type { Browser, BrowserType, LaunchOptions } from "playwright";

export const UI_UX_CHROMIUM_ARGS: string[];
export function uiUxChromiumLaunchOptions(channel?: string): LaunchOptions;
export function launchProofBrowser(chromium: BrowserType, channel?: string): Promise<Browser>;
export function uiUxChromiumProjectUse(channel?: string): {
  channel?: "chrome";
  launchOptions: { args?: string[] };
};
