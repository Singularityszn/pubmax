// Which historical fix each property is replayed against.
// `test` is the name of the `it` block that covers the module the fix changed.
export const LEDGER = [
  {
    class: "rounding and pence",
    file: "rounding.property.test.ts",
    cases: [
      { sha: "b28fa82be", test: "round shares add up to the spend" },
      { sha: "ebe8f3652", test: "a search distance in metres is under 1000" },
      { sha: "ebe8f3652", test: "a walking distance in metres is under 1000" },
      { sha: "7c26d69d7", test: "never puts a 0% chance of rain beside rain" },
    ],
  },
  {
    class: "text normalisation",
    file: "textNormalisation.property.test.ts",
    cases: [
      { sha: "9a2a965fa", test: "cleanText never cuts a character in half" },
      { sha: "f9eeb36be", test: "a drink measure label never holds half a character" },
      { sha: "f9eeb36be", test: "a drink name read off a board photo never holds half a character" },
      { sha: "e9fc5daca", test: "a search means the same with a question mark" },
    ],
  },
  {
    class: "links and redirects",
    file: "urlSafety.property.test.ts",
    cases: [
      { sha: "5a1e88388", test: "the address after sign-in stays on this origin" },
      { sha: "5a1e88388", test: "the arrival page after sign-in stays on this origin" },
      { sha: "2971b4dd7", test: "an app link never carries a sign-in token" },
      { sha: "58f9f5287", test: "the sign-in return for a price form goes back" },
    ],
  },
  {
    class: "London time and midnight",
    file: "londonTime.property.test.ts",
    cases: [
      { sha: "0bdb0698d", test: "an open-plan window starts and ends at its London hour" },
      { sha: "36f05dd05", test: "the minutes to a last train are real minutes" },
      { sha: "96831807b9", test: "an evening train seen from the small hours has gone" },
      { sha: "169d877dd", test: "an event in the small hours is part of tonight" },
      { sha: "188df67da", test: "a plan that ends after midnight says which day" },
    ],
  },
  {
    class: "price selection",
    file: "priceSelection.property.test.ts",
    cases: [
      { sha: "fc2952d29", test: "a listed price comes from the newest reading" },
      { sha: "fc2952d29", test: "the strongest price does not depend on the order of the rows" },
      { sha: "d3cc40abd", test: "a same-day reading never wins because it is cheaper" },
      { sha: "e09281260", test: "a pub's pint list shows the newest price of each beer" },
      { sha: "9f1a48fa2", test: "a pub's menu lists each beer once" },
    ],
  },
  {
    class: "eligibility",
    file: "eligibility.property.test.ts",
    cases: [
      { sha: "6f550d8db", test: "a kind chip shows and hides its own kind and no other" },
      { sha: "9876a0642", test: "a kind chip shows and hides its own kind and no other" },
      { sha: "0d304df3c", test: "every kind switched on shows every venue" },
      { sha: "955b92723", test: "a hosted night keeps every public bar in order and no bar the public cannot walk into" },
      { sha: "955b92723", test: "the plan picker never offers a bar the public cannot walk into" },
      { sha: "3bb20971e", test: "Pal's wishlist never holds a pub the drinker has been to" },
    ],
  },
  {
    class: "pint serving and drink kind",
    file: "pintServing.property.test.ts",
    cases: [
      { sha: "43c1902f1", test: "a pub's pint figure never comes from a smaller serving" },
      { sha: "24faa4bf4", test: "a cider is never the pub's beer price" },
      { sha: "e86e6ef66", test: "a serving field that names only the pour is a pint, and a smaller measure is not" },
      { sha: "59737fa91", test: "a beer with no recorded serving is compared as a pint, and a named half is not" },
      { sha: "9957f2fc2", test: "a half logged by a drinker is never listed as a pint" },
    ],
  },
  {
    class: "list order",
    file: "listOrder.property.test.ts",
    cases: [
      { sha: "47a99dc2b", test: "the phone cheapest list puts every figure before a row with none" },
      { sha: "1ce76fda4", test: "the desktop cheapest list puts every figure before a row with none" },
      { sha: "99db69279", test: "a place a reader names comes before a pub that shares the name" },
    ],
  },
  {
    class: "limits and budgets",
    file: "limits.property.test.ts",
    cases: [
      { sha: "3adbe6c79", test: "a limiter admits what a sliding window admits, and a refused hit costs nothing" },
      { sha: "803784926", test: "a round is charged only for the lines that were allowed" },
      { sha: "f97ac055b", test: "an outage of the shared limiter leaves a reader its own allowance" },
    ],
  },
];
