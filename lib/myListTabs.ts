// The sub-tabs of My list on Social (app/social/list). A closed vocabulary,
// read by the server page to pick the tab and by the client to draw it.

import type { Route } from "next";

export const MY_LIST_TABS = [
  { id: "all", label: "All places" },
  { id: "been", label: "Been" },
  { id: "want", label: "Want to visit" },
  { id: "crawls", label: "Crawls" },
] as const;

export type MyListTab = (typeof MY_LIST_TABS)[number]["id"];

export function isMyListTab(value: unknown): value is MyListTab {
  return MY_LIST_TABS.some((tab) => tab.id === value);
}

/** All places is the list's own address; the others add their tab. */
export function myListPath(tab: MyListTab): Route {
  return (tab === "all" ? "/social/list" : `/social/list?tab=${tab}`) as Route;
}

/** My list asking you to pick between two pubs you ranked. */
export const RANK_TWO_PATH = "/social/list?rank=1" as Route;
