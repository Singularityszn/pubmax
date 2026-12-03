import { guinndexQuoteLine, type GuinndexQuote } from "@/lib/guinndexQuote";

import "./guinndexNote.css";

export default function GuinndexNote({ quote }: { quote: GuinndexQuote | null }) {
  if (!quote) return null;
  return (
    <p className="guinndexNote">
      <a href={quote.href} rel="noopener noreferrer" target="_blank">
        {guinndexQuoteLine(quote)}
      </a>
    </p>
  );
}
