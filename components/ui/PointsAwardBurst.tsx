"use client";

import { useEffect, useState } from "react";
import "./pointsAwardBurst.css";

export default function PointsAwardBurst({ points, label = "pts", triggerKey }: { points: number; label?: string; triggerKey?: string | number }) {
  const [expired, setExpired] = useState<{ points: number; triggerKey?: string | number } | null>(null);
  const visible = points > 0 && (expired?.points !== points || expired?.triggerKey !== triggerKey);
  useEffect(() => {
    if (points <= 0) return;
    const timer = window.setTimeout(() => setExpired({ points, triggerKey }), 950);
    return () => window.clearTimeout(timer);
  }, [points, triggerKey]);
  return <span className="pointsAwardStatus" role="status" aria-live="polite">{visible ? <span key={triggerKey} className="pointsAwardBurst">+{points} {label}</span> : null}</span>;
}
