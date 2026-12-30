import type { DeskCard } from "@/lib/nearDesk";
import AfterWorkPubs from "./AfterWorkPubs";
import WorkSessionCheck from "./WorkSessionCheck";

export default function DayPassTools({ card }: { card: DeskCard }) {
  return (
    <>
      <WorkSessionCheck evidence={card.verifiedWorkAccess} />
      <AfterWorkPubs desk={card} />
    </>
  );
}
