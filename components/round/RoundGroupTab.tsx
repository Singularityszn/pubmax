import RoundSettlement from "@/components/round/RoundSettlement";
import { roundTransfers } from "@/lib/roundSettlement";
import { formatPence } from "@/lib/formatGbp";
import type { RoundState } from "@/lib/rounds";
import { splitRoundTab } from "@/lib/splitRoundTab";
import "./roundGroupTab.css";
import { personLabel } from "@/lib/handleDisplay";

export default function RoundGroupTab({ state, viewer, signedIn }: { state: RoundState; viewer: string; signedIn: boolean }) {
  if (!state.incompleteHistory && (state.members.length < 2 || !state.spends.length)) return null;
  const tab = state.incompleteHistory ? null : splitRoundTab(state.members, state.spends);

  return (
    <section className="roundGroupTab" aria-labelledby="group-tab-heading">
      <header className="roundGroupTabHead">
        <h2 id="group-tab-heading">What everyone paid</h2>
        {tab && <strong>{formatPence(tab.totalPence)}</strong>}
      </header>
      {tab ? (
        <>
          <p>Each round is split equally between the people in it at the time.</p>
          <ul>
            {tab.people.map(({ handle, paidPence, sharePence, roundsBought }) => {
              const balance = paidPence - sharePence;
              return (
                <li key={handle}>
                  <div>
                    <strong>{personLabel(handle)}</strong>
                    <span>{roundsBought} {roundsBought === 1 ? "round" : "rounds"} · {formatPence(paidPence)} paid</span>
                  </div>
                  <div>
                    <strong>{balance === 0 ? "Even" : `${balance > 0 ? "Gets back" : "Owes"} ${formatPence(Math.abs(balance))}`}</strong>
                    <span>Share {formatPence(sharePence)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
          {state.round.closedAt && (
            <RoundSettlement key={state.round.id + viewer} {...roundTransfers(tab.people)}
              viewer={viewer} signedIn={signedIn} code={state.round.code} />
          )}
        </>
      ) : <p>Couldn’t load every round, so there’s no split yet. Try again later.</p>}
    </section>
  );
}
