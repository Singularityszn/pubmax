import "./planDraftBack.css";

/** It names nothing from the Plan. It sits inside the planner, because the create sheet covers the page. */
export default function GuestPlanCleared() {
  return <p className="planDraftBack" role="status">We cleared the plan started here before you signed in.</p>;
}
