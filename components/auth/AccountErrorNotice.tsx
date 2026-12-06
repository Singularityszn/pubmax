export default function AccountErrorNotice({ error, className }: { error: string | null; className?: string }): React.JSX.Element | null {
  if (!error) return null;
  return <p className={className} role="alert">{error}</p>;
}
