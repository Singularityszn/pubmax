import { useId } from "react";

const STREET = "M-5 158h17v-14h12v-20h16v26h22V88l4-9V62l4-7V40l5-34 5 34v15l4 7v17l4 9v62h20v-16h26v14h20v10h36v-14h34v14h40v-26h14V66h6v24h10v28h6v-12q2-30 26-36V52h4V38h4v14h4v18q24 6 26 36v12h6V90h10V66h6v52h20v100H-5z";
const SHEET_ROWS = [0, 21, 42, 63] as const;

function Pigeon({ neck }: { neck: string }) {
  return (
    <g strokeLinecap="round" strokeLinejoin="round" stroke="#0b3430" strokeWidth="4">
      <path d="M-62 214q14-58 66-86 24-14 24-36c0-32 22-54 50-54 30 0 48 22 47 48-1 18-10 26-6 44 8 36 12 62-4 92l-20 34H-62z" fill="#a9aba4" />
      <path d="M38 118q36 20 82-2 6 22 5 40-44 24-104-2 4-22 17-36z" fill={neck} strokeWidth="3" />
      <path d="M-62 214q22-40 62-46 34-4 46 14 8 16-14 36l-30 40h-64z" fill="#8c908b" />
      <path d="M-40 214q18-22 40-26m-30 44q20-20 44-28m-20 40 26-22" fill="none" stroke="#c9cbc0" strokeWidth="4" />
      <circle cx="92" cy="80" r="13" fill="#fff3d2" strokeWidth="3" />
      <circle cx="96" cy="81" r="5" fill="#0b3430" stroke="none" />
    </g>
  );
}

/** Two pigeons at a pub table with room for more. A quiz adds the answer sheet and the question. */
export default function SparePlacesArt({ quiz }: { quiz: boolean }) {
  const glow = useId();
  return (
    <svg viewBox="0 -76 420 397" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <defs><linearGradient id={glow} x2="0" y2="1"><stop stopColor="#f6a829" /><stop offset="1" stopColor="#fbc45c" /></linearGradient></defs>
      <path fill={`url(#${glow})`} d="M0-80h420v400H0z" />
      <circle cx="296" cy="52" r="56" fill="#f4715d" />
      <path fill="#0d3b35" d={STREET} />
      <circle cx="75" cy="72" r="9" fill="#fbe3a6" /><path d="M75 66v6l4 3" fill="none" stroke="#0d3b35" strokeWidth="2" />
      <path d="M-5 176q120-20 430 0v150H-5z" fill="#0f4a42" />
      <path d="M250 170q20-22 42 0m6 0q20-22 42 0m6 0q20-22 42 0m6 0q14-16 30-10" fill="none" stroke="#fbc45c" strokeWidth="5" />
      {quiz ? (
        <g fill="none" stroke="#fdf0cb" strokeLinecap="round">
          <path d="M176-24c-2-28 18-42 41-42 26 0 43 16 42 38-1 26-34 28-36 58" strokeWidth="21" />
          <circle cx="222" cy="58" r="5" strokeWidth="16" />
        </g>
      ) : null}
      <path d="M98 28 82 8m36 12-4-24m26 24 6-22" stroke="#0d3b35" strokeWidth="7" strokeLinecap="round" />
      <g transform="translate(46 8)">
        <Pigeon neck="#f4615c" />
        <path d="M122 72q18 2 34 14l-30 6zM126 92l24 4-18 12z" fill="#f7ab35" stroke="#0b3430" strokeWidth="3" strokeLinejoin="round" />
      </g>
      <g transform="translate(392 34) scale(-1 1)">
        <Pigeon neck="#77aaa0" />
        <path d="M122 78l24 8-20 20q-8-12-4-28z" fill="#f7ab35" stroke="#0b3430" strokeWidth="3" strokeLinejoin="round" />
      </g>
      <ellipse cx="210" cy="296" rx="236" ry="66" fill="#0b3430" stroke="#fbc45c" strokeWidth="5" />
      {quiz ? (
        <g transform="translate(168 158) rotate(-7)">
          <path d="M0 0h84l14 108H-2z" fill="#fdf0cb" stroke="#0b3430" strokeWidth="4" strokeLinejoin="round" />
          {SHEET_ROWS.map((y) => <path key={y} d={`M14 ${15 + y}h12v12h-12zM36 ${21 + y}h40`} fill="none" stroke="#0b3430" strokeWidth="3" strokeLinecap="round" />)}
          <path d="M96 40 110-8l11 3-14 48-9 8z" fill="#f7ab35" stroke="#0b3430" strokeWidth="4" strokeLinejoin="round" />
        </g>
      ) : null}
      <g stroke="#0b3430" strokeWidth="4" strokeLinejoin="round">
        <ellipse cx="114" cy="296" rx="44" ry="10" fill="#fdf0cb" />
        <path d="M78 204h72l-9 90H87z" fill="#c9612a" />
        <path d="M80 224h68l-7 66H87z" fill="#e58a2f" stroke="none" />
        <path d="M76 212q-6-22 14-22 8-12 24-6 14-10 26 2 18 0 12 26z" fill="#fdf0cb" />
        <path d="M352 170l-26 74" stroke="#fdf0cb" strokeWidth="6" strokeLinecap="round" />
        <path d="M294 210h60l-8 82h-44z" fill="#a9d18a" />
        <path d="M306 226l18 6-6 18-18-6zm20 24 16-4 4 16-16 4z" fill="#e4f2cf" strokeWidth="2" />
        <circle cx="350" cy="206" r="17" fill="#fbd64f" /><path d="M350 192v28m-14-14h28" strokeWidth="2" />
      </g>
    </svg>
  );
}
