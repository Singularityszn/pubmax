import { isValidObservedAt } from "@/lib/priceUpdateRowShape";

type Receipt = {
  observedAt: string;
  printedDate?: string;
  checkedAt?: string;
  pageSha256?: string;
};

const ukClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
});
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

// The site dates the table, sometimes with a relative age. Keep only the
// calendar day supported by that text. A read time by itself is not a date.
function priceDay(text: string, checked: number): string | undefined {
  const relative = /^([1-9]\d?)([hm]) ago$/.exec(text);
  if (relative || text === "just now") {
    const unit = relative?.[2] === "h" ? 3_600_000 : 60_000;
    const last = checked - Number(relative?.[1] ?? 0) * unit;
    const date = ukClock.format(last).slice(0, 10);
    return date === ukClock.format(last - unit).slice(0, 10) ? date : undefined;
  }
  const stamp = /^(\d{1,2}) ([A-Z][a-z]{2}), ([01]\d|2[0-3]):([0-5]\d)$/.exec(text);
  if (!stamp) return;
  const local = ukClock.format(checked);
  const month = months.indexOf(stamp[2]!);
  const year = Number(local.slice(0, 4)) - (month === 11 && local.slice(5, 7) === "01" ? 1 : 0);
  const date = new Date(Date.UTC(year, month, Number(stamp[1])));
  if (date.getUTCMonth() !== month) return;
  const day = date.toISOString().slice(0, 10);
  if (day + " " + stamp[3] + ":" + stamp[4] <= local) return day;
}

export function isPintcheckerReceipt(branch: Receipt, readAt: number): boolean {
  return /^[a-f0-9]{64}$/.test(branch.pageSha256 ?? "") &&
    isValidObservedAt(branch.checkedAt, readAt) && typeof branch.printedDate === "string" &&
    priceDay(branch.printedDate, Date.parse(branch.checkedAt)) === branch.observedAt;
}

type Portion = {
  drinkLabel: string;
  printedAbv?: string;
  printedPortion?: string;
  printedVolume?: string;
  servingSize: string;
  additional?: boolean;
  category: string;
};

// The volume column can be a component of a mixed drink. The option,
// never a volume alone, identifies a pint. No offer option is a serving.
export function isPintcheckerServing(item: Portion): boolean {
  if (item.additional !== undefined && (item.additional !== true || item.category !== "other")) return false;
  const option = item.printedPortion;
  const volume = item.printedVolume;
  if (!option || !volume || !/^[1-9]\d{1,3}ml$/.test(volume)) return false;
  if (!/^\d{1,2}\.\d%$/.test(item.printedAbv ?? "")) return false;
  // The guest ale range uses price bands. Its draught labels include the
  // producer and offer thirds. Keep the ordinary cans and wines separate.
  if (option === "Third pint" && item.category !== "other") return false;
  if (/^(?:Pint|Half|Half [Pp]int|Third pint)$/.test(option) && item.drinkLabel?.includes(" - ")) return false;
  const size = item.servingSize;
  if (option === "Pint") return size === "Pint" && volume === "568ml";
  if (option === "Half" || /^Half [Pp]int$/.test(option)) {
    return volume === "284ml" && (option === "Half" ? size === "Half" : size === "Half pint");
  }
  if (option === "Third pint") return size === option && volume === "189ml";
  if (option === "Standard") {
    return size === "Not stated" || (volume !== "568ml" && size.replace(/ (can|bottle)$/i, "") === volume);
  }
  if (/^(Single|Double|Pitcher|Glass|Bottle|Can)$/.test(option)) return size === option;
  const measure = option.replace(/ \(\d+ kcal(?:, [\d.]+ units)?\)\)?$/, "").toLowerCase().replace(/^750 bottle$/, "750ml bottle");
  return /^(?:25ml|50ml|(?:125|175|250)ml glass|(?:187|200|375|750)ml bottle)$/.test(measure) &&
    measure === size && measure.split(" ")[0] === volume;
}
