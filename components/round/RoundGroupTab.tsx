import { formatPence } from "@/lib/formatGbp";
import type { RoundState } from "@/lib/rounds";
import { splitRoundTab } from "@/lib/splitRoundTab";
import "./roundGroupTab.css";

export default function RoundGroupTab({ state }: { state: RoundState }) {
  if (!state.incompleteHistory && (state.members.length < 2 || !state.spends.length)) return null;
  const tab = state.incompleteHistory ? null : splitRoundTab(state.members, state.spends);

  return (
    <section className="roundGroupTab" aria-labelledby="group-tab-heading">
      <header className="roundGroupTabHead">
        <h2 id="group-tab-heading">Group tab</h2>
        {tab && <strong>{formatPence(tab.totalPence)}</strong>}
      </header>
      {tab ? (
        <>
          <p>Each round is split equally between the people who had joined when it was logged.</p>
          <ul>
            {tab.people.map(({ handle, paidPence, sharePence, roundsBought }) => {
              const balance = paidPence - sharePence;
              return (
                <li key={handle}>
                  <div>
                    <strong>@{handle}</strong>
                    <span>{roundsBought} {roundsBought === 1 ? "round" : "rounds"} bought · Paid {formatPence(paidPence)}</span>
                  </div>
                  <div>
                    <strong>{balance === 0 ? "Even" : `${balance > 0 ? "Gets back" : "Owes"} ${formatPence(Math.abs(balance))}`}</strong>
                    <span>Share {formatPence(sharePence)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      ) : <p>The full round history is unavailable. Check the split again later.</p>}
    </section>
  );
}
