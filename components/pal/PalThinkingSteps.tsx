"use client";

import { useEffect, useState } from "react";
import "./palThinkingSteps.css";

const STEPS = [
  "Checking London prices",
  "Scanning nearby pubs",
  "Checking walking times",
  "Putting your answer together",
] as const;

export default function PalThinkingSteps(): React.JSX.Element {
  const [activeStep, setActiveStep] = useState(0);

  useEffect(() => {
    if (activeStep === STEPS.length - 1) return;
    const timer = window.setTimeout(() => setActiveStep((step) => step + 1), 750);
    return () => window.clearTimeout(timer);
  }, [activeStep]);

  return (
    <>
      <ol className="palThinkingSteps" aria-hidden="true">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className="palThinkingStep"
            data-state={index < activeStep ? "complete" : index === activeStep ? "active" : "upcoming"}
          >
            <span className="palThinkingStepMark" aria-hidden="true" />
            <span>{label}</span>
          </li>
        ))}
      </ol>
      <span className="palChatSr">{STEPS[activeStep]}</span>
    </>
  );
}
