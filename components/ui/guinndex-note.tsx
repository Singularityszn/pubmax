import { guinndexQuoteLine, type GuinndexQuote } from "@/lib/guinndexQuote";

import "./guinndexNote.css";

export default function GuinndexNote({
  quote,
  className = "guinndexNote",
}: {
  quote: GuinndexQuote | null;
  className?: string;
}) {
  if (!quote) return null;
  return (
    <p className={className}>
      {guinndexQuoteLine(quote)}{" "}
      <a href={quote.href} rel="noopener noreferrer" target="_blank">
        See this pub on Guinndex
      </a>
    </p>
  );
}
