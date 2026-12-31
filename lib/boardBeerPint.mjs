// These full product names appear under cask or keg on priced tap boards.
// "Old Tom" can also be a gin. "Bottle", "Cans" and "Can" are part of three
// beer names. Only trust the exact name beside a separately stated pint.
const BOARD_BEERS = new Set([
  "robinsons old tom", "twisted barrel festive juice", "bluntrock heathen juice",
  "bluntrock pagan juice", "vault city year 4 - tdh hard lemonade",
  "ossett lab rat: fizzy cherry cola bottle", "crafty devil puns brings cans",
  "vocation hop, skip & juice", "pilot scotch export scottish ale", "camden off menu ipa",
  "sauvignon blonde", "juice rocket", "hope - pass if you can",
  "brew york juice forsyth", "titanic plum porter grande reserve port infused",
]);

export function isBoardBeerPint(label, serving) {
  return typeof label === "string" && typeof serving === "string" &&
    /^(?:pint|(?:1 *)?pt|568 *ml)$/i.test(serving.trim()) && BOARD_BEERS.has(label.trim().toLowerCase());
}
