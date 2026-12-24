"use client";

import { usePublicProfileCard } from "@/components/auth/usePublicProfileCard";

import HandleAvatar from "./HandleAvatar";

import "./pubCompare.css";

/** The two people in a comparison, the viewer first. Decoration: the words beside it name them. */
export default function PairedFaces({ viewer, mate, size = "small" }: { viewer: string; mate: string; size?: "small" | "large" }) {
  const mine = usePublicProfileCard(viewer);
  const theirs = usePublicProfileCard(mate);
  const pixels = size === "large" ? 96 : 40;
  return (
    <span className={`pairedFaces pairedFaces--${size}`} aria-hidden="true">
      <HandleAvatar handle={viewer} displayName={mine?.displayName} avatarUrl={mine?.avatarUrl} className="pairedFace" size={pixels} />
      <HandleAvatar handle={mate} displayName={theirs?.displayName} avatarUrl={theirs?.avatarUrl} className="pairedFace" size={pixels} />
    </span>
  );
}
