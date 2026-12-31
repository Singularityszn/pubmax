function Pigeon({ facingLeft = false }: { facingLeft?: boolean }) {
  return (
    <g transform={facingLeft ? "translate(243 86) scale(-1 1)" : "translate(173 86)"}>
      <path d="M-12 28v10h6m10-10v10h7" stroke="#41253a" strokeWidth="3" fill="none" />
      <path d="M-45 22L-18 7Q-6 1-6-10a15 15 0 1 1 26 9q12 33-14 34q-14 0-23-10l-28 6z" fill={facingLeft ? "#a1ccc6" : "#e9f2df"} stroke="#352337" strokeWidth="2" />
      <path d="M18-13l13 5-13 4" fill="#f37149" stroke="#352337" strokeWidth="2" />
      <circle cx="11" cy="-14" r="4" fill="white" />
      <circle cx="12" cy="-14" r="2" fill="#352337" />
      <path d="M-3 7q-10-8-23 11q16 12 25-5" fill="#284e50" />
      <path d="M-7-1q10 8 27 1" stroke="#fa5a76" strokeWidth="7" fill="none" />
    </g>
  );
}

export default function VibesPoster({ caption, going = false }: { caption?: string; going?: boolean }) {
  return (
    <svg className="vibesPoster" aria-hidden="true" focusable="false" viewBox="0 0 360 176">
      <path fill="#f4bf54" d="M0 0h360v176H0z" />
      <circle cx="300" cy="47" r="35" fill="#fff1bf" />
      <path fill="#ef8458" d="M0 110h25V95h13v10h28V91h9v10h78V72h17V51h8v28h69V53h5V38h5v15h5v17h34V35h10v27h6V46h8v25h40v110H0z" />
      <path fill="#802f45" d="M0 137h25v-20h12v-9h9v9h34v42h202v-56h34v-8h7v8h37v75H0z" />
      <path fill="#0d3731" d="M69 128h225v48H69zM58 124h247v9H58z" />
      <path stroke="#f8d07e" strokeWidth="2" d="M77 153h210" />
      <text x="182" y="147" fill="#faebcb" fontSize="12" letterSpacing="3" textAnchor="middle">PUBMAXX</text>
      <path fill="#ffe9a8" d="M85 160h35v16H85zM136 160h35v16h-35zM189 160h35v16h-35zM240 160h35v16h-35z" />
      <Pigeon />
      <Pigeon facingLeft />
      <path fill="#852846" d="M208 63q-14-10-7-14 4-3 7 2 3-5 7-2 7 4-7 14" />
      {caption ? <g fill="#4b1831" transform="translate(19 25) rotate(-5)">
        <text fontSize="10" letterSpacing="1.6">{caption}</text>
        <text fontSize="34" letterSpacing="-1.5" y="32">{going ? "See you" : "Fancy"}<tspan x="0" dy="31">{going ? "there." : "one?"}</tspan></text>
      </g> : null}
    </svg>
  );
}
