import "./wanted.css";

/** Title and lede. They name nobody, so /u/you can paint them before identity answers. */
export function WantedPanelIntro(): React.JSX.Element {
  return (
    <>
      <h2 id="wanted-heading" className="wantedPanel__title">
        Pubs to try
      </h2>
      <p className="wantedPanel__lede">
        Add a pub name or a link. We can&apos;t read Instagram or TikTok links.
      </p>
    </>
  );
}
