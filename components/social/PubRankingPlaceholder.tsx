export default function PubRankingPlaceholder() {
  return <section className="pubRanking">
    <h2>Your pubs, ranked</h2>
    <div className="pubRanking__switch">
      <button type="button" disabled>Yours</button>
      <button type="button" disabled>Friends&rsquo;</button>
    </div>
    <p className="pubRanking__empty">Loading your ranking…</p>
  </section>;
}
