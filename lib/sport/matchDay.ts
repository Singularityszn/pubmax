export type MatchFixture = {
  key: string;
  title: string;
  kickoff: string;
  source: { label: string; url: string };
};

export const londonMatchTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
