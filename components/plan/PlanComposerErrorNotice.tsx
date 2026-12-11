export default function PlanComposerErrorNotice({ message }: { message: string }) {
  return <p id="plan-composer-error" className="planComposer__error" role="alert" tabIndex={-1}>{message}</p>;
}
