"use client";

import { useState } from "react";
import { Check, RotateCcw, Shuffle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ICON_SIZE } from "@/lib/iconScale";
import { PAL_FINISHES, PAL_LOOK_OPTIONS, palLookFor, type PalLook, type PalLookSlot } from "@/lib/palLook";
import { PAL_COAT_COLOURS, PAL_DRINK_COLOURS, PAL_GLOW_COLOURS } from "@/lib/palLookColours.mjs";
import { SIGNAL_FAMILIES, type PubPalAppearance } from "@/lib/pubPal";
import "./palLookPicker.css";

type Choice = { value: string; label: string; swatch?: string };
type Group = { id: PalLookSlot | "glow" | "finish"; label: string; choices: Choice[] };

const ORIGINAL = { value: "original", label: "Original" };
const NONE = { value: "none", label: "None" };
const INK = "#1d2630";

const GROUPS: Group[] = [
  { id: "coat", label: "Coat", choices: [
    { ...ORIGINAL, swatch: INK },
    { value: "cream", label: "Cream", swatch: PAL_COAT_COLOURS.cream },
    { value: "ginger", label: "Ginger", swatch: PAL_COAT_COLOURS.ginger },
    { value: "berry", label: "Berry", swatch: PAL_COAT_COLOURS.berry },
    { value: "moss", label: "Moss", swatch: PAL_COAT_COLOURS.moss },
    { value: "navy", label: "Navy", swatch: PAL_COAT_COLOURS.navy },
    { value: "blush", label: "Blush", swatch: PAL_COAT_COLOURS.blush },
    { value: "silver", label: "Silver", swatch: PAL_COAT_COLOURS.silver },
  ] },
  { id: "glow", label: "Glow", choices: [
    { value: "beer", label: "Coral", swatch: PAL_GLOW_COLOURS.beer },
    { value: "gin", label: "Mint", swatch: PAL_GLOW_COLOURS.gin },
    { value: "rum", label: "Copper", swatch: PAL_GLOW_COLOURS.rum },
    { value: "whisky", label: "Gold", swatch: PAL_GLOW_COLOURS.whisky },
    { value: "brandy", label: "Rose", swatch: PAL_GLOW_COLOURS.brandy },
    { value: "vodka", label: "Ice", swatch: PAL_GLOW_COLOURS.vodka },
  ] },
  { id: "eyes", label: "Eyes", choices: [
    { value: "original", label: "Blue", swatch: "#3fdcea" },
    { value: "green", label: "Green", swatch: "#4fd96a" },
    { value: "gold", label: "Gold", swatch: "#f2c02f" },
    { value: "violet", label: "Violet", swatch: "#a677f5" },
    { value: "rose", label: "Rose", swatch: "#ef6fa4" },
  ] },
  { id: "finish", label: "Finish", choices: [
    { value: "hologram", label: "Plush" }, { value: "chrome", label: "Chrome" }, { value: "glass", label: "Pearl" },
  ] },
  { id: "hat", label: "Hat", choices: [
    NONE, { value: "flat-cap", label: "Flat cap" }, { value: "bobble-hat", label: "Bobble hat" },
    { value: "bowler", label: "Bowler" }, { value: "party-hat", label: "Party hat" }, { value: "crown", label: "Crown" },
    { value: "halo", label: "Halo" },
  ] },
  { id: "glasses", label: "Glasses", choices: [
    NONE, { value: "round", label: "Round" }, { value: "shades", label: "Shades" }, { value: "monocle", label: "Monocle" },
  ] },
  { id: "neck", label: "Neck", choices: [
    NONE, { value: "scarf", label: "Scarf" }, { value: "bow-tie", label: "Bow tie" }, { value: "collar", label: "Collar" },
  ] },
  { id: "drink", label: "Drink", choices: [
    NONE,
    { value: "pint", label: "Pint", swatch: PAL_DRINK_COLOURS.pint },
    { value: "stout", label: "Stout", swatch: PAL_DRINK_COLOURS.stout },
    { value: "cider", label: "Cider", swatch: PAL_DRINK_COLOURS.cider },
    { value: "red", label: "Red wine", swatch: PAL_DRINK_COLOURS.red },
    { value: "white", label: "White wine", swatch: PAL_DRINK_COLOURS.white },
    { value: "rose", label: "Rosé", swatch: PAL_DRINK_COLOURS.rose },
    { value: "fizz", label: "Fizz", swatch: PAL_DRINK_COLOURS.fizz },
    { value: "cocktail", label: "Cocktail", swatch: PAL_DRINK_COLOURS.cocktail },
    { value: "gin", label: "G&T", swatch: PAL_DRINK_COLOURS.gin },
    { value: "whisky", label: "Whisky", swatch: PAL_DRINK_COLOURS.whisky },
    { value: "vodka", label: "Vodka", swatch: PAL_DRINK_COLOURS.vodka },
    { value: "rum", label: "Rum", swatch: PAL_DRINK_COLOURS.rum },
    { value: "shot", label: "Shot", swatch: PAL_DRINK_COLOURS.shot },
    { value: "coffee", label: "Coffee", swatch: PAL_DRINK_COLOURS.coffee },
    { value: "tea", label: "Tea", swatch: PAL_DRINK_COLOURS.tea },
    { value: "soft", label: "Soft drink", swatch: PAL_DRINK_COLOURS.soft },
    { value: "alcohol-free", label: "Alcohol-free", swatch: PAL_DRINK_COLOURS["alcohol-free"] },
  ] },
];

const SURPRISE_DRINKS = ["none", "coffee", "tea", "soft", "alcohol-free"] as const satisfies readonly PalLook["drink"][];

type LookChange = Pick<PubPalAppearance, "signalAffinity" | "material" | "look">;

const pick = <Value,>(values: readonly Value[]): Value => values[Math.floor(Math.random() * values.length)]!;

function surprise(): LookChange {
  // Half the wearable slots stay empty, so a surprise is an outfit and not a jumble sale.
  const wear = <Slot extends PalLookSlot>(slot: Slot) => (Math.random() < 0.5 ? PAL_LOOK_OPTIONS[slot][0] : pick(PAL_LOOK_OPTIONS[slot]));
  return {
    signalAffinity: pick(SIGNAL_FAMILIES),
    material: pick(PAL_FINISHES),
    look: {
      coat: pick(PAL_LOOK_OPTIONS.coat), eyes: pick(PAL_LOOK_OPTIONS.eyes),
      hat: wear("hat"), glasses: wear("glasses"), neck: wear("neck"), drink: pick(SURPRISE_DRINKS),
    } as PalLook,
  };
}

const RESET: LookChange = {
  signalAffinity: "beer",
  material: "hologram",
  look: { coat: "original", eyes: "original", hat: "none", glasses: "none", neck: "none", drink: "none" },
};

/** Every way to dress a Pal, one part at a time. The portrait beside it is the preview. */
export default function PalLookPicker({ appearance, onChange }: {
  appearance: PubPalAppearance;
  onChange: (change: Partial<LookChange>) => void;
}) {
  const [open, setOpen] = useState<string>("coat");
  const look = palLookFor(appearance);
  const chosen = (id: Group["id"]) => id === "glow" ? appearance.signalAffinity : id === "finish" ? appearance.material : look[id];
  const choose = (id: Group["id"], value: string) => onChange(
    id === "glow" ? { signalAffinity: value as LookChange["signalAffinity"] }
      : id === "finish" ? { material: value as LookChange["material"] }
        : { look: { ...look, [id]: value } },
  );
  return (
    <Tabs value={open} onValueChange={setOpen} className="palLookPicker">
      <TabsList className="palLookTabs" aria-label="Part of the look">
        {GROUPS.map((group) => <TabsTrigger key={group.id} value={group.id}>{group.label}</TabsTrigger>)}
      </TabsList>
      {GROUPS.map((group) => (
        <TabsContent key={group.id} value={group.id}>
          <div className="palLookChoices" role="group" aria-label={group.label}>
            {group.choices.map(({ value, label, swatch }) => {
              const selected = chosen(group.id) === value;
              return (
                <button key={value} type="button" className="palOption" aria-pressed={selected} onClick={() => choose(group.id, value)}>
                  {swatch ? <i style={{ background: swatch }} aria-hidden="true" /> : null}
                  <span>{label}</span>
                  {selected ? <Check size={ICON_SIZE.meta} aria-hidden="true" /> : null}
                </button>
              );
            })}
          </div>
        </TabsContent>
      ))}
      <div className="palLookActions">
        <Button type="button" variant="secondary" shape="pill" onClick={() => onChange(surprise())}><Shuffle size={ICON_SIZE.inline} aria-hidden="true" /> Surprise me</Button>
        <Button type="button" variant="ghost" shape="pill" onClick={() => onChange(RESET)}><RotateCcw size={ICON_SIZE.inline} aria-hidden="true" /> Start again</Button>
      </div>
    </Tabs>
  );
}
