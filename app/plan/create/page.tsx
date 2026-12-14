import { redirect } from "next/navigation";

/**
 * /plan is where a plan starts. Without this route, "create" fell into
 * /plan/[id] as a plan id and answered "This plan has closed", which reads
 * as a dead shared link rather than the start of a new plan.
 */
export default function CreatePlanAliasPage(): never {
  redirect("/plan");
}
