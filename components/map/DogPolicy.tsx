import { ICON_SIZE } from "@/lib/iconScale";
import { PawPrint } from "lucide-react";
import { dogPolicy, type DogEvidence } from "@/lib/dogPolicy";
import "./dogPolicy.css";

export default function DogPolicy({ venue }: { venue: DogEvidence }) {
  const { label, credit, matches } = dogPolicy(venue);
  if (!label) return null;
  return (
    <span className="dogPolicy" data-welcome={matches || undefined}>
      <PawPrint size={ICON_SIZE.meta} aria-hidden="true" />
      <span>{label}{credit && <small> · {credit}</small>}</span>
    </span>
  );
}
