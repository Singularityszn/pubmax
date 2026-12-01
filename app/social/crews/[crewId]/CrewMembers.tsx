import Link from "next/link";
import ReportPerson from "@/components/social/ReportPerson";
import { displayHandle } from "@/lib/handleDisplay";
import type { SocialCrewPageDTO } from "@/lib/socialCrew";
import { crewBoardPath } from "@/lib/socialCrewsUi";

export default function CrewMembers({ crew }: { crew: SocialCrewPageDTO }) {
  return (
    <section aria-labelledby="crew-members-title">
      <h2 id="crew-members-title" className="crews__title">
        Who is in
      </h2>
      <ul className="crews__members">
        {crew.members.map((member) => (
          <li key={member.memberId} className="crews__member">
            <Link
              className="crews__memberHandle"
              prefetch={false}
              href={`/u/${encodeURIComponent(member.handle)}`}
            >
              {displayHandle(member.handle)}
            </Link>
            <span className="crews__memberRole">
              {member.role === "owner"
                ? "Host"
                : member.role === "cohost"
                  ? "Co-host"
                  : "In"}
            </span>
          </li>
        ))}
      </ul>
      <Link className="crewPage__planLink" prefetch={false} href={crewBoardPath(crew.crewId)}>
        Crew leaderboard
      </Link>
      <ReportPerson
        handles={crew.members
          .filter((member) => member.memberId !== crew.viewer.memberId)
          .map((member) => member.handle)}
      />
    </section>
  );
}
