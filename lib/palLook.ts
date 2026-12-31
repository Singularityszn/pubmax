import { SIGNAL_FAMILIES, type PubPalAppearance, type PubPalSpecies } from "@/lib/pubPal";

// One owner for how a person can dress their Pal. The first option of every
// slot is the original artwork, so a Pal nobody has dressed looks unchanged.
export const PAL_LOOK_OPTIONS = {
  coat: ["original", "cream", "ginger", "berry", "moss", "navy", "blush", "silver"],
  eyes: ["original", "green", "gold", "violet", "rose"],
  hat: ["none", "flat-cap", "bobble-hat", "bowler", "party-hat", "crown", "halo"],
  glasses: ["none", "round", "shades", "monocle"],
  neck: ["none", "scarf", "bow-tie", "collar"],
  drink: [
    "none", "pint", "stout", "cider", "red", "white", "rose", "fizz", "cocktail", "gin",
    "whisky", "vodka", "rum", "shot", "coffee", "tea", "soft", "alcohol-free",
  ],
} as const;

export const PAL_FINISHES = ["hologram", "chrome", "glass"] as const satisfies readonly PubPalAppearance["material"][];

export type PalLookSlot = keyof typeof PAL_LOOK_OPTIONS;
export type PalLook = { [Slot in PalLookSlot]: (typeof PAL_LOOK_OPTIONS)[Slot][number] };
export const PAL_LOOK_SLOTS = Object.keys(PAL_LOOK_OPTIONS) as PalLookSlot[];

/** Everything the 3D model needs to draw one dressed Pal. */
export type PalModelLook = PalLook & {
  species: PubPalSpecies;
  glow: PubPalAppearance["signalAffinity"];
  finish: PubPalAppearance["material"];
};

const ORIGINAL_LOOK: PalLook = {
  coat: "original", eyes: "original", hat: "none", glasses: "none", neck: "none", drink: "none",
};

// The three accessories a Pal could choose before it had slots of its own.
const EARLIER_ACCESSORY: Record<PubPalAppearance["accessory"], Partial<PalLook>> = {
  none: {}, collar: { neck: "collar" }, monocle: { glasses: "monocle" }, "signal-ring": { hat: "halo" },
};

/** Keeps known choices and drops anything else. Null when no look was sent. */
export function cleanPalLook(value: unknown): PalLook | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const look: Record<string, string> = { ...ORIGINAL_LOOK };
  for (const slot of PAL_LOOK_SLOTS) {
    if ((PAL_LOOK_OPTIONS[slot] as readonly unknown[]).includes(raw[slot])) look[slot] = raw[slot] as string;
  }
  return look as PalLook;
}

export function palLookFor(appearance: PubPalAppearance): PalLook {
  return cleanPalLook(appearance.look) ?? { ...ORIGINAL_LOOK, ...EARLIER_ACCESSORY[appearance.accessory] };
}

export function palModelLook(appearance: PubPalAppearance): PalModelLook {
  return { ...palLookFor(appearance), species: appearance.species, glow: appearance.signalAffinity, finish: appearance.material };
}

/** A hat or a drink reaches past the close crop a portrait normally has. */
export function palLookNeedsRoom(appearance: PubPalAppearance): boolean {
  const look = palLookFor(appearance);
  return look.hat !== "none" || look.drink !== "none";
}

const DRINK_WORDS: Partial<Record<PalLook["drink"], string>> = {
  red: "red wine", white: "white wine", rose: "rosé", fizz: "glass of fizz", gin: "gin and tonic",
  soft: "soft drink", "alcohol-free": "alcohol-free drink",
};

// The picker's own names. The stored values are drinks, which would mislead here.
const GLOW_WORDS: Record<PubPalAppearance["signalAffinity"], string | null> = {
  beer: null, gin: "mint", rum: "copper", whisky: "gold", brandy: "rose", vodka: "ice",
};

/** The look in words, for anyone who cannot see the model. */
export function palLookInWords(appearance: PubPalAppearance): string {
  const { coat, eyes, hat, glasses, neck, drink } = palLookFor(appearance);
  const words = [
    coat === "original" ? null : `${coat} coat`,
    GLOW_WORDS[appearance.signalAffinity] ? `${GLOW_WORDS[appearance.signalAffinity]} glow` : null,
    eyes === "original" ? null : `${eyes} eyes`,
    appearance.material === "hologram" ? null : `${appearance.material === "glass" ? "pearl" : appearance.material} finish`,
    hat, glasses === "round" ? "round glasses" : glasses, neck, DRINK_WORDS[drink] ?? drink,
  ].filter((word) => word !== null && word !== "none").map((word) => word!.replaceAll("-", " "));
  return words.length ? words.join(", ") : "original look";
}

/** The new look laid over a stored one. A look never changes which animal the Pal is. */
export function withPalLook(current: PubPalAppearance, value: unknown): PubPalAppearance {
  if (!value || typeof value !== "object") return current;
  const raw = value as Record<string, unknown>;
  const look = cleanPalLook(raw.look);
  return {
    ...current,
    signalAffinity: SIGNAL_FAMILIES.find((signal) => signal === raw.signalAffinity) ?? current.signalAffinity,
    material: PAL_FINISHES.find((finish) => finish === raw.material) ?? current.material,
    ...(look ? { look } : {}),
  };
}
