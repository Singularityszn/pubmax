import VibesPoster from "@/components/plan/VibesPoster";
import "@/components/social/pubStreetArt.css";

export default function PlanArch({ name, wide }: { name: string; wide?: boolean }) {
  if (wide || name.charCodeAt(name.length - 1) % 2) return <VibesPoster artOnly />;
  return (
    <svg className="pubStreetArt" aria-hidden="true" focusable="false" viewBox="0 0 112 112" preserveAspectRatio="xMidYMid slice">
      <path className="artSky" d="M0 0h112v112H0z" />
      <circle className="artMoon" cx="83" cy="22" r="14" />
      <g className="artInk">
        <path className="artFront--green" d="M6 44h100v66H6z" />
        <path className="artWindow" d="M14 91V68a10 10 0 0 1 20 0v23zM78 91V68a10 10 0 0 1 20 0v23z" />
        <path fill="none" d="M24 58v33M88 58v33M14 74h20m44 0h20" />
        <path className="artDoor" d="M42 110V68a14 14 0 0 1 28 0v42z" />
        <path className="artWindow" d="M49 86V69a7 7 0 0 1 14 0v17z" />
        <path className="artGold" d="M12 29h88l10 16H2z" />
        <path className="artFoam" d="M25 29h14l-3 16H18zM54 29h14l2 16H53zM83 29h10l9 16H89z" />
        <path className="artSign" d="M1 108h110" />
      </g>
    </svg>
  );
}
