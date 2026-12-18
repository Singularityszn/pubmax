import type { Route } from "next";
import Link from "next/link";

import type { CheapestAnswer } from "@/lib/answerFirst";

/** The answer-first sentence, with the price strong, the pub optionally linked and the date machine-readable. */
export default function CheapestAnswerText({ answer, venueHref }: { answer: CheapestAnswer; venueHref?: Route }) {
  const { drink, checked } = answer;
  return (
    <>
      {answer.intro}<strong>{answer.price}</strong> at{" "}
      {venueHref ? <Link<string> prefetch={false} href={venueHref}>{answer.venue}</Link> : answer.venue}
      {answer.suffix}
      {drink || checked ? (
        <>
          {" ("}{drink}{drink && checked ? ", " : null}
          {checked ? <>checked <time dateTime={checked.iso}>{checked.label}</time></> : null})
        </>
      ) : null}.
    </>
  );
}
