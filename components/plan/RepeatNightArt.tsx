const STARS = [
  [28, 79, 1], [100, 48, 0.6], [80, 122, 0.6], [360, 48, 0.8], [323, 79, 0.6], [395, 96, 0.6], [300, 27, 0.6],
  [16, 110, 0.4], [345, 128, 0.6], [121, 82, 0.8], [39, 39, 0.6], [258, 40, 0.4], [93, 91, 0.6],
] as const;
const HOUSES = [
  [-12, 163], [10, 171], [32, 179], [54, 163], [76, 171], [98, 179], [120, 163], [142, 171], [290, 150], [312, 158],
  [334, 166], [356, 150], [378, 158], [400, 166], [422, 150],
] as const;
const PANES = ["#ffd382", "#d5eece", "#f88057", "#316b63"] as const;
const BULBS = [12, 48, 88, 128, 168, 208, 248, 288, 328, 368, 408] as const;

/**
 * A pigeon ringing the night on a calendar, above London at dusk. The phone
 * crops to the middle; a wide screen also shows the lights and the pub windows.
 */
export default function RepeatNightArt({ month, day }: { month: string; day: string }) {
  return (
    <svg viewBox="0 -76 420 397" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <path fill="#104b45" d="M0-80h420v400H0z" />
      <path fill="#1b635a" d="M0 84Q204 140 420 70v172H0z" />
      <path fill="#368778" d="M0 126Q70 111 150 136t270-8v115H0z" />
      <circle cx="345" cy="81" r="35" fill="#ffcf70" />
      <path fill="#fff0bb" d="M329 97h43l-12-4h-31zM321 87h36l-23-2z" />
      <g fill="#ffeec2">{STARS.map(([x, y, size]) => <path key={`${x}-${y}`} transform={`translate(${x} ${y}) scale(${size})`} d="M0 -7L1.4 -1.5 6 0 1.4 1.5 0 7 -1.4 1.5 -6 0 -1.4 -1.5Z" />)}</g>
      <path fill="#103e3a" d="M0 156h17v-17h10v11h11v-23h25v18h30v-20h14v13h12v14h152v-18h25v20h14v-31h21v14h35v-20h23v13h31v89H0z" />
      <path d="M0 154h17v-42l3-8h7l2-5h12v5h8v-8h9l5-38 5 38h8v12h7v35H61v27H0z" fill="#0a3534" />
      <path fill="#fbc366" d="M25 118h3v6h-3zm7 0h3v6h-3zm7 0h3v6h-3z" />
      <g transform="translate(62 98)" fill="#0a3534">
      <path d="M-9 54v-65l4-8 5-27 5 27 4 8v65M-13-9h26v4h-26M-12 12h24v4h-24" />
      <path stroke="#d8af6b" strokeWidth="1.5" d="M-6 20v29M6 20v28M-7-14H7" />
      <circle r="6.6" cy="3" fill="#f9da83" /><path d="M0-2v5l3 2" fill="none" stroke="#123532" strokeWidth="1.4" />
      </g>
      {HOUSES.map(([x, y], house) => (
        <g key={x} transform={`translate(${x} ${y})`}>
          <path fill="#082e30" d="M0 0h22v100H0z M0 0l11 -14L22 0 M3 0v-17h4V0" />
          {[0, 1, 2, 3, 4, 5].map((pane) => (
            <rect key={pane} fill={PANES[(house + pane) % PANES.length]} x={pane % 2 ? 13 : 4} y={5 + 13 * Math.floor(pane / 2)} width="4.5" height="7" rx=".4" />
          ))}
        </g>
      ))}
      <g fill="#082e30"><path d="M375 130V96h3v-5h3v5h3v41h-9zM350 155v-26h5v-9q1-17 17-24v-8h4v-6h2v6h3v8q15 7 17 24v9h5v26z" transform="translate(-3 7)" /><path d="M354 134h42v3h-42" fill="#fcd28a" /><path d="M361 141v6m6-6v6m6-6v6m6-6v6m6-6v6" stroke="#fcd28a" strokeWidth="2.5" /></g>
      <path d="M0 211Q105 191 200 199t220-2v45H0z" fill="#07302e" />
      <path fill="#ffb44d" d="M0 212q126-15 420-6v3q-215-8-420 6z" />
      <g transform="translate(252 121) rotate(9)">
      <rect x="-72" y="-68" rx="9" width="142" height="155" fill="#071e21" />
      <rect x="-75" y="-75" rx="9" width="142" height="157" fill="#e3b779" stroke="#0a2f2d" strokeWidth="3" />
      <rect x="-75" y="-75" rx="9" width="142" height="151" fill="#fff2cc" stroke="#0a2f2d" strokeWidth="3" />
      <path d="M-74-44v-21q0-9 9-9H57q9 0 9 9v21" fill="#ff6964" />
      {[-52, -29, -5, 19, 42].map((x) => (
          <g key={x}><circle cx={x} cy="-63" r="4.5" fill="#d8423f" /><path stroke="#092c28" strokeLinecap="round" strokeWidth="5" d={`M${x}-81v18`} /></g>
        ))}
      <text x="-4" y="-22" textAnchor="middle" fontFamily="Arial,sans-serif" fontWeight="900" fontSize="16" fill="#17493e" letterSpacing="3">{month}</text>
      <text x="-6" y="48" textAnchor="middle" fontFamily="Arial,sans-serif" fontWeight="900" fontSize="80" letterSpacing="-5" fill="#10473e">{day}</text>
      <path fill="none" stroke="#ec5048" strokeWidth="3.1" strokeLinecap="round" d="M29-17C-9-23-66-5-61 29s67 37 97 17C78 17 49-19 9-17c-31 2-58 12-68 30" />
      </g>
      <g strokeLinecap="round" stroke="#082e30" strokeLinejoin="round" strokeWidth="3">
      <path d="M92 191l-2 12 11 4m17-15 2 10 13 3" fill="none" stroke="#ffaf55" strokeWidth="5" />
      <path fill="#9eafa3" d="M21 208l48-53c10-10 19-19 20-42 0-14 3-34 16-42 22-16 51-3 52 19 1 13-9 21-6 32 11 36 19 69-27 75-20 3-32-2-49-11L25 217z" />
      <path d="M105 81c12-12 37-10 41 7-5 13-11 22-5 39l11 26q8 31-18 38c-13 4-28 4-41-3l28-34-18-25z" fill="#d3d9be" stroke="none" />
      <path d="M40 189q31-61 67-51 24 6 4 25-23 26-71 26" fill="#144e47" strokeWidth="2" />
      <path d="M58 177q13-18 32-28M72 178q15-21 30-26M90 175l15-14" stroke="#89a598" fill="none" strokeWidth="3" />
      <path d="M86 117q32 19 65-2l5 14q-25 26-75 2z" fill="#ff6964" strokeWidth="2.5" />
      <path d="M87 120q-17-11-44-1l12 5-11 9 38-5M82 126q-23-2-34 24l16-5-1 6 25-21" fill="#ff6964" strokeWidth="2.4" />
      <path d="M148 97l22 7-21 8z" fill="#ffd05f" strokeWidth="2" />
      <circle cx="135" cy="90" r="10" fill="#fff6d7" strokeWidth="1.9" /><circle cx="138" cy="91" r="4" fill="#062a2c" strokeWidth="1" />
      <path fill="#fec853" strokeWidth="2" d="M143 88l6-5 53 64-7 6z" /><path strokeWidth="2" fill="#ffe9bf" d="M195 153l7-6 5 12z" />
      <path d="M167 78l7-11m-1 16 14-8m-11 16 12 1" stroke="#f9da81" fill="none" strokeWidth="3" />
      </g>
      <path fill="#07302e" d="M0 238h420v100H0z" />
      <g className="repeatNightArt__lights">
      <path fill="none" stroke="#092928" strokeWidth="3.7" d="M-20-62Q180 65 450-68" />
      <g fill="#ffce7a">
        {BULBS.map((x) => (
          <g key={x} transform={`translate(${x} ${-2 - 0.00122 * (x - 202) ** 2})`}>
            <path d="M0 -3v11" stroke="#092928" strokeWidth="4" />
            <circle cy="12" r="6" />
            <circle cy="12" r="13" fill="#ffeeaa" opacity=".1" />
          </g>
        ))}
      </g>
      </g>
      <g stroke="#115345" strokeWidth="4" fill="#fcb654">
        <path d="M-4 243h428" strokeWidth="6" />
        {[15, 97, 179, 261, 343].map((x) => (
          <g key={x} transform={`translate(${x} 258)`}>
            <rect width="63" height="74" rx="2" />
            <path d="M31 1v71M1 24h60" fill="none" />
          </g>
        ))}
      </g>
    </svg>
  );
}
