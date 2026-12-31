import ShareLinkButton from "@/components/share/ShareLinkButton";

/** Sends the link that opens this Round, ready to join. */
export default function RoundShare({ code }: { code: string }): React.JSX.Element {
  return (
    <ShareLinkButton path={`/rounds/${code}`} title="Join our Round" text="Join our Round on PUBMAXX."
      surface="round" failed="Couldn’t copy the link. Read out the code instead.">
      Tell your mates
    </ShareLinkButton>
  );
}
