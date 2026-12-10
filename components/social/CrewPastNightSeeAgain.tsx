import Link from "next/link";
import { Button } from "@/components/ui/button";
import { crewPath } from "@/lib/socialCrewsUi";

export default function CrewPastNightSeeAgain({ crewId }: { crewId: string }) {
  return <Button asChild variant="secondary">
    <Link href={`${crewPath(crewId)}#crew-see-again-title`}>See a mate again</Link>
  </Button>;
}
