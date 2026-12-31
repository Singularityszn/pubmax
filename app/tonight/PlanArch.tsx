import VibesPoster from "@/components/plan/VibesPoster";

export default function PlanArch({ name, wide }: { name: string; wide?: boolean }) {
  if (wide || name.charCodeAt(name.length - 1) % 2) return <VibesPoster artOnly />;
  return (
    <svg className="vibesPoster" aria-hidden="true" focusable="false" viewBox="0 0 112 112" preserveAspectRatio="xMidYMid slice">
      <path className="vibesPubSky" fill="#f6dcbd" d="M0 0h112v112H0z" />
      <circle fill="#fff8e8" cx="83" cy="22" r="14" />
      <g stroke="#17171a" strokeWidth="3.5" strokeLinejoin="round" strokeLinecap="round">
        <path fill="#18a76d" d="M6 44h100v66H6z" />
        <path fill="#ffe39a" d="M14 91V68a10 10 0 0 1 20 0v23zM78 91V68a10 10 0 0 1 20 0v23z" />
        <path fill="none" d="M24 58v33M88 58v33M14 74h20m44 0h20" />
        <path fill="#5a3b26" d="M42 110V68a14 14 0 0 1 28 0v42z" />
        <path fill="#ffe39a" d="M49 86V69a7 7 0 0 1 14 0v17z" />
        <path fill="#f2a71b" d="M12 29h88l10 16H2z" />
        <path fill="#fff8e8" d="M25 29h14l-3 16H18zM54 29h14l2 16H53zM83 29h10l9 16H89z" />
        <path fill="#17171a" d="M1 108h110" />
      </g>
    </svg>
  );
}
