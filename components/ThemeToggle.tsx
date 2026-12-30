"use client";

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

import IconSwap from "@/components/motion/IconSwap";
import { resolveThemePreference } from "@/lib/themePreference";
import { useClientReady } from "@/lib/useClientReady";
import {
  storedThemeChoice,
  themeSwitchLabel,
  toggleThemeChoice,
  useThemeChoice,
} from "@/lib/useThemeChoice";

// The shared header and the map Layers sheet use the same saved theme choice.
export default function ThemeToggle({ floating = false }: { floating?: boolean }) {
  const ready = useClientReady();
  const theme = useThemeChoice();
  const label = themeSwitchLabel(theme);
  const [pressed, setPressed] = useState(false);

  // React hydration can remove the attribute set before paint. Recover only
  // when no valid theme remains. Write the DOM attribute without setting React
  // state. The shared store observes that write and updates the icon.
  useEffect(() => {
    const current = document.documentElement.dataset.theme;
    // Route changes retain the active choice even when storage rejects writes.
    if (current === "light" || current === "dark") return;
    document.documentElement.dataset.theme = resolveThemePreference(
      storedThemeChoice(),
      window.matchMedia("(prefers-color-scheme: dark)").matches,
    );
  }, []);

  return (
    <button
      type="button"
      disabled={!ready}
      onClick={() => { setPressed(true); toggleThemeChoice(); }}
      className={floating ? "themeToggle floating" : "themeToggle"}
      aria-label={label}
      title={label}
    >
      <IconSwap swapped={theme === "dark"} from={<Moon size={20} />} to={<Sun size={20} />} still={!pressed} />
    </button>
  );
}
