import type { ReactNode } from "react";

export default function PlanManualArrivalNotice({ message, children }: {
  message: string | null;
  children: ReactNode;
}) {
  return <>
    {message ? <p className="planComposer__routeStatus" role="status" aria-live="polite">{message}</p> : null}
    {children}
  </>;
}
