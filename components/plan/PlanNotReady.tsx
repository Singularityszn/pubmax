/** What `/plan` shows before it can open a Plan. "blank" lasts for a render or two, while the address settles. */
export default function PlanNotReady({ screen }: { screen: "full" | "blank" | "checking" }) {
  if (screen === "blank") return null;
  return <p className="planComposer" role="status">{screen === "checking" ? "Checking your saved plan…"
    // A full browser could not set the device owner's Plan aside, so nobody else opens Plan over it.
    : "This browser is out of space to save a plan. Clear some space, then open Plan again."}</p>;
}
