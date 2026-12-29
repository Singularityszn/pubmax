import PlanCard from "@/components/plan/PlanCard";
import PlanCrew from "@/components/plan/PlanCrew";
import PlanInviteNextStep from "@/components/plan/PlanInviteNextStep";
import PlanSummary from "@/components/plan/PlanSummary";
import PlanVibe from "@/components/plan/PlanVibe";

// One export on purpose. The bundler builds a separate copy of this module for
// each set of exports an import reads, and each copy brings its own files.
const planDetailPanels = { PlanCard, PlanCrew, PlanInviteNextStep, PlanSummary, PlanVibe };

export default planDetailPanels;
