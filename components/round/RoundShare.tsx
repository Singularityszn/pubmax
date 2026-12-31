import ShareLinkButton from "@/components/share/ShareLinkButton";
import type { ButtonProps } from "@/components/ui/button";

/** Sends the link that opens this Round, ready to join. */
export default function RoundShare({ code, label = "Tell your friends", variant }: {
  code: string; label?: string; variant?: ButtonProps["variant"];
}): React.JSX.Element {
  return (
    <ShareLinkButton key={code} path={`/rounds/${code}`} title="Join our Round" text="Join our Round on PUBMAXX."
      surface="round" variant={variant} failed="Couldn’t copy the link. Read out the code instead.">
      {label}
    </ShareLinkButton>
  );
}
