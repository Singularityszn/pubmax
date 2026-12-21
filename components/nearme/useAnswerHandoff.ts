import { useCallback, useState, type MouseEvent } from "react";

import { useFocusHandoff } from "@/components/ui/useFocusHandoff";

/**
 * "Clear filters" and "Try again" leave the page with the answer they replace.
 * Focus moves to the sheet's own section, and one status line that never
 * unmounts says the new headline.
 */
export function useAnswerHandoff(generation: number, headline: string) {
  const { targetRef: sectionRef, press: handOff } = useFocusHandoff<HTMLElement>();
  const [pressedAt, setPressedAt] = useState<number | null>(null);
  const press = useCallback((event: MouseEvent<HTMLElement>, act: () => void) => {
    setPressedAt(generation);
    handOff(event, act);
  }, [generation, handOff]);
  return { sectionRef, press, announcement: pressedAt !== null && generation > pressedAt ? headline : "" };
}
