import { sportFixtureSource } from "@/lib/sport/fixtureSource";

export function FootballDataCredit({ rowId }: { rowId: string }) {
  const source = sportFixtureSource(rowId);
  if (source?.label !== "football-data.org") return null;
  return (
    <a className="outSourceCredit" href={source.url} target="_blank" rel="noopener noreferrer">
      Football data provided by the Football-Data.org API
    </a>
  );
}
