export const UK_PRICE_PATTERN = /£\s?(\d{1,2}(?:\.\d{1,2})?)(?![\da-z]|\.\d)/gi;
const JOINED_PRICE_LIST = new RegExp(`^\\s*((?:${UK_PRICE_PATTERN.source})(?:\\s*\\/\\s*(?:${UK_PRICE_PATTERN.source}))*)`, "i");

type PrintedSpan = { start: number; end: number };

const JOINED_SIZE_LIST = /(?<![\d/.£])\d{2,4}(?:\s*ml)?(?:\s*\/\s*\d{2,4}(?:\s*ml)?)+(?!\s*\/\s*\d)/gi;

type PrintedMeasurePair = {
  start: number;
  end: number;
  measures: Array<{ size: string; span: PrintedSpan }>;
  prices: number[];
  valid: boolean;
};

/** Pair size and amount columns by their printed order and original positions. */
export function printedMeasurePairs(line: string, priceOffsets: readonly number[]): PrintedMeasurePair[] {
  const pairs: PrintedMeasurePair[] = [];
  let cursor = 0;
  for (const match of line.matchAll(JOINED_SIZE_LIST)) {
    const start = match.index ?? 0;
    if (start < cursor || !/ml/i.test(match[0])) continue;
    const measures = [...match[0].matchAll(/\d{2,4}/g)].map((token) => {
      const at = start + (token.index ?? 0);
      return { size: token[0] + "ml", span: { start: at, end: at + token[0].length } };
    });
    const measureEnd = start + match[0].length;
    const priceMatch = JOINED_PRICE_LIST.exec(line.slice(measureEnd));
    const end = measureEnd + (priceMatch?.[0].length ?? 0);
    const priceStart = end - (priceMatch?.[1]?.length ?? 0);
    const prices = priceOffsets.filter((at) => at >= priceStart && at < end);
    pairs.push({ start, end, measures, prices, valid: Boolean(priceMatch && prices.length === measures.length) });
    cursor = end;
  }
  return pairs;
}

type MenuLine = { start: number; text: string };
type Glass = { label: string; size: string; name: PrintedSpan; measure: PrintedSpan };

// Some menus put the measure after the amount. Only consume the suffix up
// to this column's comma, never the measure before the next amount.
export function listedWinePrices(
  lines: readonly MenuLine[],
  index: number,
  prices: readonly { at: number; verbatim: string }[],
) {
  const line = lines[index];
  const previous = lines[index - 1];
  if (!line || !previous || previous.text.includes("£")) return;
  if (/^glass £[\d.]+(?:\s*\/\s*£[\d.]+)+$/i.test(line.text)) {
    const title = lines[index - 2];
    const section = lines[index - 3];
    if (!section || !/^(?:white|red|ros[eé]) wines?\s*\(\d+\)$/i.test(section.text)
      || !title || title.text.includes("£") || !/\d(?:\.\d+)?%$/.test(previous.text)) return;
    return { kind: "glass" as const, title };
  }
  if (!/^£/.test(line.text) || !/\d+\s*ml/i.test(line.text)) return;
  const glasses = new Map<number, Glass>();
  const label = previous.text;
  const name = { start: previous.start, end: previous.start + label.length };
  for (const [position, price] of prices.entries()) {
    const next = prices[position + 1];
    const from = price.at + price.verbatim.length;
    const suffix = line.text.slice(from - line.start, next ? next.at - line.start : undefined).trimEnd();
    if (next && !suffix.endsWith(",")) return;
    const match = /^\s*[-–]\s*((?:125|175|250)\s*ml),?$/i.exec(suffix);
    if (!match?.[1]) {
      if (position === 0 && /^\s*[-–]\s*[a-z]+,$/i.test(suffix)) continue;
      return;
    }
    const start = from + suffix.indexOf(match[1]);
    const measure = { start, end: start + match[1].length };
    glasses.set(price.at, { label, name, measure, size: match[1].replace(/\s/g, "").toLowerCase() });
  }
  return { kind: "measured" as const, title: previous, glasses };
}

export function printedPackageSize(label: string, heading: string): string | undefined {
  for (const part of [label, heading]) {
    const sizes = new Set([...part.matchAll(/\b\d+(?:[.,]\d+)?\s*(?:ml|cl|litres?|l)\b/gi)]
      .map(([size]) => size.replace(/\s/g, "").toLowerCase()));
    if (sizes.size) return sizes.size === 1 ? [...sizes][0] : undefined;
  }
  return undefined;
}
